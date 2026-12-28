import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const { planVehicle, DEFAULT_SETTINGS } = await import("../lib/routing/index.ts")
const { fromLoadOrder } = await import("../lib/routing/availability-adapters.ts")
const { assessLoadAvailability } = await import("../lib/routing/load-availability.ts")
const now = new Date("2026-10-22T12:55:00.000Z")
const place = (city, lat, lng) => ({
  id: city,
  city,
  region: "fixture",
  point: { lat, lng },
  timeZone: "Europe/Moscow",
})
const m = place("Москва", 55.7558, 37.6173),
  r = place("Рязань", 54.6269, 39.6916),
  n = place("Нижний Новгород", 56.2965, 43.9361)
const order = (id, pickup, delivery, exchangeKm) => ({
  id,
  organisationId: "synthetic",
  pickup,
  delivery,
  weightKg: 8000,
  volumeM3: 20,
  bodyRequired: ["tent"],
  window: { pickup: {}, delivery: {} },
  rate: { amount: 100000, status: "CONFIRMED", basis: "perTrip" },
  exchangeKm,
})
const orders = [order("A", m, r, 200), order("B", r, n, 400), order("C", n, m, 430)]
orders[1].window.pickup.from = "2026-10-21T23:55:00.000Z"
const v = {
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
test("offline research pool can contain B without claiming confirmation", async () => {
  const b = assessLoadAvailability(fromLoadOrder(orders[1], { origin: "external" }), { now })
  assert.equal(b.sourceStatus, "unknown")
  assert.ok(b.reasons.includes("PICKUP_END_UNKNOWN"))
  const result = await planVehicle(
    {
      orders,
      vehicles: [v],
      settings: {
        ...DEFAULT_SETTINGS,
        returnMode: "required",
        maxRouteHours: 168,
        consolidationEnabled: false,
        minContributionPerKm: 0,
      },
      regions: [],
      now,
      osrmUrl: null,
      fallbackEndpoints: [],
      requestBudget: 0,
      fetchImpl: async () => {
        throw Error("network disabled")
      },
    },
    v
  )
  assert.ok(
    result.variants.some((p) => p.orderIds.join(",") === "A,B,C"),
    JSON.stringify(result.variants.map((p) => p.orderIds))
  )
  console.log(
    "synthetic ABC recommended:",
    result.recommended?.orderIds.join(" → "),
    "net:",
    result.recommended?.economics.netCommittedRub,
    "exact:",
    result.stats.exact
  )
})
