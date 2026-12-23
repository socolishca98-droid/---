import test from 'node:test';import assert from 'node:assert/strict';import {registerHooks} from 'node:module';import {readFileSync} from 'node:fs';import {fileURLToPath,pathToFileURL} from 'node:url';import path from 'node:path';import ts from 'typescript'
registerHooks({resolve(s,c,next){if(s.startsWith('@/'))s=pathToFileURL(path.join(process.cwd(),s.slice(2))).href;return next(s,c)},load(url,c,next){if(url.endsWith('/assistant/empty-reasons.tsx'))return {format:'module',shortCircuit:true,source:ts.transpileModule(readFileSync(fileURLToPath(url),'utf8'),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText};return next(url,c)}})
const {emptyReasons}=await import('../lib/routing/empty-reasons.ts'),{planResponse}=await import('../lib/routing/api.ts'),React=await import('react'),{renderToStaticMarkup}=await import('react-dom/server'),{EmptyReasonsPanel}=await import('../app/lm/routes/assistant/empty-reasons.tsx')
test('exclusive counts reflect existing filters only, no duplicate IDs',()=>{
 const reasons=emptyReasons({withoutContact:['a','b'],skipped:[{id:'c',problems:['срок хранения кеша истёк']},{id:'c',problems:['окно']}],rejected:[{orderId:'d',reason:'превышена масса'},{orderId:'e',reason:'дальше радиуса'},{orderId:'a',reason:'кузов'}],incomplete:true})
 assert.equal(reasons.total,5);assert.deepEqual([reasons.counts.noContact,reasons.counts.ttl,reasons.counts.weight,reasons.counts.radius],[2,1,1,1]);assert.equal(Object.values(reasons.counts).reduce((a,b)=>a+b,0),reasons.total)
 const html=renderToStaticMarkup(React.createElement(EmptyReasonsPanel,{reasons,contactFilter:true,onClear:()=>{}}));assert.match(html,/2 — без подтверждённого контакта/);assert.match(html,/Снять фильтр/);assert.match(html,/Выборка неполная/)
})
test('reason projection does not alter available response data',()=>{
 const input={readiness:{blockers:['нет']},plan:null,summary:{},reasons:emptyReasons({withoutContact:['a'],skipped:[],rejected:[],incomplete:false})}
 const a=planResponse(input),b=planResponse({...input,reasons:undefined});const {reasons,...rest}=a;assert.deepEqual(rest,b);assert.equal(reasons.total,1)
})

test('classifies actual capacity, pickup, retention and body diagnostic strings',async()=>{
 const {exclusionKind}=await import('../lib/routing/empty-reasons.ts')
 for(const [message,expected] of [['на участке 1 в кузове 21 т при вместимости 20 т','weight'],['на участке 1 в кузове 90 м³ при вместимости 86 м³','volume'],['превышен радиус подъезда к погрузке','radius'],['окно погрузки закрыто','window'],['срок хранения кеша истёк или на границе — требуется обновление','ttl'],['не подходит тип кузова','body']])assert.equal(exclusionKind(message),expected,message)
})
