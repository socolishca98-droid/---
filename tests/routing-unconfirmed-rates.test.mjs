import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { makeCase } from "./routing-fixtures.mjs"

const require = createRequire(import.meta.url)
const R = require("../.test-build/lib/routing/index.js")
const VIEW = require("../.test-build/lib/routing/view.js")
const now = new Date("2026-11-02T05:00:00Z")

async function run(tile, orders) {
  return R.planVehicle({ orders, vehicles: [tile.vehicle], settings: tile.settings, regions: [], now }, tile.vehicle)
}

test("оценки 110 000 за два груза и отсутствующая цена не становятся прибылью", async () => {
  const tile = makeCase(3)
  const orders = tile.orders.slice(0, 3).map((o, index) => ({
    ...o,
    rate:
      index < 2
        ? { ...o.rate, amount: 110000, status: "ESTIMATED" }
        : { ...o.rate, amount: 0, status: "NEGOTIATION_REQUIRED" },
  }))
  const result = await run(tile, orders)
  assert.equal(result.variants.length, 0)
  assert.equal(result.recommended, null)
  assert.deepEqual(new Set(result.unpriced.map((item) => item.orderId)), new Set(orders.map((o) => o.id)))
})

test("согласованная ставка участвует в расчёте и выводится на плече вместо старой цены", async () => {
  const tile = makeCase(3)
  const original = tile.orders[0]
  const order = { ...original, rate: { ...original.rate, amount: 125000, basis: "perTrip", status: "CONFIRMED" } }
  const result = await run(tile, [order])
  const plan = result.recommended ?? result.variants[0]
  assert.ok(plan)
  const load = {
    id: order.id,
    loadId: order.id,
    fromCity: order.pickup.city,
    toCity: order.delivery.city,
    weightKg: order.weightKg,
    volumeM3: order.volumeM3,
    cargoType: null,
    priceRub: 0,
    priceWithNds: null,
    distanceKm: order.exchangeKm,
    firmName: null,
    firmUrl: null,
    contactPhone: null,
    loadingDate: null,
    status: "new",
    fromPoint: order.pickup.point,
    toPoint: order.delivery.point,
  }
  const route = VIEW.variantsFromServer(
    { perVehicle: [{ ...result, variants: [plan], recommended: plan }] },
    {
      loads: [load],
      vehicles: [tile.vehicle],
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      maxHours: 72,
    }
  )[0].route
  assert.equal(route.legs[0].revenue, 125000)
  assert.equal(route.totalRevenue, 125000)
  assert.equal(
    route.legs.reduce((sum, leg) => sum + leg.revenue, 0),
    route.totalRevenue
  )
})

test("ставка за километр выводится выручкой за фактический пробег заказа", async () => {
  const tile = makeCase(3)
  const order = {
    ...tile.orders[0],
    rate: { ...tile.orders[0].rate, amount: 500, basis: "perKm", status: "CONFIRMED" },
  }
  const result = await run(tile, [order])
  const plan = result.recommended ?? result.variants[0]
  assert.ok(plan)
  assert.equal(plan.orderRevenues[0].amount, plan.economics.revenue)
  assert.notEqual(plan.orderRevenues[0].amount, 500)
})

test("в браузерном резервном расчёте оценка не превращается в ставку объявления", () => {
  const { loadPrice } = require("../.test-build/lib/logist-mobile/route-builder.js")
  assert.equal(loadPrice({ priceRub: 110000, priceWithNds: null, priceStatus: "ESTIMATED" }), 0)
  assert.equal(loadPrice({ priceRub: 110000, priceWithNds: null, priceStatus: "UNKNOWN" }), 0)
  assert.equal(loadPrice({ priceRub: 125000, priceWithNds: null, priceStatus: "CONFIRMED" }), 125000)
})

test("старый ответ без сумм плеч не показывает противоречивый итог", async () => {
  const tile = makeCase(3)
  const order = tile.orders[0]
  const result = await run(tile, [order])
  const actual = result.recommended ?? result.variants[0]
  const plan = { ...actual, orderRevenues: undefined }
  const load = {
    id: order.id,
    loadId: order.id,
    fromCity: order.pickup.city,
    toCity: order.delivery.city,
    weightKg: order.weightKg,
    volumeM3: order.volumeM3,
    cargoType: null,
    priceRub: 0,
    priceWithNds: null,
    distanceKm: null,
    firmName: null,
    firmUrl: null,
    contactPhone: null,
    loadingDate: null,
    status: "new",
  }
  const variants = VIEW.variantsFromServer(
    { perVehicle: [{ ...result, variants: [plan], recommended: plan }] },
    {
      loads: [load],
      vehicles: [tile.vehicle],
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      maxHours: 72,
    }
  )
  assert.deepEqual(variants, [])
})

test("округление ставок за километр сохраняет сумму плеч равной общей выручке", async () => {
  const tile = makeCase(3)
  const orders = tile.orders.map((o, i) => ({
    ...o,
    rate: { ...o.rate, amount: 500.13 + i * 0.07, basis: "perKm", status: "CONFIRMED" },
  }))
  const result = await run(tile, orders)
  assert.ok(result.variants.length)
  for (const plan of result.variants) {
    assert.ok(plan.orderRevenues.every((entry) => Number.isInteger(entry.amount)))
    assert.equal(
      plan.orderRevenues.reduce((sum, entry) => sum + entry.amount, 0),
      plan.economics.revenue
    )
  }
})
