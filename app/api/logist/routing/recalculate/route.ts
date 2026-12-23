import { NextRequest, NextResponse } from 'next/server'
import { requireStaffAuth } from '@/lib/api-auth'
import { requireStaffOrganization } from '@/lib/org'

export const dynamic = 'force-dynamic'
const reply=(body:unknown,status:number)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}})
/** Fail closed until the complete tenant-scoped planner handoff exists. */
export async function POST(request:NextRequest) {
 const auth=await requireStaffAuth(request)
 if(auth.error)return auth.error
 const org=requireStaffOrganization(auth.user)
 if(!org.ok)return org.response
 if(!org.isManager)return reply({ok:false,code:'forbidden'},403)
 if(process.env.ROUTE_LEG_RECALC!=='1')return reply({ok:false,code:'leg_recalc_disabled'},409)
 // Never accept a client plan or pretend to reset driver counters. No pool or
 // user data is read until the actual tenant-scoped operation is implemented.
 return reply({ok:false,code:'leg_recalc_unavailable',message:'Пересчёт с префиксом ещё не доступен.'},503)
}
