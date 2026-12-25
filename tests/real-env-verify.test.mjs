import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {validateTarget,maskUrl,scrubEnv,main,DRY_RUN_PLAN,SQL_FILES,NODE_EXCLUDED,VITEST_SQL_EXCLUDED,parseTsc,runVerification,compareFailures,postgresSchema,DRAFT_TABLES} from '../scripts/real-env-verify.mjs'
const local='postgresql://user:pa%40ss@localhost:5432/test_db'
const env={PATH:'/usr/bin',NODE_ENV:'test',ATI_TOKEN:'secretATI',OSRM_URL:'privateOSRM',PAYMENT_TOKEN:'paymentsecret',DATABASE_URL:'foreignurl'}
const files=['ok.test.mjs','payment-ledger.test.mjs','db-backup.test.mjs','route-crew-postgres.test.mjs','route-preparation-postgres.test.mjs']
function harness(options={}){
 const calls=[],reports=[],runner=async input=>{calls.push(input);if(options.run)return options.run(input);return {code:0,output:'ok'}}
 return {calls,reports,opts:{url:local,env,runner,files,prepareSchema:async()=>'/tmp/fake/schema.prisma',reportPath:'fake-report',writeReport:async(p,s)=>reports.push({p,s}),...options.opts}}
}

test('SQL list matches ordered scripts actually called by the build script',()=>{
 const pkg=JSON.parse(readFileSync('package.json','utf8'));const build=pkg.scripts.build
 const scripts=[...build.matchAll(/node (scripts\/deploy-[a-z-]+\.mjs)/g)].map(x=>x[1])
 const found=scripts.flatMap(file=>[...readFileSync(file,'utf8').matchAll(/prisma\/deploy-migrations\/[\w.-]+\.sql/g)].map(x=>x[0]))
 assert.deepEqual(found,SQL_FILES)
})
test('guards reject invalid provider, nonlocal unsafe targets, production and nonempty DB',()=>{
 for(const x of ['','file:dev.db','mysql://localhost/test','postgresql:///test'])assert.equal(validateTarget(x).ok,false)
 for(const h of ['localhost','127.0.0.1','[::1]','host.docker.internal'])assert.equal(validateTarget(`postgresql://u:p@${h}/db`).ok,true)
 assert.equal(validateTarget('postgresql://remote/test').ok,false);assert.equal(validateTarget('postgresql://remote/prod',{acknowledgeRemote:true}).ok,false)
 assert.equal(validateTarget('postgresql://remote/scratch',{acknowledgeRemote:true}).ok,true)
 assert.equal(validateTarget(local,{nodeEnv:'production'}).reason,'production_environment');assert.equal(validateTarget(local,{userTables:1}).reason,'database_not_empty');assert.equal(validateTarget(local,{userTables:0}).ok,true)
})
test('mask and scrub reject secret-bearing variables',()=>{
 assert.doesNotMatch(maskUrl(local+'?token=secret#secret'),/pa%40ss|secret|user/)
 const safe=scrubEnv(env);assert.equal(safe.PATH,'/usr/bin');assert.equal(safe.OSRM_PUBLIC,'off');assert.equal(safe.ATI_BOARDS_OBSERVATIONS,'0')
 for(const k of ['ATI_TOKEN','OSRM_URL','PAYMENT_TOKEN','DATABASE_URL'])assert.equal(safe[k],undefined)
})
test('dry-run is full ordered SQL plan; no runner or writer invoked',async()=>{
 const lines=[],errors=[],h=harness();const code=await main([`--database-url=${local}`,'--dry-run'],env,{log:x=>lines.push(x),error:x=>errors.push(x)},h.opts)
 assert.equal(code,0);assert.deepEqual(lines,DRY_RUN_PLAN);assert.deepEqual(h.calls,[]);assert.deepEqual(h.reports,[]);assert.deepEqual(errors,[])
 assert.deepEqual(lines.filter(x=>x.includes('prisma/deploy-migrations/')).map(x=>x.replace(/^\s*\d+\. /,'')),SQL_FILES)
})
test('guard runs before preparation, runner and report',async()=>{
 const h=harness({opts:{env:{...env,NODE_ENV:'production'},prepareSchema:()=>{throw Error('must not run')}}});const r=await runVerification(h.opts)
 assert.equal(r.error,'production_environment');assert.deepEqual(h.calls,[]);assert.deepEqual(h.reports,[])
})
test('steps continue after failure, sanitization applies to every invocation, report redacts credentials',async()=>{
 const h=harness({run:async x=>x.step===3?{code:1,output:`failure ${local} pa@ss secretATI`}:x.step===5?{code:2,output:'a.ts(1,1): error TS1234: bad\na.ts(1,1): error TS1234: bad'}:{code:0,output:'ok'}})
 const r=await runVerification(h.opts);assert.equal(r.steps.length,9);assert.equal(r.steps.find(x=>x.name.startsWith('3.')).status,'FAIL');assert.ok(h.calls.some(x=>x.step===8));assert.ok(h.calls.map(x=>x.step).every((n,i,a)=>i===0||n>=a[i-1]))
 for(const call of h.calls){for(const key of ['ATI_TOKEN','OSRM_URL','PAYMENT_TOKEN'])assert.equal(call.env[key],undefined);assert.equal(call.env.OSRM_PUBLIC,'off');if([1,2,5].includes(call.step))assert.equal(call.env.DATABASE_URL,undefined);if([3,4,6].includes(call.step))assert.equal(call.env.DATABASE_URL,local)}
 assert.equal(h.reports.length,1);assert.doesNotMatch(h.reports[0].s,/pa%40ss|pa@ss|secretATI|foreignurl/);assert.match(r.steps.find(x=>x.name.startsWith('5.')).output,/Диагностик: 2/)
})
test('nonempty DB refuses SQL; fake empty DB calls SQL files in exact order then diff',async()=>{
 const blocked=harness({run:async x=>x.step===6?{code:2,output:'nonempty'}:{code:0,output:'ok'},opts:{withSqlSuites:true}})
 const first=await runVerification(blocked.opts);assert.equal(first.steps.find(x=>x.name.startsWith('6.')).status,'FAIL')
 assert.equal(blocked.calls.filter(x=>x.step===6).length,1);assert.ok(blocked.calls.filter(x=>x.step===7).every(x=>x.env.ROUTE_CREW_TEST_DATABASE_URL===undefined))
 const empty=harness({opts:{withSqlSuites:true}});await runVerification(empty.opts)
 const executions=empty.calls.filter(x=>x.step===6&&x.args.includes('execute')&&x.args.includes('--file'))
 assert.deepEqual(executions.map(x=>x.args[x.args.indexOf('--file')+1].replace(/^.*?prisma\//,'prisma/').replace(/^.*?docs\//,'docs/')),[...SQL_FILES,...SQL_FILES,'docs/draft-new-tables.sql'])
 const step6=empty.calls.filter(x=>x.step===6)
 assert.ok(step6[0].args.includes('--to-empty'));assert.ok(step6[1].args.includes('push'));assert.ok(step6[1].args.includes('--skip-generate'));assert.ok(!step6[1].args.includes('--accept-data-loss'))
 assert.equal(step6.filter(x=>x.args.includes('--to-schema-datamodel')).length,3);assert.ok(step6.at(-1).args.includes('--to-schema-datamodel'))
 const drop=step6.find(x=>x.args.includes('--stdin'));for(const table of DRAFT_TABLES)assert.ok(drop.input.includes(`DROP TABLE IF EXISTS "${table}" CASCADE;`))
 assert.ok(empty.calls.find(x=>x.step===3).args.includes('/tmp/fake/schema.prisma'));assert.ok(empty.calls.find(x=>x.step===4).args.includes('/tmp/fake/schema.prisma'))
 assert.equal(empty.calls.find(x=>x.args.some(a=>a.endsWith('route-crew-postgres.test.mjs'))).env.ROUTE_CREW_TEST_DATABASE_URL,local)
 assert.equal(empty.calls.find(x=>x.args.some(a=>a.endsWith('route-preparation-postgres.test.mjs'))).env.ROUTE_PREPARE_TEST_DATABASE_URL,local)
})
test('first failing SQL aborts the rest but later test steps still run',async()=>{
 const h=harness({run:async x=>x.step===6&&x.args.includes('execute')?{code:1,output:'missing Order'}:{code:0,output:'ok'}})
 const result=await runVerification(h.opts);assert.equal(result.steps.find(x=>x.name.startsWith('6.')).status,'FAIL')
 assert.equal(h.calls.filter(x=>x.step===6&&x.args.includes('execute')).length,1);assert.match(result.steps.find(x=>x.name.startsWith('6.')).output,/НЕ ПРОВЕРЕНО/);assert.ok(h.calls.some(x=>x.step===8))
})
test('SQL opt-in changes test exclusions and always runs separate in-memory isolation config',async()=>{
 const off=harness(),on=harness({opts:{withSqlSuites:true}});await runVerification(off.opts);await runVerification(on.opts)
 assert.equal(off.calls.filter(x=>x.step===7).length,files.length-files.filter(x=>NODE_EXCLUDED.includes(x)).length)
 assert.equal(on.calls.filter(x=>x.step===7).length,files.length)
 const v=off.calls.find(x=>x.step===8);for(const p of VITEST_SQL_EXCLUDED)assert.ok(v.args.includes(p))
 assert.ok(on.calls.filter(x=>x.step===8).some(x=>x.args.includes('vitest.isolation.config.ts')));assert.ok(!on.calls.find(x=>x.step===8).args.includes('--exclude'))
})
test('tsc counts all diagnostics and keeps at most 30 unique; known and new failures are distinguished',()=>{
 const lines=Array.from({length:40},(_,i)=>`f${i}.ts(1,1): error TS1234: msg`);const p=parseTsc([...lines,lines[0]].join('\n'));assert.equal(p.count,41);assert.equal(p.unique.length,30)
 const rows=compareFailures(['payment-ledger.test.mjs','novel.test.mjs'],['client-import-transaction.test.ts'])
 assert.equal(rows.find(x=>x.name==='payment-ledger.test.mjs').status,'прежняя ошибка осталась');assert.match(rows.find(x=>x.name==='pricing-estimate.test.mjs').status,/ожидаемое улучшение/);assert.equal(rows.find(x=>x.name==='novel.test.mjs').status,'НОВОЕ падение')
})

test('PostgreSQL schema copy changes only the datasource provider',()=>{
 const raw=readFileSync('prisma/schema.prisma','utf8'),copy=postgresSchema(raw)
 assert.equal(copy.replace('provider = "postgresql"','provider = "sqlite"'),raw)
 assert.match(copy,/url\s*=\s*env\("DATABASE_URL"\)/)
 assert.throws(()=>postgresSchema(raw.replace('provider = "sqlite"','provider = "mysql"')))
 for(const name of DRAFT_TABLES){const block=raw.match(new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`));assert.ok(block,name);assert.doesNotMatch(block[1],/@@map\(/)}
})
