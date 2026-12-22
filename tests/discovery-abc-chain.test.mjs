// Synthetic storage/transport only: real scanner, snapshot writer, client,
// handler, discovery, service, planner, validator and response conversion.
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {pathToFileURL} from 'node:url'
import path from 'node:path'
import {m,r,n,vehicle,fleet,nowIso} from './support/economics-abc-fixture.mjs'
import {cityKey} from '../lib/routing/geo/address.ts'
const RealDate=Date,fixed=RealDate.parse(nowIso)
globalThis.Date=class extends RealDate{constructor(...a){super(...(a.length?a:[fixed]))}static now(){return fixed}}
Object.assign(process.env,{NODE_ENV:'test',ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY:'1',OSRM_PUBLIC:'off',ROUTE_PRELIMINARY_MODE:'1',ROUTE_ORG_CACHE_DISCOVERY:'1',ATI_BOARDS_OBSERVATIONS:'1'})
delete process.env.OSRM_URL;delete process.env.OSRM_FALLBACK_URLS
globalThis.fetch=async()=>{throw Error('network forbidden')}
const state={boards:[],cache:[],observations:[],queries:[],active:true,approved:true,generation:'gen-a'}
globalThis.__discovery=state
globalThis.__places={'Москва':m,'Рязань':r,'Нижний Новгород':n};globalThis.__key=cityKey
const project=(row,select)=>Object.fromEntries(Object.entries(select??{}).filter(([,v])=>v===true).map(([k])=>[k,row[k]]))
const match=(row,w)=>Object.entries(w).every(([k,v])=>{
 if(k==='OR')return v.some(x=>match(row,x));if(k==='AND')return v.every(x=>match(row,x))
 if(v&&typeof v==='object'&&!(v instanceof Date))return (!('in'in v)||v.in.includes(row[k]))&&(!('notIn'in v)||!v.notIn.includes(row[k]))&&(!('gt'in v)||row[k]>v.gt)&&(!('lte'in v)||row[k]<=v.lte)
 return v instanceof Date?row[k]?.getTime()===v.getTime():row[k]===v
})
const db={
 atiConnection:{updateMany:async({where})=>({count:Number(state.active&&where.id===state.generation&&where.organizationId==='synthetic')}),findFirst:async({where})=>state.active&&where.organizationId==='synthetic'&&(!where.id||where.id===state.generation)&&(!where.status||where.status==='active')?{id:state.generation,firmId:'firm',contactId:'contact'}:null},
 atiBoardsAccessScope:{findFirst:async({where})=>state.approved&&where.organizationId==='synthetic'&&where.connectionGeneration===state.generation&&(!where.firmId||where.firmId==='firm')&&(!where.contactId||where.contactId==='contact')&&where.status==='APPROVED'&&new Date('2027-01-01T00:00:00Z')>where.validUntil.gt?{id:'scope-a',firmId:'firm',contactId:'contact'}:null,updateMany:async()=>({count:Number(state.approved)})},
 atiCache:{createMany:async({data})=>{for(const row of data)state.cache.push({...row,id:'cache-'+row.atiLoadId});return{count:data.length}},findMany:async({where,select,take})=>state.cache.filter(row=>match(row,where)).slice(0,take??state.cache.length).map(row=>project(row,select))},
 externalLoadObservation:{createMany:async({data})=>{for(const row of data)state.observations.push({...row,id:'obs-'+String(state.observations.length).padStart(5,'0')});return{count:data.length}},
 findMany:async({where,select,take})=>{state.queries.push(where);const found=state.observations.filter(row=>match(row,where)).sort((a,b)=>b.observedAt-a.observedAt||b.id.localeCompare(a.id));const page=found.slice(0,take);state.metrics?.push({kind:'find',key:where.routeFromKey?.in?.[0]??null,examined:state.observations.length,matched:found.length,returned:page.length,take});return page.map(row=>project(row,select))},
 groupBy:async({where})=>{state.latestIds=where.externalId.in;let groups=new Map();for(const row of state.observations.filter(row=>match(row,where))){if(!groups.has(row.externalId)||groups.get(row.externalId)<row.observedAt)groups.set(row.externalId,row.observedAt)}state.metrics?.push({kind:'group',examined:state.observations.length,groups:groups.size});return [...groups].map(([externalId,observedAt])=>({externalId,_max:{observedAt}}))}},
 order:{findMany:async()=>[]},client:{findMany:async()=>[]},fleetSettings:{findFirst:async()=>({...fleet})},vehicle:{findMany:async()=>[{...vehicle,organizationId:'synthetic'}]}}
db.$transaction=async f=>f(db);globalThis.__discoveryDb=db
const mocks={
 '@/lib/prisma':`export const prisma=globalThis.__discoveryDb`,
 'next/server':`export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200}}}`,
 '@/lib/api-auth':`export async function requireStaffAuth(){return {user:{id:'u',role:'logist',organizationId:'synthetic'}}}`,
 '@/lib/sentry':`export function captureRouteError(label,error){console.error(label,error)}`,
 './ati/http':`export const ATI_API_BASE='https://example.invalid';export const atiHeaders=()=>({});export const atiHttpError=()=> 'stub';export async function atiFetch(url){return {ok:true,json:async()=>url.includes('canView')?[{id:'board'}]:globalThis.__discovery.boards}}`,
 './ati/ati-city-resolver':`export const resolveAtiCities=async()=>new Map([[1,{name:'Москва',region:''}],[2,{name:'Рязань',region:''}],[3,{name:'Нижний Новгород',region:''}],[4,{name:'Санкт-Петербург',region:''}],[5,{name:'Мурманск',region:''}]])`,
 './optimizer':`import {rankVariants as actual, explainRejections} from ${JSON.stringify(pathToFileURL(path.join(process.cwd(),'lib/routing/optimizer.ts')).href)};export {explainRejections};export function rankVariants(plans,settings){globalThis.__discovery.rankInput=plans.slice();return actual(plans,settings)}`,
 './index':`import { planFleet as actual } from ${JSON.stringify(pathToFileURL(path.join(process.cwd(),'lib/routing/index.ts')).href)};export async function planFleet(input){globalThis.__discovery.plannerInput=input;const result=await actual(input);globalThis.__discovery.plannerResult=result;return result}`,
 './geo/geocode':`export const geocodeAddresses=async()=>new Map()`,
 './ati/exchange-client':`export async function searchExchange(){return {loads:[],warnings:[]}}`,
 './ati/base-region':`export const regionFromText=()=>null`,
 './geo/route-geocoder':`export async function geocodeRoutePlaces(){throw Error('network prohibited')}`,
 './geo/places':`export async function loadPlaces(cities){return {places:new Map(cities.map(c=>[globalThis.__key(c),globalThis.__places[c]]).filter(x=>x[1])),unresolved:[],statuses:new Map(),geocoded:[],stats:{}}};export async function regionOfCity(){return 'Москва'}`,
}
registerHooks({resolve(spec,ctx,next){if(mocks[spec]&&(!spec.startsWith('./')||ctx.parentURL?.endsWith('/lib/ati-client.ts')||ctx.parentURL?.endsWith('/lib/routing/service.ts')||(spec==='./optimizer'&&ctx.parentURL?.endsWith('/lib/routing/index.ts'))))return next('data:text/javascript,'+encodeURIComponent(mocks[spec]),ctx);if(spec.startsWith('@/'))spec=pathToFileURL(path.join(process.cwd(),spec.slice(2))).href;return next(spec,ctx)},
 load(url,ctx,next){const result=next(url,ctx);if(!url.endsWith('/lib/routing/builder.ts'))return result;
  let source=Buffer.from(result.source).toString('utf8');const seq='  if (!exact) indices = sequentialCandidates(context, exactLimit, required)';const con='  const candidates = consolidationCandidates(context, context.now, required)';
  const end='  return [...chosen]\n}';assert.ok(source.includes(seq)&&source.includes(con)&&source.includes(end),'selector instrumentation anchors changed');source=source.replace(seq,seq+'\n  globalThis.__discovery.modelSequential = indices.map(i => orders[i].id)');source=source.replace(con,con+'\n  globalThis.__discovery.modelConsolidated = candidates.map(o => o.id)');source=source.replace(end,`  globalThis.__discovery.seqTrace = {selected:[...chosen].map(i => orders[i].id), samples: orders.flatMap((order,i) => {if (!['A','B','C','filler-999'].includes(order.id)) return []; const start=starts.find(s=>s.index===i); const a=orders.findIndex(o=>o.id==='A'); return [{id:order.id,gross:gross[i],returnCost:emptyCost(returnKm[i]),startMerit:start?.merit??null,startRank:start?starts.indexOf(start)+1:null,linkAfterA:a<0||i===a?null:gross[i]-emptyCost(distance.segment(orders[a].delivery,order.pickup,'deadhead').km)-emptyCost(returnKm[i])+emptyCost(returnKm[a])}]} )};\n`+end);return {...result,source}}
})
const {scanAtiLoads}=await import('../lib/ati-client.ts')
const {POST}=await import('../app/api/logist/routing/plan/route.ts')
const {discoverCandidates,requireDiscoveryScope}=await import('../lib/routing/candidate-discovery.ts')
const {requestServerPlan}=await import('../lib/routing/client.ts')
const {FUEL_PRICE_BY_DISTRICT}=await import('../lib/fleet/fuel-price.ts')
const {materialize,DistanceEngine,validatePlan}=await import('../lib/routing/index.ts')
const {orderFromAtiRow,vehicleFromRow,settingsFromOrg,regionsFromRows}=await import('../lib/routing/adapter.ts')
const item=(id,from,to,distance,date=null)=>({Id:id,BoardId:'board',Loading:{CityId:from.id,Latitude:from.p.lat,Longitude:from.p.lng,...(date?{FirstDate:date}:{})},Unloading:{CityId:to.id,Latitude:to.p.lat,Longitude:to.p.lng},Distance:distance,Cargo:{Weight:8,Volume:20},Payment:{SumWithNDS:100000},Transport:{CarType:1}})
const M={id:1,p:m.point},R={id:2,p:r.point},N={id:3,p:n.point}
const ui=(id,from,to,distance)=>({id:'cache-'+id,loadId:id,organizationId:'synthetic',availabilityOrigin:'external',fromCity:from.city,toCity:to.city,fromPoint:from.point,toPoint:to.point,weightKg:8000,volumeM3:20,cargoType:null,truckType:'Тент',priceRub:100000,priceStatus:'CONFIRMED',priceWithNds:null,distanceKm:distance,firmName:null,firmUrl:null,contactPhone:null,loadingDate:null,scannedAt:nowIso,expiresAt:'2026-10-24T12:55:00Z',status:'new'})
const options={preliminaryMode:true,candidateScope:'ORG_CACHE_DISCOVERY',preliminarySession:{},preliminaryUserId:'u',preliminaryOrganizationId:'synthetic',startCity:m.city,startPoint:m.point,returnCity:m.city,returnPoint:m.point,loads:[ui('A',m,r,200),ui('C',n,m,430)],vehicles:[vehicle],vehicleId:'truck',now:new Date(),maxHours:168,startRadiusKm:300,detourKm:400,allowOneWay:false,keepIds:[],excludeIds:[]}
const boardB=()=>item('B',R,N,400,'2026-10-21T23:55:00Z')
const competition=(fillerPrice=100000)=>Array.from({length:1000},(_,i)=>i===0?item('A',M,R,200):i===1?item('C',N,M,430):i===749?boardB():{...item('filler-'+i,M,R,200),Payment:{SumWithNDS:fillerPrice}})
const noise=()=>Array.from({length:1000},(_,i)=>{
 if(i===0)return item('A',M,R,200)
 if(i===1)return item('C',N,M,430)
 if(i===749)return {...boardB(),FirstDate:'2026-10-21T23:55:00Z'}
 const row=item('noise-'+i,{id:4,p:{lat:59.9386,lng:30.3141}},{id:5,p:{lat:68.97,lng:33.08}},1000)
 if(i%4===0)row.Cargo.Weight=30
 if(i%4===1)row.Cargo.Volume=100
 if(i%4===2)row.Transport.CarType=4
 if(i%4===3)row.FirstDate='2026-10-19T12:00:00Z'
 return row
})
async function saveMarket(boards,bPosition=749){
 state.cache=[];state.observations=[];state.queries=[];state.boards=boards;state.generation='gen-a';state.approved=true;state.active=true
 const result=await scanAtiLoads({token:'synthetic',organizationId:'synthetic',connectionGeneration:'gen-a',source:'boards',cityIds:[],filters:{}})
 assert.equal(result.success,true);assert.equal(state.observations.length,1000);assert.equal(state.observations[bPosition].externalId,'B');assert.ok(!state.cache.slice(0,300).some(x=>x.atiLoadId==='B'))
}
async function run(extra={}){
 state.seqTrace=null;state.modelSequential=null;state.modelConsolidated=null
 let body,response
 const result=await requestServerPlan({...options,...extra},async(_url,init)=>{body=JSON.parse(init.body);response=await POST({json:async()=>body});return {ok:response.status===200,status:response.status,json:async()=>response.body}})
 return {body,response,result,input:state.plannerInput,full:state.plannerResult,rankInput:state.rankInput,models:{sequential:state.modelSequential,consolidated:state.modelConsolidated},seqTrace:state.seqTrace}
}
function facts(x){const v=x.response.body.perVehicle?.[0],p=v?.recommended;return {legs:x.result.variants[0]?.route.legs.map(l=>l.load.loadId),net:p?.economics.netRub,empty:p?.economics.emptyKm,bPool:x.input?.orders.some(o=>o.id==='B'),bApi:v?.variants.some(q=>q.orderIds.includes('B')),bBuilt:x.full?.perVehicle[0]?.variants.map(q=>q.orderIds.includes('B')),summary:x.response.body.summary}}
const oldFuel=FUEL_PRICE_BY_DISTRICT['ЦФО'];FUEL_PRICE_BY_DISTRICT['ЦФО']=70
// Fixed before optimizer runs: the economic candidates are materialized
// directly, not selected by searchSequential/planFleet.
test('pre-calculation fixed 30000 and 500 markets without optimizer',async()=>{
 for(const fillerPrice of [30000,500]) {
 await saveMarket(competition(fillerPrice))
 const places=globalThis.__places
 const wanted=['A','B','C',...Array.from({length:7},(_,i)=>'filler-'+(999-i))]
 const rows=wanted.map(id=>state.observations.find(o=>o.externalId===id))
 assert.ok(rows.every(Boolean));assert.deepEqual(rows.slice(0,3).map(o=>o.price),[100000,100000,100000]);assert.ok(rows.slice(3).every(o=>o.price===fillerPrice))
 const orders=rows.map(o=>orderFromAtiRow({id:o.cacheId,atiLoadId:o.externalId,organisationId:'synthetic',routeFrom:o.routeFrom,routeTo:o.routeTo,distance:o.distance,weight:o.weight,volume:o.volume,truckType:o.truckType,price:o.price,priceStatus:o.priceStatus,loadingDate:o.loadingDate,unloadingDate:null},new Map(),undefined,{pickup:places[o.routeFrom],delivery:places[o.routeTo]}).order)
 assert.ok(orders.every(Boolean))
 const base={...m,id:`point:${m.point.lat.toFixed(6)},${m.point.lng.toFixed(6)}`}, v=vehicleFromRow({...vehicle,organisationId:'synthetic'},base,fleet,'Москва');v.returnBase=base
 const settings={...settingsFromOrg(fleet),maxRouteHours:168,startRadiusKm:300,pickupDetourKm:400,minContributionPerKm:12},regions=regionsFromRows(['Москва','Рязанская','Нижегородская'])
 const measure=sequence=>{const context={orders,vehicle:v,settings,now:new Date(),distance:new DistanceEngine({regions,requestBudget:0}),stats:{consideredStates:0,prunedStates:0,distanceCalls:0,distanceCacheHits:0,elapsedMs:0,exact:false,exactSequential:false,exactConsolidated:false,exactLimit:12,truncations:[]}};const built=materialize(context,sequence.flatMap(order=>[{kind:'load',order},{kind:'unload',order}]),{model:'sequential',includeReturn:true,exact:false});if(!built.plan)return {feasible:false,reason:built.infeasible};const validation=validatePlan(built.plan,orders,v,settings);return {feasible:validation.ok,issues:validation.issues,net:built.plan.economics.netRub,elapsed:(built.plan.schedule.endAt-built.plan.schedule.startAt)/3600000}}
 const [A,B,C,...fillers]=orders,abc=measure([A,B,C]),ac=measure([A,C]);const table=[]
 for(let k=1;k<=7;k++){const af=measure([A,...fillers.slice(0,k)]);assert.equal(af.net,100000+fillerPrice*k-15300*(k+1));const combinations=[];for(let before=0;before<=k;before++)combinations.push({before,...measure([A,...fillers.slice(0,before),C,...fillers.slice(before,k)])});const feasible=combinations.filter(x=>x.feasible);table.push({k,af,acFillersFeasible:feasible.length,acFillersBest:feasible.length?Math.max(...feasible.map(x=>x.net)):null,acFillersAll:combinations})}
 const abcFillers=Array.from({length:5},(_,i)=>({k:i+1,...measure([A,B,C,...fillers.slice(0,i+1)])}));
 const ctx={orders,vehicle:v,settings,now:new Date(),distance:new DistanceEngine({regions,requestBudget:0}),stats:{consideredStates:0,prunedStates:0,distanceCalls:0,distanceCacheHits:0,elapsedMs:0,exact:false,exactSequential:false,exactConsolidated:false,exactLimit:12,truncations:[]}};const joined=materialize(ctx,[{kind:'load',order:A},{kind:'load',order:fillers[0]},{kind:'unload',order:A},{kind:'unload',order:fillers[0]},{kind:'load',order:B},{kind:'unload',order:B},{kind:'load',order:C},{kind:'unload',order:C}],{model:'consolidated',includeReturn:true,exact:false});const grouped=joined.plan?{net:joined.plan.economics.netRub,validation:validatePlan(joined.plan,orders,v,settings)}:{infeasible:joined.infeasible};
 console.log('FIXED-MARKET-PRECALC',JSON.stringify({fillerPrice,abc,ac,table,abcFillers,grouped}));assert.equal(abc.net,261622);assert.equal(ac.net,162450);assert.ok(table.every(x=>x.af.net<abc.net&&(x.acFillersBest===null||x.acFillersBest<abc.net)));if(fillerPrice===30000){assert.ok(abcFillers[0].feasible&&abcFillers[0].net>abc.net);assert.ok(grouped.net>abc.net)}else{assert.ok(abcFillers.filter(x=>x.feasible).every(x=>x.net<abc.net));assert.ok(grouped.net<abc.net)}
 }
})
test('competitive retention: fixed 500 market',async()=>{
 await saveMarket(competition(500))
 const allCache=state.cache,allObs=state.observations
 const selected=await run({candidateScope:'SELECTED_ONLY'});state.cache=allCache.filter(x=>x.atiLoadId!=='B');state.observations=allObs.filter(x=>x.externalId!=='B')
 const without=await run();state.cache=allCache;state.observations=allObs;const withB=await run()
 const show=x=>{const f=facts(x),ranked=x.rankInput?.filter(p=>p.returned.kind!=='none').sort((a,b)=>b.economics.netCommittedRub-a.economics.netCommittedRub),pos=ranked?.findIndex(p=>p.orderIds.join(',')==='A,B,C');return {...f,models:x.models,seqTrace:x.seqTrace,rankingCount:x.rankInput?.length,abcRawPosition:pos>=0?pos+1:null}}
 console.log('COMPETITIVE-500',JSON.stringify({selected:show(selected),without:show(without),withB:show(withB)}))
 assert.equal(selected.input.orders.length,2);assert.equal(without.input.orders.length,102);assert.equal(withB.input.orders.length,103);assert.equal(withB.models.sequential.length,12);assert.equal(withB.models.consolidated.length,12);assert.ok(withB.models.sequential.includes('B'));assert.ok(withB.models.consolidated.includes('B'));assert.equal(show(withB).abcRawPosition,1);assert.equal(withB.response.status,200);assert.ok(withB.response.body.validations.every(v=>v.ok));assert.deepEqual(facts(withB).legs,['A','B','C']);assert.equal(facts(withB).net,261622);assert.equal(facts(withB).empty,0);assert.equal(facts(withB).bPool,true);assert.equal(facts(withB).bApi,true);assert.ok(facts(withB).net>=facts(without).net)
})
test('deterministic market: real scanner through client produces AC and ABC',async()=>{
 await saveMarket(noise())
 const noiseRows=state.observations.filter(o=>o.externalId.startsWith('noise-'));assert.equal(noiseRows.length,997);assert.ok(noiseRows.every(o=>o.routeFrom==='Санкт-Петербург'&&o.routeTo==='Мурманск'));assert.ok(noiseRows.some(o=>o.weight>20000));assert.ok(noiseRows.some(o=>o.volume>86));assert.ok(noiseRows.some(o=>o.truckType==='Рефрижератор'));assert.ok(noiseRows.some(o=>o.expiresAt<=new Date()))
 const selected=await run({candidateScope:'SELECTED_ONLY'});assert.equal(selected.response.status,200);assert.deepEqual(facts(selected).legs,['A','C']);assert.equal(facts(selected).net,162450);assert.equal(facts(selected).empty,391)
 state.queries=[];const expanded=await run();assert.equal(expanded.response.status,200,JSON.stringify(expanded.response.body));assert.deepEqual(expanded.body.selectedIds,['A','C']);assert.ok(!expanded.body.selectedIds.includes('B'))
 const f=facts(expanded);console.log('DETERMINISTIC-ABC',JSON.stringify({selected:facts(selected),expanded:f,keys:state.queries.filter(q=>q.routeFromKey).map(q=>q.routeFromKey.in),validator:expanded.response.body.validations}))
 assert.ok(state.queries.some(q=>q.routeFromKey?.in.includes('рязань')));assert.equal(f.bPool,true);assert.equal(f.bApi,true);assert.deepEqual(f.legs,['A','B','C']);assert.equal(f.net,261622);assert.equal(f.empty,0)
 assert.ok(expanded.response.body.validations.every(v=>v.ok));assert.equal(expanded.response.body.discoveredLoads.find(l=>l.loadId==='B')?.serverDiscovered,true)
})
test('competitive market: paired runs and physical consistency',async()=>{
 await saveMarket(competition())
 const allCache=state.cache,allObs=state.observations
 const selected=await run({candidateScope:'SELECTED_ONLY'})
 state.cache=allCache.filter(x=>x.atiLoadId!=='B');state.observations=allObs.filter(x=>x.externalId!=='B')
 const without=await run()
 state.cache=allCache;state.observations=allObs
 const withB=await run();const [a,b,c]=[selected,without,withB].map(facts)
 const plan=withB.response.body.perVehicle[0].recommended
 const abcOrders=['A','B','C'].map(id=>withB.input.orders.find(o=>o.id===id));assert.ok(abcOrders.every(Boolean))
 const context={orders:withB.input.orders,vehicle:withB.input.vehicles[0],settings:withB.input.settings,now:withB.input.now,distance:new DistanceEngine({regions:withB.input.regions,requestBudget:0}),stats:{...withB.full.perVehicle[0].stats,truncations:[]}}
 const moves=abcOrders.flatMap(order=>[{kind:'load',order},{kind:'unload',order}]);const abc=materialize(context,moves,{model:'sequential',includeReturn:true,exact:false}).plan;assert.ok(abc);assert.equal(validatePlan(abc,withB.input.orders,context.vehicle,context.settings).ok,true);assert.equal(abc.economics.netRub,261622)
 const raw=[...withB.rankInput].filter(p=>p.returned.kind!=='none').sort((a,b)=>b.economics.netCommittedRub-a.economics.netCommittedRub);const rawB=raw.findIndex(p=>p.orderIds.includes('B'));const search=withB.full.perVehicle[0].stats
 console.log('COMPETITIVE-PAIRED',JSON.stringify({selected:a,without:b,withB:c,abcBenchmark:abc.economics.netRub,difference:c.net-abc.economics.netRub,models:withB.models,seqTrace:withB.seqTrace,rankInputCount:withB.rankInput.length,rawBProfitPosition:rawB<0?null:rawB+1,rawBNet:rawB<0?null:raw[rawB].economics.netCommittedRub,searchStats:{exact:search.exact,exactLimit:search.exactLimit,truncations:[...new Set(search.truncations)].slice(0,5)},completeVariants:withB.full.perVehicle[0].variants.map((v,i)=>({position:i+1,orders:v.orderIds,net:v.economics.netCommittedRub})),validations:withB.response.body.validations}))
 assert.equal(rawB,-1);assert.equal(search.exact,false);assert.equal(a.net,162450);assert.equal(b.bPool,false);assert.equal(c.bPool,true);assert.ok(c.net>=b.net);assert.ok(withB.response.body.validations.every(v=>v.ok))
 let onboard=0,volume=0,maxWeight=0,maxVolume=0;for(const stop of plan.stops){const row=withB.input.orders.find(o=>o.id===stop.orderId);if(stop.kind==='load'){onboard+=row.weightKg;volume+=row.volumeM3}else if(stop.kind==='unload'){onboard-=row.weightKg;volume-=row.volumeM3}maxWeight=Math.max(maxWeight,onboard);maxVolume=Math.max(maxVolume,volume);assert.ok(onboard>=0&&onboard<=20000&&volume>=0&&volume<=86)}assert.equal(maxWeight,8000);assert.equal(maxVolume,20);assert.equal(onboard,0);assert.equal(volume,0)
 assert.equal(plan.orderIds.length,8);assert.equal(plan.segments.filter(s=>s.kind==='loaded').length,8);assert.ok(plan.segments.filter(s=>s.kind==='loaded').every(s=>s.weightKg===8000));assert.equal(plan.economics.revenue,800000);assert.equal(plan.economics.knownCostRub,122400);assert.equal(plan.schedule.restHours,66);assert.ok((Date.parse(plan.schedule.endAt)-Date.parse(nowIso))/3600000<=168)
})
test('scale synthetic 1000 and 20000 observations with bounded discovery',async()=>{
 await saveMarket(competition(500));const sampleCache=state.cache.find(x=>x.atiLoadId==='filler-2'),sampleObs=state.observations.find(x=>x.externalId==='filler-2')
 for(const size of [1000,20000]){
  if(size===20000)for(let i=1000;i<20000;i++){const externalId='filler-'+i,cacheId='cache-'+externalId;state.cache.push({...sampleCache,id:cacheId,atiLoadId:externalId});state.observations.push({...sampleObs,id:'obs-'+String(i).padStart(5,'0'),externalId,cacheId})}
  assert.equal(state.cache.length,size);assert.equal(state.observations[749].externalId,'B');state.metrics=[];state.queries=[]
  const x=await run();assert.equal(x.response.status,200,JSON.stringify(x.response.body));const geo=state.metrics.filter(q=>q.key);const moscow=geo.find(q=>q.key==='москва'),ryazan=geo.find(q=>q.key==='рязань')
  const keyReject=state.observations.filter(o=>!['москва','рязань'].includes(o.routeFromKey)).length
  const expired=state.observations.filter(o=>o.expiresAt<=new Date()).length
  const future=state.observations.filter(o=>o.loadingDate&&o.loadingDate>new Date(Date.now()+168*3600000)).length
  const stats={size,syntheticVisits:state.metrics.reduce((sum,q)=>sum+q.examined,0),findReturned:state.metrics.filter(q=>q.kind==='find').reduce((sum,q)=>sum+q.returned,0),groupRows:state.metrics.filter(q=>q.kind==='group').reduce((sum,q)=>sum+q.groups,0),keyReject,expired,future,moscow,ryazan,pool:x.input.orders.length,incomplete:x.response.body.summary.incomplete,bPool:x.input.orders.some(o=>o.id==='B'),bRoute:facts(x).legs.includes('B')}
  console.log('SYNTHETIC-SCALE',JSON.stringify(stats));assert.equal(stats.findReturned,x.response.body.summary.discovery.read);assert.equal(stats.syntheticVisits,size*6);assert.equal(keyReject,1);assert.equal(expired,0);assert.equal(future,0);assert.equal(moscow.returned,101);assert.equal(ryazan.returned,1);assert.equal(stats.pool,103);assert.equal(stats.incomplete,true);assert.ok(stats.bPool&&stats.bRoute)
 }
})
test('security: generation, source, tenant, expiry, refusal, latest geography and flags',async(t)=>{
 await saveMarket(noise())
 const o=state.observations.find(x=>x.externalId==='B'),cache=state.cache.find(x=>x.atiLoadId==='B')
 const check=async()=>{const x=await run();assert.equal(x.response.status,200,JSON.stringify(x.response.body));assert.equal(x.input.orders.some(v=>v.id==='B'),false);assert.ok(!x.response.body.perVehicle?.some(v=>v.variants.some(q=>q.orderIds.includes('B'))));return x}
 for(const [name,mutate] of [
  ['old-generation',()=>{o.connectionGeneration='gen-old'}],
  ['unverified-source',()=>{o.source='ATI_EXCHANGE'}],
  ['foreign-tenant',()=>{o.organizationId='other'}],
  ['expired',()=>{o.expiresAt=new Date(Date.now()-1)}],
  ['local-refused',()=>{cache.status='rejected'}],
 ]) await t.test(name,async()=>{const before={...o},oldStatus=cache.status;try{mutate();await check()}finally{Object.assign(o,before);cache.status=oldStatus}})
 await t.test('newest-loading-geography-wins',async()=>{
  const newer={...o,id:'obs-zzzzzz',observedAt:new Date(Date.now()+1000),routeFrom:'Санкт-Петербург',routeFromKey:'санкт-петербург',fromLat:59.9386,fromLng:30.3141}
  state.observations.push(newer);try{await check()}finally{state.observations.pop()}
 })
 await t.test('dispatcher-exclusion',async()=>{const x=await run({excludeIds:['cache-B']});assert.equal(x.response.status,200);assert.ok(x.body.excludeIds.includes('cache-B'));assert.equal(x.input.orders.some(v=>v.id==='B'),false)})
 await t.test('unapproved-scope-denied',async()=>{state.approved=false;try{const x=await run();assert.equal(x.response.status,409)}finally{state.approved=true}})
 await t.test('production-context-denied',async()=>{const old=process.env.NODE_ENV;try{process.env.NODE_ENV='production';const x=await run();assert.equal(x.response.status,409)}finally{process.env.NODE_ENV=old}})
 await t.test('flag-off-does-not-expand-selection',async()=>{const old=process.env.ROUTE_ORG_CACHE_DISCOVERY;try{delete process.env.ROUTE_ORG_CACHE_DISCOVERY;const selected=await run({candidateScope:'SELECTED_ONLY'});assert.deepEqual(facts(selected).legs,['A','C']);assert.equal(selected.input.orders.some(v=>v.id==='B'),false);const denied=await run();assert.equal(denied.response.status,409)}finally{process.env.ROUTE_ORG_CACHE_DISCOVERY=old}})
 await t.test('empty-selected',async()=>{const x=await run({candidateScope:'SELECTED_ONLY',loads:[]});assert.equal(x.response.status,200);assert.deepEqual(x.body.selectedIds,[]);assert.equal(x.response.body.summary.ordersInPool,0)})
 await t.test('unpriced-B-commercial-thresholds',async()=>{
  const before={...o},flag=process.env.ROUTE_COMMERCIAL_MODE
  try{o.price=null;o.priceStatus='NEGOTIATION_REQUIRED';process.env.ROUTE_COMMERCIAL_MODE='1';const x=await run({commercialMode:true});assert.equal(x.response.status,200);assert.equal(x.input.orders.find(v=>v.id==='B')?.rate.amount,0)
   const offer=x.response.body.commercial?.opportunities.find(v=>v.loadId==='B');console.log('DISCOVERY-COMMERCIAL',JSON.stringify({offer,summary:x.response.body.summary,legs:facts(x).legs}));assert.ok(offer);assert.deepEqual(offer.thresholds,{trip:828,perKm:2260,perHour:99324});assert.equal(x.response.body.perVehicle[0].recommended.economics.netRub,162450);assert.equal(x.response.body.perVehicle[0].recommended.economics.revenueConfirmed,200000)
  }finally{Object.assign(o,before);if(flag===undefined)delete process.env.ROUTE_COMMERCIAL_MODE;else process.env.ROUTE_COMMERCIAL_MODE=flag}
 })
})
test('B at an alternate position still reaches the client',async()=>{const market=noise();[market[499],market[749]]=[market[749],market[499]];await saveMarket(market,499);const x=await run();assert.deepEqual(facts(x).legs,['A','B','C']);assert.equal(facts(x).net,261622)})
test.after(()=>{globalThis.Date=RealDate;FUEL_PRICE_BY_DISTRICT['ЦФО']=oldFuel})
