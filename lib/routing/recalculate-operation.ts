/** Input validation and server-data orchestration; no Prisma or Next imports. */
import { parsePlanRequest } from './api'
import { recalculateTrustedRequest, type RecalculationRequest } from './trusted-recalculation'
import type { PlanInput } from './index'
import type { DistanceEngine } from './distance'
import type { PlanStats } from './types'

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
 // Client chronology is compared only, never used as planning time.
 const {now:_untrustedNow,...parsed}=parsePlanRequest({selectedIds:body.selectedIds,vehicleId:body.vehicleId,source:body.source},now)
 const snapshot=await deps.load({...parsed,now,organisationId:scope.organizationId,geocodeMissing:false,excludeIds:[]})
 if(!snapshot)return bad('prefix_infeasible',['Пул или машина недоступны'])
 const vehicle=snapshot.input.vehicles.find(v=>v.id===body.vehicleId && v.organisationId===scope.organizationId)
 const distance=vehicle?snapshot.distances.get(vehicle.id):undefined
 if(!vehicle||!distance||snapshot.input.orders.some(o=>o.organisationId!==scope.organizationId))return bad('prefix_infeasible',['Пул или машина недоступны'])
 const selected=new Set(body.selectedIds as string[])
 if(snapshot.input.orders.some(o=>!selected.has(o.id)))return bad('prefix_infeasible',['Пул не соответствует выбору'])
 const context={orders:snapshot.input.orders,vehicle,settings:snapshot.input.settings,distance,now:snapshot.input.now,stats:stats()}
 const result=await recalculateTrustedRequest({operations:body.operations,confirmed:body.confirmed,rejectedIds:body.rejectedIds,includeReturn:body.includeReturn} as RecalculationRequest,snapshot.input,vehicle,context)
 return {status:result.ok?200:409,body:result}
}
