import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {runOldSchema,validateOldSchemaTarget} from '../scripts/real-env-oldschema.mjs'
const url='postgresql://tester:fakepassword@127.0.0.1:5432/scratch_old_branch'
const baselineUrl='postgresql://tester:fakepassword@127.0.0.1:5432/scratch_old_base'
test('old-schema guard rejects remote, other databases, query overrides and production',async()=>{
 for(const bad of ['postgresql://u:p@evil/scratch_oldschema','postgresql://u:p@localhost/prod','postgresql://u:p@localhost/scratch_oldschema?host=evil','postgresql://u:p@localhost/scratch_oldschema_extra','file:db'])assert.equal(validateOldSchemaTarget(bad,{}),false)
 for(const env of [{NODE_ENV:'production'},{VERCEL_ENV:'production'},{DIRECT_URL:'postgresql://remote/prod'},{DATABASE_URL:'postgresql://remote/prod'}])assert.equal(validateOldSchemaTarget(url,env),false)
 assert.equal(validateOldSchemaTarget(url,{NODE_ENV:'test',DIRECT_URL:url,DATABASE_URL:url}),true)
 let touched=false;const r=await runOldSchema({url:'postgresql://u:p@evil/scratch_oldschema',runner:async()=>{touched=true},probe:async()=>{touched=true}});assert.equal(r.error,'scratch_oldschema_local_only');assert.equal(touched,false)
})
test('nonempty old schema prevents push and leaves an explicit FAIL',async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'oldschema-fake-')),reportPath=path.join(dir,'report');try {
  writeFileSync(reportPath,'| 9. Итог | PASS | 0 |\n');let calls=0
  const result=await runOldSchema({url,baselineUrl,env:{NODE_ENV:'test'},reportPath,probe:async()=>false,runner:async()=>{calls++}})
  assert.equal(calls,0);assert.equal(result.ok,false);assert.match(readFileSync(reportPath,'utf8'),/\| 11\. Старая схема и HTTP \| FAIL/);assert.match(result.report,/Каталог не пуст/)
 }finally{rmSync(dir,{recursive:true,force:true})}
})
test('failed push blocks destructive drop and report redacts credentials',async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'oldschema-fake-')),reportPath=path.join(dir,'report');try {
  writeFileSync(reportPath,'| 9. Итог | PASS | 0 |\n');const calls=[]
  const result=await runOldSchema({url,baselineUrl,env:{NODE_ENV:'test'},reportPath,probe:async()=>true,runner:async c=>{calls.push(c.step);return c.step==='11-baseline-schema'?{code:0,output:readFileSync('prisma/schema.prisma','utf8')}:{code:1,output:'error fakepassword'}}})
  assert.deepEqual(calls,['11-baseline-schema','11-push']);assert.equal(result.ok,false);assert.doesNotMatch(result.report,/fakepassword/);assert.match(result.report,/db push старой схемы: FAIL/)
 }finally{rmSync(dir,{recursive:true,force:true})}
})
test('HTTP comparison catches semantic failures and does not hide missing cases',async()=>{
 const {compareOldSchemaHttp}=await import('../scripts/real-env-oldschema-http.mjs')
 const old=[{method:'POST',path:'/plan',status:200,outcome:'ok=true'},{method:'GET',path:'/page',status:200}]
 assert.deepEqual(compareOldSchemaHttp([{method:'POST',path:'/plan',status:200,outcome:'ok=false'}],old),{regression:['POST /plan'],missing:['GET /page'],compared:1})
 assert.deepEqual(compareOldSchemaHttp([{method:'POST',path:'/plan',status:200,outcome:'ok=true'},{method:'GET',path:'/page',status:200}],old),{regression:[],missing:[],compared:2})
})
test('v17 verdict requires every independent condition',async()=>{
 const {oldSchemaVerdict}=await import('../scripts/real-env-oldschema.mjs')
 const good={separateDatabases:true,contentCompared:true,flagPathsOld:true,flagPathsNew:true,observationFallback:true}
 assert.deepEqual(oldSchemaVerdict(good),{ok:true,failed:[]})
 for(const key of Object.keys(good)){const result=oldSchemaVerdict({...good,[key]:false});assert.equal(result.ok,false);assert.deepEqual(result.failed,[key])}
 assert.equal(oldSchemaVerdict({}).failed.length,5)
})
test('v17 content comparison preserves array order and detects missing and differing bodies',async()=>{
 const {compareHttpBodies}=await import('../scripts/real-env-oldschema-http.mjs')
 const r=value=>({method:'POST',path:'/plan',status:200,response:{kind:'json',value}})
 assert.deepEqual(compareHttpBodies([r({id:'a',createdAt:'x',items:[1,2],n:3})],[r({id:'b',createdAt:'y',n:3,items:[1,2]})]),{compared:1,missing:[],different:[]})
 assert.equal(compareHttpBodies([r({items:[2,1]})],[r({items:[1,2]})]).different.length,1)
 assert.deepEqual(compareHttpBodies([],[r({})]).missing,['POST /plan'])
 // v18 requires visible differences; pass the same kind of redactor as the report.
 const redactor=x=>x.replace(/secret|other/g,'[REDACTED]')
 assert.doesNotMatch(JSON.stringify(compareHttpBodies([r({token:'secret',value:'secret'})],[r({token:'other',value:'other'})],{redact:redactor})),/secret|other/)
})
test('v17 paired targets reject wrong database, different service and production before probes',async()=>{
 for(const pair of [
  {url,baselineUrl:url},
  {url,baselineUrl:baselineUrl.replace('5432','5433')},
  {url,baselineUrl:baselineUrl.replace('fakepassword','other')},
  {url:baselineUrl,baselineUrl:url},
 ]){let touched=false;const result=await runOldSchema({...pair,env:{NODE_ENV:'test'},probe:async()=>{touched=true},runner:async()=>{touched=true}});assert.equal(result.error,'scratch_oldschema_local_only');assert.equal(touched,false)}
})
test('v18 JSON comparator retains field existence and reports all paths and values',async()=>{
 const {compareHttpBodies}=await import('../scripts/real-env-oldschema-http.mjs')
 const r=value=>({method:'POST',path:'/plan',status:200,response:{kind:'json',value}})
 const result=compareHttpBodies([r({extra:1,createdAt:'now',price:7})],[r({price:8})])
 assert.equal(result.different.length,1)
 assert.deepEqual(result.different[0].diffs.map(d=>[d.path,d.kind]),[['$.createdAt','поле только в ветке'],['$.extra','поле только в ветке'],['$.price','значения различаются']])
 assert.equal(result.different[0].diffs[2].branch.value,'7');assert.equal(result.different[0].diffs[2].baseline.value,'8')
})
test('v18 detects inconsistent repeated identifiers',async()=>{
 const {compareHttpBodies}=await import('../scripts/real-env-oldschema-http.mjs')
 const r=value=>({method:'POST',path:'/plan',status:200,response:{kind:'json',value}})
 assert.equal(compareHttpBodies([r({id:'A',orderId:'A'})],[r({id:'B',orderId:'B'})]).different.length,0)
 assert.equal(compareHttpBodies([r({id:'A',orderId:'A'})],[r({id:'B',orderId:'C'})]).different[0].diffs[0].kind,'нарушено соответствие id')
})
test('v18 HTML ignores chunks and Flight but retains text and static link count',async()=>{
 const {compareHttpBodies}=await import('../scripts/real-env-oldschema-http.mjs')
 const r=value=>({method:'GET',path:'/lm',status:200,response:{kind:'html',value}})
 const x='<head><script src="/_next/static/aaaa.js"></script></head><main>Привет</main><script>self.__next_f.push("secret")</script>'
 const y='<head><script src="/_next/static/bbbb.js"></script></head><main>Привет</main><script>self.__next_f.push("other")</script>'
 assert.equal(compareHttpBodies([r(x)],[r(y)]).different.length,0)
 assert.equal(compareHttpBodies([r(x)],[r(y.replace('Привет','Пока'))]).different.length,1)
 assert.equal(compareHttpBodies([r(x)],[r(y.replace('/_next/static/bbbb.js','/other.js'))]).different.length,1)
})
