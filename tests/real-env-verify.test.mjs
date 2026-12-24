import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {validateTarget,maskUrl,scrubEnv,main,DRY_RUN_PLAN} from '../scripts/real-env-verify.mjs'
const local='postgresql://u:pa%40ss@localhost:5432/test_db'
test('only Postgres, accepted local hosts and explicitly acknowledged throwaway remote',()=>{
 for(const bad of ['','file:dev.db','https://localhost/test','mysql://localhost/test','postgresql:///test','postgresql://localhost/'])assert.equal(validateTarget(bad).ok,false,bad)
 for(const host of ['localhost','127.0.0.1','[::1]','host.docker.internal'])assert.equal(validateTarget(`postgresql://u:p@${host}/db`).ok,true,host)
 for(const [url,ack] of [['postgresql://remote/prod',false],['postgresql://remote/test_db',false],['postgresql://remote/prod',true]])assert.equal(validateTarget(url,{acknowledgeRemote:ack}).ok,false)
 for(const db of ['test_db','TMPdb','my_scratch_db'])assert.equal(validateTarget(`postgresql://remote/${db}`,{acknowledgeRemote:true}).ok,true)
})
test('production and nonempty database are rejected independently',()=>{
 assert.equal(validateTarget(local,{nodeEnv:'production'}).reason,'production_environment')
 assert.equal(validateTarget(local,{userTables:1}).reason,'database_not_empty')
 assert.equal(validateTarget(local,{userTables:0}).ok,true)
 for(const count of [-1,NaN,0.5])assert.equal(validateTarget(local,{userTables:count}).ok,false)
})
test('passwords are redacted including percent encoding and malformed URLs',()=>{
 const masked=maskUrl(local);assert.doesNotMatch(masked,/pa%40ss|pa@ss/);assert.match(masked,/REDACTED/)
 assert.doesNotMatch(maskUrl(local+'?password=secret&token=secret#secret'),/secret|pa%40ss/);assert.equal(maskUrl('password @ invalid'),'[INVALID URL REDACTED]')
})
test('environment denies external-service, payment, deployment secrets and DB aliases',()=>{
 const input={PATH:'/bin',ATI_CLIENT_ID:'x',ATI_CLIENT_SECRET:'x',ATI_TOKEN:'x',ATI_INTEGRATOR_CODE:'x',OSRM_URL:'x',OSRM_FALLBACK_URLS:'x',OSRM_REQUEST_BUDGET:'x',PAYMENT_LEDGER_DISABLED:'x',LEDGER_MIGRATION_CI:'x',DEPLOY_TOKEN:'x',CARGOMART_TOKEN:'x',OPENAI_API_KEY:'x',RESEND_API_KEY:'x',DATABASE_URL:'x',DIRECT_URL:'x',POSTGRES_URL:'x',STORAGE_S3_ACCESS_KEY_ID:'x',AUTH_SECRET:'x'}
 const clean=scrubEnv(input);assert.equal(clean.PATH,'/bin');assert.equal(clean.OSRM_PUBLIC,'off');assert.equal(clean.ATI_BOARDS_OBSERVATIONS,'0');assert.equal(clean.NODE_ENV,'test')
 for(const key of Object.keys(input).filter(k=>k!=='PATH'))assert.equal(clean[key],undefined,key)
})
test('dry-run prints exactly the plan; no operation hook or file writes',()=>{
 const lines=[],errors=[],io={log:x=>lines.push(x),error:x=>errors.push(x),spawn:()=>{throw Error('must not spawn')}}
 assert.equal(main([`--database-url=${local}`,'--dry-run'],{},io),0);assert.deepEqual(lines,DRY_RUN_PLAN);assert.deepEqual(errors,[])
 lines.length=0;assert.equal(main([`--database-url=${local}`],{},io),1);assert.deepEqual(lines,[])
 const child=spawnSync(process.execPath,['scripts/real-env-verify.mjs',`--database-url=${local}`,'--dry-run'],{encoding:'utf8',env:{...process.env,NODE_ENV:'test'}})
 assert.equal(child.status,0);assert.equal(child.stdout,DRY_RUN_PLAN.join('\n')+'\n');assert.equal(child.stderr,'');assert.doesNotMatch(child.stdout,/pa%40ss/)
})
