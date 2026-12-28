import "./helpers/ts-resolver.mjs"
// Actual service and planner, synthetic storage/geography only. No SQL, HTTP or network.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const { m, r, vehicle, fleet, nowIso } = await import("./support/economics-abc-fixture.mjs")
const { cityKey } = await import("../lib/routing/geo/address.ts")
const { importOrdersCsv, MANUAL_IMPORT_TTL_MS } = await import("../lib/import/orders-csv.ts")
const { manualImportPool } = await import("../lib/routing/manual-import-pool.ts")
const RealDate = Date,
  fixed = RealDate.parse(nowIso)
globalThis.Date = class extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [fixed]))
  }
  static now() {
    return fixed
  }
}
test.after(() => {
  globalThis.Date = RealDate
  delete process.env.ROUTE_MANUAL_IMPORT
})
process.env.OSRM_PUBLIC = "off"
delete process.env.OSRM_URL
delete process.env.OSRM_FALLBACK_URLS
globalThis.fetch = async () => {
  throw Error("network prohibited")
}
globalThis.__manualPlaces = { Москва: m, Рязань: r }
globalThis.__manualKey = cityKey
globalThis.__manualPipelineDb = {
  fleetSettings: { findFirst: async () => ({ ...fleet }) },
  vehicle: { findMany: async () => [{ ...vehicle, organizationId: "synthetic" }] },
  atiCache: { findMany: async () => [] },
  order: { findMany: async () => [] },
  client: { findMany: async () => [] },
}
const mocks = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200}}}`,
  "@/lib/prisma": `export const prisma=globalThis.__manualPipelineDb`,
  "./geo/route-geocoder": `export async function geocodeRoutePlaces(){throw Error('network prohibited')}`,
  "./geo/places": `export async function loadPlaces(cities){return {places:new Map(cities.map(c=>[globalThis.__manualKey(c),globalThis.__manualPlaces[c]]).filter(x=>x[1])),unresolved:[],statuses:new Map(),geocoded:[],stats:{}}};export async function regionOfCity(){return 'Москва'}`,
}
registerHooks({
  resolve(spec, ctx, next) {
    if (mocks[spec] && (!spec.startsWith("./") || ctx.parentURL?.endsWith("/lib/routing/service.ts")))
      return next("data:text/javascript," + encodeURIComponent(mocks[spec]), ctx)
    if (spec.startsWith("@/")) spec = pathToFileURL(path.join(process.cwd(), spec.slice(2))).href
    return next(spec, ctx)
  },
})
const { planForOrganisation } = await import("../lib/routing/service.ts")
const csv = "откуда;куда;дата погрузки с;вес т;ставка ₽;тип кузова\nМосква;Рязань;2026-10-22T13:00:00Z;8;100000;Тент"
const result = await importOrdersCsv(
  new TextEncoder().encode(csv),
  "synthetic",
  (c) => globalThis.__manualPlaces[c] ?? null,
  new Date()
)
assert.equal(result.accepted.length, 1)
const load = result.accepted[0]
const input = {
  organisationId: "synthetic",
  candidateScope: "SELECTED_ONLY",
  selectedIds: [load.id],
  manualImportLoads: [load],
  start: { city: m.city, point: m.point },
  vehicleId: "truck",
  now: new Date(),
  geocodeMissing: false,
  horizonHours: 72,
  startRadiusKm: 300,
  detourKm: 400,
  allowOneWay: true,
}

test("feature flag gates a selected imported order through actual service and planner", async () => {
  delete process.env.ROUTE_MANUAL_IMPORT
  const off = await planForOrganisation(input)
  assert.equal(off.summary.ordersUsable, 0)
  assert.equal(off.plan, null)
  process.env.ROUTE_MANUAL_IMPORT = "1"
  const on = await planForOrganisation(input)
  assert.equal(on.summary.ordersUsable, 1)
  assert.ok(on.plan, JSON.stringify(on.readiness))
  assert.ok(on.plan.perVehicle[0].variants.some((v) => v.orderIds.includes(load.id)))
  assert.ok(on.plan.validations.every((x) => x.result.ok))
})
test("tenant, selection, contact, expiry, duplicate and id collision fail closed", () => {
  process.env.ROUTE_MANUAL_IMPORT = "1"
  const now = new Date()
  const run = (x = [load], ids = [load.id], contact = false, existing = new Set(), org = "synthetic", at = now) =>
    manualImportPool(x, org, ids, new Set(), at, contact, existing)
  assert.equal(run().length, 1)
  assert.equal(run([load], [], false).length, 0)
  assert.equal(run([load], undefined, true).length, 0)
  assert.equal(run([load], [load.id], false, new Set([load.id])).length, 0)
  assert.equal(run([load, load]).length, 0)
  assert.equal(run([load], [load.id], false, new Set(), "foreign").length, 0)
  assert.equal(
    run([load], [load.id], false, new Set(), "synthetic", new Date(now.getTime() + MANUAL_IMPORT_TTL_MS)).length,
    0
  )
  assert.equal(
    run([{ ...load, expiresAt: new Date(now.getTime() + MANUAL_IMPORT_TTL_MS + 1).toISOString() }]).length,
    0
  )
  assert.equal(run(Array(201).fill(load)).length, 0)
})

test("unknown price stays unknown when adapted to the existing numeric rate type", () => {
  process.env.ROUTE_MANUAL_IMPORT = "1"
  const item = { ...load, price: null, priceStatus: "UNKNOWN" }
  const [order] = manualImportPool([item], "synthetic", [item.id], new Set(), new Date(), false, new Set())
  assert.ok(order)
  assert.equal(item.price, null)
  assert.equal(order.rate.status, "UNKNOWN")
  assert.equal(order.rate.amount, 0)
})
test("ambiguous manual and cache ID drops both, not a silent source substitution", async () => {
  process.env.ROUTE_MANUAL_IMPORT = "1"
  const original = globalThis.__manualPipelineDb.atiCache.findMany
  const row = {
    id: "cache-duplicate",
    atiLoadId: load.id,
    organizationId: "synthetic",
    status: "new",
    scannedAt: new Date(),
    expiresAt: new Date(Date.now() + 3600000),
    routeFrom: m.city,
    routeTo: r.city,
    distance: 200,
    weight: 8000,
    volume: 20,
    truckType: "Тент",
    price: 100000,
    priceType: null,
    priceStatus: "CONFIRMED",
    priceRaw: null,
    loadingDate: null,
    unloadingDate: null,
    firmId: null,
    firmName: null,
    contactPhone: null,
    rawJson: null,
  }
  globalThis.__manualPipelineDb.atiCache.findMany = async (args) => (args.where.expiresAt?.gt ? [row] : [])
  try {
    const result = await planForOrganisation(input)
    assert.equal(result.summary.ordersUsable, 0)
    assert.ok(
      result.summary.skipped.some((x) => x.id === load.id && x.problems.some((p) => p.includes("неоднозначный")))
    )
    assert.equal(result.plan, null)
  } finally {
    globalThis.__manualPipelineDb.atiCache.findMany = original
  }
})

test("contact-filtered manual load is counted without changing the pool or revealing contacts", async () => {
  process.env.ROUTE_MANUAL_IMPORT = "1"
  const result = await planForOrganisation({ ...input, contactableOnly: true })
  assert.equal(result.plan, null)
  assert.equal(result.reasons.counts.noContact, 1)
  assert.equal(result.reasons.total, 1)
  assert.deepEqual(result.contactPhones, [])
})
