import "./helpers/ts-resolver.mjs"
// Offline doubles only: these tests do not demonstrate real PostgreSQL or HTTP.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const stubs = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200}}}`,
  "@/lib/api-auth": `export async function requireStaffAuth(){return {user:{id:'u',role:'logist',organizationId:'a'}}}`,
  "@/lib/prisma": `export const prisma=globalThis.__oldSchemaDb`,
  "@/lib/sentry": `export function captureRouteError(){}`,
  "@/lib/routing/service": `export async function planForOrganisation(){throw globalThis.__planError}`,
}
registerHooks({
  resolve(s, c, next) {
    if (stubs[s]) return next("data:text/javascript," + encodeURIComponent(stubs[s]), c)
    if (s.startsWith("@/")) s = pathToFileURL(path.join(process.cwd(), s.slice(2))).href
    return next(s, c)
  },
})
let calls = 0
globalThis.__oldSchemaDb = {
  manualOrderContact: {
    findMany: async () => {
      calls++
      throw Object.assign(new Error("missing fake table"), { code: "P2021" })
    },
  },
}
const { resolveRoutePhones, ManualContactsUnavailable } = await import("../lib/routing/contactable.ts")
const { POST } = await import("../app/api/logist/routing/plan/route.ts")
const order = { id: "order", source: "ATI", clientId: null, clientName: null, clientContact: "", atiCacheId: null }
test("missing optional manual contact table fails closed only when feature is enabled", async () => {
  const old = process.env.ROUTE_MANUAL_ORDER_CONTACTS
  try {
    delete process.env.ROUTE_MANUAL_ORDER_CONTACTS
    calls = 0
    assert.equal((await resolveRoutePhones("a", [], [order], [])).size, 0)
    assert.equal(calls, 0)
    process.env.ROUTE_MANUAL_ORDER_CONTACTS = "1"
    await assert.rejects(resolveRoutePhones("a", [], [order], []), ManualContactsUnavailable)
    assert.equal(calls, 1)
  } finally {
    if (old === undefined) delete process.env.ROUTE_MANUAL_ORDER_CONTACTS
    else process.env.ROUTE_MANUAL_ORDER_CONTACTS = old
  }
})
test("plan returns an actionable unavailable response rather than 500 for that failure", async () => {
  globalThis.__planError = new ManualContactsUnavailable()
  const result = await POST({ json: async () => ({ selectedIds: ["order"] }) })
  assert.equal(result.status, 503)
  assert.equal(result.body.code, "manual_contacts_unavailable")
  assert.match(result.body.message, /обновление базы/)
  globalThis.__planError = new Error("other failure")
  assert.equal((await POST({ json: async () => ({ selectedIds: ["order"] }) })).status, 500)
})
