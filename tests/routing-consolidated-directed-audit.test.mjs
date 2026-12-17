import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { makeConsolidatedCase, placeOf } from "./consolidated-fixtures.mjs"
const R = createRequire(import.meta.url)("../.test-build/lib/routing/index.js")
const NOW = new Date("2026-11-02T05:00:00Z")
const stats = () => ({
  consideredStates: 0,
  prunedStates: 0,
  distanceCalls: 0,
  distanceCacheHits: 0,
  elapsedMs: 0,
  exact: true,
  exactSequential: true,
  exactConsolidated: true,
  exactLimit: 12,
  truncations: [],
})

function directedFixture() {
  const places = ["Ярославль", "Кострома", "Иваново", "Владимир", "Москва", "Тула", "Рязань"].map(placeOf)
  const matrix = [
    [0, 188, 759, 231, 600, 682, 270],
    [305, 0, 944, 932, 261, 938, 679],
    [691, 942, 0, 856, 662, 728, 822],
    [891, 572, 756, 0, 293, 437, 152],
    [19, 639, 824, 928, 0, 783, 353],
    [589, 436, 579, 763, 491, 0, 546],
    [142, 629, 344, 194, 218, 771, 0],
  ]
  const tile = makeConsolidatedCase(1, "same-origin")
  const vehicle = {
    ...tile.vehicle,
    homeBase: places[0],
    returnBase: places[0],
    consumptionLPer100: 0,
    cost: {
      ...tile.vehicle.cost,
      maintenancePerKm: 20,
      tiresPerKm: 0,
      otherPerKm: 0,
      tollsPerKm: 0,
      driverPay: { kind: "perTrip", perTrip: 0 },
    },
  }
  const orders = [24565, 98141, 23278].map((amount, i) => ({
    ...tile.orders[0],
    id: `o${i}`,
    pickup: places[1 + i * 2],
    delivery: places[2 + i * 2],
    rate: { amount, status: "CONFIRMED" },
    weightKg: 1000,
    volumeM3: 1,
    exchangeKm: null,
    window: { pickup: {}, delivery: {} },
  }))
  const settings = {
    ...tile.settings,
    returnMode: "required",
    maxLegs: 3,
    maxConcurrentOrders: 3,
    openingHour: 0,
    drivingLimitHours: 100000,
    maxRouteHours: 100000,
    startRadiusKm: 100000,
    pickupDetourKm: 100000,
  }
  const distance = {
    segment(a, b) {
      const km = matrix[places.findIndex((p) => p.id === a.id)][places.findIndex((p) => p.id === b.id)]
      return { km, hours: km / 60, osrmHours: null, source: "osrm", confidence: "measured", tollsRub: null }
    },
  }
  return { vehicle, orders, settings, distance, now: NOW, stats: stats() }
}

test("неравные направления и обходы не завышают границу прибыли сборного поиска", () => {
  const context = directedFixture()
  const reference = R.referenceConsolidated(context).best
  const best = R.searchConsolidated(context)[0]
  assert.ok(reference && best)
  assert.equal(reference.economics.netCommittedRub, 92399)
  assert.equal(best.economics.netCommittedRub, reference.economics.netCommittedRub)
})

test("сборка проверяет радиус подъезда по порожнему, а не гружёному расстоянию", () => {
  const tile = makeConsolidatedCase(1, "same-origin")
  const base = placeOf("Ярославль"),
    pickup = placeOf("Москва"),
    delivery = placeOf("Владимир")
  const orders = [0, 1].map((i) => ({
    ...tile.orders[i],
    id: `radius-${i}`,
    pickup,
    delivery,
    weightKg: 1000,
    volumeM3: 5,
    exchangeKm: null,
    rate: { amount: 500000, status: "CONFIRMED" },
    window: { pickup: {}, delivery: {} },
  }))
  const settings = {
    ...tile.settings,
    returnMode: "required",
    maxLegs: 2,
    maxConcurrentOrders: 2,
    startRadiusKm: 200,
    pickupDetourKm: 10000,
    maxRouteHours: 1000,
    drivingLimitHours: 1000,
    openingHour: 0,
  }
  const distance = {
    segment(a, b, mode) {
      const km = a.id === b.id ? 0 : mode === "deadhead" ? 100 : 900
      return { km, hours: km / 60, osrmHours: null, source: "osrm", confidence: "measured", tollsRub: null }
    },
  }
  const context = {
    orders,
    settings,
    vehicle: { ...tile.vehicle, homeBase: base, returnBase: base },
    distance,
    now: NOW,
    stats: stats(),
  }
  const reference = R.referenceConsolidated(context).best
  const result = R.searchConsolidated(context, { requiredIds: orders.map((o) => o.id) })
  assert.ok(reference)
  assert.ok(result.length, "подъезд 100 км укладывается в радиус 200 км")
  assert.equal(result[0].economics.netCommittedRub, reference.economics.netCommittedRub)
})
