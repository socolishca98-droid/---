import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {runOldSchema,validateOldSchemaTarget} from '../scripts/real-env-oldschema.mjs'
const url='postgresql://tester:fakepassword@127.0.0.1:5432/scratch_oldschema'
test('old-schema guard rejects remote, other databases, query overrides and production',async()=>{
 for(const bad of ['postgresql://u:p@evil/scratch_oldschema','postgresql://u:p@localhost/prod','postgresql://u:p@localhost/scratch_oldschema?host=evil','postgresql://u:p@localhost/scratch_oldschema_extra','file:db'])assert.equal(validateOldSchemaTarget(bad,{}),false)
 for(const env of [{NODE_ENV:'production'},{VERCEL_ENV:'production'},{DIRECT_URL:'postgresql://remote/prod'},{DATABASE_URL:'postgresql://remote/prod'}])assert.equal(validateOldSchemaTarget(url,env),false)
 assert.equal(validateOldSchemaTarget(url,{NODE_ENV:'test',DIRECT_URL:url,DATABASE_URL:url}),true)
 let touched=false;const r=await runOldSchema({url:'postgresql://u:p@evil/scratch_oldschema',runner:async()=>{touched=true},probe:async()=>{touched=true}});assert.equal(r.error,'scratch_oldschema_local_only');assert.equal(touched,false)
})
test('nonempty old schema prevents push and leaves an explicit FAIL',async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'oldschema-fake-')),reportPath=path.join(dir,'report');try {
  writeFileSync(reportPath,'| 9. Итог | PASS | 0 |\n');let calls=0
  const result=await runOldSchema({url,env:{NODE_ENV:'test'},reportPath,probe:async()=>false,runner:async()=>{calls++}})
  assert.equal(calls,0);assert.equal(result.ok,false);assert.match(readFileSync(reportPath,'utf8'),/\| 11\. Старая схема и HTTP \| FAIL/);assert.match(result.report,/Каталог не пуст/)
 }finally{rmSync(dir,{recursive:true,force:true})}
})
test('failed push blocks destructive drop and report redacts credentials',async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'oldschema-fake-')),reportPath=path.join(dir,'report');try {
  writeFileSync(reportPath,'| 9. Итог | PASS | 0 |\n');const calls=[]
  const result=await runOldSchema({url,env:{NODE_ENV:'test'},reportPath,probe:async()=>true,runner:async c=>{calls.push(c.step);return c.step==='11-baseline-schema'?{code:0,output:readFileSync('prisma/schema.prisma','utf8')}:{code:1,output:'error fakepassword'}}})
  assert.deepEqual(calls,['11-baseline-schema','11-push']);assert.equal(result.ok,false);assert.doesNotMatch(result.report,/fakepassword/);assert.match(result.report,/db push старой схемы: FAIL/)
 }finally{rmSync(dir,{recursive:true,force:true})}
})
test('HTTP comparison catches semantic failures and does not hide missing cases',async()=>{
 const {compareOldSchemaHttp}=await import('../scripts/real-env-oldschema-http.mjs')
 const old=[{method:'POST',path:'/plan',status:200,outcome:'ok=true'},{method:'GET',path:'/page',status:200}]
 assert.deepEqual(compareOldSchemaHttp([{method:'POST',path:'/plan',status:200,outcome:'ok=false'}],old),{regression:['POST /plan'],missing:['GET /page'],compared:1})
 assert.deepEqual(compareOldSchemaHttp([{method:'POST',path:'/plan',status:200,outcome:'ok=true'},{method:'GET',path:'/page',status:200}],old),{regression:[],missing:[],compared:2})
})
