/** Input validation and server-data orchestration; no Prisma or Next imports. */
import { parsePlanRequest } from './api'
import { recalculateTrustedRequest, type RecalculationRequest } from './trusted-recalculation'
import type { PlanInput } from './index'
import type { DistanceEngine } from './distance'
import type { PlanStats } from './types'

export const PLAN_START_MAX_FUTURE_MS = 5 * 60 * 1000
export const PLAN_START_MAX_AGE_MS = 24 * 60 * 60 * 1000
const stats=():PlanStats=>({consideredStates:0,prunedStates:0,distanceCalls:0,distanceCacheHits:0,elapsedMs:0,exact:false,exactSequential:false,exactConsolidated:false,exactLimit:0,truncations:[]})
export async function runRecalculateOperation(raw:unknown,scope:{organizationId:string;userId:string},deps:{
 now:()=>Date
 load:(params:ReturnType<typeof parsePlanRequest> & {organisationId:string;geocodeMissing:boolean})=>Promise<{input:PlanInput;distances:Map<string,DistanceEngine>}|null>
}) {
 const bad=(code:string,issues:string[]=[])=>({status:409,body:{ok:false,code,issues}})
 if(!raw||typeof raw!=='object')return bad('confirmed_legs_not_prefix')
 const body=raw as Record<string,unknown>
 if(!Array.isArray(body.selectedIds)||body.selectedIds.length===0||body.selectedIds.length>200||
    !body.selectedIds.every(x=>typeof x==='string'&&x.trim())||new Set(body.selectedIds).size!==body.selectedIds.length||
    typeof body.vehicleId!=='string'||!body.vehicleId.trim())return bad('prefix_infeasible',['Не выбраны грузы или машина'])
 const now=deps.now()
 if(!(now instanceof Date)||!Number.isFinite(now.getTime()))return bad('prefix_infeasible',['Некорректное серверное время'])
 // The client-provided planning origin is accepted only in the explicitly
 // approved bounded window. It is not an authenticated plan token.
 const received=typeof body.planStartAt==='string' ? body.planStartAt : null
 const startMs=received ? Date.parse(received) : NaN
 const earliestMs=now.getTime()-PLAN_START_MAX_AGE_MS, latestMs=now.getTime()+PLAN_START_MAX_FUTURE_MS
 if(!Number.isFinite(startMs)||startMs<earliestMs||startMs>latestMs)
  return {status:409,body:{ok:false,code:'plan_start_untrusted',received,now:now.toISOString(),earliest:new Date(earliestMs).toISOString(),latest:new Date(latestMs).toISOString(),receivedMs:Number.isFinite(startMs)?startMs:null,nowMs:now.getTime(),earliestMs,latestMs}}
 const planStart=new Date(startMs)
 const options=body.planOptions && typeof body.planOptions==='object' ? body.planOptions as Record<string,unknown> : {}
 // Forward only ordinary route constraints; no client times, prices, tenant,
 // discovery scope or exclusions may enter the server snapshot through this.
 const {now:_untrustedNow,...parsed}=parsePlanRequest({selectedIds:body.selectedIds,vehicleId:body.vehicleId,
  source:options.source,poolLimit:options.poolLimit,horizonHours:options.horizonHours,start:options.start,destination:options.destination,
  returnBy:options.returnBy,startRadiusKm:options.startRadiusKm,detourKm:options.detourKm,allowOneWay:options.allowOneWay,
  contactableOnly:options.contactableOnly,bodyOverrideIds:options.bodyOverrideIds},now)
 const snapshot=await deps.load({...parsed,now,organisationId:scope.organizationId,geocodeMissing:false,excludeIds:[]})
 if(!snapshot)return bad('prefix_infeasible',['Пул или машина недоступны'])
 const vehicle=snapshot.input.vehicles.find(v=>v.id===body.vehicleId && v.organisationId===scope.organizationId)
 const distance=vehicle?snapshot.distances.get(vehicle.id):undefined
 if(!vehicle||!distance||snapshot.input.orders.some(o=>o.organisationId!==scope.organizationId))return bad('prefix_infeasible',['Пул или машина недоступны'])
 const selected=new Set(body.selectedIds as string[])
 if(snapshot.input.orders.some(o=>!selected.has(o.id)))return bad('prefix_infeasible',['Пул не соответствует выбору'])
 // Pool/TTL was resolved at server now; only chronology uses the plan origin.
 const planInput={...snapshot.input,now:planStart}
 const context={orders:planInput.orders,vehicle,settings:planInput.settings,distance,now:planStart,stats:stats()}
 let operations=body.operations,confirmed=body.confirmed,includeReturn=body.includeReturn
 // Optional index-based contract. Treat all client plan fields as claims:
 // only IDs and times are used, and the server re-materializes them below.
 if(body.currentPlan!==undefined || body.confirmedLegs!==undefined) {
  const plan=body.currentPlan && typeof body.currentPlan==='object' ? body.currentPlan as Record<string,unknown> : null
  const indices=body.confirmedLegs
  if(!plan || !Array.isArray(plan.stops) || plan.stops.length>planInput.settings.maxLegs*2+1 ||
     !Array.isArray(indices) || !indices.length ||
     indices.some((index,i)=>!Number.isSafeInteger(index)||index!==i+1))return bad('confirmed_legs_not_prefix')
  const allStops=plan.stops
  if(allStops.some((stop:unknown,index:number)=>!stop || typeof stop!=='object' ||
    !['load','unload','return'].includes(String((stop as {kind?:unknown}).kind)) ||
    ((stop as {kind?:unknown}).kind==='return' && index!==allStops.length-1)))return bad('confirmed_legs_not_prefix')
  const stops=allStops.filter((stop:unknown)=>(stop as {kind?:unknown}).kind!=='return') as Array<Record<string,unknown>>
  const unloads=stops.flatMap((stop,index)=>stop.kind==='unload'?[index]:[])
  if(indices.length>unloads.length)return bad('confirmed_legs_not_prefix')
  operations=stops.map(stop=>({kind:stop.kind,orderId:stop.orderId}))
  confirmed=stops.slice(0,unloads[indices.length-1]+1).map(stop=>({kind:stop.kind,orderId:stop.orderId,startAt:stop.startAt,endAt:stop.endAt}))
  if(typeof includeReturn!=='boolean') {
   const returned=plan.returned && typeof plan.returned==='object' ? plan.returned as {kind?:unknown} : null
   if(!returned || !['none','empty','loaded'].includes(String(returned.kind)))return bad('prefix_infeasible',['Не указан режим возврата'])
   includeReturn=returned.kind!=='none'
  }
 }
 const result=await recalculateTrustedRequest({operations,confirmed,rejectedIds:body.rejectedIds,includeReturn} as RecalculationRequest,planInput,vehicle,context)
 return {status:result.ok?200:409,body:result}
}
