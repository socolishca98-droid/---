// Synthetic handler and guards only; no HTTP or real database.
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {pathToFileURL} from 'node:url'
import path from 'node:path'
const stubs={
 'next/server':`export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200,headers:o.headers}}}`,
 '@/lib/api-auth':`export async function requireStaffAuth(){return globalThis.__recalcAuth}`,
 '@/lib/routing/service':`export async function loadRecalculationSnapshot(){throw Error('unexpected snapshot read')}`,
 '@/lib/org':`export function requireStaffOrganization(u){return u.organizationId?{ok:true,organizationId:u.organizationId,userId:u.id,isManager:u.role==='logist'||u.role==='admin'}:{ok:false,response:{status:403}}}`,
}
registerHooks({resolve(s,c,next){if(stubs[s])return next('data:text/javascript,'+encodeURIComponent(stubs[s]),c);if(s.startsWith('@/'))s=pathToFileURL(path.join(process.cwd(),s.slice(2))).href;return next(s,c)}})
const {POST}=await import('../app/api/logist/routing/recalculate/route.ts')
test('auth and role apply before flag; disabled and malformed requests fail closed',async()=>{
 const flag=process.env.ROUTE_LEG_RECALC;let touched=0
 const request={json:async()=>{touched++;throw Error('must not read body')}}
 try{
  delete process.env.ROUTE_LEG_RECALC;globalThis.__recalcAuth={error:{status:401},user:null};assert.equal((await POST(request)).status,401)
  globalThis.__recalcAuth={error:null,user:{id:'u',role:'dispatcher',organizationId:'a'}};assert.equal((await POST(request)).status,403)
  globalThis.__recalcAuth.user.role='logist';const disabled=await POST(request);assert.equal(disabled.status,409);assert.equal(disabled.body.code,'leg_recalc_disabled')
  process.env.ROUTE_LEG_RECALC='1';const enabled=await POST(request);assert.equal(enabled.status,409);assert.equal(enabled.body.code,'confirmed_legs_not_prefix');assert.equal(touched,1)
  globalThis.__recalcAuth.user.organizationId=null;assert.equal((await POST(request)).status,403)
 }finally{if(flag===undefined)delete process.env.ROUTE_LEG_RECALC;else process.env.ROUTE_LEG_RECALC=flag}
})
