#!/usr/bin/env node
// Owner-only diagnostic. Never run the real mode from the agent sandbox.
import {spawn} from 'node:child_process'
import {readFileSync,readdirSync,mkdirSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import path from 'node:path'

export const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
export const SQL_FILES=[
 'prisma/deploy-migrations/2026-12-11-payment-ledger.postgres.sql',
 'prisma/deploy-migrations/2026-12-12-payment-ledger-corrections.postgres.sql',
 'prisma/deploy-migrations/2026-12-13-vehicle-expenses.postgres.sql',
 'prisma/deploy-migrations/2026-12-14-route-crew-uniqueness.postgres.sql',
 'prisma/deploy-migrations/2026-12-14-assistant-draft.postgres.sql',
]
export const NODE_EXCLUDED=['db-backup-integration.test.mjs','db-backup.test.mjs','payment-ledger-adapter.test.mjs','payment-ledger-schema.test.mjs','payment-ledger-service.test.mjs','route-crew-postgres.test.mjs','route-preparation-postgres.test.mjs']
export const VITEST_SQL_EXCLUDED=['**/assistant-draft-migration*','**/vehicle-expense-migration*','**/ledger-api-integration*']
export const KNOWN_NODE=['payment-ledger-overview.test.mjs','payment-ledger.test.mjs','pricing-estimate.test.mjs']
export const KNOWN_VITEST=['client-import-transaction.test.ts']
export const DRAFT_TABLES=['ExternalLoadObservation','AtiBoardsAccessScope','ManualOrderContact','ManualImportedLoad']
export const DRY_RUN_PLAN=[
 'DRY RUN: команды не выполняются, соединения не создаются, файлы не записываются.',
 '1. Окружение: Node, npm, HEAD, дата.',
 '2. npm ci --ignore-scripts (кроме --skip-install).',
 '3. prisma generate (временная PostgreSQL-копия схемы).',
 '4. prisma validate (та же копия).',
 '5. tsc --noEmit: число диагностик и первые 30 уникальных.',
 '6a. diff пустоты PostgreSQL; код 2 запрещает дальнейшие действия с БД.',
 '6b. prisma db push --skip-generate по PostgreSQL-копии.',
 '6c. diff между БД и PostgreSQL-копией.',
 '6d. Применить последовательно дважды:',
 ...SQL_FILES.map((f,i)=>`   ${i+1}. ${f}`),
 '   ВНИМАНИЕ: SQL VehicleExpense требует отсутствия таблицы без marker; db push уже создаёт VehicleExpense.',
 '6e. Повторный diff после build-SQL.',
 `6f. DROP TABLE IF EXISTS ... CASCADE: ${DRAFT_TABLES.join(', ')}; затем docs/draft-new-tables.sql и diff.`,
 '7. Node: последовательно, отдельный процесс на файл; DB/SQL только с --with-sql-suites.',
 '8. Vitest: SQL/PGlite только с --with-sql-suites.',
 '9. Итог и сравнение известных ошибок в artifacts/real-env-report.md.'
]
/** Same provider substitution as scripts/make-postgres-schema.mjs; DIRECT_URL
 * is deliberately not inherited. The original URL expression is preserved. */
export function postgresSchema(raw){
 const providers=[...raw.matchAll(/provider\s*=\s*"sqlite"/g)]
 if(providers.length!==1||! /url\s*=\s*env\("DATABASE_URL"\)/.test(raw))throw Error('unexpected canonical datasource')
 return raw.replace(/provider\s*=\s*"sqlite"/,'provider = "postgresql"')
}

export function validateTarget(raw,{acknowledgeRemote=false,nodeEnv='',userTables}={}) {
 if(nodeEnv.toLowerCase()==='production')return {ok:false,reason:'production_environment'}
 let url;try{url=new URL(raw)}catch{return {ok:false,reason:'invalid_url'}}
 if(!['postgres:','postgresql:'].includes(url.protocol))return {ok:false,reason:'postgres_required'}
 const hostname=url.hostname.toLowerCase().replace(/^\[|\]$/g,'');if(!hostname)return {ok:false,reason:'invalid_host'}
 let database;try{database=decodeURIComponent(url.pathname.slice(1))}catch{return {ok:false,reason:'invalid_database'}}
 if(!database||database.includes('/'))return {ok:false,reason:'invalid_database'}
 const local=['localhost','127.0.0.1','::1','host.docker.internal'].includes(hostname)
 if(!local&&(!acknowledgeRemote||!/(test|tmp|scratch)/i.test(database)))return {ok:false,reason:'remote_requires_throwaway_ack_and_name'}
 if(userTables!==undefined&&(!Number.isSafeInteger(userTables)||userTables<0||userTables>0))return {ok:false,reason:'database_not_empty'}
 return {ok:true}
}
export function maskUrl(raw){try{const u=new URL(raw);if(u.username)u.username='REDACTED';if(u.password)u.password='REDACTED';u.search='';u.hash='';return u.toString()}catch{return '[INVALID URL REDACTED]'}}
export function scrubEnv(input){const out={};for(const [key,value] of Object.entries(input)){if(/ATI|OSRM|PAYMENT|LEDGER|DEPLOY|TOKEN|SECRET|PASSWORD|PASSWD|API.?KEY|PRIVATE.?KEY|DATABASE_URL|DIRECT_URL|POSTGRES_URL|S3_ACCESS_KEY|AUTH|COOKIE/i.test(key))continue;out[key]=value}out.OSRM_PUBLIC='off';out.NODE_ENV='test';out.ATI_BOARDS_OBSERVATIONS='0';return out}
export function makeRedactor(url,env={}){
 const secrets=[url];try{const u=new URL(url);for(const x of [u.username,u.password,...u.searchParams.values()])if(x){secrets.push(x);try{secrets.push(decodeURIComponent(x))}catch{}}}catch{}
 for(const [k,v] of Object.entries(env))if(typeof v==='string'&&v.length>=3&&/ATI|OSRM|PAYMENT|LEDGER|DEPLOY|TOKEN|SECRET|PASSWORD|PASSWD|API.?KEY|PRIVATE.?KEY|DATABASE_URL|DIRECT_URL|POSTGRES_URL|S3_ACCESS_KEY|AUTH|COOKIE/i.test(k))secrets.push(v)
 const unique=[...new Set(secrets.filter(Boolean))].sort((a,b)=>b.length-a.length)
 return text=>unique.reduce((out,s)=>out.split(s).join('[REDACTED]'),String(text??'')).replace(/\x1b\[[0-9;]*m/g,'')
}
export function parseTsc(text){const lines=String(text).split(/\r?\n/).filter(x=>/\berror TS\d+:/.test(x));return {count:lines.length,unique:[...new Set(lines)].slice(0,30)}}
export function compareFailures(nodeFailures,vitestFailures,coverage={}){
 const rows=[];for(const [kind,expected,actual] of [['Node',KNOWN_NODE,nodeFailures],['Vitest',KNOWN_VITEST,vitestFailures]]){
  for(const name of expected){const seen=kind==='Node'?coverage.node?.includes(name):coverage.vitest?.includes(name);rows.push({kind,name,status:actual.includes(name)?'прежняя ошибка осталась':seen===false?'не проверено':'ожидаемое улучшение (ошибка не обнаружена)'})}
  for(const name of actual)if(!expected.includes(name))rows.push({kind,name,status:'НОВОЕ падение'})
 }return rows
}
export async function spawnRunner({command,args,env,cwd=ROOT,timeoutMs=300000,input}){
 return new Promise(resolve=>{let output='',done=false;const child=spawn(command,args,{cwd,env,stdio:[input===undefined?'ignore':'pipe','pipe','pipe'],shell:false});const append=chunk=>{output=(output+chunk.toString()).slice(-1_000_000)};child.stdout?.on('data',append);child.stderr?.on('data',append)
  if(input!==undefined)child.stdin?.end(input)
  const timer=setTimeout(()=>{child.kill('SIGKILL')},timeoutMs)
  child.on('error',e=>{if(done)return;done=true;clearTimeout(timer);resolve({code:1,output:String(e)})})
  child.on('close',(code,signal)=>{if(done)return;done=true;clearTimeout(timer);resolve({code:code??1,output:output+(signal?`\nterminated: ${signal}`:'')})})
 })
}
function tail40(text){return String(text).split(/\r?\n/).slice(-40).map(x=>x.slice(0,500)).join('\n')}
export async function runVerification({url,acknowledgeRemote=false,env=process.env,skipInstall=false,withSqlSuites=false,runner=spawnRunner,files,reportPath=path.join(ROOT,'artifacts/real-env-report.md'),writeReport,prepareSchema,clock=()=>Date.now()}={}){
 const guard=validateTarget(url,{nodeEnv:env.NODE_ENV??'',acknowledgeRemote});if(!guard.ok)return {ok:false,error:guard.reason,steps:[]}
 const safe=scrubEnv(env),redact=makeRedactor(url,env),steps=[];let nodeFailures=[],vitestFailures=[],nodeObserved=[],vitestObserved=[],sqlSafe=false,vitestExecuted=false,nodeExecuted=false
 const execute=async(step,command,args,extra={},cwd=ROOT,input)=>{let result;try{result=await runner({step,command,args,env:{...safe,...extra},cwd,input})}catch(e){result={code:1,output:String(e)}}return {code:result?.code??1,output:redact(result?.output??'')}}
 const section=async(name,fn)=>{const started=clock();let r;try{r=await fn()}catch(e){r={status:'FAIL',output:redact(String(e))}}steps.push({name,status:r.status,ms:Math.max(0,clock()-started),output:redact(r.output??'')});return r}
 let tmp,tmpschema
 try{
 // Use the project provider substitution without modifying its canonical file;
 // the URL remains env("DATABASE_URL") and DIRECT_URL is not inherited.
 if(prepareSchema){tmpschema=await prepareSchema()}else{mkdirSync(path.join(ROOT,'artifacts'),{recursive:true});tmp=mkdtempSync(path.join(ROOT,'artifacts/real-env-schema-'));tmpschema=path.join(tmp,'schema.prisma');const raw=readFileSync(path.join(ROOT,'prisma/schema.prisma'),'utf8');writeFileSync(tmpschema,postgresSchema(raw))}
 await section('1. Окружение',async()=>{const n=await execute(1,process.execPath,['--version']),npm=await execute(1,'npm',['--version']),git=await execute(1,'git',['rev-parse','HEAD']);return {status:n.code||npm.code||git.code?'FAIL':'PASS',output:`Дата: ${new Date(clock()).toISOString()}\nNode: ${n.output.trim()}\nnpm: ${npm.output.trim()}\nHEAD: ${git.output.trim()}`}})
 await section('2. Установка',async()=>{if(skipInstall)return {status:'SKIP',output:'--skip-install'};const r=await execute(2,'npm',['ci','--ignore-scripts']);return {status:r.code?'FAIL':'PASS',output:r.code?tail40(r.output):'npm ci --ignore-scripts завершён'}})
 const cli=path.join(ROOT,'node_modules/prisma/build/index.js')
 const prisma=async(step,args,extra={},input)=>execute(step,process.execPath,[cli,...args],extra,step===3||step===4?path.dirname(tmpschema):ROOT,input)
 await section('3. Prisma generate',async()=>{const r=await prisma(3,['generate','--schema',tmpschema],{DATABASE_URL:url});return {status:r.code?'FAIL':'PASS',output:r.code?tail40(r.output):'PostgreSQL-клиент сгенерирован из временной копии схемы'}})
 await section('4. Prisma validate',async()=>{const r=await prisma(4,['validate','--schema',tmpschema],{DATABASE_URL:url});return {status:r.code?'FAIL':'PASS',output:r.code?tail40(r.output):'PostgreSQL-копия схемы валидна'}})
 await section('5. TypeScript',async()=>{const r=await execute(5,process.execPath,[path.join(ROOT,'node_modules/typescript/bin/tsc'),'--noEmit']);const parsed=parseTsc(r.output);return {status:r.code?'FAIL':'PASS',output:`Диагностик: ${parsed.count}; первые уникальные:\n${parsed.unique.join('\n')}${r.code?'\nПоследние строки:\n'+tail40(r.output):''}`}})
 await section('6. PostgreSQL схема',async()=>{
  const check=await prisma(6,['migrate','diff','--from-url',url,'--to-empty','--exit-code'],{DATABASE_URL:url})
  if(check.code!==0)return {status:'FAIL',output:check.code===2?'БД не пуста: SQL не выполнялся.':`Пустоту не удалось подтвердить: SQL не выполнялся.\n${tail40(check.output)}`}
  sqlSafe=true
  const trace=['6a: пустая БД подтверждена']
  const dbEnv={DATABASE_URL:url}
  const push=await prisma(6,['db','push','--skip-generate','--schema',tmpschema],dbEnv)
  if(push.code)return {status:'FAIL',output:`${trace.join('\n')}\n6b db push: ошибка\n${tail40(push.output)}`}
  trace.push('6b: db push выполнен')
  async function diff(label){
   const r=await prisma(6,['migrate','diff','--from-url',url,'--to-schema-datamodel',tmpschema,'--exit-code','--script'],dbEnv)
   if(r.code)return {status:'FAIL',output:`${trace.join('\n')}\n${label}: ${r.code===2?'найдены расхождения':'ошибка'}\n${tail40(r.output)}`}
   trace.push(`${label}: расхождений нет`);return null
  }
  let fail=await diff('6c');if(fail)return fail
  const buildStatus=[1,2].flatMap(pass=>SQL_FILES.map(file=>({pass,file,status:'НЕ ПРОВЕРЕНО'})))
  for(const item of buildStatus){
   const r=await prisma(6,['db','execute','--file',path.join(ROOT,item.file),'--url',url],dbEnv)
   item.status=r.code?'ОШИБКА':'OK'
   if(r.code)return {status:'FAIL',output:`${trace.join('\n')}\n${buildStatus.map(x=>`6d проход ${x.pass}: ${x.status} ${x.file}`).join('\n')}\nОшибка:\n${tail40(r.output)}`}
  }
  trace.push(...buildStatus.map(x=>`6d проход ${x.pass}: ${x.status} ${x.file}`))
  fail=await diff('6e');if(fail)return fail
  const dropSql=DRAFT_TABLES.map(name=>`DROP TABLE IF EXISTS "${name}" CASCADE;`).join('\n')+'\n'
  const dropped=await prisma(6,['db','execute','--stdin','--url',url],dbEnv,dropSql)
  if(dropped.code)return {status:'FAIL',output:`${trace.join('\n')}\n6f DROP: ошибка\n${tail40(dropped.output)}`}
  trace.push(`6f DROP: ${DRAFT_TABLES.join(', ')}`)
  const draft=await prisma(6,['db','execute','--file',path.join(ROOT,'docs/draft-new-tables.sql'),'--url',url],dbEnv)
  if(draft.code)return {status:'FAIL',output:`${trace.join('\n')}\n6f draft: ошибка\n${tail40(draft.output)}`}
  trace.push('6f: черновик применён')
  fail=await diff('6f');if(fail)return fail
  return {status:'PASS',output:trace.join('\n')}
 })
 const allFiles=files??readdirSync(path.join(ROOT,'tests')).filter(x=>x.endsWith('.test.mjs')).sort()
 await section('7. Node test',async()=>{
  nodeExecuted=true;const output=[];let passed=0,skipped=0
  for(const file of allFiles){if((!withSqlSuites||(!sqlSafe&&file.startsWith('route-')))&&NODE_EXCLUDED.includes(file)){skipped++;continue}
   const extra={NODE_OPTIONS:`--import=${path.join(ROOT,'tests/support/node-typescript-offline-111.mjs')}`,TZ:'UTC',NODE_NO_WARNINGS:'1'}
   if(withSqlSuites&&sqlSafe){if(file==='route-crew-postgres.test.mjs')extra.ROUTE_CREW_TEST_DATABASE_URL=url;if(file==='route-preparation-postgres.test.mjs')extra.ROUTE_PREPARE_TEST_DATABASE_URL=url}
   nodeObserved.push(file);const r=await execute(7,process.execPath,['--test',path.join(ROOT,'tests',file)],extra);if(r.code){nodeFailures.push(file);output.push(`${file}:\n${tail40(r.output)}`)}else passed++
  }
  return {status:nodeFailures.length?'FAIL':'PASS',output:`Файлы: pass=${passed}, fail=${nodeFailures.length}, skipped=${skipped}\n${output.join('\n')}`}
 })
 await section('8. Vitest',async()=>{
  vitestExecuted=true;const args=[path.join(ROOT,'node_modules/vitest/vitest.mjs'),'run'];if(!withSqlSuites)for(const p of VITEST_SQL_EXCLUDED)args.push('--exclude',p)
  const extra={}
  const r=await execute(8,process.execPath,args,extra)
  const isolation=await execute(8,process.execPath,[path.join(ROOT,'node_modules/vitest/vitest.mjs'),'run','--config','vitest.isolation.config.ts'],extra)
  const combined=`Основной набор:\n${r.output}\nИзоляция (отдельная конфигурация):\n${isolation.output}`
  for(const line of combined.split(/\r?\n/)){const match=line.match(/\bFAIL\s+(\S+\.(?:test|spec)\.[cm]?[jt]sx?)/);if(match){const name=path.basename(match[1]);if(!vitestFailures.includes(name))vitestFailures.push(name)}}
  for(const name of KNOWN_VITEST)if(r.code===0||r.output.includes(name))vitestObserved.push(name)
  if((r.code||isolation.code)&&!vitestFailures.length)vitestFailures.push('(Vitest завершился с ошибкой до обнаружения файла)')
  return {status:r.code||isolation.code?'FAIL':'PASS',output:r.code||isolation.code?`Основной набор:\n${tail40(r.output)}\nИзоляция:\n${tail40(isolation.output)}`:combined.split(/\r?\n/).slice(-8).join('\n')}
 })
 }finally{if(tmp)rmSync(tmp,{recursive:true,force:true})}
 const summaryStarted=clock()
 const comparison=nodeExecuted&&vitestExecuted?compareFailures(nodeFailures,vitestFailures,{node:nodeObserved,vitest:vitestObserved}):[]
 steps.push({name:'9. Итог',status:comparison.length?'PASS':'FAIL',ms:Math.max(0,clock()-summaryStarted),output:comparison.length?'Сравнение с известными ошибками включено в отчёт.':'Нет достаточных результатов для сравнения.'})
 const lines=['# Отчёт проверки тестовой среды','',`Дата: ${new Date(clock()).toISOString()}`,`База: ${maskUrl(url)}`,'','| Шаг | Статус | Время, мс |','|---|---|---:|',...steps.map(s=>`| ${s.name} | ${s.status} | ${s.ms} |`),'','## Известные и новые ошибки','',...comparison.map(x=>`- ${x.kind}: ${x.name} — ${x.status}`),'']
 for(const s of steps){if(!s.output)continue;lines.push(`## ${s.name}`,'```',s.output,'```','')}
 let report=redact(lines.join('\n'));const reportLines=report.split('\n');if(reportLines.length>200)report=reportLines.slice(0,198).join('\n')+'\n\nОтчёт сокращён до 200 строк; часть вывода не включена.\n'
 if(writeReport)await writeReport(reportPath,report);else{mkdirSync(path.dirname(reportPath),{recursive:true});writeFileSync(reportPath,report)}
 return {ok:steps.every(s=>s.status==='PASS'||s.status==='SKIP'),steps,nodeFailures,vitestFailures,comparison,report}
}
export async function main(args,env=process.env,io={log:console.log,error:console.error},deps={}){
 const flags=new Set(args.filter(x=>x.startsWith('--')&&!x.includes('='))),allowed=new Set(['--skip-install','--with-sql-suites','--dry-run','--i-know-this-is-a-throwaway-db'])
 if([...flags].some(x=>!allowed.has(x))||args.some(x=>!x.startsWith('--'))||args.some(x=>x.includes('=')&&!x.startsWith('--database-url='))){io.error('Неизвестный аргумент.');return 2}
 const urls=args.filter(x=>x.startsWith('--database-url='));if(urls.length!==1){io.error('Нужен ровно один --database-url.');return 2}
 const url=urls[0].slice('--database-url='.length),ack=flags.has('--i-know-this-is-a-throwaway-db'),guard=validateTarget(url,{nodeEnv:env.NODE_ENV??'',acknowledgeRemote:ack})
 if(!guard.ok){io.error(`Отказ защиты: ${guard.reason}.`);return 2}
 if(flags.has('--dry-run')){for(const line of DRY_RUN_PLAN)io.log(line);return 0}
 const r=await runVerification({url,acknowledgeRemote:ack,env,skipInstall:flags.has('--skip-install'),withSqlSuites:flags.has('--with-sql-suites'),...deps})
 io.log(`Отчёт: ${deps.reportPath??'artifacts/real-env-report.md'}; ${r.ok?'PASS':'есть ошибки или ограничения'}`);return r.ok?0:1
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main(process.argv.slice(2)).then(code=>{process.exitCode=code}).catch(()=>{console.error('Ошибка проверки; подробности не выведены во избежание утечки секретов.');process.exitCode=1})
