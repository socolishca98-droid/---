import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
const state = { profiles: [], calls: [], audit: [], region: { id: 88 }, connected: true }
globalThis.__v32Cron = state
const mocks = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,options={}){return {body,status:options.status??200}}}`,
  "@/lib/prisma": `export const prisma={atiConnection:{findMany:async()=>globalThis.__v32Cron.connected?[{organizationId:'org-a'}]:[]},fleetSettings:{findFirst:async()=>({baseAddress:'base'})},auditLog:{findFirst:async({where})=>globalThis.__v32Cron.audit.find(x=>x.organizationId===where.organizationId&&x.targetId===where.targetId)??null,create:async({data})=>{const x={...data,createdAt:new Date()};globalThis.__v32Cron.audit.push(x);return x}}}`,
  "@/lib/ati-client": `export async function scanAtiLoads(p){globalThis.__v32Cron.calls.push(p);return {success:true,count:1,updated:0,found:1}};export async function cleanExpiredCache(){}`,
  "@/lib/ati/connection": `export async function getActiveAtiToken(){return {ok:true,token:'synthetic',connectionId:'gen'}}`,
  "@/lib/ati/base-region": `export async function regionOfBaseAddress(){return globalThis.__v32Cron.region}`,
  "@/lib/ati/scan-schedule": `export async function getDueScanProfiles(){const a=globalThis.__v32Cron.profiles;return {active:a,due:a.filter(x=>x.autoScanInterval>0)}};export async function markProfileScanned(){throw Error('boards scan must not mark full scan')};export function scanParamsForProfile(p,mode){return {mode,source:'both',cityIds:p.cityIds,radius:100,filters:{}}}`,
  "@/lib/logist-mobile/duty-service": `export async function runDuty(){return {ran:false}}`,
  "@/lib/password-reset": `export async function cleanupPasswordResetTokens(){}`,
  "@/lib/sentry": `export function captureRouteError(){}`,
}
registerHooks({
  resolve(s, c, next) {
    if (mocks[s]) return next("data:text/javascript," + encodeURIComponent(mocks[s]), c)
    return next(s, c)
  },
})
const { GET } = await import("../app/api/ati/cron/route.ts")
const invoke = () =>
  GET({
    headers: new Headers({ authorization: "Bearer synthetic-secret" }),
    nextUrl: new URL("https://example.invalid/?action=scan_boards"),
  })

test("scheduled scan uses only boards and a separate clock; no profile uses base region", async (t) => {
  t.mock.method(console, "log", () => {})
  process.env.CRON_SECRET = "synthetic-secret"
  t.after(() => {
    delete process.env.CRON_SECRET
  })
  state.calls = []
  state.audit = []
  state.profiles = []
  state.region = { id: 88 }
  assert.equal((await invoke()).status, 200)
  assert.equal(state.calls.length, 1)
  assert.equal(state.calls[0].source, "boards")
  assert.deepEqual(state.calls[0].cityIds, [88])
  assert.equal((await invoke()).status, 200)
  assert.equal(state.calls.length, 1, "no repeat inside the 15-minute clock")
  state.profiles = [{ id: "p1", name: "p", autoScanInterval: 60, cityIds: [151] }]
  assert.equal((await invoke()).status, 200)
  assert.equal(state.calls.length, 2)
  assert.equal(state.calls[1].source, "boards")
  await invoke()
  assert.equal(state.calls.length, 2, "profile interval preserved")
  state.profiles = [{ id: "manual", name: "manual", autoScanInterval: 0, cityIds: [151] }]
  await invoke()
  assert.equal(state.calls.length, 2, "explicit manual profile is not silently enabled")
  state.profiles = []
  state.audit = []
  state.region = null
  assert.equal((await invoke()).status, 500)
  assert.equal(state.calls.length, 2, "no region does not search nationwide")
})
