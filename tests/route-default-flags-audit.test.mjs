// Offline audit with synthetic auth, NextResponse and Prisma double; no DB/HTTP.
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import path from 'node:path'

const flags=['ROUTE_PRELIMINARY_MODE','ROUTE_COMMERCIAL_MODE','ROUTE_ORG_CACHE_DISCOVERY','ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY','ROUTE_LABOUR_ADVISORY','ROUTE_LABOUR_ENFORCE','ROUTE_MANUAL_ORDER_CONTACTS','ATI_BOARDS_OBSERVATIONS','NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE','NEXT_PUBLIC_ROUTE_COMMERCIAL_MODE','NEXT_PUBLIC_ROUTE_ORG_CACHE_DISCOVERY']
const saved=Object.fromEntries(flags.map(k=>[k,process.env[k]]));for(const k of flags)delete process.env[k]
test.after(()=>{for(const k of flags)if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k]})
let dbReads=0;globalThis.__flagAuditDb=new Proxy({}, {get(_target,key){dbReads++;throw Error('unexpected DB: '+String(key))}})
const stubs={
 'next/server':`export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200}}}`,
 '@/lib/api-auth':`export async function requireStaffAuth(){return {user:{id:'u',role:'logist',organizationId:'a'}}}`,
 '@/lib/prisma':`export const prisma=globalThis.__flagAuditDb`,
 '@/lib/routing/service':`export async function planForOrganisation(input){globalThis.__flagAuditInput=input;return {readiness:{blockers:[]},summary:{},plan:null}}`,
 '@/lib/sentry':`export function captureRouteError(){}`,
}
registerHooks({resolve(s,c,next){if(stubs[s])return next('data:text/javascript,'+encodeURIComponent(stubs[s]),c);if(s.startsWith('@/'))s=pathToFileURL(path.join(process.cwd(),s.slice(2))).href;return next(s,c)}})
globalThis.fetch=async()=>{throw Error('network forbidden')}
const {POST}=await import('../app/api/logist/routing/plan/route.ts')
const {GET,PUT}=await import('../app/api/orders/[id]/manual-contact/route.ts')
const {resolveRoutePhones}=await import('../lib/routing/contactable.ts')
const {requireDiscoveryScope,discoverCandidates}=await import('../lib/routing/candidate-discovery.ts')
const {saveBoardObservations}=await import('../lib/ati/boards-observation.ts')
const req=body=>({json:async()=>body}),ctx={params:Promise.resolve({id:'synthetic'})}

test('without flags public feature gates reject opt-in and avoid new-table reads',async()=>{
 assert.equal((await POST(req({selectedIds:[],preliminaryMode:true}))).status,409)
 assert.equal((await POST(req({selectedIds:[],candidateScope:'ORG_CACHE_DISCOVERY'}))).status,409)
 assert.equal((await POST(req({selectedIds:[],commercialMode:true}))).status,200)
 assert.equal(globalThis.__flagAuditInput.commercialMode,false)
 assert.equal((await GET(req(),ctx)).status,409);assert.equal((await PUT(req({phone:'synthetic'}),ctx)).status,409)
 assert.equal((await resolveRoutePhones('a',[],[{id:'own',source:'ATI',clientId:null,clientName:null,clientContact:'',atiCacheId:null}],[])).size,0)
 await assert.rejects(requireDiscoveryScope('a',new Date()),/candidate_scope_disabled/)
 await assert.rejects(saveBoardObservations({organizationId:'a',connectionGeneration:'x',startedAt:new Date(),loads:[{}]}),/boards_observations_disabled/)
 assert.equal(dbReads,0)
})

test('source has explicit opt-in for labour and public UI flags',()=>{
 const service=readFileSync('lib/routing/service.ts','utf8'),ui=readFileSync('app/lm/routes/assistant/page.tsx','utf8')
 for(const flag of ['ROUTE_LABOUR_ADVISORY','ROUTE_LABOUR_ENFORCE'])assert.match(service,new RegExp(`process\\.env\\.${flag} === "1"`))
 for(const flag of ['NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE','NEXT_PUBLIC_ROUTE_COMMERCIAL_MODE','NEXT_PUBLIC_ROUTE_ORG_CACHE_DISCOVERY'])assert.match(ui,new RegExp(`process\\.env\\.${flag} === "1"`))
})

test('audit: exported discovery primitive assumes caller has already verified scope',async()=>{
 // Not an HTTP entry point: document that a direct internal invocation can
 // reach the observation model even with env gates absent, using a throwing double.
 dbReads=0
 await assert.rejects(discoverCandidates({organizationId:'a',generation:'g',scopeId:'s',firmId:'f',contactId:'c'},['x'],[],new Date(),10,new Date()),/unexpected DB: externalLoadObservation/)
 assert.equal(dbReads,1)
})
