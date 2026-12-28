import "./helpers/ts-resolver.mjs"
// Synthetic pool and clock; no auth, HTTP, Prisma, network or DB.
import test from "node:test"
import assert from "node:assert/strict"
const { orders, vehicle, settings, regions, input } = await import("./support/v3-start-fixtures.mjs")
const { DistanceEngine } = await import("../lib/routing/distance.ts")
const { materialize } = await import("../lib/routing/builder.ts")
const { validatePlan } = await import("../lib/routing/validator.ts")
const { recalculateTrustedRequest } = await import("../lib/routing/trusted-recalculation.ts")
const [A, B, C] = orders
const stats = () => ({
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
})
const context = () => ({
  orders,
  vehicle,
  settings,
  now: input.now,
  distance: new DistanceEngine({ regions, requestBudget: 0 }),
  stats: stats(),
})
function fixture() {
  const ctx = context(),
    operations = [A, C].flatMap((o) => [
      { kind: "load", orderId: o.id },
      { kind: "unload", orderId: o.id },
    ])
  const moves = operations.map((o) => ({ kind: o.kind, order: orders.find((x) => x.id === o.orderId) }))
  const base = materialize(ctx, moves, { model: "consolidated", includeReturn: true, exact: false }).plan
  assert.ok(base)
  const confirmed = base.stops
    .slice(0, 2)
    .map((x) => ({ kind: x.kind, orderId: x.orderId, startAt: x.startAt.toISOString(), endAt: x.endAt.toISOString() }))
  return { ctx, body: { operations, confirmed, rejectedIds: ["C"], includeReturn: true } }
}
test("server materialization, genuine continuation, and complete validator synthetic", async () => {
  const { ctx, body } = fixture()
  const result = await recalculateTrustedRequest(body, input, vehicle, ctx)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.deepEqual(result.preserved, ["A"])
  assert.deepEqual(result.rebuilt, ["B"])
  assert.ok(validatePlan(result.plan, orders, vehicle, settings).ok)
  assert.equal(result.before.net, 162450)
  assert.equal(result.after.net, 160508)
  assert.equal(result.plan.schedule.restHours, 22)
})
test("trusted operation identifies each reason without accepting claimed times", async () => {
  const { ctx, body } = fixture()
  const run = (x) => recalculateTrustedRequest(x, input, vehicle, ctx)
  assert.equal((await run({ ...body, confirmed: [...body.confirmed].reverse() })).code, "confirmed_legs_not_prefix")
  assert.equal((await run({ ...body, confirmed: body.confirmed.slice(0, 1) })).code, "prefix_ends_loaded")
  assert.equal((await run({ ...body, rejectedIds: ["A"] })).code, "confirmed_and_rejected_conflict")
  assert.equal(
    (await run({ ...body, confirmed: body.confirmed.slice(0, 1), rejectedIds: ["A"] })).code,
    "confirmed_and_rejected_conflict"
  )
  const claims = body.confirmed.map((x) => ({ ...x }))
  claims[0].startAt = new Date(Date.parse(claims[0].startAt) + 60000).toISOString()
  const shifted = await run({ ...body, confirmed: claims })
  assert.equal(shifted.code, "confirmed_leg_time_shifted")
  assert.equal(shifted.shifts[0].deltaMs, -60000)
  assert.equal(
    (await run({ ...body, operations: [{ kind: "load", orderId: "foreign" }, ...body.operations.slice(1)] })).code,
    "prefix_infeasible"
  )
  assert.equal((await run({ ...body, rejectedIds: ["B", "C"] })).code, "no_valid_remainder")
  const foreign = await recalculateTrustedRequest(body, input, { ...vehicle, organisationId: "other" }, ctx)
  assert.equal(foreign.code, "prefix_infeasible")
})

test("Prisma-free request boundary derives tenant and planning time from injected server dependencies", async () => {
  const { runRecalculateOperation } = await import("../lib/routing/recalculate-operation.ts")
  const { body } = fixture(),
    observed = []
  const deps = {
    now: () => new Date(input.now),
    load: async (params) => {
      observed.push(params)
      return { input, distances: new Map([[vehicle.id, new DistanceEngine({ regions, requestBudget: 0 })]]) }
    },
  }
  const raw = {
    ...body,
    planOptions: {
      horizonHours: 168,
      detourKm: 400,
      agreedPrices: [{ id: "A", amount: 1 }],
      keepIds: ["A"],
      organisationId: "forged",
    },
    planStartAt: input.now.toISOString(),
    vehicleId: vehicle.id,
    selectedIds: orders.map((o) => o.id),
    organisationId: "attacker",
    now: "2099-01-01T00:00:00Z",
  }
  const result = await runRecalculateOperation(raw, { organizationId: "synthetic", userId: "u" }, deps)
  assert.equal(result.status, 200, JSON.stringify(result))
  assert.equal(result.body.after.net, 160508)
  assert.equal(observed[0].organisationId, "synthetic")
  assert.equal(observed[0].now.toISOString(), input.now.toISOString())
  assert.equal(observed[0].agreedPrices, undefined)
  assert.equal(observed[0].horizonHours, 168)
  assert.equal(observed[0].detourKm, 400)
  assert.equal(observed[0].keepIds, undefined)
  const foreign = await runRecalculateOperation(raw, { organizationId: "foreign", userId: "u" }, deps)
  assert.equal(foreign.body.code, "prefix_infeasible")
  const missing = await runRecalculateOperation(
    { ...raw, selectedIds: ["A", "C"] },
    { organizationId: "synthetic", userId: "u" },
    deps
  )
  assert.equal(missing.body.code, "prefix_infeasible")
})

test("plan start window is bounded against current server clock with numeric boundaries", async () => {
  const { runRecalculateOperation, PLAN_START_MAX_AGE_MS, PLAN_START_MAX_FUTURE_MS } =
    await import("../lib/routing/recalculate-operation.ts")
  const { body } = fixture()
  const current = input.now.getTime() + 3600000
  let calls = 0
  const deps = {
    now: () => new Date(current),
    load: async (p) => {
      calls++
      assert.equal(p.now.getTime(), current)
      return { input, distances: new Map([[vehicle.id, new DistanceEngine({ regions, requestBudget: 0 })]]) }
    },
  }
  const raw = {
    ...body,
    vehicleId: vehicle.id,
    selectedIds: orders.map((o) => o.id),
    planStartAt: input.now.toISOString(),
  }
  const ok = await runRecalculateOperation(raw, { organizationId: "synthetic", userId: "u" }, deps)
  assert.equal(ok.status, 200, JSON.stringify(ok))
  assert.equal(ok.body.after.net, 160508)
  for (const stamp of [current + PLAN_START_MAX_FUTURE_MS + 1, current - PLAN_START_MAX_AGE_MS - 1]) {
    const before = calls,
      r = await runRecalculateOperation(
        { ...raw, planStartAt: new Date(stamp).toISOString() },
        { organizationId: "synthetic", userId: "u" },
        deps
      )
    assert.equal(r.body.code, "plan_start_untrusted")
    assert.equal(r.body.receivedMs, stamp)
    assert.equal(r.body.nowMs, current)
    assert.equal(r.body.earliestMs, current - PLAN_START_MAX_AGE_MS)
    assert.equal(r.body.latestMs, current + PLAN_START_MAX_FUTURE_MS)
    assert.equal(calls, before)
  }
})

test("index-based synthetic recalc uses recovered counters and preserves prefix", async () => {
  const { runRecalculateOperation } = await import("../lib/routing/recalculate-operation.ts")
  const { ctx, body } = fixture()
  const candidate = { ...B, delivery: A.pickup, exchangeKm: 200 }
  const shortOrders = [A, candidate, C]
  const shortInput = { ...input, orders: shortOrders }
  const base = materialize(
    { ...ctx, orders: shortOrders },
    [A, C].flatMap((order) => [
      { kind: "load", order },
      { kind: "unload", order },
    ]),
    { model: "consolidated", includeReturn: true, exact: false }
  ).plan
  assert.ok(base)
  const raw = {
    vehicleId: vehicle.id,
    selectedIds: shortOrders.map((o) => o.id),
    planStartAt: input.now.toISOString(),
    currentPlan: JSON.parse(JSON.stringify(base)),
    confirmedLegs: [1],
    rejectedIds: ["C"],
  }
  const deps = {
    now: () => new Date(input.now),
    load: async () => ({
      input: shortInput,
      distances: new Map([[vehicle.id, new DistanceEngine({ regions, requestBudget: 0 })]]),
    }),
  }
  const result = await runRecalculateOperation(raw, { organizationId: "synthetic", userId: "u" }, deps)
  assert.equal(result.status, 200, JSON.stringify(result))
  assert.ok(result.body.driveState.drivingHours > 0)
  assert.deepEqual(result.body.preserved, ["A"])
  assert.deepEqual(result.body.rebuilt, ["B"])
  assert.ok(validatePlan(result.body.plan, shortOrders, vehicle, settings).ok)
  assert.equal(JSON.stringify(result.body.plan.stops.slice(0, 2)), JSON.stringify(base.stops.slice(0, 2)))
  const prefixSegments = base.segments.filter((segment) => segment.orderId === "A")
  assert.equal(
    JSON.stringify(result.body.plan.segments.slice(0, prefixSegments.length)),
    JSON.stringify(prefixSegments)
  )
  assert.equal(JSON.stringify(result.body.plan.capacity.slice(0, 2)), JSON.stringify(base.capacity.slice(0, 2)))
  assert.ok(result.body.assumptions.some((x) => x.includes("восстановлены из хронологии")))
  assert.equal(
    (await runRecalculateOperation({ ...raw, confirmedLegs: [2] }, { organizationId: "synthetic", userId: "u" }, deps))
      .body.code,
    "confirmed_legs_not_prefix"
  )
  assert.equal(
    (
      await runRecalculateOperation(
        { ...raw, currentPlan: { ...raw.currentPlan, stops: [...raw.currentPlan.stops, { kind: "unexpected" }] } },
        { organizationId: "synthetic", userId: "u" },
        deps
      )
    ).body.code,
    "confirmed_legs_not_prefix"
  )
  assert.equal(
    (await runRecalculateOperation({ ...raw, rejectedIds: ["A"] }, { organizationId: "synthetic", userId: "u" }, deps))
      .body.code,
    "confirmed_and_rejected_conflict"
  )
  assert.equal(
    (await runRecalculateOperation(raw, { organizationId: "foreign", userId: "u" }, deps)).body.code,
    "prefix_infeasible"
  )
  const original = raw.currentPlan.stops,
    overlap = [
      original[0],
      { ...original[0], orderId: "B" },
      original[1],
      { ...original[1], orderId: "B" },
      ...original.slice(2),
    ]
  const loaded = await runRecalculateOperation(
    { ...raw, currentPlan: { ...raw.currentPlan, stops: overlap } },
    { organizationId: "synthetic", userId: "u" },
    deps
  )
  assert.equal(loaded.body.code, "prefix_ends_loaded")
  assert.deepEqual(loaded.body.issues, ["B"])
  const empty = await runRecalculateOperation(
    { ...raw, rejectedIds: ["B", "C"] },
    { organizationId: "synthetic", userId: "u" },
    deps
  )
  assert.equal(empty.body.code, "no_valid_remainder")
  assert.deepEqual(empty.body.preserved, ["A"])
  assert.equal(JSON.stringify(empty.body.preservedStops), JSON.stringify(base.stops.slice(0, 2)))
  console.log(
    "RECOVERED-PREFIX-EXAMPLE",
    JSON.stringify({
      before: result.body.before,
      after: result.body.after,
      preserved: result.body.preserved,
      rebuilt: result.body.rebuilt,
      assumptions: result.body.assumptions,
      advisory: result.body.advisory.status,
    })
  )
})
test("no agreed prices preserves complete pre-v5 JSON bytes", async () => {
  const { readFileSync } = await import("node:fs"),
    { noRateResult } = await import("./support/v5-recalc-fixture.mjs")
  const { runRecalculateOperation } = await import("../lib/routing/recalculate-operation.ts")
  const result = await noRateResult(runRecalculateOperation)
  assert.equal(
    JSON.stringify(result),
    JSON.stringify(
      JSON.parse(readFileSync(new URL("./fixtures/v5-recalc-no-prices-before.json", import.meta.url), "utf8"))
    )
  )
})
