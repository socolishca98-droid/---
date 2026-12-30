import "./helpers/ts-resolver.mjs"
// Real availability and service code with tenant-aware synthetic Prisma/geo.
// These are not HTTP, SQL, production data, or proof of full tenant isolation.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const { preliminaryCache, preliminaryOwnOrder, preliminaryBuilderLoad } =
  await import("../lib/routing/preliminary-availability.ts")
const { cityKey } = await import("../lib/routing/geo/address.ts")
const now = new Date("2026-10-22T12:55:00.000Z"),
  ms = now.getTime(),
  at = (n) => new Date(ms + n)
const base = { id: "M", city: "Москва", region: "Москва", point: { lat: 55.75, lng: 37.6 }, timeZone: "Europe/Moscow" }
const target = {
  id: "R",
  city: "Рязань",
  region: "Рязанская",
  point: { lat: 54.62, lng: 39.69 },
  timeZone: "Europe/Moscow",
}
const cache = (patch = {}) => ({
  id: "cache-a",
  atiLoadId: "external-a",
  organizationId: "org-a",
  status: "new",
  routeFrom: "Москва",
  routeTo: "Рязань",
  weight: 5000,
  volume: 20,
  distance: 200,
  truckType: "Тент",
  price: 100000,
  priceRaw: null,
  priceStatus: "CONFIRMED",
  priceType: null,
  firmId: null,
  firmName: null,
  contactPhone: null,
  rawJson: null,
  loadingDate: at(-13 * 3600000),
  unloadingDate: null,
  scannedAt: at(-1000),
  expiresAt: at(10000),
  ...patch,
})
const own = (patch = {}) => ({
  id: "own-a",
  organizationId: "org-a",
  atiCacheId: null,
  routeFrom: "Москва",
  routeTo: "Рязань",
  distance: 200,
  weight: 5000,
  volume: 20,
  price: 100000,
  agreedPrice: 100000,
  priceStatus: "CONFIRMED",
  clientId: null,
  clientName: null,
  clientContact: "",
  loadingType: "Тент",
  deadline: null,
  status: "agreed",
  archivedAt: null,
  routeId: null,
  assignedDriverId: null,
  assignedVehicleId: null,
  ...patch,
})
const state = { caches: [], orders: [], contacts: [], queries: [], input: null }
const project = (row, select) =>
  Object.fromEntries(
    Object.entries(select ?? {})
      .filter(([, yes]) => yes === true)
      .map(([key]) => [key, row[key]])
  )
const stubs = {
  "@/lib/prisma": `export const prisma=globalThis.__preliminaryPrisma`,
  "@/lib/org": `export function scopedWhere(id,extra={}){return id==null?extra:{...extra,organizationId:id}}`,
  "./geo/route-geocoder": `export async function geocodeRoutePlaces(){throw Error('network prohibited')}`,
  "./geo/ati-points": `export function atiOrderPlaces(){return {pickup:null,delivery:null}}`,
  "./geo/places": `export async function loadPlaces(cities){return {places:new Map(cities.map(c=>[globalThis.__prelimCityKey(c),globalThis.__prelimPlaces[c]]).filter(x=>x[1])),unresolved:[],statuses:new Map(),geocoded:[],stats:{}}}; export async function regionOfCity(){return 'Москва'}`,
  "./index": `export async function planFleet(input){globalThis.__preliminaryState.input=input;return {perVehicle:[],validations:[],plans:[],stats:{}}}`,
}
registerHooks({
  resolve(spec, ctx, next) {
    if (stubs[spec] && (!spec.startsWith("./") || ctx.parentURL?.endsWith("/lib/routing/service.ts")))
      return next("data:text/javascript," + encodeURIComponent(stubs[spec]), ctx)
    if (spec.startsWith("@/")) spec = pathToFileURL(path.join(process.cwd(), spec.slice(2))).href
    return next(spec, ctx)
  },
})
globalThis.__prelimCityKey = cityKey
globalThis.__prelimPlaces = { Москва: base, Рязань: target }
globalThis.__preliminaryState = state
globalThis.__preliminaryPrisma = {
  fleetSettings: {
    findFirst: async () => ({
      baseAddress: "Москва",
      baseLat: base.point.lat,
      baseLng: base.point.lng,
      baseRegion: "Москва",
      operatingCostPerKm: 15,
    }),
  },
  vehicle: {
    findMany: async () => [
      {
        id: "truck",
        organizationId: "org-a",
        plate: "TEST",
        type: "Тент",
        capacity: 20000,
        volume: 86,
        fuelConsumptionPer100: 30,
        operatingCostPerKm: 15,
        status: "available",
      },
    ],
  },
  atiCache: {
    findMany: async (args) => {
      state.queries.push(["cache", args])
      const w = args.where
      return state.caches
        .filter(
          (r) =>
            r.organizationId === w.organizationId &&
            (!w.id || w.id.in.includes(r.id)) &&
            (!w.status || !w.status.notIn.includes(r.status)) &&
            (!w.atiLoadId || w.atiLoadId.in.includes(r.atiLoadId)) &&
            (!w.OR || !r.loadingDate || new Date(r.loadingDate) <= w.OR[1].loadingDate.lte)
        )
        .map((r) => project(r, args.select))
    },
  },
  order: {
    findMany: async (args) => {
      state.queries.push(["order", args])
      const w = args.where
      return state.orders
        .filter(
          (r) =>
            r.organizationId === w.organizationId &&
            (!w.atiCacheId || w.atiCacheId.in.includes(r.atiCacheId)) &&
            (!w.id || w.id.in.includes(r.id)) &&
            (!("archivedAt" in w) || r.archivedAt === null) &&
            (!("routeId" in w) || r.routeId === null) &&
            (!("assignedDriverId" in w) || r.assignedDriverId === null) &&
            (!("assignedVehicleId" in w) || r.assignedVehicleId === null) &&
            (!w.status || !w.status.notIn.includes(r.status))
        )
        .map((r) => project(r, args.select))
    },
  },
  client: { findMany: async () => [] },
  manualOrderContact: {
    findMany: async (args) => {
      state.queries.push(["manual-contact", args])
      return state.contacts
        .filter((c) => c.organizationId === args.where.organizationId && args.where.orderId.in.includes(c.orderId))
        .map((c) => project(c, args.select))
    },
  },
}
const { planForOrganisation } = await import("../lib/routing/service.ts")
const realNow = Date.now
Date.now = () => ms
async function run({
  caches = [cache()],
  orders = [],
  selectedIds,
  excludeIds = [],
  keepIds = [],
  planNow = now,
  contactableOnly = false,
} = {}) {
  state.caches = caches
  state.orders = orders
  state.queries = []
  state.input = null
  return planForOrganisation({
    organisationId: "org-a",
    now: planNow,
    source: "both",
    selectedIds,
    excludeIds,
    keepIds,
    contactableOnly,
    geocodeMissing: false,
    horizonHours: 72,
    startRadiusKm: 300,
    detourKm: 150,
    poolLimit: 120,
  })
}
const projected = (r) => ({
  id: r.id,
  atiLoadId: r.atiLoadId,
  status: r.status,
  loadingDate: r.loadingDate,
  scannedAt: r.scannedAt,
  expiresAt: r.expiresAt,
})

test("shared decision distinguishes old start, TTL boundary, expiry and missing evidence", () => {
  const expected = [
    [-1, "REQUIRES_REFRESH"],
    [0, "REQUIRES_CONFIRMATION"],
    [1, "REQUIRES_CONFIRMATION"],
    [null, "REQUIRES_CONFIRMATION"],
  ]
  for (const [offset, kind] of expected) {
    const r = cache({ expiresAt: offset === null ? null : at(offset) }),
      d = preliminaryCache(projected(r), now)
    assert.equal(d.state, kind)
    assert.equal(d.canCalculate, offset !== -1)
    assert.equal(d.requiresConfirmation, true)
  }
})
test("status, imported, withdrawn, local decline and confirmed pickup bounds override keep-like hints", () => {
  for (const status of ["rejected", "taken", "expired", "archived", "imported", "withdrawn"]) {
    const d = preliminaryCache(projected(cache({ status })), now, {
      sourceStatus: status === "withdrawn" ? "withdrawn" : "unknown",
    })
    assert.equal(d.state, "EXCLUDED", status)
  }
  const r = projected(cache())
  assert.equal(preliminaryCache(r, now, {}, { declined: true }).state, "EXCLUDED")
  assert.equal(
    preliminaryCache(r, now, {
      pickup: { start: { kind: "instant", value: at(10) }, end: { kind: "instant", value: at(0) } },
    }).state,
    "INVALID"
  )
  assert.equal(preliminaryCache(r, now, { pickup: { end: { kind: "instant", value: at(-1) } } }).state, "EXCLUDED")
})
test("own order remains independent of a historic cache; restrictions still apply", () => {
  const row = { id: "own", status: "agreed", routeId: null, archivedAt: null, atiCacheId: "old" }
  const r = preliminaryOwnOrder(row, now, {
    sidecar: { origin: "external", identity: { cacheId: "old" }, retention: { kind: "deadline", expiresAt: at(-1) } },
  })
  assert.equal(r.assessment.retention, "NOT_APPLICABLE")
  assert.equal(r.canCalculate, true)
  assert.equal(preliminaryOwnOrder({ ...row, routeId: "route" }, now).state, "EXCLUDED")
})
test("BuilderLoad projection preserves missing TTL and explicit local exclusion", () => {
  const r = {
    id: "c",
    loadId: "ext",
    availabilityOrigin: "external",
    loadingDate: at(-13 * 3600000).toISOString(),
    scannedAt: at(-1),
    expiresAt: at(1),
    status: "new",
  }
  assert.equal(preliminaryBuilderLoad(r, now).state, "REQUIRES_CONFIRMATION")
  assert.equal(preliminaryBuilderLoad(r, now, { excluded: true }).state, "EXCLUDED")
  assert.equal(preliminaryBuilderLoad({ ...r, expiresAt: at(-1) }, now).state, "REQUIRES_REFRESH")
})
test("server rejects expired and boundary TTL using trusted server clock, not backdated planning time", async () => {
  for (const offset of [-1, 0]) {
    const result = await run({
      caches: [cache({ expiresAt: at(offset), loadingDate: null })],
      selectedIds: ["external-a"],
      planNow: at(-86400000),
    })
    assert.equal(result.summary.ordersUsable, 0)
    assert.ok(result.summary.skipped.some((x) => /требуется/.test(x.problems.join(" "))))
  }
  const result = await run({
    caches: [cache({ expiresAt: at(1), loadingDate: null })],
    selectedIds: ["external-a"],
    planNow: at(-86400000),
  })
  assert.equal(result.summary.ordersUsable, 1)
})
test("new and imported/rejected cache statuses cannot bypass server pool", async () => {
  for (const status of ["rejected", "taken", "expired", "imported", "archived", "withdrawn"]) {
    const r = await run({ caches: [cache({ status })], selectedIds: ["external-a"], keepIds: ["external-a"] })
    assert.equal(r.summary.ordersUsable, 0, status)
  }
})
test("tenant-scoped linked cache is suppressed while own order remains", async () => {
  const r = await run({
    caches: [cache()],
    orders: [own({ atiCacheId: "cache-a" })],
    selectedIds: ["external-a", "own-a"],
  })
  assert.equal(r.summary.ordersUsable, 1)
  assert.deepEqual(
    state.input?.orders.map((x) => x.id),
    ["own-a"]
  )
  const link = state.queries.find(([kind, args]) => kind === "order" && args.where.atiCacheId)
  assert.equal(link[1].where.organizationId, "org-a")
  assert.deepEqual(link[1].where.atiCacheId.in, ["cache-a"])
})
test("foreign linked order cannot suppress own tenant cache", async () => {
  const r = await run({
    orders: [own({ organizationId: "org-b", atiCacheId: "cache-a" })],
    selectedIds: ["external-a"],
  })
  assert.equal(r.summary.ordersUsable, 1)
  assert.deepEqual(
    state.input?.orders.map((x) => x.id),
    ["external-a"]
  )
})
test("colliding external and own ids are refused rather than merged", async () => {
  const r = await run({ orders: [own({ id: "external-a" })], selectedIds: ["external-a"] })
  assert.equal(r.summary.ordersUsable, 0)
  assert.ok(r.summary.skipped.some((x) => /неоднозначный/.test(x.problems.join(" "))))
})
test("an explicitly empty selection stays empty and local exclude overrides keep", async () => {
  const empty = await run({ selectedIds: [] })
  assert.equal(empty.summary.ordersUsable, 0)
  const excluded = await run({ selectedIds: ["external-a"], excludeIds: ["external-a"], keepIds: ["external-a"] })
  assert.equal(excluded.summary.ordersUsable, 0)
})
test.after(() => {
  Date.now = realNow
})

test("standalone own order survives absent or expired historical cache", async () => {
  for (const caches of [[], [cache({ id: "old", expiresAt: at(-1) })]]) {
    const r = await run({ caches, orders: [own({ atiCacheId: "old" })], selectedIds: ["own-a"] })
    assert.equal(r.summary.ordersUsable, 1)
    assert.deepEqual(
      state.input?.orders.map((x) => x.id),
      ["own-a"]
    )
  }
})
test("assigned, archived or in-route own orders cannot enter the pool", async () => {
  for (const patch of [
    { routeId: "route" },
    { archivedAt: at(-1) },
    { assignedDriverId: "driver" },
    { assignedVehicleId: "truck" },
    { status: "in_route" },
  ]) {
    const r = await run({ caches: [], orders: [own(patch)], selectedIds: ["own-a"], keepIds: ["own-a"] })
    assert.equal(r.summary.ordersUsable, 0, JSON.stringify(patch))
  }
})

test("server working pool A/D/F/G/H/I/J/K with fixed server clock", async () => {
  const cases = [
    ["A", { loadingDate: at(-13 * 3600000) }, [], 1],
    ["D", { status: "imported" }, [], 0],
    ["F", { expiresAt: at(-1) }, [], 0],
    ["G", { expiresAt: at(0) }, [], 0],
    ["H", { expiresAt: null }, [], 0],
    ["I", { loadingDate: null }, [], 1],
    ["J", {}, ["external-a"], 0],
    ["K", {}, ["external-a"], 0],
  ]
  for (const [name, patch, excludeIds, expected] of cases) {
    const result = await run({
      caches: [cache(patch)],
      selectedIds: ["external-a"],
      excludeIds,
      keepIds: ["external-a"],
    })
    assert.equal(result.summary.ordersUsable, expected, name)
  }
})

test("keyset pagination finds an eligible row beyond 400 linked rows without expanding the pool limit", async () => {
  const original = globalThis.__preliminaryPrisma.atiCache.findMany
  const rows = Array.from({ length: 401 }, (_, i) =>
    cache({ id: `c-${String(i).padStart(4, "0")}`, atiLoadId: `ext-${i}`, scannedAt: at(-i - 1), loadingDate: null })
  )
  const links = rows.slice(0, 400).map((r, i) => own({ id: `order-${i}`, atiCacheId: r.id, status: "cancelled" }))
  globalThis.__preliminaryPrisma.atiCache.findMany = async (args) => {
    state.queries.push(["cache-paged", args])
    const w = args.where
    let result = state.caches.filter(
      (r) =>
        r.organizationId === w.organizationId &&
        (!w.id || w.id.in.includes(r.id)) &&
        (!w.status || !w.status.notIn.includes(r.status)) &&
        (!w.expiresAt || r.expiresAt > w.expiresAt.gt) &&
        (!w.atiLoadId ||
          ((!w.atiLoadId.in || w.atiLoadId.in.includes(r.atiLoadId)) &&
            (!w.atiLoadId.notIn || !w.atiLoadId.notIn.includes(r.atiLoadId))))
    )
    if (w.AND) {
      const seek = w.AND[0].OR,
        ts = seek[0].scannedAt.lt,
        id = seek[1].id.lt
      result = result.filter((r) => r.scannedAt < ts || (r.scannedAt.getTime() === ts.getTime() && r.id < id))
    }
    result.sort((a, b) => b.scannedAt - a.scannedAt || b.id.localeCompare(a.id))
    return result.slice(0, args.take ?? result.length).map((r) => project(r, args.select))
  }
  try {
    const old = rows.slice(0, 400).filter((r) => !links.some((o) => o.atiCacheId === r.id))
    assert.equal(old.length, 0)
    const result = await run({ caches: rows, orders: links })
    assert.equal(result.summary.ordersUsable, 1)
    assert.equal(result.summary.incomplete, false)
    assert.deepEqual(
      state.input?.orders.map((o) => o.id),
      ["ext-400"]
    )
    const queries = state.queries.filter(([k]) => k === "cache-paged")
    assert.equal(queries.length, 3)
    assert.ok(queries.every(([, q]) => q.take === 200))
    assert.ok(queries[1][1].where.AND)
  } finally {
    globalThis.__preliminaryPrisma.atiCache.findMany = original
  }
})

test("unselected cancelled order still makes the old cache identifier ambiguous", async () => {
  const result = await run({
    caches: [cache()],
    orders: [own({ id: "external-a", status: "cancelled" })],
    selectedIds: ["external-a"],
  })
  assert.equal(result.summary.ordersUsable, 0)
  assert.ok(result.summary.skipped.some((x) => x.problems.some((p) => p.includes("неоднозначный"))))
})
test("unselected expired cache still makes the old order identifier ambiguous", async () => {
  const result = await run({
    caches: [cache({ atiLoadId: "own-a", expiresAt: at(-1) })],
    orders: [own()],
    selectedIds: ["own-a"],
  })
  assert.equal(result.summary.ordersUsable, 0)
  assert.ok(result.summary.skipped.some((x) => x.problems.some((p) => p.includes("неоднозначный"))))
})

test("exhausted protective scan budget is reported as incomplete, not empty", async () => {
  const original = globalThis.__preliminaryPrisma.atiCache.findMany
  const rows = Array.from({ length: 4001 }, (_, i) =>
    cache({ id: `z-${String(i).padStart(5, "0")}`, atiLoadId: `zext-${i}`, scannedAt: at(-i - 1), loadingDate: null })
  )
  const links = rows.map((r, i) => own({ id: `zorder-${i}`, atiCacheId: r.id, status: "cancelled" }))
  globalThis.__preliminaryPrisma.atiCache.findMany = async (args) => {
    const w = args.where
    let result = state.caches.filter((r) => r.organizationId === w.organizationId)
    if (w.atiLoadId?.in) result = result.filter((r) => w.atiLoadId.in.includes(r.atiLoadId))
    if (w.AND) {
      const seek = w.AND[0].OR,
        ts = seek[0].scannedAt.lt,
        id = seek[1].id.lt
      result = result.filter((r) => r.scannedAt < ts || (r.scannedAt.getTime() === ts.getTime() && r.id < id))
    }
    result.sort((a, b) => b.scannedAt - a.scannedAt || b.id.localeCompare(a.id))
    return result.slice(0, args.take ?? result.length).map((r) => project(r, args.select))
  }
  try {
    const result = await run({ caches: rows, orders: links })
    assert.equal(result.summary.incomplete, true)
    assert.match(result.readiness.blockers[0], /неполная/)
  } finally {
    globalThis.__preliminaryPrisma.atiCache.findMany = original
  }
})

test("contactable-only uses tenant-scoped explicit manual order contact, not legacy phone", async () => {
  const previous = process.env.ROUTE_MANUAL_ORDER_CONTACTS
  process.env.ROUTE_MANUAL_ORDER_CONTACTS = "1"
  try {
    state.contacts = [
      { organizationId: "org-a", orderId: "own-a", phone: "+79001234567" },
      { organizationId: "org-b", orderId: "another", phone: "+79001111111" },
    ]
    const order = own({ atiCacheId: "deleted-cache", clientContact: "+79009999999" })
    const result = await run({ caches: [], orders: [order], selectedIds: ["own-a"], contactableOnly: true })
    assert.equal(result.summary.ordersUsable, 1)
    assert.deepEqual(result.contactPhones, [{ id: "own-a", phone: "+79001234567" }])
    const q = state.queries.find(([kind]) => kind === "manual-contact")?.[1]
    assert.equal(q.where.organizationId, "org-a")
    assert.deepEqual(q.where.orderId.in, ["own-a"])
    state.contacts = []
    const none = await run({ caches: [], orders: [order], selectedIds: ["own-a"], contactableOnly: true })
    assert.equal(none.summary.ordersUsable, 0)
    assert.deepEqual(none.contactPhones, [])
  } finally {
    state.contacts = []
    if (previous === undefined) delete process.env.ROUTE_MANUAL_ORDER_CONTACTS
    else process.env.ROUTE_MANUAL_ORDER_CONTACTS = previous
  }
})
