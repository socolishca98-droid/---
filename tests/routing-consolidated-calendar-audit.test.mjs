import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { makeConsolidatedCase, REGIONS } from "./consolidated-fixtures.mjs"
const R = createRequire(import.meta.url)("../.test-build/lib/routing/index.js")
const NOW = new Date("2026-11-02T05:00:00.000Z")

function fixture() {
  const tile = makeConsolidatedCase(4, "same-origin")
  const from = (value) => (value ? new Date(value).toISOString() : null)
  const windows = [
    { pickup: { from: from("2026-11-02T14:00:00Z") }, delivery: {} },
    { pickup: { from: from("2026-11-03T19:00:00Z") }, delivery: {} },
    { pickup: { from: from("2026-11-03T03:00:00Z") }, delivery: { from: from("2026-11-04T02:00:00Z") } },
  ]
  const orders = tile.orders.slice(0, 3).map((order, index) => ({ ...order, window: windows[index] }))
  const settings = {
    ...tile.settings,
    maxLegs: 3,
    startRadiusKm: 100000,
    pickupDetourKm: 100000,
    maxRouteHours: 120,
    drivingLimitHours: 9,
    restHours: 11,
    openingHour: 8,
    returnMode: "required",
  }
  const vehicle = {
    ...tile.vehicle,
    cost: { ...tile.vehicle.cost, driverPay: { kind: "perHour", perHour: 4000 }, tollsPerKm: 0 },
  }
  return { orders, settings, vehicle }
}

test("сборка: окна и почасовая оплата не отсекают более выгодный порядок грузов", () => {
  const { orders, settings, vehicle } = fixture()
  const context = {
    orders,
    settings,
    vehicle,
    distance: new R.DistanceEngine({ regions: REGIONS }),
    now: NOW,
    stats: {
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
    },
  }
  const reference = R.referenceConsolidated(context).best
  const result = R.searchConsolidated(context).sort(
    (a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub
  )[0]
  assert.ok(reference && result)
  assert.equal(
    result.economics.netCommittedRub,
    reference.economics.netCommittedRub,
    "эталон перебирает все допустимые порядки операций без отсечений"
  )
})

test("сборка: при ставке за километр нельзя сравнивать состояния только по общему пробегу", () => {
  const tile = makeConsolidatedCase(2, "scattered")
  const windows = [
    { pickup: { from: "2026-11-02T19:00:00Z" }, delivery: {} },
    { pickup: {}, delivery: {} },
    { pickup: { from: "2026-11-03T07:00:00Z" }, delivery: { from: "2026-11-04T01:00:00Z" } },
  ]
  const orders = tile.orders
    .slice(0, 3)
    .map((order, index) => ({
      ...order,
      window: windows[index],
      rate: { amount: [101, 112, 116][index], basis: "perKm", status: "CONFIRMED" },
    }))
  const settings = {
    ...tile.settings,
    maxLegs: 3,
    startRadiusKm: 100000,
    pickupDetourKm: 100000,
    maxRouteHours: 120,
    drivingLimitHours: 9,
    restHours: 11,
    openingHour: 8,
    returnMode: "required",
  }
  const vehicle = {
    ...tile.vehicle,
    cost: { ...tile.vehicle.cost, driverPay: { kind: "perShift", perShift: 15000 }, tollsPerKm: 0 },
  }
  const context = {
    orders,
    settings,
    vehicle,
    distance: new R.DistanceEngine({ regions: REGIONS }),
    now: NOW,
    stats: {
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
    },
  }
  const reference = R.referenceConsolidated(context).best
  const result = R.searchConsolidated(context).sort(
    (a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub
  )[0]
  assert.ok(reference && result)
  assert.equal(result.economics.netCommittedRub, reference.economics.netCommittedRub)
})

test("открытая сборка не отсекается из-за несуществующего возврата", () => {
  const tile = makeConsolidatedCase(173, "scattered")
  const windows = [
    { pickup: { from: "2026-11-03T02:00:00Z" }, delivery: {} },
    { pickup: {}, delivery: {} },
    { pickup: {}, delivery: { from: "2026-11-04T04:00:00Z" } },
  ]
  const orders = tile.orders.slice(0, 3).map((order, index) => ({ ...order, window: windows[index] }))
  const settings = {
    ...tile.settings,
    maxLegs: 3,
    startRadiusKm: 100000,
    pickupDetourKm: 100000,
    maxRouteHours: 120,
    drivingLimitHours: 9,
    restHours: 11,
    openingHour: 8,
    returnMode: "free",
  }
  const vehicle = {
    ...tile.vehicle,
    cost: { ...tile.vehicle.cost, driverPay: { kind: "perShift", perShift: 15000 }, tollsPerKm: 0 },
  }
  const context = {
    orders,
    settings,
    vehicle,
    distance: new R.DistanceEngine({ regions: REGIONS }),
    now: NOW,
    stats: {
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
    },
  }
  const reference = R.referenceConsolidated(context).best
  const result = R.searchConsolidated(context).sort(
    (a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub
  )[0]
  assert.ok(reference && result)
  assert.equal(result.economics.netCommittedRub, reference.economics.netCommittedRub)
  assert.equal(result.returned.kind, "none")
})

test("неполный перебор одного набора не позволяет доказать оптимум всей сборной модели", () => {
  const tile = makeConsolidatedCase(5, "scattered")
  const orders = tile.orders.slice(0, 4)
  const settings = {
    ...tile.settings,
    maxLegs: 4,
    startRadiusKm: 100000,
    pickupDetourKm: 100000,
    maxRouteHours: 200,
    openingHour: 0,
    returnMode: "required",
  }
  const engine = new R.DistanceEngine({ regions: REGIONS })
  const segment = engine.segment.bind(engine)
  engine.segment = (...args) => ({ ...segment(...args), source: "osrm", confidence: "measured" })
  const context = {
    orders,
    settings,
    vehicle: tile.vehicle,
    distance: engine,
    now: NOW,
    stats: {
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
    },
  }
  const result = R.searchConsolidated(context)
  assert.ok(result.length > 0)
  assert.ok(result[0].orderIds.length <= 3, "лучший найденный набор сам допускает полный перебор")
  assert.ok(context.stats.truncations.some((reason) => reason.includes("порядки сборки")))
  assert.ok(result.every((plan) => !plan.exact && plan.optimality !== "proven"))
})

test("широкая сборка из шести обязательных грузов достраивается и честно помечается неполной", () => {
  const tile = makeConsolidatedCase(1, "same-origin")
  const orders = Array.from({ length: 6 }, (_, index) => ({
    ...tile.orders[0],
    id: `required-${index}`,
    weightKg: 100,
    volumeM3: 1,
    rate: { amount: 100, basis: "perKm", status: "CONFIRMED" },
  }))
  const settings = {
    ...tile.settings,
    maxLegs: 6,
    maxConcurrentOrders: 4,
    startRadiusKm: 100000,
    pickupDetourKm: 100000,
    maxRouteHours: 500,
    openingHour: 0,
  }
  const context = {
    orders,
    settings,
    vehicle: tile.vehicle,
    distance: new R.DistanceEngine({ regions: REGIONS }),
    now: NOW,
    stats: {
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
    },
  }
  const result = R.searchConsolidated(context, { requiredIds: orders.map((order) => order.id) })
  assert.ok(result.length > 0, "бюджет не должен расходоваться целиком до завершения первого варианта")
  assert.equal(result[0].orderIds.length, 6)
  assert.equal(result[0].exact, false)
  assert.ok(context.stats.truncations.some((reason) => reason.includes("ширина поиска")))
})
