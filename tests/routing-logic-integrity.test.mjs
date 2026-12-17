import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { makeConsolidatedCase, placeOf } from "./consolidated-fixtures.mjs"
const R = createRequire(import.meta.url)("../.test-build/lib/routing/index.js")
const now = new Date("2026-11-02T05:00:00Z")
function fixture() {
  const tile = makeConsolidatedCase(1, "same-origin")
  const base = placeOf("Ярославль")
  const orders = [0, 1].map((i) => ({
    ...tile.orders[i],
    id: `logic-${i}`,
    pickup: base,
    delivery: base,
    weightKg: 1000,
    volumeM3: 5,
    exchangeKm: null,
    rate: { amount: 100000, status: "CONFIRMED" },
    window: { pickup: {}, delivery: {} },
  }))
  const vehicle = { ...tile.vehicle, homeBase: base, returnBase: base }
  const settings = {
    ...tile.settings,
    returnMode: "required",
    maxConcurrentOrders: 2,
    maxLegs: 2,
    openingHour: 0,
    preparationHours: 0,
    maxRouteHours: 100,
  }
  const context = {
    orders,
    vehicle,
    settings,
    now,
    distance: new R.DistanceEngine({ regions: [] }),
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
  const [a, b] = orders
  const overlap = [
    { kind: "load", order: a },
    { kind: "load", order: b },
    { kind: "unload", order: a },
    { kind: "unload", order: b },
  ]
  const sequential = [
    { kind: "load", order: a },
    { kind: "unload", order: a },
    { kind: "load", order: b },
    { kind: "unload", order: b },
  ]
  return { context, orders, vehicle, settings, overlap, sequential }
}
const build = (context, moves) =>
  R.materialize(context, moves, { model: "consolidated", includeReturn: true, exact: false })

test("предел одновременных грузов соблюдается при ручном порядке, но не ограничивает весь рейс", () => {
  const { context, overlap, sequential } = fixture()
  context.settings = { ...context.settings, maxConcurrentOrders: 1 }
  const invalid = build(context, overlap)
  assert.equal(invalid.plan, null)
  assert.match(invalid.infeasible, /одновременно/)
  assert.ok(build(context, sequential).plan)
})

test("независимый валидатор выявляет превышение одновременной загрузки", () => {
  const { context, orders, vehicle, settings, overlap } = fixture()
  const valid = build(context, overlap).plan
  assert.ok(valid)
  assert.equal(R.validatePlan(valid, orders, vehicle, settings).ok, true)
  const check = R.validatePlan(valid, orders, vehicle, { ...settings, maxConcurrentOrders: 1 })
  assert.ok(check.issues.some((issue) => issue.rule === "вместимость" && /одновременно/.test(issue.message)))
})

test("материализация не принимает несогласованный порядок операций", () => {
  const { context, orders } = fixture()
  const [a, b] = orders
  for (const moves of [
    [
      { kind: "unload", order: a },
      { kind: "load", order: a },
    ],
    [{ kind: "load", order: a }],
    [
      { kind: "load", order: a },
      { kind: "load", order: a },
      { kind: "unload", order: a },
    ],
    [
      { kind: "load", order: a },
      { kind: "unload", order: a },
      { kind: "load", order: a },
      { kind: "unload", order: a },
    ],
    [
      { kind: "load", order: { ...b, id: "not-in-context" } },
      { kind: "unload", order: { ...b, id: "not-in-context" } },
    ],
  ])
    assert.equal(build(context, moves).plan, null)
})

test("валидатор проверяет место операции и хронологию, а не только сумму часов", () => {
  const { context, orders, vehicle, settings, sequential } = fixture()
  const plan = build(context, sequential).plan
  assert.ok(plan)
  const wrongPlace = structuredClone(plan)
  wrongPlace.stops[1].place = placeOf("Москва")
  assert.ok(R.validatePlan(wrongPlace, orders, vehicle, settings).issues.some((issue) => issue.rule === "место"))
  const wrongTime = structuredClone(plan)
  wrongTime.stops[1].startAt = new Date(wrongTime.stops[0].startAt.getTime() - 3600000)
  assert.ok(R.validatePlan(wrongTime, orders, vehicle, settings).issues.some((issue) => issue.rule === "календарь"))
})

test("предупреждение о просрочке одного заказа не маскирует просрочку другого в том же городе", () => {
  const { context, orders, vehicle, settings, sequential } = fixture()
  for (const order of orders) order.window.delivery.to = "2026-11-02T00:00:00Z"
  const plan = build(context, sequential).plan
  assert.ok(plan)
  assert.equal(R.validatePlan(plan, orders, vehicle, settings).ok, true)
  const broken = structuredClone(plan)
  broken.warnings = broken.warnings.filter((warning) => !warning.includes(orders[1].id))
  assert.ok(
    R.validatePlan(broken, orders, vehicle, settings).issues.some(
      (issue) => issue.rule === "окна" && issue.message.includes(orders[1].id)
    )
  )
})

test("небольшое опоздание не представляется как нулевое и отмечается в остановке", () => {
  const { context, orders, sequential } = fixture()
  orders[0].window.pickup.to = "2026-11-02T04:59:00Z"
  const plan = build(context, sequential).plan
  assert.ok(plan)
  const stop = plan.stops.find((stop) => stop.kind === "load" && stop.orderId === orders[0].id)
  assert.equal(stop.lateByHours, 0)
  assert.ok(plan.warnings.some((warning) => warning.includes(orders[0].id) && warning.includes("менее 0,1 ч")))
})

test("валидатор не принимает ранний возврат с грузом или между операциями", () => {
  const { context, orders, vehicle, settings, overlap } = fixture()
  const plan = build(context, overlap).plan
  const broken = structuredClone(plan)
  const stop = broken.stops[1]
  broken.stops.splice(2, 0, {
    ...stop,
    kind: "return",
    orderId: null,
    arriveAt: stop.endAt,
    startAt: stop.endAt,
    endAt: stop.endAt,
  })
  assert.ok(R.validatePlan(broken, orders, vehicle, settings).issues.some((issue) => issue.rule === "возврат"))
})
