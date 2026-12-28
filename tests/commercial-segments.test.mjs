import "./helpers/ts-resolver.mjs"
// Actual materialize and DistanceEngine; synthetic coordinates, no network.
import test from "node:test"
import assert from "node:assert/strict"
const { materialize, DistanceEngine, DEFAULT_SETTINGS } = await import("../lib/routing/index.ts")
const place = (id, lat, lng) => ({ id, city: id, region: "R", point: { lat, lng }, timeZone: "UTC" })
const a = place("A", 55, 37),
  b = place("B", 55.5, 38),
  c = place("C", 56, 39)
const make = (id, pickup, delivery, exchangeKm) => ({
  id,
  organisationId: "org",
  pickup,
  delivery,
  exchangeKm,
  weightKg: 4000,
  volumeM3: 10,
  bodyRequired: ["tent"],
  window: { pickup: {}, delivery: {} },
  rate: { amount: 100000, status: "CONFIRMED", basis: "perTrip" },
})
const vehicle = {
  id: "truck",
  organisationId: "org",
  plate: "TEST",
  homeBase: a,
  capacityKg: 20000,
  capacityM3: 86,
  body: ["tent"],
  consumptionLPer100: 30,
  consumptionEstimated: false,
  status: "available",
  cost: {
    fuelPricePerL: 70,
    driverPay: { kind: "includedInPerKm" },
    maintenancePerKm: 15,
    tiresPerKm: 0,
    tollsPerKm: 0,
    otherPerKm: 0,
    fixedPerDay: 0,
  },
}
const settings = {
  ...DEFAULT_SETTINGS,
  returnMode: "free",
  maxRouteHours: 300,
  maxLegs: 5,
  maxConcurrentOrders: 3,
  openingHour: 0,
  preparationHours: 0,
  startRadiusKm: 1000,
  pickupDetourKm: 1000,
}
const now = new Date("2026-10-22T12:55:00Z")
function build(orders, moves) {
  const ctx = {
    orders,
    vehicle,
    settings,
    now,
    distance: new DistanceEngine({ regions: [], requestBudget: 0 }),
    stats: {
      consideredStates: 0,
      prunedStates: 0,
      distanceCalls: 0,
      distanceCacheHits: 0,
      elapsedMs: 0,
      exact: false,
      exactSequential: false,
      exactConsolidated: false,
      exactLimit: 0,
      truncations: [],
    },
  }
  const result = materialize(ctx, moves, { model: "consolidated", includeReturn: false, exact: false })
  assert.ok(result.plan, result.infeasible)
  return result.plan
}
const op = (kind, order) => ({ kind, order })

test("declared distance is used once for a full single direct leg", () => {
  const B = make("B", a, c, 400)
  const p = build([B], [op("load", B), op("unload", B)])
  assert.deepEqual(
    p.segments.map((s) => [s.km, s.source]),
    [[400, "exchange"]]
  )
})
test("a sole cargo approaching an intermediate pickup does not use full declared distance", () => {
  const B = make("B", a, c, 400),
    C = make("C", b, b, null)
  const p = build([B, C], [op("load", B), op("load", C), op("unload", C), op("unload", B)])
  assert.equal(p.segments.length, 2)
  assert.ok(p.segments.every((s) => s.source === "estimate"))
  assert.notEqual(p.segments[0].km, 400)
})
test("after unloading one of two cargoes, the remaining partial leg is not full exchange distance", () => {
  const B = make("B", a, c, 400),
    C = make("C", a, b, 120)
  const p = build([B, C], [op("load", B), op("load", C), op("unload", C), op("unload", B)])
  assert.equal(p.segments.length, 2)
  assert.ok(p.segments.every((s) => s.source === "estimate"))
})
test("returning to pickup after an intermediate trip does not reapply the entire declared distance", () => {
  const B = make("B", a, c, 400),
    C = make("C", b, a, 120)
  const p = build([B, C], [op("load", B), op("load", C), op("unload", C), op("unload", B)])
  assert.equal(p.segments.length, 3)
  assert.ok(p.segments.every((s) => s.source === "estimate"))
})
test("next pickup at the delivery of the carried cargo preserves its full distance once", () => {
  const B = make("B", a, b, 120),
    C = make("C", b, c, 220)
  const p = build([B, C], [op("load", B), op("load", C), op("unload", B), op("unload", C)])
  assert.deepEqual(
    p.segments.map((s) => [s.km, s.source]),
    [
      [120, "exchange"],
      [220, "exchange"],
    ]
  )
})
test("zero-distance intermediate stop leaves the original full direct leg eligible exactly once", () => {
  const B = make("B", a, c, 400),
    C = make("C", a, a, null)
  const p = build([B, C], [op("load", B), op("load", C), op("unload", C), op("unload", B)])
  assert.deepEqual(
    p.segments.map((s) => [s.km, s.source]),
    [[400, "exchange"]]
  )
})
test("three carried cargoes use shared road segments, not any full declared distances", () => {
  const B = make("B", a, c, 400),
    C = make("C", a, b, 120),
    D = make("D", a, c, 500)
  const p = build(
    [B, C, D],
    [op("load", B), op("load", C), op("load", D), op("unload", C), op("unload", D), op("unload", B)]
  )
  assert.equal(p.segments.length, 2)
  assert.ok(p.segments.every((s) => s.source === "estimate"))
})
