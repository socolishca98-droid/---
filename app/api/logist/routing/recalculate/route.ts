import { NextRequest, NextResponse } from 'next/server'
import { requireStaffAuth } from '@/lib/api-auth'
import { requireStaffOrganization } from '@/lib/org'
import { handleRecalculate } from '@/lib/routing/recalculate-handler'

export const dynamic = 'force-dynamic'
const reply=(body: {ok:false;code:string;message?:string},status:number)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}})
/** Fail closed until the complete tenant-scoped planner handoff exists. */
export async function POST(request:NextRequest) {
 return handleRecalculate({
  authorize:async()=>{
   const auth=await requireStaffAuth(request)
   if(auth.error)return {ok:false as const,response:auth.error}
   const org=requireStaffOrganization(auth.user)
   if(!org.ok)return {ok:false as const,response:org.response}
   return {ok:true as const,organizationId:org.organizationId,userId:org.userId,isManager:org.isManager}
  },
  enabled:()=>process.env.ROUTE_LEG_RECALC==='1',
  reply,
  // Do not read a client plan or body until a trusted server snapshot and
  // continuation with recovered counters are available.
 })
}
