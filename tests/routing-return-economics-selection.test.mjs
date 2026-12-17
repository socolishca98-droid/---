import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { makeCase, placeOf, REGIONS } from "./routing-fixtures.mjs"
const R = createRequire(import.meta.url)("../.test-build/lib/routing/index.js")
const NOW = new Date("2026-11-02T05:00:00Z")

function fixture(pay) {
  const tile = makeCase(1),
    home = placeOf("Ярославль"),
    far = placeOf("Москва")
  const vehicle = {
    ...tile.vehicle,
    homeBase: home,
    returnBase: home,
    consumptionLPer100: 0,
    cost: {
      ...tile.vehicle.cost,
      driverPay: pay,
      fuelPricePerL: 0,
      maintenancePerKm: 0,
      tiresPerKm: 0,
      tollsPerKm: 0,
      otherPerKm: 0,
    },
  }
  const mk = (id, delivery, amount, exchangeKm = null) => ({
    ...tile.orders[0],
    id,
    pickup: home,
    delivery,
    weightKg: 1000,
    volumeM3: 2,
    exchangeKm,
    rate: { amount, status: "CONFIRMED" },
    window: { pickup: {}, delivery: {} },
  })
  const locals = Array.from({ length: 6 }, (_, i) => mk(`local-${i}`, home, 2000))
  const farOrder = mk("far", far, 50000, 100)
  const settings = {
    ...tile.settings,
    maxLegs: 7,
    maxRouteHours: 150,
    startRadiusKm: 100000,
    consolidationEnabled: false,
    returnMode: "required",
    minHandlingHours: 0.1,
    handlingHoursPerTon: 0,
    preparationHours: 0,
    openingHour: 0,
    drivingLimitHours: 1000,
    restHours: 0,
  }
  return { vehicle, settings, orders: [...locals, farOrder] }
}

test("плата водителю за обратную дорогу учитывается до сокращения списка маршрутов", async () => {
  const { vehicle, settings, orders } = fixture({ kind: "perKm", perKm: 300 })
  const result = await R.planVehicle({ orders, vehicles: [vehicle], settings, regions: REGIONS, now: NOW }, vehicle)
  assert.ok(result.recommended, "прибыльные местные грузы есть, нельзя вернуть пустую рекомендацию")
  assert.deepEqual(new Set(result.recommended.orderIds), new Set(orders.slice(0, 6).map((order) => order.id)))
  assert.equal(result.recommended.economics.netCommittedRub, 12000)
})

test("почасовая оплата водителя на обратной дороге влияет на предварительный выбор", async () => {
  const { vehicle, settings, orders } = fixture({ kind: "perHour", perHour: 4000 })
  orders[6].rate.amount = 20000
  const result = await R.planVehicle({ orders, vehicles: [vehicle], settings, regions: REGIONS, now: NOW }, vehicle)
  assert.ok(result.recommended)
  assert.deepEqual(new Set(result.recommended.orderIds), new Set(orders.slice(0, 6).map((order) => order.id)))
  assert.equal(result.recommended.economics.netCommittedRub, 7200)
})

test("дополнительные смены на возврате учитываются до сокращения вариантов", async () => {
  const { vehicle, settings, orders } = fixture({ kind: "perShift", perShift: 20000 })
  for (const order of orders.slice(0, 6)) order.rate.amount = 5000
  orders[6].rate.amount = 30000
  const shifted = { ...settings, drivingLimitHours: 3 }
  const result = await R.planVehicle(
    { orders, vehicles: [vehicle], settings: shifted, regions: REGIONS, now: NOW },
    vehicle
  )
  assert.ok(result.recommended)
  assert.deepEqual(new Set(result.recommended.orderIds), new Set(orders.slice(0, 6).map((order) => order.id)))
  assert.equal(result.recommended.economics.netCommittedRub, 10000)
})

test("смешанная оплата учитывает и километры, и дополнительные смены на возврате", async () => {
  const { vehicle, settings, orders } = fixture({ kind: "mixed", basePerShift: 10000, perKm: 200 })
  for (const order of orders.slice(0, 6)) order.rate.amount = 5000
  orders[6].rate.amount = 40000
  const shifted = { ...settings, drivingLimitHours: 3 }
  const result = await R.planVehicle(
    { orders, vehicles: [vehicle], settings: shifted, regions: REGIONS, now: NOW },
    vehicle
  )
  assert.ok(result.recommended)
  assert.deepEqual(new Set(result.recommended.orderIds), new Set(orders.slice(0, 6).map((order) => order.id)))
  assert.equal(result.recommended.economics.netCommittedRub, 20000)
})

test("экономика круга совпадает с полным перебором семи грузов", () => {
  const { vehicle, settings, orders } = fixture({ kind: "perKm", perKm: 300 })
  const context = {
    orders,
    vehicle,
    settings,
    now: NOW,
    distance: new R.DistanceEngine({ regions: REGIONS }),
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
  const reference = R.referenceSequential(context)
  assert.ok(reference.best)
  assert.ok(reference.checked > 10000)
  assert.equal(reference.best.economics.netCommittedRub, 12000)
  const found = R.searchSequential(context).sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub)[0]
  assert.ok(found)
  assert.equal(found.economics.netCommittedRub, reference.best.economics.netCommittedRub)
})
