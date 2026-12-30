import "./helpers/ts-resolver.mjs"
// Synthetic offline characterization, not React, HTTP, Prisma or service integration.
import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, writeFileSync } from "node:fs"
const { isFresh } = await import("../lib/logist-mobile/route-builder.ts")
const { mergeRecentLoads } = await import("../lib/logist-mobile/pool.ts")
const { orderFromAtiRow } = await import("../lib/routing/adapter.ts")
const { planVehicle, validatePlan, DEFAULT_SETTINGS } = await import("../lib/routing/index.ts")
const { requestServerPlan } = await import("../lib/routing/client.ts")
const { rememberCache, diagnosticRecord, diagnoseAvailability, runAvailabilityShadow } =
  await import("../lib/routing/availability-diagnostics.ts")
const { assessLoadAvailability } = await import("../lib/routing/load-availability.ts")
const { classifyCandidate } = await import("../lib/routing/candidate-classifier.ts")
const { fromAtiCache } = await import("../lib/routing/availability-adapters.ts")

process.env.NODE_ENV = "development"
let shadowFlag = "1"
globalThis.window = { sessionStorage: { getItem: () => shadowFlag } }
const now = new Date("2026-10-22T12:55:00.000Z"),
  ttl = "2026-10-23T12:55:00.000Z"
const m = {
  id: "Москва",
  city: "Москва",
  region: "fixture",
  point: { lat: 55.7558, lng: 37.6173 },
  timeZone: "Europe/Moscow",
}
const r = {
  id: "Рязань",
  city: "Рязань",
  region: "fixture",
  point: { lat: 54.6269, lng: 39.6916 },
  timeZone: "Europe/Moscow",
}
const n = {
  id: "Нижний Новгород",
  city: "Нижний Новгород",
  region: "fixture",
  point: { lat: 56.2965, lng: 43.9361 },
  timeZone: "Europe/Moscow",
}
const vehicle = {
  id: "test-vehicle",
  organisationId: "synthetic",
  plate: "TEST",
  homeBase: m,
  capacityKg: 20000,
  capacityM3: 86,
  body: ["tent"],
  consumptionLPer100: 30,
  consumptionEstimated: false,
  status: "available",
  cost: {
    fuelPricePerL: 70,
    driverPay: { kind: "perKm", perKm: 5 },
    maintenancePerKm: 8,
    tiresPerKm: 1,
    tollsPerKm: 0,
    otherPerKm: 1,
    fixedPerDay: 0,
  },
}
const uiVehicle = {
  id: vehicle.id,
  plate: vehicle.plate,
  type: "Тент",
  capacity: 20000,
  volume: 86,
  status: "available",
  fuelConsumptionPer100: 30,
  operatingCostPerKm: 15,
}
// 400 km permits the estimated 391 km AC reposition; identical in all four scenarios.
const settings = {
  ...DEFAULT_SETTINGS,
  returnMode: "required",
  maxRouteHours: 168,
  consolidationEnabled: false,
  minContributionPerKm: 0,
  startRadiusKm: 300,
  pickupDetourKm: 400,
}
const spec = [
  ["A", m, r, 200, null],
  ["B", r, n, 400, "2026-10-21T23:55:00.000Z"],
  ["C", n, m, 430, null],
]
const loads = spec.map(([id, from, to, distance, loadingDate]) => ({
  id: "cache-" + id,
  loadId: id,
  fromCity: from.city,
  toCity: to.city,
  fromPoint: from.point,
  toPoint: to.point,
  weightKg: 8000,
  volumeM3: 20,
  cargoType: "синтетический груз",
  truckType: "Тент",
  priceRub: 100000,
  priceStatus: "CONFIRMED",
  priceWithNds: null,
  distanceKm: distance,
  firmName: null,
  firmUrl: null,
  contactPhone: null,
  loadingDate,
  scannedAt: "2026-10-22T12:54:00.000Z",
  status: "new",
}))
const [A, B, C] = loads
const row = (l) => ({
  id: l.id,
  atiLoadId: l.loadId,
  status: l.status,
  loadingDate: l.loadingDate,
  scannedAt: l.scannedAt,
  expiresAt: ttl,
})
for (const l of loads) rememberCache(l, row(l))
const Bnew = rememberCache({ ...B, scannedAt: now.toISOString() }, row({ ...B, scannedAt: now.toISOString() }))
const Bdup = rememberCache({ ...Bnew, id: "duplicate-B" }, row({ ...Bnew, id: "duplicate-B" }))
const scenarios = [
  { name: "initial-only", initial: [A, B, C], found: [], extra: [] },
  { name: "found-only", initial: [A, C], found: [B], extra: [] },
  { name: "rediscovery-extra", initial: [A, B, C], found: [], extra: [Bnew] },
  { name: "simultaneous-duplicates", initial: [A, B, C], found: [Bnew, Bdup], extra: [Bnew] },
]
const ids = (xs) => xs.map((x) => x.loadId)
// Page behavior reproduced for these fixtures: status/freshness/city, merge by id,
// fingerprint ati:loadId (found path only), then build merge by id. All points present.
function assembly(s) {
  const usable = s.initial.filter(
    (x) => x.status === "new" && isFresh(x, now) && x.fromCity !== "—" && x.toCity !== "—"
  )
  const merged = s.found.length ? mergeRecentLoads(usable, s.found) : usable
  const seen = new Set()
  const dedup = s.found.length
    ? merged.filter((x) => {
        const key = `ati:${x.loadId}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
    : merged
  const pool = mergeRecentLoads(dedup, s.extra)
  return { usable, merged, dedup, pool }
}
const toOrder = (l) => {
  const s = spec.find((x) => x[0] === l.loadId)
  const x = orderFromAtiRow(
    {
      atiLoadId: l.loadId,
      organisationId: "synthetic",
      routeFrom: l.fromCity,
      routeTo: l.toCity,
      distance: l.distanceKm,
      weight: l.weightKg,
      volume: l.volumeM3,
      truckType: l.truckType,
      price: l.priceRub,
      priceStatus: "CONFIRMED",
      loadingDate: l.loadingDate,
      unloadingDate: null,
    },
    new Map(),
    undefined,
    { pickup: s[1], delivery: s[2] }
  )
  assert.ok(x.order, JSON.stringify(x.problems))
  return x.order
}
function options(pool) {
  return {
    startCity: m.city,
    startPoint: m.point,
    returnCity: m.city,
    returnPoint: m.point,
    loads: pool,
    vehicles: [uiVehicle],
    vehicleId: uiVehicle.id,
    fuelPriceRubPerL: 70,
    operatingCostPerKmRub: 15,
    now,
    maxHours: 168,
    startRadiusKm: 300,
    detourKm: 400,
    minProfitPerKm: 0,
    allowOneWay: false,
    contactableOnly: false,
    keepIds: [],
    excludeIds: [],
    agreedPrices: {},
  }
}
const raw = JSON.parse(JSON.stringify(row(B)))
const assessed = assessLoadAvailability(fromAtiCache(raw), { now })
const guards = { access: "unknown", demo: "unknown", excludedLocally: "unknown", logistRejected: "unknown" }
const bDiagnostic = { assessment: assessed, classification: classifyCandidate(assessed, guards), guards }
const results = []
for (const s of scenarios)
  test(`ABC economic path ${s.name}`, async () => {
    assert.equal(isFresh(B, now), false)
    assert.equal(B.status === "new", true)
    const assembled = assembly(s),
      pool = assembled.pool
    assert.equal(pool.filter((x) => x.loadId === "B").length, s.name === "initial-only" ? 0 : 1)
    const initialSnapshot = JSON.stringify({ initial: s.initial, found: s.found, extra: s.extra, vehicle: uiVehicle })
    let preliminaryBody
    await requestServerPlan(options(pool), async (_url, init) => {
      preliminaryBody = JSON.parse(init.body)
      return { ok: true, json: async () => ({ ok: false, message: "synthetic stop" }) }
    })
    const selected = preliminaryBody.selectedIds
    assert.deepEqual(selected, ids(pool))
    assert.equal(new Set(selected).size, selected.length)
    const orders = selected.map((id) => toOrder(pool.find((x) => x.loadId === id)))
    assert.deepEqual(
      orders.map((o) => o.id),
      selected
    )
    const plan = await planVehicle(
      {
        orders,
        vehicles: [vehicle],
        settings,
        regions: [],
        now,
        osrmUrl: null,
        fallbackEndpoints: [],
        requestBudget: 0,
        fetchImpl: async () => {
          throw Error("network prohibited")
        },
      },
      vehicle
    )
    const rec = plan.recommended
    assert.ok(rec, "expected actual core recommendation")
    assert.equal(new Set(rec.orderIds).size, rec.orderIds.length)
    const validation = validatePlan(rec, orders, vehicle, settings)
    assert.equal(validation.ok, true, JSON.stringify(validation))
    const payload = JSON.parse(
      JSON.stringify({
        ok: true,
        perVehicle: [
          {
            vehicleId: vehicle.id,
            organisationId: "synthetic",
            recommended: rec,
            variants: [rec],
            rejected: plan.rejected ?? [],
          },
        ],
      })
    )
    const modes = {}
    for (const mode of ["off", "on", "throw"]) {
      shadowFlag = mode === "off" ? "0" : "1"
      let shadowCalls = 0,
        selectionCalls = 0
      const independentlyAssembled = assembly(s)
      runAvailabilityShadow(mode !== "off", independentlyAssembled.pool, now, diagnosticRecord, () => {
        shadowCalls++
        if (mode === "throw") throw Error("sink")
      })
      const call = async (offline) => {
        let body
        const result = await requestServerPlan(
          options(independentlyAssembled.pool),
          async (_url, init) => {
            body = JSON.parse(init.body)
            if (offline) throw Error("synthetic offline")
            return { ok: true, status: 200, json: async () => payload }
          },
          mode === "off"
            ? undefined
            : {
                now,
                sink: () => {
                  selectionCalls++
                  if (mode === "throw") throw Error("selection sink")
                },
              }
        )
        return { body, result }
      }
      const server = await call(false),
        fallback = await call(true)
      modes[mode] = { pool: independentlyAssembled.pool, server, fallback }
      assert.equal(shadowCalls, mode === "off" ? 0 : 1)
      assert.equal(selectionCalls, mode === "off" ? 0 : 2)
    }
    shadowFlag = "1"
    assert.deepEqual(modes.on, modes.off)
    assert.deepEqual(modes.throw, modes.off)
    assert.equal(modes.off.server.result.origin, "server")
    assert.equal(modes.off.fallback.result.origin, "local")
    assert.ok(modes.off.server.result.variants.length > 0, "client must map real kernel plan in synthetic reply")
    assert.equal(modes.off.server.result.variants[0].route.vehicle.id, vehicle.id)
    assert.equal(
      JSON.stringify({ initial: s.initial, found: s.found, extra: s.extra, vehicle: uiVehicle }),
      initialSnapshot
    )
    const summary = diagnoseAvailability(pool, now, diagnosticRecord)
    results.push({
      scenario: s.name,
      initial: ids(s.initial),
      bFresh: isFresh(B, now),
      bStatusNew: B.status === "new",
      usable: ids(assembled.usable),
      found: ids(s.found),
      foundInternal: s.found.map((x) => x.id),
      extra: ids(s.extra),
      merged: ids(assembled.merged),
      mergedInternal: assembled.merged.map((x) => x.id),
      dedup: ids(assembled.dedup),
      pool: ids(pool),
      selected,
      orders,
      diagnosticB: bDiagnostic,
      poolDiagnostic: summary,
      core: { recommended: rec, validation, stats: plan.stats, rejected: plan.rejected },
      shadow: modes,
    })
    if (results.length === scenarios.length) {
      mkdirSync("artifacts/stage-1.3b", { recursive: true })
      writeFileSync(
        "artifacts/stage-1.3b/abc-economic-paths-13b.json",
        JSON.stringify(
          {
            now,
            places: { m, r, n },
            vehicle,
            uiVehicle,
            settings,
            controls: {
              maxHours: 168,
              startRadiusKm: 300,
              detourKm: 400,
              allowOneWay: false,
              contactableOnly: false,
              keepIds: [],
              excludeIds: [],
              osrmUrl: null,
              fallbackEndpoints: [],
              requestBudget: 0,
            },
            results,
          },
          null,
          2
        ) + "\n"
      )
    }
  })

test("the four paths yield actual AC versus ABC without double use; fallback independently rejects B", () => {
  assert.equal(results.length, 4)
  for (const [i, x] of results.entries()) {
    assert.deepEqual(x.usable, ["A", "C"])
    assert.deepEqual(x.selected, i === 0 ? ["A", "C"] : ["A", "C", "B"])
    assert.deepEqual(x.core.recommended.orderIds, i === 0 ? ["A", "C"] : ["A", "B", "C"])
    const f = x.shadow.off.fallback.result.variants[0].route
    assert.deepEqual(
      f.legs.map((l) => l.load.loadId),
      ["A", "C"]
    )
    assert.equal(
      f.excluded.filter((e) => e.load.loadId === "B" && e.reason === "дата загрузки прошла").length,
      i === 0 ? 0 : 1
    )
    assert.equal(x.core.recommended.vehicleId, vehicle.id)
    assert.equal(f.vehicle.id, vehicle.id)
  }
  assert.deepEqual(results[3].merged, ["A", "C", "B", "B"])
  assert.deepEqual(results[3].dedup, ["A", "C", "B"])
})
