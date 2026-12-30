import "./helpers/ts-resolver.mjs"
// Real route and contactability function with synthetic session and Prisma double.
// No database, SQL, network, Prisma Client generation or real auth.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const state = {
  org: "a",
  user: "u",
  orders: [
    { id: "own", organizationId: "a" },
    { id: "linked", organizationId: "a", atiCacheId: "removed" },
    { id: "foreign", organizationId: "b" },
  ],
  contacts: [],
  reads: 0,
  writes: 0,
}
globalThis.__manualState = state
globalThis.__manualDb = {
  order: {
    findFirst: async ({ where }) =>
      state.orders.find((o) => o.id === where.id && o.organizationId === where.organizationId) ?? null,
  },
  manualOrderContact: {
    findUnique: async ({ where }) => {
      state.reads++
      const k = where.organizationId_orderId
      return state.contacts.find((x) => x.organizationId === k.organizationId && x.orderId === k.orderId) ?? null
    },
    findMany: async ({ where }) => {
      state.reads++
      return state.contacts.filter(
        (x) => x.organizationId === where.organizationId && where.orderId.in.includes(x.orderId)
      )
    },
    upsert: async ({ where, create, update }) => {
      state.writes++
      const k = where.organizationId_orderId
      let c = state.contacts.find((x) => x.organizationId === k.organizationId && x.orderId === k.orderId)
      if (c) Object.assign(c, update)
      else {
        c = { ...create }
        state.contacts.push(c)
      }
      return c
    },
  },
}
const stubs = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200,headers:o.headers??{}}}}`,
  "@/lib/prisma": `export const prisma=globalThis.__manualDb`,
  "@/lib/api-auth": `export async function requireStaffAuth(){return globalThis.__manualState.deny?{error:{status:401},user:null}:{error:null,user:{id:globalThis.__manualState.user,role:'logist',organizationId:globalThis.__manualState.org}}}`,
  "@/lib/org": `export function requireStaffOrganization(user){return user.organizationId?{ok:true,organizationId:user.organizationId,userId:user.id}:{ok:false,response:{status:403}}};export function scopedWhere(org,where={}){return {...where,organizationId:org}}`,
}
registerHooks({
  resolve(spec, ctx, next) {
    if (stubs[spec]) return next("data:text/javascript," + encodeURIComponent(stubs[spec]), ctx)
    if (spec.startsWith("@/")) spec = pathToFileURL(path.join(process.cwd(), spec.slice(2))).href
    return next(spec, ctx)
  },
})
globalThis.fetch = async () => {
  throw Error("network forbidden")
}
const { GET, PUT } = await import("../app/api/orders/[id]/manual-contact/route.ts")
const { resolveRoutePhones } = await import("../lib/routing/contactable.ts")
const req = (body) => ({ json: async () => body })
const ctx = (id) => ({ params: Promise.resolve({ id }) })
const row = (id) => ({
  id,
  source: "ATI",
  clientId: null,
  clientName: null,
  clientContact: "+79991112233",
  atiCacheId: "removed",
})
test("off is compatible with unmigrated schema and still requires authentication", async () => {
  delete process.env.ROUTE_MANUAL_ORDER_CONTACTS
  state.reads = 0
  state.writes = 0
  assert.equal((await GET(req(), ctx("own"))).status, 409)
  assert.equal((await PUT(req({ phone: "+79991112233" }), ctx("own"))).status, 409)
  assert.deepEqual([...(await resolveRoutePhones("a", [], [row("own")], []))], [])
  assert.equal(state.reads, 0)
  assert.equal(state.writes, 0)
  state.deny = true
  assert.equal((await GET(req(), ctx("own"))).status, 401)
  state.deny = false
})
test("explicit own number survives reload and account replacement without using historical contacts", async () => {
  process.env.ROUTE_MANUAL_ORDER_CONTACTS = "1"
  state.org = "a"
  state.contacts = []
  assert.equal((await GET(req(), ctx("own"))).body.phone, null)
  const saved = await PUT(req({ phone: "+7 900 123-45-67" }), ctx("own"))
  assert.equal(saved.status, 200)
  assert.equal(saved.body.origin, "MANUAL")
  const reloaded = await GET(req(), ctx("own"))
  assert.equal(reloaded.body.phone, saved.body.phone)
  assert.equal(reloaded.headers["Cache-Control"], "private, no-store")
  // No ATI connection is consulted or persisted in this path.
  const found = await resolveRoutePhones("a", [], [row("own"), row("linked")], [])
  assert.equal(found.get("own"), saved.body.phone)
  assert.equal(found.has("linked"), false)
  assert.equal((await PUT(req({ phone: "+7 900 444-55-66" }), ctx("linked"))).status, 200)
  assert.ok((await resolveRoutePhones("a", [], [row("linked")], [])).has("linked"))
})
test("tenant boundaries, spoofed origin and malformed contact fail closed", async () => {
  state.org = "a"
  let writes = state.writes
  for (const body of [
    { phone: "+7 900 123-45-67", origin: "MANUAL" },
    { phone: "+7 900 123-45-67", organizationId: "b" },
    { phone: "bad" },
    { phone: 123 },
    null,
  ])
    assert.equal((await PUT(req(body), ctx("own"))).status, 400)
  assert.equal((await GET(req(), ctx("foreign"))).status, 404)
  assert.equal((await PUT(req({ phone: "+7 900 123-45-67" }), ctx("foreign"))).status, 404)
  assert.equal(state.writes, writes)
  state.org = "b"
  assert.equal((await GET(req(), ctx("own"))).status, 404)
  assert.deepEqual([...(await resolveRoutePhones("b", [], [row("own")], []))], [])
  state.org = "a"
})
test("storage errors are generic and never return submitted contact or database message", async () => {
  process.env.ROUTE_MANUAL_ORDER_CONTACTS = "1"
  state.org = "a"
  const old = globalThis.__manualDb.manualOrderContact.upsert
  globalThis.__manualDb.manualOrderContact.upsert = async () => {
    throw Error("SECRET_DB_DIAGNOSTIC")
  }
  try {
    const res = await PUT(req({ phone: "+7 900 123-45-67" }), ctx("own"))
    assert.equal(res.status, 503)
    assert.match(res.body.message, /обновление базы/)
    assert.doesNotMatch(JSON.stringify(res.body), /SECRET_DB_DIAGNOSTIC|900/)
  } finally {
    globalThis.__manualDb.manualOrderContact.upsert = old
  }
})
