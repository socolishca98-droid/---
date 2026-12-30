import "./helpers/ts-resolver.mjs"
// Synthetic endpoint and ATI transport stubs. No real HTTP, auth or database.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const state = {
  org: "A",
  connections: {
    A: { ok: true, connectionId: "connection-A", token: "synthetic-A" },
    B: { ok: true, connectionId: "connection-B", token: "synthetic-B" },
  },
  status: 200,
  phone: "+70000000001",
  requests: 0,
  updates: 0,
  handler: null,
  missing: false,
}
globalThis.__wc = state
globalThis.__wcDb = {
  atiCache: {
    findFirst: async ({ where }) =>
      where.id === "foreign" || !["A", "B"].includes(where.organizationId)
        ? null
        : {
            id: where.id,
            firmId: state.missing ? null : "synthetic-firm",
            rawJson: state.missingId ? "{}" : JSON.stringify({ contactId: 7 }),
            contactPhone: "+70000000009",
            contactName: "old",
          },
    updateMany: async () => {
      state.updates++
      return { count: 1 }
    },
  },
}
const stubs = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,options={}){return {body,status:options.status??200,headers:options.headers??{}}}}`,
  "@/lib/prisma": `export const prisma=globalThis.__wcDb`,
  "@/lib/auth/session": `export async function requireStaff(){return {ok:true,value:{}}}`,
  "@/lib/org": `export function requireOrganization(){return {ok:true,organizationId:globalThis.__wc.org}};export function scopedWhere(org,where){return {...where,organizationId:org}}`,
  "@/lib/ati/connection": `export async function getActiveAtiToken(org){return globalThis.__wc.connections[org]}`,
  "./http": `export function atiHeaders(){return {}};export async function atiFetch(){const s=globalThis.__wc;s.requests++;if(s.handler)return s.handler();return {ok:s.status===200,status:s.status,headers:{get:()=>s.status===429?'12':null},json:async()=>({phone:s.phone,contact_id:7,ati_id:'synthetic-firm'})}}`,
}
registerHooks({
  resolve(specifier, ctx, next) {
    if (stubs[specifier] && (specifier !== "./http" || ctx.parentURL?.endsWith("/lib/ati/contacts.ts")))
      return next("data:text/javascript," + encodeURIComponent(stubs[specifier]), ctx)
    if (specifier.startsWith("@/")) specifier = pathToFileURL(path.join(process.cwd(), specifier.slice(2))).href
    return next(specifier, ctx)
  },
})
const { POST } = await import("../app/api/ati/loads/contacts/route.ts")
const request = (id = "load") => ({ json: async () => ({ cacheId: id }) })
test("contact endpoint rechecks account, never returns historical phone and does not persist ATI result", async () => {
  state.org = "A"
  state.status = 200
  state.phone = "+70000000001"
  state.updates = 0
  const res = await POST(request())
  assert.equal(res.status, 200)
  assert.equal(res.body.phone, state.phone)
  assert.notEqual(res.body.phone, "+70000000009")
  assert.equal(state.updates, 0)
  state.org = "B"
  state.status = 403
  const denied = await POST(request())
  assert.equal(denied.status, 403)
  assert.equal(denied.body.phone, undefined)
  assert.equal((await POST(request("foreign"))).status, 404)
})
test("contact endpoint distinguishes missing data, auth, denied, rate limit, empty and temporary errors", async () => {
  state.org = "A"
  state.missing = true
  assert.equal((await POST(request())).status, 422)
  state.missing = false
  state.missingId = true
  assert.equal((await POST(request())).body.code, "contact_id_missing")
  state.missingId = false
  for (const [status, code] of [
    [401, "ati_authentication"],
    [403, "ati_access"],
    [429, "ati_rate_limit"],
    [500, "ati_unavailable"],
  ]) {
    state.status = status
    const res = await POST(request())
    assert.equal(res.body.code, code)
    if (status === 429) {
      assert.equal(res.body.retryAfterSeconds, 12)
      assert.equal(res.headers["Retry-After"], "12")
    }
  }
  state.status = 200
  state.phone = null
  assert.equal((await POST(request())).body.code, "phone_unavailable")
  state.phone = "+70000000001"
})
test("late response after account replacement or disconnect is rejected", async () => {
  state.org = "A"
  state.status = 200
  let release
  for (const next of [
    { ok: true, connectionId: "connection-new", token: "synthetic-replacement" },
    { ok: false, code: "ati_not_connected" },
  ]) {
    state.connections.A = { ok: true, connectionId: "connection-A", token: "synthetic-A" }
    state.handler = () =>
      new Promise((resolve) => {
        release = resolve
      })
    const pending = POST(request())
    while (!release) await new Promise((resolve) => setImmediate(resolve))
    state.connections.A = next
    release({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ phone: "+70000000001", contact_id: 7, ati_id: "synthetic-firm" }),
    })
    const res = await pending
    assert.equal(res.status, 409)
    assert.equal(res.body.phone, undefined)
    release = null
  }
  state.handler = null
  state.connections.A = { ok: true, connectionId: "connection-A", token: "synthetic-A" }
})
test("normal OAuth refresh retaining generation permits fresh response; unconnected account fails closed", async () => {
  state.org = "A"
  state.status = 200
  state.connections.A = { ok: true, connectionId: "connection-A", token: "synthetic-before" }
  let release
  state.handler = () =>
    new Promise((resolve) => {
      release = resolve
    })
  const pending = POST(request())
  while (!release) await new Promise((resolve) => setImmediate(resolve))
  state.connections.A = { ok: true, connectionId: "connection-A", token: "synthetic-after" }
  release({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({ phone: "+70000000001", contact_id: 7, ati_id: "synthetic-firm" }),
  })
  const result = await pending
  assert.equal(result.status, 200)
  assert.equal(result.body.connectionGeneration, "connection-A")
  state.handler = null
  state.connections.A = { ok: false, code: "ati_not_connected" }
  const missing = await POST(request())
  assert.equal(missing.status, 401)
  assert.equal(missing.body.phone, undefined)
  state.connections.A = { ok: true, connectionId: "connection-A", token: "synthetic-A" }
})
