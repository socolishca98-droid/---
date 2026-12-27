// v16 partial diagnostic: ONLY a disposable local scratch_oldschema database.
// It intentionally reports FAIL until the complete baseline/flag/mutation HTTP
// matrix is implemented. Never use this script against an existing database.
import {randomBytes} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync,writeFileSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import pg from 'pg'
import {exerciseOldSchemaHttp,compareOldSchemaHttp,compareHttpBodies,volatileFields} from './real-env-oldschema-http.mjs'
import {ROOT,buildObjects,dropBuildSql,makeRedactor,postgresSchema,scrubEnv,spawnRunner,validateTarget} from './real-env-verify.mjs'

export function validateOldSchemaTarget(raw,env={}) {
 const guard=validateTarget(raw,{nodeEnv:env.NODE_ENV??'',vercelEnv:env.VERCEL_ENV??''})
 let parsed;try{parsed=new URL(raw)}catch{return false}
 return Boolean(guard.ok && ['127.0.0.1','localhost','[::1]'].includes(parsed.hostname) && ['/scratch_old_base','/scratch_old_branch'].includes(parsed.pathname) && !parsed.search && !parsed.hash && (!env.DATABASE_URL || env.DATABASE_URL===raw) && (!env.DIRECT_URL || env.DIRECT_URL===raw))
}
export async function isEmptyOldSchema(url) {
 if (!validateOldSchemaTarget(url,{NODE_ENV:process.env.NODE_ENV,VERCEL_ENV:process.env.VERCEL_ENV})) throw Error('scratch_oldschema_local_only')
 const client=new pg.Client({connectionString:url})
 try {
  await client.connect()
  const {rows}=await client.query(`SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema' AND c.relkind IN ('r','p','v','m','S','i') UNION ALL SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema' UNION ALL SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema' AND t.typtype IN ('e','d','r','m') AND t.typrelid=0 LIMIT 1`)
  return rows.length===0
 } finally {await client.end().catch(()=>{})}
}
export async function runOldSchema({url,baselineUrl,env=process.env,runner=spawnRunner,probe=isEmptyOldSchema,reportPath=path.join(ROOT,'artifacts/real-env-report.md')}={}) {
 if(!validateOldSchemaTarget(url,env)||!validateOldSchemaTarget(baselineUrl,{NODE_ENV:env.NODE_ENV,VERCEL_ENV:env.VERCEL_ENV}) || new URL(url).pathname!=='/scratch_old_branch' || new URL(baselineUrl).pathname!=='/scratch_old_base')return {ok:false,error:'scratch_oldschema_local_only'}
 const b=new URL(baselineUrl),a=new URL(url);if(a.protocol!==b.protocol||a.host!==b.host||a.username!==b.username||a.password!==b.password)return {ok:false,error:'scratch_oldschema_local_only'}
 const redactBranch=makeRedactor(url,env),redactBase=makeRedactor(baselineUrl,env),redact=x=>redactBase(redactBranch(x)),safe=scrubEnv(env)
 for(const key of Object.keys(safe))if(/^(ROUTE_|NEXT_PUBLIC_ROUTE_|VERCEL)/.test(key))delete safe[key]
 delete safe.OLD_BASE_DATABASE_URL
 const db={DATABASE_URL:url,DIRECT_URL:url},guard=path.join(ROOT,'tests/support/offline-network-guard.cjs')
 const run=async(step,cmd,args,{input,extra={},cwd=ROOT}={})=>{
  const result=await runner({step,command:cmd,args,input,cwd,env:{...safe,...db,...extra},timeoutMs:900000})
  return {code:result.code,output:redact(result.output??'')}
 }
 const logs=[];let tmp;const evidence={separateDatabases:false,contentCompared:false,flagPathsOld:false,flagPathsNew:false,observationFallback:false}
 try {
  if(!(await probe(url))||!(await probe(baselineUrl)))throw Error('Каталог не пуст; db push, DROP и сборка запрещены')
  logs.push('Каталоги scratch_old_branch и scratch_old_base пусты: PASS')
  const old=await run('11-baseline-schema','git',['show','2f8e6eea7fd5bb7b8c78c460b6b8a20d61df502c:prisma/schema.prisma'])
  if(old.code)throw Error('Схема baseline недоступна в checkout')
  tmp=mkdtempSync(path.join(tmpdir(),'old-schema-v16-'));const schema=path.join(tmp,'schema.prisma')
  writeFileSync(schema,postgresSchema(old.output))
  const cli=path.join(ROOT,'node_modules/prisma/build/index.js')
  const objects=buildObjects();if(!objects.tables.length)throw Error('Список build-SQL объектов пуст; DROP запрещён')
  for(const target of [url,baselineUrl]) {
   const targetEnv={DATABASE_URL:target,DIRECT_URL:target}
   const push=await run('11-push',process.execPath,[cli,'db','push','--skip-generate','--schema',schema],{extra:targetEnv})
   if(push.code)throw Error('db push старой схемы: FAIL\n'+push.output.split('\n').slice(-25).join('\n'))
   const drop=await run('11-drop',process.execPath,[cli,'db','execute','--stdin','--url',target],{input:dropBuildSql(objects),extra:targetEnv})
   if(drop.code)throw Error('R4 DROP: FAIL\n'+drop.output.split('\n').slice(-25).join('\n'))
  }
  logs.push('Обе базы: db push схемы 2f8e6ee и R4 DROP объектов пяти build-SQL: PASS')
  const build=await run('11-build','npm',['run','build'],{extra:{NODE_ENV:undefined,VERCEL_ENV:'production',NODE_OPTIONS:`--require=${guard} --require=${path.join(ROOT,'tests/support/production-build-trace.cjs')}`}})
  const entries=[...new Set([...build.output.matchAll(/\[10b\] deploy-entry (deploy-[a-z-]+\.mjs)/g)].map(m=>m[1]))]
  const required=['deploy-payment-ledger.mjs','deploy-vehicle-expenses.mjs','deploy-route-crew-uniqueness.mjs','deploy-assistant-draft.mjs']
  const buildOk=build.code===0&&required.every(x=>entries.includes(x))&&!/migration skipped|protection skipped/i.test(build.output)
  logs.push(`Production build ветки на старой схеме: ${buildOk?'PASS':'FAIL'}; deploy: ${entries.join(', ')||'нет'}`)
  if(!buildOk)throw Error(build.output.split('\n').slice(-35).join('\n'))
  // Disposable credentials are never printed. Two tenants use the same old
  // schema so neither scenario can mutate the other tenant's fixture.
  const secret=randomBytes(32).toString('hex'),password=randomBytes(24).toString('hex')
  const seed=async (prefix,target=url)=>run('11-seed-'+prefix,process.execPath,['--import',path.join(ROOT,'tests/support/node-typescript-offline-111.mjs'),path.join(ROOT,'scripts/real-env-oldschema-seed.mjs')],{extra:{DATABASE_URL:target,DIRECT_URL:target,V16_TEST_PASSWORD:password,V16_FIXTURE_PREFIX:prefix,NODE_OPTIONS:`--require=${guard}`}})
  const firstSeed=await seed('v16')
  if(firstSeed.code)throw Error('Тестовые данные ветки: FAIL (seed не завершился)')
  logs.push('Тестовые данные ветки созданы только в scratch_old_branch: PASS')
  const appEnv={...safe,...db,NODE_ENV:'production',AUTH_SECRET:secret,NODE_OPTIONS:`--require=${guard}`}
  const branch=await exerciseOldSchemaHttp({root:ROOT,env:appEnv,prefix:'v16',password})
  const format=r=>`${r.method} ${r.path}: HTTP ${r.status||'нет'}${r.outcome?'; '+r.outcome:''}${r.error?'; ошибка: '+r.error:''}`
  logs.push('HTTP ветки:\n'+branch.map(format).join('\n'))

  // Archive, never checkout/switch a branch. The baseline uses exactly the
  // same lockfile and a temporary local copy of installed dependencies.
  const baseline=path.join(tmp,'baseline'),archive=path.join(tmp,'baseline.tar')
  const archived=await run('11-baseline-archive','git',['archive','--format=tar','-o',archive,'2f8e6eea7fd5bb7b8c78c460b6b8a20d61df502c'])
  if(archived.code)throw Error('Baseline исходники недоступны')
  mkdirSync(baseline);const extracted=await run('11-baseline-extract','tar',['-xf',archive,'-C',baseline]);if(extracted.code)throw Error('Baseline архив не распакован')
  if(readFileSync(path.join(ROOT,'package-lock.json'),'utf8')!==readFileSync(path.join(baseline,'package-lock.json'),'utf8'))throw Error('Baseline lockfile отличается; совместное использование зависимостей запрещено')
  const copied=await run('11-baseline-dependencies','cp',['-a',path.join(ROOT,'node_modules'),baseline]);if(copied.code)throw Error('Не удалось скопировать зависимости baseline')
  const baselineSeed=await seed('v16',baselineUrl);if(baselineSeed.code)throw Error('Тестовые данные baseline: FAIL (seed не завершился)')
  const oldBuild=await run('11-baseline-build','npm',['run','build'],{cwd:baseline,extra:{DATABASE_URL:baselineUrl,DIRECT_URL:baselineUrl,NODE_ENV:undefined,VERCEL_ENV:'production',NODE_OPTIONS:`--require=${guard} --require=${path.join(ROOT,'tests/support/production-build-trace.cjs')}`}})
  const oldEntries=[...new Set([...oldBuild.output.matchAll(/\[10b\] deploy-entry (deploy-[a-z-]+\.mjs)/g)].map(m=>m[1]))]
  if(oldBuild.code||!required.every(x=>oldEntries.includes(x))||/migration skipped|protection skipped/i.test(oldBuild.output))throw Error('Production build baseline: FAIL\n'+oldBuild.output.split('\n').slice(-25).join('\n'))
  logs.push('Production build baseline на отдельной старой БД: PASS')
  const oldHttp=await exerciseOldSchemaHttp({root:baseline,env:{...appEnv,DATABASE_URL:baselineUrl,DIRECT_URL:baselineUrl},prefix:'v16',password})
  logs.push('HTTP baseline:\n'+oldHttp.map(format).join('\n'))
  evidence.separateDatabases=true
  const reportRedact=x=>redact(String(x)).split(secret).join('[REDACTED]').split(password).join('[REDACTED]')
  const bodies=compareHttpBodies(branch,oldHttp,{redact:reportRedact})
  logs.push('Нормализуемые JSON-поля: '+volatileFields.join(', ')+'; имена ключей сохраняются; id сопоставляются по первому появлению с проверкой ссылок; порядок массивов сохраняется. HTML: text без head/script/style/комментариев и нормализованные пробелы; сравнивается число src/href на /_next/static/, а не хеши, buildId, nonce, dpl и RSC/Flight.')
  logs.push('Сопоставление тел: '+JSON.stringify(bodies))
  evidence.contentCompared=bodies.compared>=25&&!bodies.missing.length&&!bodies.different.length
  const comparison=compareOldSchemaHttp(branch,oldHttp)
  logs.push('Сопоставление HTTP статусов и ok/success: '+JSON.stringify(comparison)+'; пропуски не являются PASS')
  // Re-generate the branch client before the subsequent feature probes.
  const restore=await run('11-restore-client',process.execPath,[path.join(ROOT,'scripts/prisma-schema.mjs'),'generate'],{extra:{NODE_OPTIONS:`--require=${guard}`}})
  if(restore.code)throw Error('Не удалось восстановить Prisma Client ветки')
  const flagsSeed=await seed('v16flags');if(flagsSeed.code)throw Error('Тестовые данные флагов: FAIL (seed не завершился)')
  const safeFlags={ROUTE_PRELIMINARY_MODE:'1',ROUTE_COMMERCIAL_MODE:'1',ROUTE_RATE_ESTIMATE:'1',ROUTE_LABOUR_ADVISORY:'1',ROUTE_LABOUR_ENFORCE:'1',ROUTE_LEG_RECALC:'1',ROUTE_LOGIST_ACTIONS:'1',ROUTE_MANUAL_IMPORT:'1'}
  const flagRun=await exerciseOldSchemaHttp({root:ROOT,env:{...appEnv,...safeFlags},prefix:'v16flags',password})
  logs.push('HTTP с перечисленными флагами без новых таблиц (не является подтверждением безопасности): '+Object.keys(safeFlags).join(', ')+'\n'+flagRun.map(format).join('\n'))
  const manual=await exerciseOldSchemaHttp({root:ROOT,env:{...appEnv,ROUTE_MANUAL_ORDER_CONTACTS:'1'},prefix:'v16flags',password,full:false,checks:[
    {method:'GET',path:'/api/orders/v16flags-order/manual-contact'},
    {method:'POST',path:'/api/logist/routing/plan',body:{source:'orders',selectedIds:['v16flags-order'],contactableOnly:true,vehicleId:'v16flags-vehicle'}}]})
  logs.push('HTTP с ROUTE_MANUAL_ORDER_CONTACTS=1:\n'+manual.map(format).join('\n'))
  const stored=await exerciseOldSchemaHttp({root:ROOT,env:{...appEnv,ROUTE_MANUAL_IMPORT:'1',ROUTE_MANUAL_IMPORT_STORE:'1'},prefix:'v16flags',password,full:false,checks:[{method:'GET',path:'/api/logist/routing/manual-import'}]})
  logs.push('HTTP с ROUTE_MANUAL_IMPORT=1, ROUTE_MANUAL_IMPORT_STORE=1:\n'+stored.map(format).join('\n'))
  const discovery=await exerciseOldSchemaHttp({root:ROOT,env:{...appEnv,ROUTE_ORG_CACHE_DISCOVERY:'1',ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY:'1',ROUTE_PRELIMINARY_MODE:'1',ATI_BOARDS_OBSERVATIONS:'1'},prefix:'v16flags',password,full:false,checks:[{method:'POST',path:'/api/logist/routing/plan',body:{source:'ati',selectedIds:['v16flags-cache'],candidateScope:'ORG_CACHE_DISCOVERY',preliminaryMode:true}}]})
  logs.push('HTTP discovery/observations в production NODE_ENV:\n'+discovery.map(format).join('\n'))
  const probeSeed=await seed('v16probe');if(probeSeed.code)throw Error('Тестовые данные отдельных флагов: FAIL (seed не завершился)')
  for(const flag of ['ROUTE_PRELIMINARY_MODE','ROUTE_COMMERCIAL_MODE','ROUTE_RATE_ESTIMATE','ROUTE_LABOUR_ADVISORY','ROUTE_LABOUR_ENFORCE','ROUTE_LEG_RECALC','ROUTE_LOGIST_ACTIONS','ROUTE_MANUAL_IMPORT','ROUTE_MANUAL_IMPORT_STORE','ROUTE_MANUAL_ORDER_CONTACTS','ROUTE_ORG_CACHE_DISCOVERY','ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY','ATI_BOARDS_OBSERVATIONS']) {
   const probe=await exerciseOldSchemaHttp({root:ROOT,env:{...appEnv,[flag]:'1'},prefix:'v16probe',password,full:false,checks:[{method:'POST',path:'/api/logist/routing/plan',body:{source:'orders',selectedIds:['v16probe-order'],vehicleId:'v16probe-vehicle',...(flag==='ROUTE_MANUAL_ORDER_CONTACTS'?{contactableOnly:true}:{})}}]})
   logs.push('HTTP только '+flag+'=1:\n'+probe.map(format).join('\n'))
  }
  for(const flag of ['NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE','NEXT_PUBLIC_ROUTE_COMMERCIAL_MODE','NEXT_PUBLIC_ROUTE_ORG_CACHE_DISCOVERY']) {
   const publicBuild=await run('11-public-build-'+flag,'npm',['run','build'],{extra:{NODE_ENV:undefined,VERCEL_ENV:'production',[flag]:'1',NODE_OPTIONS:`--require=${guard} --require=${path.join(ROOT,'tests/support/production-build-trace.cjs')}`}})
   const observed=[...new Set([...publicBuild.output.matchAll(/\[10b\] deploy-entry (deploy-[a-z-]+\.mjs)/g)].map(m=>m[1]))]
   if(publicBuild.code||!required.every(name=>observed.includes(name))||/migration skipped|protection skipped/i.test(publicBuild.output)) {logs.push('Build '+flag+': FAIL\n'+publicBuild.output.split('\n').slice(-20).join('\n'));continue}
   const publicHttp=await exerciseOldSchemaHttp({root:ROOT,env:{...appEnv,[flag]:'1'},prefix:'v16probe',password,full:false,checks:[{method:'GET',path:'/lm/routes/assistant'}]})
   logs.push('Build/HTTP '+flag+'=1 (браузер и гидратация не проверены):\n'+publicHttp.map(format).join('\n'))
  }
  logs.push('НЕ ВЫПОЛНЕНО: матрица реальных путей каждого флага на старой и новой схеме, неблокирующая запись observations и браузерное поведение. Неподтверждённые условия не считаются PASS.')
 } catch(error) {logs.push('Остановка шага 11: '+redact(error instanceof Error?error.message:String(error)))}
 finally {if(tmp)rmSync(tmp,{recursive:true,force:true})}
 const verdict=oldSchemaVerdict(evidence);logs.push('Условия шага 11: '+JSON.stringify(verdict))
 const prior=readFileSync(reportPath,'utf8')
 if(!/\| 9\. Итог \|[^\n]*\n/.test(prior))throw Error('missing report table')
 const report=redact(prior.replace(/(\| 9\. Итог \|[^\n]*\n)/,`$1| 11. Старая схема и HTTP | ${verdict.ok?'PASS':'FAIL'} | 0 |\n`)+'\n## 11. Старая схема и HTTP — неполная проверка\n```\n'+logs.join('\n')+'\n```\n')
 writeFileSync(reportPath,report)
 return {ok:verdict.ok,report}
}
export function oldSchemaVerdict(evidence={}) {
 const names=['separateDatabases','contentCompared','flagPathsOld','flagPathsNew','observationFallback']
 const failed=names.filter(name=>evidence[name]!==true)
 return {ok:failed.length===0,failed}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
 runOldSchema({url:process.env.DATABASE_URL??'',baselineUrl:process.env.OLD_BASE_DATABASE_URL??''}).then(r=>{if(r.error){console.error('Отказ защиты шага 11:',r.error);process.exitCode=2}}).catch(()=>{console.error('Шаг 11 не завершён');process.exitCode=1})
}
