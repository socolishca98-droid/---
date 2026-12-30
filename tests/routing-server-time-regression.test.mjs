// Deterministic distances only; real server routing/time/materializer/validator.
// No HTTP, Prisma, OSRM or network; times are explicit UTC instants.
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
const R = createRequire(import.meta.url)("../.test-build/lib/routing/index.js")
const now = new Date("2026-11-02T06:00:00.000Z")
const at = (delta) => new Date(now.getTime() + delta).toISOString()
const H = 3600000
const p = (id) => ({
  id: `point:${id}`,
  city: id,
  region: null,
  point: { lat: 55 + id.charCodeAt(0) / 10000, lng: 37 },
  timeZone: "UTC",
})
const base = p("a"),
  pickup = p("b"),
  delivery = p("c"),
  other = p("d")
const order = (id = "A") => ({
  id,
  organisationId: "org",
  pickup,
  delivery,
  weightKg: 1000,
  volumeM3: 5,
  bodyRequired: ["tent"],
  window: { pickup: {}, delivery: {} },
  rate: { amount: 100000, status: "CONFIRMED", basis: "perTrip" },
  exchangeKm: null,
})
function fixture({ orders = [order()], hours = 1, settings = {} } = {}) {
  const vehicle = {
    id: "v",
    organisationId: "org",
    plate: "test",
    homeBase: base,
    capacityKg: 20000,
    capacityM3: 80,
    body: ["tent"],
    consumptionLPer100: 20,
    status: "available",
    cost: {
      fuelPricePerL: 50,
      driverPay: { kind: "perShift", perShift: 0 },
      maintenancePerKm: 0,
      tiresPerKm: 0,
      tollsPerKm: 0,
      otherPerKm: 0,
      fixedPerDay: 0,
    },
  }
  const cfg = {
    ...R.DEFAULT_SETTINGS,
    returnMode: "free",
    preparationHours: 0,
    openingHour: 0,
    maxRouteHours: 100,
    startRadiusKm: 5000,
    detourBaseKm: 5000,
    minHandlingHours: 1,
    handlingHoursPerTon: 0,
    maxConcurrentOrders: 2,
    maxLegs: 2,
    drivingLimitHours: 100,
    restHours: 0,
    consolidationEnabled: true,
    ...settings,
  }
  const distance = {
    segment(a, b) {
      const h = a.id === b.id ? 0 : hours
      return { km: h * 10, hours: h, osrmHours: null, source: "estimate", confidence: "measured", tollsRub: null }
    },
  }
  return {
    orders,
    vehicle,
    settings: cfg,
    now,
    distance,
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
}
const build = (ctx, moves, model = "sequential") =>
  R.materialize(ctx, moves, { model, includeReturn: false, exact: false })
const moves = (o) => [
  { kind: "load", order: o },
  { kind: "unload", order: o },
]
const filtered = (o) => R.filterOrders([o], "org", now)

test("pickup end -1ms excluded, equality and +1ms retained", () => {
  for (const [delta, kept] of [
    [-1, false],
    [0, true],
    [1, true],
  ]) {
    const o = order()
    o.window.pickup.to = at(delta)
    assert.equal(filtered(o).length, Number(kept), String(delta))
  }
})
test("old pickup start with no end is not expiry", () => {
  const o = order()
  o.window.pickup.from = at(-13 * H)
  assert.equal(filtered(o).length, 1)
})
test("inverted pickup and delivery intervals are rejected separately", () => {
  for (const key of ["pickup", "delivery"]) {
    const o = order()
    o.window[key] = { from: at(H), to: at(0) }
    assert.equal(filtered(o).length, 0, key)
  }
})
test("explicit malformed and impossible calendar boundaries do not become missing", () => {
  for (const key of ["pickup", "delivery"])
    for (const part of ["from", "to"])
      for (const bad of [
        "bad",
        " ",
        "2026-02-30T06:00:00Z",
        "2026-01-01T25:00:00Z",
        "2026-11-02",
        "2026-11-02T06:00:00",
      ]) {
        const o = order()
        o.window[key][part] = bad
        assert.equal(filtered(o).length, 0, `${key}.${part} ${bad}`)
      }
  const o = order()
  o.window.pickup = { from: null, to: "" }
  assert.equal(filtered(o).length, 1)
})
test("arrival exactly at latest start is allowed even when handling ends later", () => {
  const o = order()
  o.window.pickup.to = at(H)
  const ctx = fixture({ orders: [o] })
  const result = build(ctx, moves(o))
  assert.ok(result.plan, result.infeasible)
  const load = result.plan.stops[0]
  assert.equal(load.startAt.toISOString(), at(H))
  assert.ok(load.endAt > load.startAt)
})
test("arrival one millisecond after latest start rejects", () => {
  const o = order()
  o.window.pickup.to = at(H - 1)
  const ctx = fixture({ orders: [o] })
  assert.equal(build(ctx, moves(o)).plan, null)
  assert.equal(R.searchSequential(ctx).length, 0)
})
test("arrival before deadline does not bypass opening at 08:00", () => {
  const o = order()
  o.pickup = base
  o.window.pickup.to = at(H)
  const ctx = fixture({ orders: [o], settings: { openingHour: 8 } })
  assert.equal(build(ctx, moves(o)).plan, null)
  assert.equal(R.searchSequential(ctx).length, 0)
})
test("mandatory driving rest can make an otherwise reachable pickup late", () => {
  const o = order()
  o.window.pickup.to = at(12 * H)
  const rested = fixture({ orders: [o], hours: 10, settings: { drivingLimitHours: 9, restHours: 11 } })
  assert.equal(build(rested, moves(o)).plan, null)
  assert.equal(R.searchSequential(rested).length, 0)
  const noRest = fixture({ orders: [o], hours: 10, settings: { drivingLimitHours: 9, restHours: 0 } })
  assert.ok(build(noRest, moves(o)).plan)
})
test("late delivery start rejects even when pickup is timely", () => {
  const o = order()
  o.pickup = base
  o.window.delivery.to = at(2 * H - 1)
  const ctx = fixture({ orders: [o] })
  assert.equal(build(ctx, moves(o)).plan, null)
  assert.equal(R.searchSequential(ctx).length, 0)
})
test("independent validator rejects forged one-millisecond lateness despite warning", () => {
  const o = order()
  o.pickup = base
  const ctx = fixture({ orders: [o] })
  const plan = build(ctx, moves(o)).plan
  assert.ok(plan)
  o.window.pickup.to = at(-1)
  plan.warnings.push(`погрузка заказа A в a позже окна на 0 ч`)
  const result = R.validatePlan(plan, [o], ctx.vehicle, ctx.settings)
  assert.equal(result.ok, false)
  assert.ok(result.issues.some((x) => x.rule === "окна" && x.message.includes("A")))
})
test("validator independently checks opening and required handling duration", () => {
  const o = order()
  o.pickup = base
  const ctx = fixture({ orders: [o] })
  const plan = build(ctx, moves(o)).plan
  assert.ok(plan)
  assert.ok(
    R.validatePlan(plan, [o], ctx.vehicle, { ...ctx.settings, openingHour: 8 }).issues.some((x) =>
      x.message.includes("открытия")
    )
  )
  const broken = structuredClone(plan)
  broken.stops[0].endAt = new Date(broken.stops[0].startAt)
  assert.ok(
    R.validatePlan(broken, [o], ctx.vehicle, ctx.settings).issues.some((x) => x.message.includes("продолжительность"))
  )
})
test("sequential search keeps both orders only in an order meeting latest start", () => {
  const a = order("A"),
    b = order("B")
  a.pickup = base
  b.pickup = base
  b.delivery = other
  b.window.pickup.to = at(0)
  const ctx = fixture({ orders: [a, b] })
  const plans = R.searchSequential(ctx, { requiredIds: ["A", "B"] })
  assert.ok(plans.length)
  for (const plan of plans) {
    const first = plan.stops.find((x) => x.kind === "load")
    assert.equal(first.orderId, "B")
    assert.ok(R.validatePlan(plan, [a, b], ctx.vehicle, ctx.settings).ok)
  }
})
test("consolidated search preserves a feasible shared load and checks latest start", () => {
  const a = order("A"),
    b = order("B")
  a.pickup = base
  b.pickup = base
  b.delivery = other
  b.window.pickup.to = at(0)
  const ctx = fixture({ orders: [a, b] })
  const plans = R.searchConsolidated(ctx, { requiredIds: ["A", "B"] })
  assert.ok(plans.length)
  assert.ok(
    plans.some((plan) => plan.capacity.some((use) => use.items.length > 1)),
    "loads must really share the vehicle"
  )
  for (const plan of plans) {
    const bStop = plan.stops.find((x) => x.kind === "load" && x.orderId === "B")
    assert.equal(bStop.startAt.toISOString(), at(0))
    assert.ok(R.validatePlan(plan, [a, b], ctx.vehicle, ctx.settings).ok)
  }
  const illegal = [
    { kind: "load", order: a },
    { kind: "load", order: b },
    { kind: "unload", order: a },
    { kind: "unload", order: b },
  ]
  assert.equal(build(ctx, illegal, "consolidated").plan, null)
})
test("consolidated search accounts for rest in a deadline", () => {
  const a = order("A"),
    b = order("B")
  b.delivery = other
  b.window.pickup.to = at(12 * H)
  const ctx = fixture({ orders: [a, b], hours: 10, settings: { drivingLimitHours: 9, restHours: 11 } })
  assert.equal(R.searchConsolidated(ctx, { requiredIds: ["A", "B"] }).length, 0)
})
test("horizon and mandatory return remain enforced", () => {
  const o = order()
  o.pickup = base
  const exact = fixture({ orders: [o], settings: { maxRouteHours: 3 } })
  const plan = build(exact, moves(o)).plan
  assert.ok(plan)
  const short = fixture({ orders: [o], settings: { maxRouteHours: (3 * H - 1) / H } })
  assert.equal(build(short, moves(o)).plan, null)
  assert.ok(R.validatePlan(plan, [o], exact.vehicle, short.settings).issues.some((x) => x.rule === "лимит времени"))
  const ctx = fixture({ orders: [o], settings: { returnMode: "required" } })
  assert.equal(build(ctx, moves(o)).plan, null)
})
test("server reports explicit reasons for expired, inverted and malformed windows", async () => {
  const expired = order("expired"),
    inverted = order("inverted"),
    invalid = order("invalid")
  expired.window.pickup.to = at(-1)
  inverted.window.delivery = { from: at(H), to: at(0) }
  invalid.window.pickup.to = "invalid"
  const orders = [expired, inverted, invalid],
    ctx = fixture({ orders })
  const result = await R.planVehicle(
    {
      orders,
      vehicles: [ctx.vehicle],
      settings: ctx.settings,
      regions: [],
      now,
      osrmUrl: null,
      fallbackEndpoints: [],
      requestBudget: 0,
      fetchImpl: () => {
        throw Error("network forbidden")
      },
    },
    ctx.vehicle
  )
  for (const [id, reason] of [
    ["expired", /закончилось/],
    ["inverted", /обратный/],
    ["invalid", /некорректная/],
  ])
    assert.match(result.rejected.find((x) => x.orderId === id)?.reason ?? "", reason)
})
test("latest-start limitation is recorded on the plan", () => {
  const o = order()
  o.pickup = base
  o.window.pickup.to = at(0)
  const ctx = fixture({ orders: [o] })
  const plan = build(ctx, moves(o)).plan
  assert.ok(plan)
  assert.ok(plan.assumptions.some((x) => x.includes("начало операций") && x.includes("завершения")))
})
test("adapter preserves invalid source date evidence through server filtering without raw data", () => {
  const adapter = createRequire(import.meta.url)("../.test-build/lib/routing/adapter.js")
  const places = new Map(
    [
      ["A", base],
      ["B", delivery],
    ].map(([name, place]) => [adapter.cityKey(name), place])
  )
  for (const field of ["loadingDate", "unloadingDate"]) {
    const row = {
      atiLoadId: "ati",
      organisationId: "org",
      routeFrom: "A",
      routeTo: "B",
      distance: 10,
      weight: 1000,
      price: 10000,
      [field]: "bad date",
    }
    const o = adapter.orderFromAtiRow(row, places).order
    assert.ok(o)
    assert.ok(o.temporalInputProblems.length)
    assert.equal(filtered(o).length, 0)
    assert.equal(JSON.stringify(o.temporalInputProblems).includes("bad date"), false)
  }
  const row = {
    id: "own",
    organisationId: "org",
    routeFrom: "A",
    routeTo: "B",
    distance: 10,
    weight: 1000,
    price: 10000,
    deadline: "2026-11-02T06:00:00",
  }
  const o = adapter.orderFromOrderRow(row, places, "org").order
  assert.ok(o)
  assert.ok(o.temporalInputProblems.length)
  assert.equal(filtered(o).length, 0)
})
test("validator and direct materialization reject a retained source-date error", () => {
  const o = order()
  o.pickup = base
  const ctx = fixture({ orders: [o] })
  const plan = build(ctx, moves(o)).plan
  assert.ok(plan)
  o.temporalInputProblems = ["некорректная дата источника"]
  assert.equal(build(ctx, moves(o)).plan, null)
  assert.ok(
    R.validatePlan(plan, [o], ctx.vehicle, ctx.settings).issues.some(
      (x) => x.rule === "окна" && x.message.includes("некорректная")
    )
  )
})
