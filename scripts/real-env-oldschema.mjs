// v16 partial diagnostic: ONLY a disposable local scratch_oldschema database.
// It intentionally reports FAIL until the complete baseline/flag/mutation HTTP
// matrix is implemented. Never use this script against an existing database.
import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import pg from 'pg'
import {ROOT,buildObjects,dropBuildSql,makeRedactor,postgresSchema,scrubEnv,spawnRunner,validateTarget} from './real-env-verify.mjs'

export function validateOldSchemaTarget(raw,env={}) {
 const guard=validateTarget(raw,{nodeEnv:env.NODE_ENV??'',vercelEnv:env.VERCEL_ENV??''})
 let parsed;try{parsed=new URL(raw)}catch{return false}
 return Boolean(guard.ok && ['127.0.0.1','localhost','[::1]'].includes(parsed.hostname) && parsed.pathname==='/scratch_oldschema' && !parsed.search && !parsed.hash && (!env.DATABASE_URL || env.DATABASE_URL===raw) && (!env.DIRECT_URL || env.DIRECT_URL===raw))
}
export async function isEmptyOldSchema(url) {
 if (!validateOldSchemaTarget(url,process.env)) throw Error('scratch_oldschema_local_only')
 const client=new pg.Client({connectionString:url})
 try {
  await client.connect()
  const {rows}=await client.query(`SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema' AND c.relkind IN ('r','p','v','m','S','i') UNION ALL SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema' UNION ALL SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema' AND t.typtype IN ('e','d','r','m') AND t.typrelid=0 LIMIT 1`)
  return rows.length===0
 } finally {await client.end().catch(()=>{})}
}
export async function runOldSchema({url,env=process.env,runner=spawnRunner,probe=isEmptyOldSchema,reportPath=path.join(ROOT,'artifacts/real-env-report.md')}={}) {
 if(!validateOldSchemaTarget(url,env))return {ok:false,error:'scratch_oldschema_local_only'}
 const redact=makeRedactor(url,env),safe=scrubEnv(env)
 for(const key of Object.keys(safe))if(/^(ROUTE_|NEXT_PUBLIC_ROUTE_|VERCEL)/.test(key))delete safe[key]
 const db={DATABASE_URL:url,DIRECT_URL:url},guard=path.join(ROOT,'tests/support/offline-network-guard.cjs')
 const run=async(step,cmd,args,{input,extra={}}={})=>{
  const result=await runner({step,command:cmd,args,input,cwd:ROOT,env:{...safe,...db,...extra},timeoutMs:900000})
  return {code:result.code,output:redact(result.output??'')}
 }
 const logs=[];let tmp
 try {
  if(!(await probe(url)))throw Error('Каталог не пуст; db push, DROP и сборка запрещены')
  logs.push('Каталог scratch_oldschema пуст: PASS')
  const old=await run('11-baseline-schema','git',['show','2f8e6eea7fd5bb7b8c78c460b6b8a20d61df502c:prisma/schema.prisma'])
  if(old.code)throw Error('Схема baseline недоступна в checkout')
  tmp=mkdtempSync(path.join(tmpdir(),'old-schema-v16-'));const schema=path.join(tmp,'schema.prisma')
  writeFileSync(schema,postgresSchema(old.output))
  const cli=path.join(ROOT,'node_modules/prisma/build/index.js')
  const push=await run('11-push',process.execPath,[cli,'db','push','--skip-generate','--schema',schema])
  if(push.code)throw Error('db push старой схемы: FAIL\n'+push.output.split('\n').slice(-25).join('\n'))
  logs.push('db push схемы 2f8e6ee: PASS')
  const objects=buildObjects();if(!objects.tables.length)throw Error('Список build-SQL объектов пуст; DROP запрещён')
  const drop=await run('11-drop',process.execPath,[cli,'db','execute','--stdin','--url',url],{input:dropBuildSql(objects)})
  if(drop.code)throw Error('R4 DROP: FAIL\n'+drop.output.split('\n').slice(-25).join('\n'))
  logs.push('R4 DROP объектов пяти build-SQL: PASS')
  const build=await run('11-build','npm',['run','build'],{extra:{NODE_ENV:undefined,VERCEL_ENV:'production',NODE_OPTIONS:`--require=${guard} --require=${path.join(ROOT,'tests/support/production-build-trace.cjs')}`}})
  const entries=[...new Set([...build.output.matchAll(/\[10b\] deploy-entry (deploy-[a-z-]+\.mjs)/g)].map(m=>m[1]))]
  const required=['deploy-payment-ledger.mjs','deploy-vehicle-expenses.mjs','deploy-route-crew-uniqueness.mjs','deploy-assistant-draft.mjs']
  const buildOk=build.code===0&&required.every(x=>entries.includes(x))&&!/migration skipped|protection skipped/i.test(build.output)
  logs.push(`Production build ветки на старой схеме: ${buildOk?'PASS':'FAIL'}; deploy: ${entries.join(', ')||'нет'}`)
  if(!buildOk)throw Error(build.output.split('\n').slice(-35).join('\n'))
  // Both disposable values remain in this process/child environment only.
  const secret=randomBytes(32).toString('hex'),password=randomBytes(24).toString('hex')
  const seeded=await run('11-seed',process.execPath,['--import',path.join(ROOT,'tests/support/node-typescript-offline-111.mjs'),path.join(ROOT,'scripts/real-env-oldschema-seed.mjs')],{extra:{V16_TEST_PASSWORD:password,NODE_OPTIONS:`--require=${guard}`}})
  if(seeded.code)throw Error('Тестовые данные: FAIL (seed не завершился)')
  logs.push('Тестовые данные созданы только в scratch_oldschema: PASS')
  const server=spawn(process.execPath,[path.join(ROOT,'node_modules/next/dist/bin/next'),'start','-H','127.0.0.1','-p','31487'],{cwd:ROOT,env:{...safe,...db,NODE_ENV:'production',AUTH_SECRET:secret,NODE_OPTIONS:`--require=${guard}`},stdio:'ignore'})
  try {
   let response
   for(let i=0;i<45;i++) {if(server.exitCode!==null)break;try{response=await fetch('http://127.0.0.1:31487/login',{redirect:'manual',signal:AbortSignal.timeout(1000)});break}catch{await new Promise(r=>setTimeout(r,1000))}}
   if(!response)throw Error('next start /login: FAIL (не удалось запустить)')
   logs.push(`GET /login: HTTP ${response.status}`)
   let csrf='',cookies=new Map()
   const request=async(method,pathname,body)=>{
    const headers={};if(cookies.size)headers.cookie=[...cookies].map(([k,v])=>`${k}=${v}`).join('; ')
    if(body!==undefined){headers['content-type']='application/json';headers['x-csrf-token']=csrf}
    try {
     const res=await fetch('http://127.0.0.1:31487'+pathname,{method,headers,redirect:'manual',...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(30000)})
     for(const value of res.headers.getSetCookie()){const pair=value.split(';')[0],eq=pair.indexOf('=');if(eq>0)cookies.set(pair.slice(0,eq),pair.slice(eq+1))}
     const content=res.headers.get('content-type')??'';let data={};if(content.includes('application/json'))data=await res.json()
     const error=typeof data.error==='string'?data.error:typeof data.message==='string'&&res.status>=400?data.message:''
     logs.push(`${method} ${pathname}: HTTP ${res.status}${error?'; ошибка: '+error:''}`)
     return {status:res.status,data}
    }catch{logs.push(`${method} ${pathname}: HTTP недоступен`);return {status:0,data:{}}}
   }
   const token=await request('GET','/api/auth/csrf');csrf=token.data.csrfToken??''
   const login=await request('POST','/api/auth/login',{email:'v16@example.invalid',password})
   if(login.status===200&&login.data.success===true){
    for(const p of ['/api/vehicles','/api/drivers','/api/clients','/api/orders','/api/routes','/api/payments','/api/reports'])await request('GET',p)
    for(const p of ['/lm','/lm/fleet','/lm/drivers','/lm/clients','/lm/orders','/lm/routes','/lm/routes/assistant','/lm/payments','/lm/reports'])await request('GET',p)
    await request('POST','/api/logist/routing/plan',{source:'ati',selectedIds:['v16-cache'],vehicleId:'v16-vehicle',start:{city:'Ярославль',point:{lat:57.626,lng:39.884}},startRadiusKm:100,detourKm:150})
    const prep=await request('POST','/api/routes/prepare',{items:[{source:'cache',id:'v16-cache',agreedPrice:75000,expectedCargo:{routeFrom:'Ярославль',routeTo:'Нижний Новгород',weight:4000,volume:15,truckType:'тент',loadingDate:null}}]})
    const orderId=prep.data.orders?.[0]?.id
    if(orderId){
     const ops=[{kind:'load',orderId},{kind:'unload',orderId}],planRequest={orderIds:[orderId],vehicleId:'v16-vehicle',driverId:'v16-driver',operations:ops,returnToBase:true,maxHours:180,start:{label:'Ярославль',point:{lat:57.626,lng:39.884}}}
     const estimate=await request('POST','/api/routes/estimate',planRequest)
     if(estimate.data.success&&estimate.data.plan){
      const e=estimate.data.plan.economics,expectedQuote={revenue:Math.round(e.revenue),knownCostRub:Math.round(e.knownCostRub),netCommittedRub:Math.round(e.netCommittedRub),totalKm:Math.round(e.totalKm),status:e.status}
      const expectedPoints=ops.map(op=>({...op,point:op.kind==='load'?estimate.data.orderPlaces[op.orderId].fromPoint:estimate.data.orderPlaces[op.orderId].toPoint}))
      await request('POST','/api/routes',{orderIds:[orderId],vehicleId:'v16-vehicle',driverId:'v16-driver',manualRoute:{operations:ops,expectedPoints,expectedQuote,expectedWarnings:estimate.data.plan.warnings,returnToBase:true,maxHours:180,start:planRequest.start}})
     }else logs.push('POST /api/routes: не выполнен: предварительный расчёт не прошёл')
    }else logs.push('POST /api/routes/estimate и POST /api/routes: не выполнены: подготовка не прошла')
   } else logs.push('Защищённые HTTP-сценарии не выполнены: вход не прошёл.')
  } finally {server.kill('SIGTERM')}
  logs.push('НЕ ВЫПОЛНЕНО: HTTP приложения baseline, включённые флаги и полный пересчёт созданного рейса. Шаг 11 остаётся FAIL.')
 } catch(error) {logs.push('Остановка шага 11: '+redact(error instanceof Error?error.message:String(error)))}
 finally {if(tmp)rmSync(tmp,{recursive:true,force:true})}
 const prior=readFileSync(reportPath,'utf8')
 if(!/\| 9\. Итог \|[^\n]*\n/.test(prior))throw Error('missing report table')
 const report=redact(prior.replace(/(\| 9\. Итог \|[^\n]*\n)/,'$1| 11. Старая схема и HTTP | FAIL | 0 |\n')+'\n## 11. Старая схема и HTTP — неполная проверка\n```\n'+logs.join('\n')+'\n```\n')
 writeFileSync(reportPath,report)
 return {ok:false,report}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
 runOldSchema({url:process.env.DATABASE_URL??''}).then(r=>{if(r.error){console.error('Отказ защиты шага 11:',r.error);process.exitCode=2}}).catch(()=>{console.error('Шаг 11 не завершён');process.exitCode=1})
}
