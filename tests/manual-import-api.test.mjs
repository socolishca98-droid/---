import "./helpers/ts-resolver.mjs"
// Synthetic handler, authentication, geography and in-memory storage; no real HTTP/DB.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const mocks = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200}}}`,
  "@/lib/api-auth": `export async function requireStaffAuth(){return {user:globalThis.__csvAuth,error:null}}`,
  "@/lib/org": `export function requireStaffOrganization(user){return user.organizationId?{ok:true,organizationId:user.organizationId,userId:user.id,isManager:user.role==='logist'||user.role==='admin'}:{ok:false,response:{status:403}}}`,
  "@/lib/prisma": `export const prisma=globalThis.__csvDb`,
  "@/lib/routing/service": `export const geoSource={};export async function planForOrganisation(input){globalThis.__csvPlanInput=input;return {readiness:{blockers:[]},summary:{},plan:null}}`,
  "@/lib/routing/geo/places": `export async function loadPlaces(names){return {places:new Map(names.filter(n=>['Москва','Рязань'].includes(n)).map(city=>[city,{id:city,city,point:{lat:55,lng:37},region:null,timeZone:null}]))}}`,
  "@/lib/routing/geo/address": `export const cityKey=x=>x`,
  "@/lib/sentry": `export function captureRouteError(){}`,
}
registerHooks({
  resolve(s, c, next) {
    if (mocks[s]) return next("data:text/javascript," + encodeURIComponent(mocks[s]), c)
    if (s.startsWith("@/")) s = pathToFileURL(path.join(process.cwd(), s.slice(2))).href
    return next(s, c)
  },
})
globalThis.__csvAuth = { id: "u", role: "logist", organizationId: "a" }
const state = []
let reads = 0
const model = {
  async findMany({ where }) {
    reads++
    return state.filter(
      (r) =>
        r.organizationId === where.organizationId &&
        (!where.expiresAt || r.expiresAt > where.expiresAt.gt) &&
        (!where.loadId || where.loadId.in.includes(r.loadId))
    )
  },
  async create({ data }) {
    state.push({ ...data })
    return data
  },
  async upsert({ where, create, update }) {
    const key = where.organizationId_externalId
    const row = state.find((x) => x.organizationId === key.organizationId && x.externalId === key.externalId)
    if (row) Object.assign(row, update)
    else state.push({ ...create })
    return row ?? create
  },
  async deleteMany({ where }) {
    for (let i = state.length - 1; i >= 0; i--)
      if (state[i].organizationId === where.organizationId && state[i].source === where.source) state.splice(i, 1)
    return { count: 0 }
  },
}
globalThis.__csvDb = { manualImportedLoad: model, $transaction: async (fn) => fn(globalThis.__csvDb) }
const { POST, GET, DELETE } = await import("../app/api/logist/routing/manual-import/route.ts")
const { POST: plan } = await import("../app/api/logist/routing/plan/route.ts")
const csv =
  "откуда;куда;дата погрузки с;вес т;ставка ₽;внешний номер\nМосква;Рязань;2026-10-22;8;100000;X\nНеизвестно;Москва;2026-10-22;5;;Y"
const req = (method = "GET", body) =>
  new Request("https://example.invalid/", {
    method,
    ...(body !== undefined ? { body, headers: { "Content-Type": "text/csv" } } : {}),
  })
test.after(() => {
  delete process.env.ROUTE_MANUAL_IMPORT
  delete process.env.ROUTE_MANUAL_IMPORT_STORE
})
test("default off and non-logist refuse without storage access", async () => {
  delete process.env.ROUTE_MANUAL_IMPORT
  delete process.env.ROUTE_MANUAL_IMPORT_STORE
  reads = 0
  assert.equal((await POST(req("POST", csv))).status, 409)
  assert.equal((await GET(req())).body.enabled, false)
  assert.equal(reads, 0)
  process.env.ROUTE_MANUAL_IMPORT = "1"
  globalThis.__csvAuth.role = "dispatcher"
  assert.equal((await POST(req("POST", csv))).status, 403)
  globalThis.__csvAuth.role = "logist"
})
test("upload reports unknown city and scopes deduplicated store and deletion by session", async () => {
  process.env.ROUTE_MANUAL_IMPORT = "1"
  process.env.ROUTE_MANUAL_IMPORT_STORE = "1"
  globalThis.__csvAuth.organizationId = "a"
  const a = await POST(req("POST", csv))
  assert.equal(a.status, 200)
  assert.equal(a.body.accepted.length, 1)
  assert.equal(a.body.rejected[0].поле, "from")
  assert.equal(a.body.warnings.length, 1)
  assert.equal(state.length, 1)
  await POST(req("POST", csv))
  assert.equal(state.length, 1)
  globalThis.__csvAuth.organizationId = "b"
  assert.equal((await GET(req())).body.accepted.length, 0)
  await POST(req("POST", csv))
  assert.equal(state.length, 2)
  await DELETE(req("DELETE"))
  assert.equal(state.length, 1)
  assert.equal(state[0].organizationId, "a")
  globalThis.__csvAuth.organizationId = "a"
  assert.equal((await GET(req())).body.accepted.length, 1)
  const forged = { ...a.body.accepted[0], organizationId: "b" }
  const denied = await plan({ json: async () => ({ selectedIds: [forged.id], manualImportLoads: [forged] }) })
  assert.equal(denied.status, 403)
  await DELETE(req("DELETE"))
  assert.equal(state.length, 0)
})
test("selection still required and expired persisted rows are not returned", async () => {
  const bad = await plan({ json: async () => ({ manualImportLoads: [] }) })
  assert.equal(bad.status, 400)
  assert.equal(bad.body.code, "selection_required")
  state.push({ organizationId: "a", source: "manual_import", expiresAt: new Date(0), payload: "{}" })
  assert.equal((await GET(req())).body.accepted.length, 0)
  state.length = 0
})

test("missing storage is explained without leaking database diagnostics", async () => {
  process.env.ROUTE_MANUAL_IMPORT = "1"
  process.env.ROUTE_MANUAL_IMPORT_STORE = "1"
  globalThis.__csvAuth.organizationId = "a"
  const old = model.findMany
  model.findMany = async () => {
    throw Error("SECRET_DB_DIAGNOSTIC")
  }
  try {
    const result = await GET(req())
    assert.equal(result.status, 503)
    assert.equal(result.body.code, "manual_store_unavailable")
    assert.match(result.body.message, /обновление базы/)
    assert.doesNotMatch(JSON.stringify(result.body), /SECRET_DB_DIAGNOSTIC/)
  } finally {
    model.findMany = old
  }
})

test("manual CSV may echo and store an explicitly submitted phone in a free-text field", async () => {
  // Positive control: this is caller input, not proof of ATI provenance.
  // It documents the open question rather than claiming the output is clean.
  process.env.ROUTE_MANUAL_IMPORT = "1"
  process.env.ROUTE_MANUAL_IMPORT_STORE = "1"
  globalThis.__csvAuth.organizationId = "a"
  const marker = "+79992287101"
  const input = `откуда;куда;дата погрузки с;вес т;комментарий\nМосква;Рязань;2026-10-22;8;Телефон ${marker}`
  try {
    const response = await POST(req("POST", input))
    assert.equal(response.status, 200)
    assert.equal(response.body.accepted.length, 1)
    assert.match(response.body.accepted[0].comment, /\+79992287101/)
    assert.ok(state.some((row) => row.comment?.includes(marker) && row.payload.includes(marker)))
    const loaded = await GET(req())
    assert.ok(loaded.body.accepted.some((row) => row.comment?.includes(marker)))
  } finally {
    state.length = 0
  }
})
