import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
const require = createRequire(import.meta.url)
const R = require("../.test-build/lib/routing/index.js")
const VIEW = require("../.test-build/lib/routing/view.js")

const city = (id, lat, lng) => ({ id, city: id, region: null, timeZone: "Europe/Moscow", point: { lat, lng } })
const yaroslavl = city("Ярославль", 57.626, 39.884)
const nizhny = city("Нижний Новгород", 56.3269, 44.0059)
const kazan = city("Казань", 55.7963, 49.1088)
const settings = {
  ...R.DEFAULT_SETTINGS,
  maxRouteHours: 180,
  startRadiusKm: 100,
  pickupDetourKm: 150,
  maxConcurrentOrders: 2,
  minContributionPerKm: 0,
  returnMode: "preferred",
}
const vehicle = {
  id: "truck",
  organisationId: "org-a",
  plate: "ТЕСТ",
  homeBase: yaroslavl,
  capacityKg: 10000,
  capacityM3: 40,
  body: ["tent"],
  consumptionLPer100: 22,
  consumptionEstimated: false,
  status: "available",
  cost: {
    fuelPricePerL: 65,
    driverPay: { kind: "perShift", perShift: 6000 },
    maintenancePerKm: 5,
    tiresPerKm: 2,
    tollsPerKm: 0,
    otherPerKm: 1,
    fixedPerDay: 0,
  },
}
const order = (id, pickup, delivery, weightKg, volumeM3, amount) => ({
  id,
  organisationId: "org-a",
  pickup,
  delivery,
  weightKg,
  volumeM3,
  bodyRequired: ["tent"],
  rate: { amount, status: "CONFIRMED" },
  window: { pickup: {}, delivery: {} },
  exchangeKm: null,
})
const input = () => [
  order("nn", yaroslavl, nizhny, 4000, 15, 70000),
  order("kzn", yaroslavl, kazan, 5000, 20, 110000),
  order("return", kazan, yaroslavl, 8000, 30, 120000),
]
const now = new Date("2026-11-02T05:00:00Z")
const plan = (orders, truck = vehicle) =>
  R.planVehicle({ orders, vehicles: [truck], settings, regions: [], now }, truck)

test("автоматическая сборка: два груза из Ярославля, частичная выгрузка в Нижнем, Казань и обратка на базу", async () => {
  const orders = input()
  const result = await plan(orders)
  const found = result.variants.find(
    (p) => p.orderIds.length === 3 && p.capacity.some((s) => s.items.includes("nn") && s.items.includes("kzn"))
  )
  assert.ok(
    found,
    JSON.stringify(
      result.variants.map((p) => ({ ids: p.orderIds, stops: p.stops.map((s) => `${s.kind}:${s.orderId}`) }))
    )
  )
  assert.deepEqual(
    found.stops.filter((s) => s.orderId).map((s) => `${s.kind}:${s.orderId}`),
    ["load:nn", "load:kzn", "unload:nn", "unload:kzn", "load:return", "unload:return"]
  )
  assert.equal(found.returned.kind, "loaded")
  assert.ok(found.capacity.every((s) => s.kg <= 10000 && s.m3 <= 40))
  assert.equal(R.validatePlan(found, orders, vehicle, settings).ok, true)
  const loads = orders.map((o) => ({
    id: o.id,
    loadId: o.id,
    fromCity: o.pickup.city,
    toCity: o.delivery.city,
    weightKg: o.weightKg,
    volumeM3: o.volumeM3,
    priceRub: o.rate.amount,
    status: "new",
    fromPoint: o.pickup.point,
    toPoint: o.delivery.point,
  }))
  const serialized = {
    ...found,
    schedule: {
      ...found.schedule,
      startAt: found.schedule.startAt.toISOString(),
      endAt: found.schedule.endAt.toISOString(),
    },
    stops: found.stops.map((s) => ({
      ...s,
      arriveAt: s.arriveAt.toISOString(),
      startAt: s.startAt.toISOString(),
      endAt: s.endAt.toISOString(),
    })),
  }
  const view = VIEW.variantsFromServer(
    { perVehicle: [{ ...result, recommended: serialized, variants: [serialized] }] },
    { loads, vehicles: [vehicle], startCity: yaroslavl.city, startPoint: yaroslavl.point, maxHours: 180 }
  )[0].route
  assert.deepEqual(
    view.operations.map((op) => `${op.kind}:${op.loadId}`),
    ["load:nn", "load:kzn", "unload:nn", "unload:kzn", "load:return", "unload:return"]
  )
})

test("автоматическая сборка: два груза не могут ехать одновременно при превышении веса или объёма", async () => {
  for (const [weight, volume] of [
    [6000, 20],
    [5000, 30],
  ]) {
    const orders = input()
    orders[0].weightKg = weight
    orders[0].volumeM3 = volume
    const result = await plan(orders)
    for (const route of result.variants) {
      assert.ok(route.capacity.every((s) => s.kg <= vehicle.capacityKg && s.m3 <= vehicle.capacityM3))
      assert.ok(!route.capacity.some((s) => s.items.includes("nn") && s.items.includes("kzn")))
    }
  }
})

test("обратка остаётся кандидатом при большом пуле погрузок у базы", async () => {
  const orders = input()
  for (let i = 0; i < 16; i++) {
    const dest = city(`отвлечение-${i}`, 56.4 + i * 0.015, 42.0 + i * 0.01)
    orders.push(order(`decoy-${i}`, yaroslavl, dest, 9000, 35, 1000 + i))
  }
  const result = await plan(orders)
  assert.ok(
    result.variants.some(
      (p) =>
        p.orderIds.includes("nn") &&
        p.orderIds.includes("kzn") &&
        p.orderIds.includes("return") &&
        p.capacity.some((s) => s.items.includes("nn") && s.items.includes("kzn"))
    ),
    JSON.stringify(result.variants.map((p) => p.orderIds))
  )
})

test("совместная загрузка неизвестного веса или объёма запрещена и независимой проверкой", async () => {
  const orders = input()
  const original = (await plan(orders)).variants.find((p) =>
    p.capacity.some((s) => s.items.includes("nn") && s.items.includes("kzn"))
  )
  assert.ok(original)
  for (const [field, value] of [
    ["weightKg", null],
    ["volumeM3", null],
    ["weightKg", 0],
    ["volumeM3", 0],
  ]) {
    const unknown = input()
    unknown[0][field] = value
    const route = await plan(unknown)
    assert.ok(
      route.variants.every((p) => p.capacity.every((s) => !(s.items.includes("nn") && s.items.includes("kzn"))))
    )
    assert.equal(R.validatePlan(original, unknown, vehicle, settings).ok, false)
    const profile = R.capacityProfile(
      [
        { kind: "load", order: unknown[0] },
        { kind: "load", order: unknown[1] },
      ],
      vehicle
    )
    assert.equal(profile.feasible, false)
    const check = R.canCarryTogether(unknown.slice(0, 2), vehicle)
    assert.equal(check.feasible, true)
    assert.notDeepEqual(
      check.order.map((s) => s.kind),
      ["load", "load", "unload", "unload"]
    )
  }
})

test("додобор использует успешный поиск даже при ошибке второго, обратка первая, без дублей", () => {
  const { mergeExtensionResults } = require("../.test-build/lib/routing/extension-pool.js")
  const nearby = { ok: true, rows: [{ id: "near" }, { id: "same" }] }
  const home = { ok: true, rows: [{ id: "return" }, { id: "same" }, { id: "old" }] }
  assert.deepEqual(
    mergeExtensionResults(nearby, home, ["old"]).map((r) => r.id),
    ["return", "same", "near"]
  )
  assert.deepEqual(
    mergeExtensionResults({ ...nearby, ok: false }, home, []).map((r) => r.id),
    ["return", "same", "old"]
  )
  assert.deepEqual(
    mergeExtensionResults(nearby, { ...home, ok: false }, []).map((r) => r.id),
    ["near", "same"]
  )
})

test("дата начала окна в прошлом не выкидывает груз из сборки, если окно ещё открыто", async () => {
  const orders = input()
  orders[0].window.pickup = { from: "2026-10-29T05:00:00Z", to: "2026-11-03T05:00:00Z" }
  const result = await plan(orders)
  assert.ok(result.variants.some((p) => p.capacity.some((s) => s.items.includes("nn") && s.items.includes("kzn"))))
})

test("последовательная цепочка не теряет грузы с индексами 0 и 32 в большом пуле", async () => {
  const first = order("first", yaroslavl, nizhny, 9000, 35, 100000)
  const back = order("back", nizhny, yaroslavl, 9000, 35, 100000)
  const fillers = Array.from({ length: 31 }, (_, i) => order(`filler-${i}`, yaroslavl, kazan, 9000, 35, 100))
  const orders = [first, ...fillers, back]
  const result = await R.planVehicle(
    {
      orders,
      vehicles: [vehicle],
      settings: { ...settings, consolidationEnabled: false },
      regions: [],
      now,
      exactLimit: 2,
    },
    vehicle
  )
  assert.ok(
    result.variants.some((p) => p.orderIds.includes("first") && p.orderIds.includes("back")),
    JSON.stringify(result.variants.map((p) => p.orderIds))
  )
})

test("согласованный груз участвует в поиске, даже если на большом пуле он не самый дорогой", async () => {
  const keep = order("required", yaroslavl, nizhny, 9000, 35, 1000)
  const fillers = Array.from({ length: 15 }, (_, i) => order(`wellpaid-${i}`, yaroslavl, nizhny, 9000, 35, 100000 + i))
  const orders = [...fillers, keep]
  const result = await R.planVehicle(
    {
      orders,
      vehicles: [vehicle],
      settings: { ...settings, consolidationEnabled: false },
      regions: [],
      now,
      exactLimit: 2,
      requiredIds: ["required"],
    },
    vehicle
  )
  assert.ok(result.variants.length > 0)
  assert.ok(
    result.variants.every((p) => p.orderIds.includes("required")),
    JSON.stringify(result.variants.map((p) => p.orderIds))
  )
})

test("согласованный груз сохраняется и в сборном варианте при большом пуле", async () => {
  const orders = input()
  orders[0].rate.amount = 40000
  for (let i = 0; i < 16; i++) orders.push(order(`filler-${i}`, yaroslavl, nizhny, 9000, 35, 5000 + i))
  const result = await R.planVehicle(
    { orders, vehicles: [vehicle], settings, regions: [], now, requiredIds: ["nn"] },
    vehicle
  )
  assert.ok(result.variants.every((p) => p.orderIds.includes("nn")))
  assert.ok(
    result.variants.some(
      (p) =>
        p.orderIds.includes("kzn") &&
        p.orderIds.includes("return") &&
        p.capacity.some((s) => s.items.includes("nn") && s.items.includes("kzn"))
    ),
    JSON.stringify(result.variants.map((p) => p.orderIds))
  )
})

test("валидатор отклоняет рейс с удалённым обязательным отдыхом и сжатым календарём", async () => {
  const orders = input()
  const result = await plan(orders)
  const route = result.variants.find((p) => p.schedule.restHours > 0)
  assert.ok(route)
  const missingRest = { ...route, schedule: { ...route.schedule, restHours: 0 } }
  assert.ok(R.validatePlan(missingRest, orders, vehicle, settings).issues.some((issue) => issue.rule === "отдых"))
  const brokenTime = { ...route, schedule: { ...route.schedule, endAt: route.schedule.startAt } }
  assert.ok(R.validatePlan(brokenTime, orders, vehicle, settings).issues.some((issue) => issue.rule === "календарь"))
})
