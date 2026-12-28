// Real parser, client, route handler and service orchestration; synthetic Prisma,
// geo and adapters/optimizer. Not an integration test of Prisma or routing math.
import test, { beforeEach } from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const stub = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,options={}){return {body,status:options.status??200}}}`,
  "@/lib/api-auth": `export async function requireStaffAuth(){return {user:{organizationId:'a'}}}`,
  "@/lib/org": `export function scopedWhere(id,extra={}){return {organizationId:id,...extra}};export function requireStaffOrganization(u){return {ok:true,organizationId:u.organizationId}}`,
  "@/lib/prisma": `export const prisma=globalThis.__collisionPrisma`,
  "@/lib/sentry": `export function captureRouteError(){}`,
  "./geo/route-geocoder": `export async function geocodeRoutePlaces(){throw Error('network disabled')}`,
  "./geo/ati-points": `export function atiOrderPlaces(){return {pickup:null,delivery:null}}`,
  "./contactable": `export async function resolveRoutePhones(){return new Map()}`,
  "./geo/places": `export async function loadPlaces(cities){const places=new Map(cities.map(c=>[c,{id:c,city:c,region:'r',point:{lat:55,lng:37},timeZone:'UTC'}]));return {places,unresolved:[],statuses:new Map(),geocoded:[],geoStats:{}}};export async function regionOfCity(){return 'r'}`,
  "./adapter": `const p={id:'p',city:'p',region:'r',point:{lat:55,lng:37},timeZone:'UTC'};export function baseFromSettings(){return p}; export function orderFromAtiRow(r){return {order:{id:r.atiLoadId,tag:'cache',pickup:p,delivery:p,rate:{amount:100,status:'CONFIRMED'}},problems:[]}};export function orderFromOrderRow(r){return {order:{id:r.id,tag:'order',pickup:p,delivery:p,rate:{amount:100,status:'CONFIRMED'}},problems:[]}};export function readiness(){return {ok:true,blockers:[],warnings:[]}};export function regionsFromRows(){return []};export function settingsFromOrg(){return {preparationHours:0}};export function vehicleFromRow(r){return r}`,
  "./index": `export async function planFleet(input){globalThis.__lastPlan=input;return {perVehicle:[],validations:[],plans:[],stats:{}}}`,
}
registerHooks({
  resolve(s, c, next) {
    if (stub[s] && (!s.startsWith("./") || c.parentURL?.endsWith("/lib/routing/service.ts")))
      return next("data:text/javascript," + encodeURIComponent(stub[s]), c)
    if (s.startsWith("@/")) s = pathToFileURL(path.join(process.cwd(), s.slice(2))).href
    try {
      return next(s, c)
    } catch (e) {
      if ((s.startsWith(".") || s.startsWith("file:")) && !path.extname(s)) return next(s + ".ts", c)
      throw e
    }
  },
})
globalThis.fetch = async () => {
  throw Error("network disabled")
}
const state = { caches: [], orders: [], queries: [] }
function model(which) {
  return {
    async findMany(args = {}) {
      state.queries.push({ which, args })
      return state[which].filter((row) =>
        Object.entries(args.where ?? {}).every(([k, v]) => {
          if (k === "OR") return true
          if (v && typeof v === "object") {
            if ("in" in v) return v.in.includes(row[k])
            if ("notIn" in v) return !v.notIn.includes(row[k])
            return true
          }
          return v === null ? row[k] == null : row[k] === v
        })
      )
    },
  }
}
globalThis.__collisionPrisma = {
  atiCache: model("caches"),
  order: model("orders"),
  fleetSettings: { findFirst: async () => ({ baseRegion: "r", baseAddress: "p" }) },
  vehicle: { findMany: async () => [] },
}
const { parsePlanRequest } = await import("../lib/routing/api.ts")
const { planForOrganisation } = await import("../lib/routing/service.ts")
const { POST } = await import("../app/api/logist/routing/plan/route.ts")
const now = new Date("2026-10-22T12:55:00.000Z"),
  cache = (id, atiLoadId, organizationId = "a", status = "new") => ({
    id,
    atiLoadId,
    organizationId,
    status,
    routeFrom: "a",
    routeTo: "b",
    loadingDate: null,
    scannedAt: now,
    expiresAt: new Date(now.getTime() + 86400000),
  }),
  order = (id, organizationId = "a", atiCacheId = null) => ({
    id,
    organizationId,
    atiCacheId,
    archivedAt: null,
    routeId: null,
    assignedDriverId: null,
    assignedVehicleId: null,
    createdAt: now,
    status: "agreed",
    routeFrom: "a",
    routeTo: "b",
  })
const originalDateNow = Date.now
Date.now = () => now.getTime()
test.after(() => {
  Date.now = originalDateNow
})
const plan = async (selectedIds) => {
  globalThis.__lastPlan = null
  return planForOrganisation({ organisationId: "a", now, source: "both", geocodeMissing: false, selectedIds })
}
const req = (body) => ({ json: async () => body })
beforeEach(() => {
  state.caches = []
  state.orders = []
  state.queries = []
  globalThis.__lastPlan = null
})
// The old untyped selector must fail closed on a cross-kind collision.
test("one untyped id cannot select different cache and own entities", async () => {
  state.caches = [cache("c", "same")]
  state.orders = [order("same")]
  const result = await plan(["same"])
  assert.deepEqual(globalThis.__lastPlan.orders, [])
  assert.ok(result.summary.skipped.some((x) => x.id === "same" && x.problems.some((p) => p.includes("неоднозначный"))))
})
test("same order id in another tenant is filtered by scoped query", async () => {
  state.caches = [cache("c", "same")]
  state.orders = [order("same", "b")]
  await plan(["same"])
  assert.deepEqual(
    globalThis.__lastPlan.orders.map((o) => o.tag),
    ["cache"]
  )
})
test("cache internal ID is not looked up as its own external ID", async () => {
  state.caches = [cache("same", "one"), cache("other", "same")]
  await plan(["same"])
  assert.equal(globalThis.__lastPlan.orders.length, 1)
  assert.equal(globalThis.__lastPlan.orders[0].id, "same")
})
test("Cargomart and ATI same string cannot be distinguished by the selector", async () => {
  state.caches = [cache("shared", "cargomart:1")]
  await plan(["cargomart:1"])
  assert.equal(globalThis.__lastPlan.orders.length, 1)
  assert.equal(globalThis.__lastPlan.orders[0].id, "cargomart:1")
})
test("linked own order survives but its cache cannot be used twice", async () => {
  state.caches = [cache("c", "exchange")]
  state.orders = [order("own", "a", "c")]
  await plan(["exchange", "own"])
  assert.deepEqual(
    globalThis.__lastPlan.orders.map((x) => x.tag),
    ["order"]
  )
})
test("duplicate selected ids do not create duplicate mock rows", async () => {
  state.caches = [cache("c", "x")]
  await plan(["x", "x"])
  assert.equal(globalThis.__lastPlan.orders.length, 1)
})
test("empty and undefined differ", async () => {
  state.caches = [cache("c", "x")]
  await plan([])
  assert.equal(globalThis.__lastPlan.orders.length, 0)
  await plan(undefined)
  assert.equal(globalThis.__lastPlan.orders.length, 1)
})
test("invalid elements become an empty selection, not unrestricted", () =>
  assert.deepEqual(parsePlanRequest({ selectedIds: [null, 42, {}] }, now).selectedIds, []))
test("null string and object selectedIds rejected by actual endpoint", async () => {
  for (const value of [null, "x", {}]) assert.equal((await POST(req({ selectedIds: value }))).status, 400)
})
test("parser limits list length to 300", () =>
  assert.equal(
    parsePlanRequest({ selectedIds: Array.from({ length: 301 }, (_, i) => String(i)) }, now).selectedIds.length,
    300
  ))
test("deleted selected records remain empty", async () => {
  await plan(["deleted"])
  assert.equal(globalThis.__lastPlan.orders.length, 0)
})
test("keep cannot reinsert excluded or missing item into service pool", async () => {
  state.caches = [cache("c", "x")]
  await planForOrganisation({
    organisationId: "a",
    now,
    source: "both",
    selectedIds: ["x"],
    keepIds: ["x", "missing"],
    excludeIds: ["x"],
  })
  assert.deepEqual(globalThis.__lastPlan.orders, [])
  assert.deepEqual(globalThis.__lastPlan.requiredIds, ["x", "missing"])
})
test("foreign cache with identical external id is filtered", async () => {
  state.caches = [cache("a", "x", "a"), cache("b", "x", "b")]
  await plan(["x"])
  assert.equal(globalThis.__lastPlan.orders.length, 1)
  assert.ok(state.queries.find((x) => x.which === "caches").args.where.organizationId === "a")
})
test("imported cache is not an independently available announcement", async () => {
  state.caches = [cache("c", "x", "a", "imported")]
  await plan(["x"])
  assert.equal(globalThis.__lastPlan.orders.length, 0)
})
test("cancelled linked order does not make its cache independently available", async () => {
  state.caches = [cache("c", "x")]
  state.orders = [{ ...order("o", "a", "c"), status: "cancelled" }]
  await plan(["x", "o"])
  assert.deepEqual(globalThis.__lastPlan.orders, [])
})
test("archived or assigned linked order cannot reopen the cache", async () => {
  for (const change of [{ archivedAt: now }, { routeId: "route" }, { assignedVehicleId: "truck" }]) {
    state.caches = [cache("c", "x")]
    state.orders = [{ ...order("o", "a", "c"), ...change }]
    await plan(["x", "o"])
    assert.deepEqual(globalThis.__lastPlan.orders, [])
  }
})
test("own order still exists after cache disappearance", async () => {
  state.orders = [order("o", "a", "gone")]
  await plan(["o"])
  assert.deepEqual(
    globalThis.__lastPlan.orders.map((x) => x.tag),
    ["order"]
  )
})
test("foreign linked order does not enter local pool", async () => {
  state.caches = [cache("c", "x")]
  state.orders = [order("o", "b", "c")]
  await plan(["x", "o"])
  assert.deepEqual(
    globalThis.__lastPlan.orders.map((x) => x.tag),
    ["cache"]
  )
})

test("both linked-cache and collision lookups explicitly scope own and exclude foreign orders", async () => {
  state.caches = [cache("linked-cache", "x"), cache("collision-cache", "collision")]
  state.orders = [
    order("own-linked", "a", "linked-cache"),
    order("collision", "b"),
    order("foreign-linked", "b", "collision-cache"),
  ]
  await plan(["x", "collision", "own-linked"])
  const linked = state.queries.find((q) => q.which === "orders" && q.args.where.atiCacheId?.in)
  const collision = state.queries.find((q) => q.which === "orders" && q.args.where.id?.in && !q.args.where.atiCacheId)
  assert.equal(linked.args.where.organizationId, "a")
  assert.equal(collision.args.where.organizationId, "a")
  assert.deepEqual(globalThis.__lastPlan.orders.map((row) => row.id).sort(), ["collision", "own-linked"])
})
