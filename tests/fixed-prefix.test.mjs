import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const { m, spec, vehicle: row, fleet, nowIso } = await import("./support/economics-abc-fixture.mjs")
const { orderFromAtiRow, vehicleFromRow, settingsFromOrg, regionsFromRows } = await import("../lib/routing/adapter.ts")
const { planVehicle, DistanceEngine, validatePlan } = await import("../lib/routing/index.ts")
const { stitchPlan, PREFIX_RESTORED_ASSUMPTION } = await import("../lib/routing/fixed-prefix.ts")
const now = new Date(nowIso),
  point = { ...m, id: `point:${m.point.lat.toFixed(6)},${m.point.lng.toFixed(6)}` }
const vehicle = vehicleFromRow({ ...row, organisationId: "synthetic" }, point, fleet, "Москва")
vehicle.returnBase = point
vehicle.cost.fuelPricePerL = 70
const settings = {
  ...settingsFromOrg(fleet),
  maxRouteHours: 168,
  startRadiusKm: 300,
  pickupDetourKm: 400,
  minContributionPerKm: 0,
}
const regions = regionsFromRows(["Москва", "Рязанская", "Нижегородская"])
const orders = spec.map(
  ([id, from, to, distance, loadingDate]) =>
    orderFromAtiRow(
      {
        id: "cache-" + id,
        atiLoadId: id,
        organisationId: "synthetic",
        routeFrom: from.city,
        routeTo: to.city,
        distance,
        weight: 8000,
        volume: 20,
        truckType: "Тент",
        price: 100000,
        priceStatus: "CONFIRMED",
        loadingDate,
        unloadingDate: null,
      },
      new Map(),
      undefined,
      { pickup: from, delivery: to }
    ).order
)
const [A, B, C] = orders
const setup = async (shortBackhaul = false) => {
  const planInput = { orders: [A, C], vehicles: [vehicle], settings, regions, now, requestBudget: 0 }
  const original = (await planVehicle(planInput, vehicle)).variants.find((p) => p.orderIds.join(",") === "A,C")
  assert.ok(original)
  const unload = original.stops.find((s) => s.orderId === "A" && s.kind === "unload")
  assert.ok(unload)
  const candidate = shortBackhaul ? { ...B, delivery: m, exchangeKm: 200 } : B
  const remainder = (
    await planVehicle(
      { ...planInput, orders: [candidate], startState: { place: unload.place, availableAt: unload.endAt } },
      vehicle
    )
  ).recommended
  assert.ok(remainder)
  const ctx = {
    orders: [A, candidate, C],
    vehicle,
    settings,
    regions,
    now,
    distance: new DistanceEngine({ regions, requestBudget: 0 }),
    stats: { truncations: [] },
  }
  return { original, remainder, ctx }
}
test("stitch preserves prefix and excludes rejected loads; economics and same validator run", async () => {
  const { original, remainder, ctx } = await setup(true),
    prefix = original.stops.slice(0, 2)
  const result = stitchPlan(original, [1], ["C"], remainder, ctx)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(JSON.stringify(result.plan.stops.slice(0, 2)), JSON.stringify(prefix))
  assert.deepEqual(result.plan.orderIds, ["A", "B"])
  assert.deepEqual(result.preserved, ["A"])
  assert.deepEqual(result.rebuilt, ["B"])
  assert.ok(result.plan.assumptions.includes(PREFIX_RESTORED_ASSUMPTION))
  assert.doesNotMatch(result.plan.assumptions.join(" "), /с нуля/i)
  assert.ok(result.plan.advisory)
  assert.ok(validatePlan(result.plan, ctx.orders, vehicle, settings).ok)
  console.log(
    "PREFIX-SYNTHETIC",
    JSON.stringify({
      before: original.economics.netCommittedRub,
      after: result.plan.economics.netCommittedRub,
      emptyBefore: original.economics.emptyKm,
      emptyAfter: result.plan.economics.emptyKm,
      advisory: result.plan.advisory.status,
    })
  )
})
test("stitch reports conflicts, nonprefix, TTL and foreign tenant", async () => {
  const { original, remainder, ctx } = await setup()
  assert.equal(stitchPlan(original, [2], [], remainder, ctx).code, "confirmed_legs_not_prefix")
  assert.equal(stitchPlan(original, [1], ["A"], remainder, ctx).code, "confirmed_and_rejected_conflict")
  assert.equal(stitchPlan(original, [1], ["B"], remainder, ctx).code, "prefix_infeasible")
  const stale = { ...ctx, orders: orders.map((o) => (o.id === "B" ? { ...o, availabilityExpiresAt: new Date(0) } : o)) }
  assert.equal(stitchPlan(original, [1], [], remainder, stale).code, "prefix_infeasible")
  const foreign = { ...ctx, vehicle: { ...vehicle, organisationId: "other" } }
  assert.equal(stitchPlan(original, [1], [], remainder, foreign).code, "prefix_infeasible")
})

test("validator rejects reset when total-rest rule still requires more rest", async () => {
  const { original, remainder, ctx } = await setup()
  const result = stitchPlan(original, [1], ["C"], remainder, ctx)
  assert.equal(result.code, "prefix_infeasible")
  assert.ok(result.issues.some((x) => x.toLowerCase().includes("отдых")))
  console.log(
    "LONG-RESET-REJECTED",
    JSON.stringify({
      originalHours: original.schedule.drivingHours,
      originalRest: original.schedule.restHours,
      remainderHours: remainder.schedule.drivingHours,
      remainderRest: remainder.schedule.restHours,
      issues: result.issues,
    })
  )
})
test("orchestration carries nonzero counters and retains prefix if nothing remains", async () => {
  const { recalculatePrefix } = await import("../lib/routing/recalculate-prefix.ts")
  const { original, ctx } = await setup(true),
    input = { orders: ctx.orders, vehicles: [vehicle], settings, regions, now, requestBudget: 0 }
  const result = await recalculatePrefix(original, [1], ["C"], input, vehicle)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.ok(result.driveState.drivingHours > 0)
  assert.equal(result.after.net, 185096)
  assert.equal(result.after.emptyKm, 0)
  assert.ok(validatePlan(result.plan, ctx.orders, vehicle, settings).ok)
  const missing = await recalculatePrefix(original, [1], ["B", "C"], input, vehicle)
  assert.equal(missing.code, "no_valid_remainder")
  assert.equal(JSON.stringify(missing.preservedStops), JSON.stringify(original.stops.slice(0, 2)))
})
test("server-side materialization compares claimed times and recovers nonzero driving counters", async () => {
  const { materializeTrustedPrefix } = await import("../lib/routing/trusted-prefix.ts")
  const { original, ctx } = await setup(true)
  const claims = original.stops
    .slice(0, 2)
    .map((x) => ({ kind: x.kind, orderId: x.orderId, startAt: x.startAt.toISOString(), endAt: x.endAt.toISOString() }))
  const trusted = materializeTrustedPrefix(claims, [], ctx)
  assert.equal(trusted.ok, true, JSON.stringify(trusted))
  assert.ok(trusted.driveState.drivingHours > 0)
  assert.equal(trusted.driveState.restHours, 0)
  assert.deepEqual(
    trusted.plan.stops.map((x) => [x.kind, x.orderId, x.startAt.toISOString(), x.endAt.toISOString()]),
    claims.map((x) => [x.kind, x.orderId, x.startAt, x.endAt])
  )
  const altered = claims.map((x) => ({ ...x }))
  altered[0].startAt = new Date(Date.parse(altered[0].startAt) + 60000).toISOString()
  const shifted = materializeTrustedPrefix(altered, [], ctx)
  assert.equal(shifted.code, "confirmed_leg_time_shifted")
  assert.equal(shifted.shifts[0].deltaMs, -60000)
  assert.equal(materializeTrustedPrefix(claims, ["A"], ctx).code, "confirmed_and_rejected_conflict")
  assert.equal(materializeTrustedPrefix(claims.slice(0, 1), [], ctx).code, "prefix_ends_loaded")
  assert.equal(materializeTrustedPrefix([...claims].reverse(), [], ctx).code, "confirmed_legs_not_prefix")
  assert.equal(
    materializeTrustedPrefix(claims, [], { ...ctx, vehicle: { ...vehicle, organisationId: "foreign" } }).code,
    "prefix_infeasible"
  )
  console.log("RESTORED-COUNTERS", JSON.stringify(trusted.driveState))
})
test("planner accepts coherent counters and rejects invalid counters", async () => {
  const { original, ctx } = await setup(true),
    unload = original.stops[1]
  const input = {
    orders: ctx.orders,
    vehicles: [vehicle],
    settings,
    regions,
    now,
    requestBudget: 0,
    startState: {
      place: unload.place,
      availableAt: unload.endAt,
      driveState: { sinceRest: 3, restHours: 0, drivingHours: 3 },
    },
  }
  const result = await planVehicle(input, vehicle)
  assert.ok(result.variants.length > 0)
  await assert.rejects(
    planVehicle(
      { ...input, startState: { ...input.startState, driveState: { sinceRest: 10, restHours: 0, drivingHours: 10 } } },
      vehicle
    ),
    /invalid_start_drive_state/
  )
})

test("long fixed sequence is rematerialized from vehicle start before slicing and stitching (not optimizer continuation)", async () => {
  const { materialize } = await import("../lib/routing/builder.ts")
  const { reconstructDriveState } = await import("../lib/routing/prefix-chronology.ts")
  const { original, ctx } = await setup()
  const full = materialize(
    ctx,
    [
      { kind: "load", order: A },
      { kind: "unload", order: A },
      { kind: "load", order: B },
      { kind: "unload", order: B },
    ],
    { model: "sequential", includeReturn: true, exact: false }
  ).plan
  assert.ok(full)
  assert.ok(validatePlan(full, ctx.orders, vehicle, settings).ok)
  const prefixStops = original.stops.slice(0, 2)
  assert.equal(JSON.stringify(full.stops.slice(0, 2)), JSON.stringify(prefixStops))
  const prefixSegments = full.segments.filter((x) => x.orderId === "A")
  const state = reconstructDriveState(
    { startAt: original.schedule.startAt, startPlace: vehicle.homeBase, stops: prefixStops, segments: prefixSegments },
    settings
  )
  assert.equal(state.ok, true, JSON.stringify(state))
  const boundary = prefixStops.at(-1).endAt
  const remainder = {
    ...full,
    orderIds: ["B"],
    stops: full.stops.slice(2),
    segments: full.segments.slice(prefixSegments.length),
    schedule: { ...full.schedule, startAt: boundary, events: full.schedule.events.filter((e) => e.at > boundary) },
  }
  const result = stitchPlan(original, [1], ["C"], remainder, ctx)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.ok(validatePlan(result.plan, ctx.orders, vehicle, settings).ok)
  console.log(
    "LONG-REMATERIALIZED",
    JSON.stringify({
      before: original.economics.netCommittedRub,
      after: result.plan.economics.netCommittedRub,
      emptyBefore: original.economics.emptyKm,
      emptyAfter: result.plan.economics.emptyKm,
      restHours: result.plan.schedule.restHours,
      rests: result.plan.schedule.restHours / settings.restHours,
      driveState: state.state,
    })
  )
})

// Real search over the remaining B, not the fixed-order reconstruction above.
test("long continuation is searched using recovered counters and stitched validator passes", async () => {
  const { recalculatePrefix } = await import("../lib/routing/recalculate-prefix.ts")
  const { original, ctx } = await setup(),
    input = { orders: ctx.orders, vehicles: [vehicle], settings, regions, now, requestBudget: 0 }
  const result = await recalculatePrefix(original, [1], ["C"], input, vehicle)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.ok(result.driveState.sinceRest > 0)
  assert.ok(result.consideredStates > 0)
  assert.ok(result.candidates > 0)
  assert.ok(validatePlan(result.plan, ctx.orders, vehicle, settings).ok)
  assert.equal(result.plan.schedule.restHours, 22)
  console.log(
    "LONG-SEARCH",
    JSON.stringify({
      before: result.before,
      after: result.after,
      restHours: result.plan.schedule.restHours,
      rests: result.plan.schedule.restHours / settings.restHours,
      driveState: result.driveState,
      candidates: result.candidates,
      consideredStates: result.consideredStates,
      searchDiagnostics: result.searchDiagnostics,
    })
  )
})

test("control: continuation search beats fixed AC sequence with same prefix", async () => {
  const { recalculatePrefix } = await import("../lib/routing/recalculate-prefix.ts")
  const { original, ctx } = await setup(),
    input = { orders: ctx.orders, vehicles: [vehicle], settings, regions, now, requestBudget: 0 }
  const result = await recalculatePrefix(original, [1], [], input, vehicle)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.ok(validatePlan(result.plan, ctx.orders, vehicle, settings).ok)
  assert.ok(
    result.after.net > original.economics.netCommittedRub,
    JSON.stringify({ before: result.before, after: result.after, ids: result.plan.orderIds })
  )
  console.log(
    "V4-CONTROL-SEARCH",
    JSON.stringify({
      fixed: original.orderIds,
      found: result.plan.orderIds,
      before: result.before,
      after: result.after,
      driveState: result.driveState,
      rest: result.plan.schedule.restHours,
      searchDiagnostics: result.searchDiagnostics,
    })
  )
})
