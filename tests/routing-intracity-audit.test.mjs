import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { makeCase, placeOf } from "./routing-fixtures.mjs"
const R = createRequire(import.meta.url)("../.test-build/lib/routing/index.js")
const now = new Date("2026-11-02T05:00:00Z")
function fixture() {
  const tile = makeCase(1)
  const place = placeOf("Москва")
  const vehicle = { ...tile.vehicle, homeBase: place, returnBase: place }
  const order = {
    ...tile.orders[0],
    id: "city-delivery",
    pickup: place,
    delivery: place,
    exchangeKm: 120,
    weightKg: 1000,
    volumeM3: 3,
    window: { pickup: {}, delivery: {} },
    rate: { amount: 100, basis: "perKm", status: "CONFIRMED" },
  }
  const settings = {
    ...tile.settings,
    returnMode: "required",
    openingHour: 0,
    preparationHours: 0,
    minHandlingHours: 0,
    handlingHoursPerTon: 0,
    drivingLimitHours: 100,
    restHours: 0,
    startRadiusKm: 100,
    maxRouteHours: 10,
    maxLegs: 2,
    consolidationEnabled: true,
  }
  const stats = {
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
  }
  return {
    order,
    vehicle,
    settings,
    now,
    context: { orders: [order], vehicle, settings, now, stats, distance: new R.DistanceEngine({ regions: [] }) },
  }
}

test("внутригородской груз использует километраж биржи в расписании и выручке", () => {
  const { order, context } = fixture()
  const result = R.materialize(
    context,
    [
      { kind: "load", order },
      { kind: "unload", order },
    ],
    { model: "sequential", includeReturn: true, exact: true }
  )
  assert.ok(result.plan)
  assert.equal(result.plan.segments.length, 1)
  assert.equal(result.plan.segments[0].source, "exchange")
  assert.equal(result.plan.segments[0].km, 120)
  assert.equal(result.plan.economics.revenue, 12000)
  assert.ok(result.plan.schedule.drivingHours > 0)
  assert.ok(R.validatePlan(result.plan, context.orders, context.vehicle, context.settings).ok)
})

test("срок внутригородского груза не игнорирует известный километраж", () => {
  const { order, context } = fixture()
  context.settings = { ...context.settings, maxRouteHours: 1 }
  const result = R.materialize(
    context,
    [
      { kind: "load", order },
      { kind: "unload", order },
    ],
    { model: "sequential", includeReturn: true, exact: true }
  )
  assert.equal(result.plan, null)
  assert.match(result.infeasible, /лимит/)
  assert.equal(R.searchSequential(context, { requiredIds: [order.id] }).length, 0)
})

test("последовательный поиск и материализация совпадают для известного городского пробега", () => {
  const { order, context } = fixture()
  const plans = R.searchSequential(context, { requiredIds: [order.id] })
  assert.ok(plans.length)
  assert.equal(plans[0].economics.loadedKm, 120)
  assert.equal(plans[0].economics.revenue, 12000)
  assert.ok(R.validatePlan(plans[0], context.orders, context.vehicle, context.settings).ok)
})

test("сборный поиск считает отдельный городской пробег каждого груза", () => {
  const { order, context } = fixture()
  const second = { ...order, id: "second-city-delivery", exchangeKm: 60 }
  context.orders = [order, second]
  context.settings = { ...context.settings, maxConcurrentOrders: 1 }
  const plans = R.searchConsolidated(context, { requiredIds: [order.id, second.id] })
  assert.ok(plans.length)
  assert.equal(plans[0].economics.loadedKm, 180)
  assert.equal(plans[0].economics.revenue, 18000)
  assert.deepEqual(
    plans[0].segments.map((s) => s.km).sort((a, b) => a - b),
    [60, 120]
  )
  assert.ok(R.validatePlan(plans[0], context.orders, context.vehicle, context.settings).ok)
  assert.equal(
    R.searchConsolidated(
      { ...context, settings: { ...context.settings, maxRouteHours: 1 } },
      { requiredIds: [order.id, second.id] }
    ).length,
    0
  )
})

test("километраж соседнего объявления не применяется к заказу без расстояния", () => {
  const { order, context } = fixture()
  const second = { ...order, id: "unknown-city-distance", exchangeKm: null }
  context.orders = [order, second]
  const moves = [
    { kind: "load", order },
    { kind: "unload", order },
    { kind: "load", order: second },
    { kind: "unload", order: second },
  ]
  const plan = R.materialize(context, moves, { model: "consolidated", includeReturn: true, exact: false }).plan
  assert.ok(plan)
  assert.deepEqual(
    plan.segments.map((s) => s.km),
    [120]
  )
  assert.equal(plan.economics.revenue, 12000)
})

test("неизвестное расстояние внутри города не выдаётся за измеренный ноль", () => {
  const { order, context } = fixture()
  order.exchangeKm = null
  const plan = R.materialize(
    context,
    [
      { kind: "load", order },
      { kind: "unload", order },
    ],
    { model: "sequential", includeReturn: true, exact: true }
  ).plan
  assert.ok(plan)
  assert.notEqual(plan.confidence, "measured")
  assert.equal(plan.exact, false)
  assert.equal(plan.economics.status, "insufficient")
  assert.ok(plan.economics.gaps.some((gap) => gap.reason.includes(order.id) && !gap.inNet))
  assert.ok(plan.warnings.some((w) => w.includes(order.id) && /расстояни|путь/.test(w)))
})

test("одинаковая точная выбранная точка не считается неизвестным городским расстоянием", () => {
  const { order, context } = fixture()
  order.pickup = { ...order.pickup, id: "point:55.755800,37.617300" }
  order.delivery = order.pickup
  order.exchangeKm = null
  const plan = R.materialize(
    context,
    [
      { kind: "load", order },
      { kind: "unload", order },
    ],
    { model: "sequential", includeReturn: true, exact: true }
  ).plan
  assert.ok(plan)
  assert.ok(!plan.warnings.some((w) => w.includes(order.id) && /расстояни|путь/.test(w)))
})

test("неопределённые городские плечи не смешиваются в одновременной загрузке", () => {
  const { order, context } = fixture()
  const second = { ...order, id: "second-city-delivery", exchangeKm: 60 }
  context.orders = [order, second]
  const overlap = [
    { kind: "load", order },
    { kind: "load", order: second },
    { kind: "unload", order },
    { kind: "unload", order: second },
  ]
  const result = R.materialize(context, overlap, { model: "consolidated", includeReturn: true, exact: true })
  assert.equal(result.plan, null)
  assert.match(result.infeasible, /совместн|одновременно/)
  const plans = R.searchConsolidated(context, { requiredIds: [order.id, second.id] })
  assert.ok(plans.length)
  assert.equal(plans[0].economics.loadedKm, 180)
  assert.ok(plans[0].capacity.every((use) => use.items.length <= 1))
  assert.equal(plans[0].exact, false)
})

test("валидатор отдельно замечает пропавшее предупреждение и совместное городское плечо", () => {
  const { order, context } = fixture()
  const unknown = { ...order, exchangeKm: null }
  const oneContext = { ...context, orders: [unknown] }
  const plan = R.materialize(
    oneContext,
    [
      { kind: "load", order: unknown },
      { kind: "unload", order: unknown },
    ],
    { model: "sequential", includeReturn: true, exact: true }
  ).plan
  assert.ok(R.validatePlan(plan, [unknown], context.vehicle, context.settings).ok)
  const tampered = structuredClone(plan)
  tampered.warnings = []
  assert.ok(
    R.validatePlan(tampered, [unknown], context.vehicle, context.settings).issues.some((i) => i.rule === "расстояние")
  )

  const citySecond = { ...order, id: "second-city-delivery", exchangeKm: 60 }
  const preciseFirst = {
    ...order,
    pickup: { ...order.pickup, id: "point:55.755800,37.617300" },
    delivery: { ...order.delivery, id: "point:55.755800,37.617300" },
  }
  const preciseSecond = { ...citySecond, pickup: preciseFirst.pickup, delivery: preciseFirst.delivery }
  const simulated = R.materialize(
    { ...context, orders: [preciseFirst, preciseSecond] },
    [
      { kind: "load", order: preciseFirst },
      { kind: "load", order: preciseSecond },
      { kind: "unload", order: preciseFirst },
      { kind: "unload", order: preciseSecond },
    ],
    { model: "consolidated", includeReturn: true, exact: false }
  ).plan
  assert.ok(simulated)
  assert.ok(
    R.validatePlan(simulated, [order, citySecond], context.vehicle, context.settings).issues.some(
      (i) => i.rule === "расстояние"
    )
  )
})

test("последовательная сборка не утверждает, что грузы ехали одновременно", () => {
  const { order, context } = fixture()
  const second = { ...order, id: "another", exchangeKm: 60 }
  context.orders = [order, second]
  const plan = R.materialize(
    context,
    [
      { kind: "load", order },
      { kind: "unload", order },
      { kind: "load", order: second },
      { kind: "unload", order: second },
    ],
    { model: "consolidated", includeReturn: true, exact: false }
  ).plan
  assert.ok(plan)
  assert.ok(!plan.assumptions.some((s) => /несколько грузов одновременно/.test(s)))
})

test("городская точка из геосправочника не становится точным адресом из-за префикса point", () => {
  const { order, context } = fixture()
  order.pickup = { ...order.pickup, id: "point:55.755800,37.617300", precision: "city" }
  order.delivery = order.pickup
  const second = { ...order, id: "second-city-geo", exchangeKm: 60 }
  context.orders = [order, second]
  const plans = R.searchConsolidated(context, { requiredIds: [order.id, second.id] })
  assert.ok(plans.length)
  assert.ok(plans[0].capacity.every((use) => use.items.length <= 1))
  assert.equal(plans[0].economics.loadedKm, 180)
  const noDistance = { ...order, id: "geo-unknown", exchangeKm: null }
  const single = R.materialize(
    { ...context, orders: [noDistance] },
    [
      { kind: "load", order: noDistance },
      { kind: "unload", order: noDistance },
    ],
    { model: "sequential", includeReturn: true, exact: true }
  ).plan
  assert.equal(single.economics.status, "insufficient")
})

test("при наличии адресов сборка остаётся совместной, а не превращается без причины в последовательную", () => {
  const { order, context } = fixture()
  const pickup = {
    ...order.pickup,
    id: "point:55.700000,37.500000",
    precision: "address",
    point: { lat: 55.7, lng: 37.5 },
  }
  const delivery = {
    ...order.delivery,
    id: "point:55.800000,37.700000",
    precision: "address",
    point: { lat: 55.8, lng: 37.7 },
  }
  const first = { ...order, pickup, delivery, exchangeKm: 30 }
  const second = { ...first, id: "same-address", exchangeKm: 30 }
  context.orders = [first, second]
  const result = R.materialize(
    context,
    [
      { kind: "load", order: first },
      { kind: "load", order: second },
      { kind: "unload", order: first },
      { kind: "unload", order: second },
    ],
    { model: "consolidated", includeReturn: true, exact: false }
  )
  assert.ok(result.plan)
  assert.ok(result.plan.capacity.some((use) => use.items.length === 2))
  assert.ok(R.validatePlan(result.plan, context.orders, context.vehicle, context.settings).ok)
})

test("при успешном последовательном варианте отдельной ошибки о несобранной комбинации нет", () => {
  const { order, context } = fixture()
  const second = { ...order, id: "city-fallback", exchangeKm: 60 }
  context.orders = [order, second]
  const plan = R.searchConsolidated(context, { requiredIds: [order.id, second.id] })[0]
  assert.ok(plan)
  assert.equal(plan.exact, false)
  assert.ok(
    !plan.assumptions.some((item) => item.includes("совместная перевозка городского груза без адресов не оценивалась"))
  )
})
