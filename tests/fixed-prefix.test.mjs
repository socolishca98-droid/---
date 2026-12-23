import test from 'node:test'
import assert from 'node:assert/strict'
import {m,spec,vehicle as row,fleet,nowIso} from './support/economics-abc-fixture.mjs'
import {orderFromAtiRow,vehicleFromRow,settingsFromOrg,regionsFromRows} from '../lib/routing/adapter.ts'
import {planVehicle,DistanceEngine,validatePlan} from '../lib/routing/index.ts'
import {stitchPlan,PREFIX_RESET_ASSUMPTION} from '../lib/routing/fixed-prefix.ts'
const now=new Date(nowIso),point={...m,id:`point:${m.point.lat.toFixed(6)},${m.point.lng.toFixed(6)}`}
const vehicle=vehicleFromRow({...row,organisationId:'synthetic'},point,fleet,'Москва');vehicle.returnBase=point;vehicle.cost.fuelPricePerL=70
const settings={...settingsFromOrg(fleet),maxRouteHours:168,startRadiusKm:300,pickupDetourKm:400,minContributionPerKm:0}
const regions=regionsFromRows(['Москва','Рязанская','Нижегородская'])
const orders=spec.map(([id,from,to,distance,loadingDate])=>orderFromAtiRow({id:'cache-'+id,atiLoadId:id,organisationId:'synthetic',routeFrom:from.city,routeTo:to.city,distance,weight:8000,volume:20,truckType:'Тент',price:100000,priceStatus:'CONFIRMED',loadingDate,unloadingDate:null},new Map(),undefined,{pickup:from,delivery:to}).order)
const [A,B,C]=orders
const setup=async(shortBackhaul=false)=>{
 const planInput={orders:[A,C],vehicles:[vehicle],settings,regions,now,requestBudget:0}
 const original=(await planVehicle(planInput,vehicle)).variants.find(p=>p.orderIds.join(',')==='A,C');assert.ok(original)
 const unload=original.stops.find(s=>s.orderId==='A'&&s.kind==='unload');assert.ok(unload)
 const candidate=shortBackhaul?{...B,delivery:m,exchangeKm:200}:B
 const remainder=(await planVehicle({...planInput,orders:[candidate],startState:{place:unload.place,availableAt:unload.endAt}},vehicle)).recommended;assert.ok(remainder)
 const ctx={orders:[A,candidate,C],vehicle,settings,regions,now,distance:new DistanceEngine({regions,requestBudget:0}),stats:{truncations:[]}}
 return {original,remainder,ctx}
}
test('stitch preserves prefix and excludes rejected loads; economics and same validator run',async()=>{
 const {original,remainder,ctx}=await setup(true),prefix=original.stops.slice(0,2)
 const result=stitchPlan(original,[1],['C'],remainder,ctx);assert.equal(result.ok,true,JSON.stringify(result))
 assert.equal(JSON.stringify(result.plan.stops.slice(0,2)),JSON.stringify(prefix));assert.deepEqual(result.plan.orderIds,['A','B']);assert.deepEqual(result.preserved,['A']);assert.deepEqual(result.rebuilt,['B']);assert.ok(result.plan.assumptions.includes(PREFIX_RESET_ASSUMPTION));assert.ok(result.plan.advisory);assert.ok(validatePlan(result.plan,ctx.orders,vehicle,settings).ok)
 console.log('PREFIX-SYNTHETIC',JSON.stringify({before:original.economics.netCommittedRub,after:result.plan.economics.netCommittedRub,emptyBefore:original.economics.emptyKm,emptyAfter:result.plan.economics.emptyKm,advisory:result.plan.advisory.status}))
})
test('stitch reports conflicts, nonprefix, TTL and foreign tenant',async()=>{
 const {original,remainder,ctx}=await setup();assert.equal(stitchPlan(original,[2],[],remainder,ctx).code,'confirmed_legs_not_prefix');assert.equal(stitchPlan(original,[1],['A'],remainder,ctx).code,'confirmed_and_rejected_conflict')
 assert.equal(stitchPlan(original,[1],['B'],remainder,ctx).code,'prefix_infeasible')
 const stale={...ctx,orders:orders.map(o=>o.id==='B'?{...o,availabilityExpiresAt:new Date(0)}:o)};assert.equal(stitchPlan(original,[1],[],remainder,stale).code,'prefix_infeasible')
 const foreign={...ctx,vehicle:{...vehicle,organisationId:'other'}};assert.equal(stitchPlan(original,[1],[],remainder,foreign).code,'prefix_infeasible')
})

test('validator rejects reset when total-rest rule still requires more rest',async()=>{
 const {original,remainder,ctx}=await setup();const result=stitchPlan(original,[1],['C'],remainder,ctx)
 assert.equal(result.code,'prefix_infeasible');assert.ok(result.issues.some(x=>x.includes('отдых')))
})
test('orchestration calls existing planner from prefix and retains prefix if nothing remains',async()=>{
 const {recalculatePrefix}=await import('../lib/routing/recalculate-prefix.ts')
 const {original,ctx}=await setup(true),input={orders:ctx.orders,vehicles:[vehicle],settings,regions,now,requestBudget:0}
 const result=await recalculatePrefix(original,[1],['C'],input,vehicle);assert.equal(result.ok,true,JSON.stringify(result))
 assert.deepEqual(result.preserved,['A']);assert.deepEqual(result.rebuilt,['B']);assert.equal(JSON.stringify(result.plan.stops.slice(0,2)),JSON.stringify(original.stops.slice(0,2)))
 assert.equal(result.before.net,162450);assert.equal(result.after.net,185096)
 const missing=await recalculatePrefix(original,[1],['B','C'],input,vehicle);assert.equal(missing.code,'no_valid_remainder');assert.equal(JSON.stringify(missing.preservedStops),JSON.stringify(original.stops.slice(0,2)))
})
