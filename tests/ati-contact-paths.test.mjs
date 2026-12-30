// Actual route functions with synthetic auth/Prisma/pricing doubles; no DB/ATI.
// Register the project's offline TS resolver inside the test, not via NODE_OPTIONS.
import "./support/node-typescript-offline-111.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const phone = "+70000000001",
  manualPhone = "+70000000004",
  state = { org: "A", created: null, record: null }
const cache = {
  id: "cache-A",
  organizationId: "A",
  atiLoadId: "same-external",
  status: "new",
  routeFrom: "A",
  routeTo: "B",
  distance: 100,
  weight: 1000,
  volume: 10,
  cargoType: "test",
  price: null,
  firmName: null,
  firmId: "firm",
  contactPhone: phone,
  contactName: "secret",
  rawJson: "{}",
  scannedAt: new Date(),
  expiresAt: new Date(Date.now() + 3600000),
}
const manual = {
  id: "order-own",
  organizationId: "A",
  source: "manual",
  atiCacheId: null,
  clientContact: manualPhone,
  routeFrom: "A",
  routeTo: "B",
  status: "search",
}
const imported = { ...manual, id: "order-imported", source: "ATI", atiCacheId: "cache-A", clientContact: phone }
globalThis.__paths = state
globalThis.__pathsDb = {
  atiCache: {
    findUnique: async ({ where }) => (where.id === "cache-A" ? cache : null),
    findFirst: async ({ where }) => (where.organizationId === "A" && where.id === "cache-A" ? cache : null),
    findMany: async ({ where }) => (where.organizationId === "A" && where.id.in.includes("cache-A") ? [cache] : []),
  },
  order: {
    findMany: async ({ where }) =>
      where.organizationId === "A" ? [manual, imported].filter((x) => where.id.in.includes(x.id)) : [],
    findFirst: async ({ where }) =>
      where.atiCacheId
        ? null
        : ([manual, imported].find((x) => x.organizationId === where.organizationId && x.id === where.id) ?? null),
    create: async ({ data }) => {
      state.created = data
      return { ...data, id: "created", createdAt: new Date(), deadline: null, agreedPrice: null }
    },
    updateMany: async () => ({ count: 1 }),
  },
}
const stubs = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200}}}`,
  "@/lib/prisma": `export const prisma=globalThis.__pathsDb`,
  "@/lib/auth/session": `export async function requireStaff(){return {ok:true,value:{user:{email:null},userId:'u'}}}`,
  "@/lib/org": `export function requireOrganization(){return {ok:true,organizationId:globalThis.__paths.org,userId:'u'}};export function scopedWhere(org,x={}){return {...x,organizationId:org}}`,
  "@/lib/pricing/service": `export const CALL_OUTCOMES=[{value:'unanswered'}];export async function callHistory(){return [{contactPhone:'+70000000001'}]};export async function recordPriceCall(v){globalThis.__paths.record=v;return {call:{id:'call',outcome:v.outcome,amountRub:null,createdAt:null}}}`,
  "@/lib/clients/service": `export async function ensureOrderClient(){return null}`,
  "@/lib/audit": `export async function logAudit(){}`,
  "@/lib/rate-limiter": `export function getClientIp(){return null}`,
  "@/lib/orders/stages": `export function normalizeOrderStatus(s){return s};export function orderStageOf(s){return s};export function orderStatusLabel(s){return s}`,
  "@/lib/ati/connection": `export async function getActiveAtiToken(){throw Error('forbidden')}`,
}
registerHooks({
  resolve(spec, ctx, next) {
    if (stubs[spec]) return next("data:text/javascript," + encodeURIComponent(stubs[spec]), ctx)
    if (spec.startsWith("@/")) spec = pathToFileURL(path.join(process.cwd(), spec.slice(2))).href
    return next(spec, ctx)
  },
})
const { POST: draft } = await import("../app/api/logist/routing/draft-loads/route.ts")
const { POST: call, GET: history } = await import("../app/api/ati/loads/call/route.ts")
const { POST: take } = await import("../app/api/orders/from-cache/route.ts")
const request = (body) => ({ json: async () => body, url: "https://example.invalid/api?refKind=ati&refId=cache-A" })
test("draft recovery redacts ATI and linked copy, but shows independent manual order", async () => {
  state.org = "A"
  const res = await draft(request({ ids: ["cache-A", "order-own", "order-imported"] }))
  assert.equal(res.status, 200)
  const by = new Map(res.body.loads.map((x) => [x.id, x]))
  assert.equal(by.get("cache-A").contactPhone, null)
  assert.equal(by.get("order-imported").contactPhone, null)
  assert.equal(by.get("order-own").contactPhone, manualPhone)
  assert.doesNotMatch(JSON.stringify(res.body), /\+70000000001/)
  state.org = "B"
  assert.deepEqual((await draft(request({ ids: ["cache-A", "order-own"] }))).body.loads, [])
  state.org = "A"
})
test("call history and recording do not return or propagate historical ATI contact", async () => {
  const result = await call(request({ cacheId: "cache-A", outcome: "unanswered" }))
  assert.equal(result.status, 200)
  assert.equal(result.body.contactPhone, null)
  assert.equal(state.record.contactPhone, null)
  const old = await history(request({}))
  assert.equal(old.body.calls[0].contactPhone, null)
  const own = await call(request({ orderId: "order-own", outcome: "unanswered" }))
  assert.equal(own.body.contactPhone, manualPhone)
  assert.doesNotMatch(JSON.stringify(own.body), /\+70000000001/)
  const importedCall = await call(request({ orderId: "order-imported", outcome: "unanswered" }))
  assert.equal(importedCall.body.contactPhone, null)
})
test("new order is created without moving legacy cache contact into order or client", async () => {
  state.org = "A"
  state.created = null
  const result = await take(request({ cacheId: "cache-A" }))
  assert.equal(result.status, 200, JSON.stringify(result.body))
  assert.equal(state.created.clientContact, "")
  assert.equal(result.body.order.clientContact, "")
  assert.equal(result.body.contacts.phone, null)
  state.org = "B"
  assert.equal((await take(request({ cacheId: "cache-A" }))).status, 404)
  state.org = "A"
})

test("draft contact uses only an explicitly linked tenant Client", async () => {
  state.org = "A"
  manual.client = { organizationId: "A", phone: "+70000000002" }
  imported.client = { organizationId: "B", phone: "+70000000003" }
  try {
    const result = await draft(request({ ids: ["order-own", "order-imported", "cache-A"] }))
    assert.equal(result.status, 200)
    const by = new Map(result.body.loads.map((x) => [x.id, x]))
    assert.equal(by.get("order-own").contactPhone, manualPhone)
    assert.equal(by.get("order-imported").contactPhone, null)
    assert.equal(by.get("cache-A").contactPhone, null)
  } finally {
    delete manual.client
    delete imported.client
  }
})

test("call to linked order uses only its tenant Client contact", async () => {
  state.org = "A"
  manual.client = { organizationId: "A", phone: "+70000000002" }
  imported.client = { organizationId: "B", phone: "+70000000003" }
  try {
    assert.equal((await call(request({ orderId: "order-own", outcome: "unanswered" }))).body.contactPhone, manualPhone)
    assert.equal(state.record.contactPhone, manualPhone)
    assert.equal((await call(request({ orderId: "order-imported", outcome: "unanswered" }))).body.contactPhone, null)
  } finally {
    delete manual.client
    delete imported.client
  }
})

test("historical order call reveals only matching phone of linked tenant Client", async () => {
  state.org = "A"
  manual.client = { organizationId: "A", phone: "+70000000001" }
  const req = { url: "https://example.invalid/api?refKind=order&refId=order-own" }
  try {
    assert.equal((await history(req)).body.calls[0].contactPhone, "+70000000001")
    manual.client.phone = "+70000000002"
    assert.equal((await history(req)).body.calls[0].contactPhone, null)
    manual.client.organizationId = "B"
    manual.client.phone = "+70000000001"
    assert.equal((await history(req)).body.calls[0].contactPhone, null)
  } finally {
    delete manual.client
  }
})

test("draft and call enforce own Client, manual, linked copy, distinct and foreign order", async () => {
  state.org = "A"
  const original = { ...manual }
  try {
    for (const example of [
      {
        client: { organizationId: "A", phone: "+70000000002" },
        atiCacheId: "cache-A",
        clientContact: "+70000000002",
        expected: "+70000000002",
      },
      {
        client: { organizationId: "A", phone: "+70000000002" },
        atiCacheId: "cache-A",
        clientContact: phone,
        expected: null,
      },
      { client: null, atiCacheId: null, clientContact: manualPhone, expected: manualPhone },
      { client: null, atiCacheId: "cache-A", clientContact: phone, expected: null },
      { client: null, atiCacheId: "cache-A", clientContact: "+70000000005", expected: "+70000000005" },
      {
        client: { organizationId: "B", phone: "+70000000006" },
        atiCacheId: "cache-A",
        clientContact: phone,
        expected: null,
      },
    ]) {
      Object.assign(manual, example)
      const d = await draft(request({ ids: ["order-own", "cache-A"] }))
      assert.equal(d.status, 200)
      assert.equal(d.body.loads.find((row) => row.id === "order-own").contactPhone, example.expected)
      assert.doesNotMatch(JSON.stringify(d.body), /\+70000000001|\+70000000006/)
      const c = await call(request({ orderId: "order-own", outcome: "unanswered" }))
      assert.equal(c.status, 200)
      assert.equal(c.body.contactPhone, example.expected)
      assert.equal(state.record.contactPhone, example.expected)
      assert.doesNotMatch(JSON.stringify(c.body), /\+70000000001|\+70000000006/)
    }
    state.org = "B"
    assert.equal((await call(request({ orderId: "order-own", outcome: "unanswered" }))).status, 404)
    assert.deepEqual((await draft(request({ ids: ["order-own"] }))).body.loads, [])
  } finally {
    Object.keys(manual).forEach((key) => delete manual[key])
    Object.assign(manual, original)
    state.org = "A"
  }
})
