import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const { confirmedPrefix } = await import("../lib/routing/confirmed-prefix.ts")
const { planVehicle } = await import("../lib/routing/index.ts")
const { REGIONS, makeConsolidatedCase } = await import("./consolidated-fixtures.mjs")
const stop = (kind, id, i) => ({
  kind,
  orderId: id,
  place: { id },
  arriveAt: new Date(i * 3600000),
  startAt: new Date(i * 3600000 + 1000),
  endAt: new Date(i * 3600000 + 2000),
  waitingHours: 0,
  handlingHours: 0,
})
const plan = { stops: [stop("load", "a", 1), stop("unload", "a", 2), stop("load", "b", 3), stop("unload", "b", 4)] }
test("preflight copies saved prefix objects and times and checks rejection", () => {
  const result = confirmedPrefix(plan, [1], [])
  assert.equal(result.ok, true)
  assert.deepEqual(result.stops, plan.stops.slice(0, 2))
  assert.equal(result.stops[0], plan.stops[0])
  assert.deepEqual(result.completedIds, ["a"])
  assert.equal(confirmedPrefix(plan, [1], ["a"]).code, "confirmed_and_rejected_conflict")
  assert.equal(confirmedPrefix(plan, [2], []).code, "confirmed_legs_not_prefix")
  assert.equal(confirmedPrefix(plan, [1, 1], []).code, "confirmed_legs_not_prefix")
})
test("preflight detects an overlapping load and invalid chronology", () => {
  const mixed = { stops: [stop("load", "a", 1), stop("load", "b", 2), stop("unload", "a", 3), stop("unload", "b", 4)] }
  const result = confirmedPrefix(mixed, [1], [])
  assert.equal(result.code, "prefix_ends_loaded")
  assert.deepEqual(result.ids, ["b"])
  const invalid = { stops: [stop("load", "a", 2), stop("unload", "a", 1)] }
  assert.equal(confirmedPrefix(invalid, [1], []).code, "prefix_infeasible")
})
test("planVehicle default is unchanged and optional state starts at given point/time", async () => {
  const tile = makeConsolidatedCase(5, "same-origin"),
    now = new Date("2026-11-02T05:00:00Z")
  const input = {
    orders: tile.orders.slice(0, 2),
    vehicles: [tile.vehicle],
    settings: tile.settings,
    regions: REGIONS,
    now,
    requestBudget: 0,
  }
  const first = await planVehicle(input, tile.vehicle),
    second = await planVehicle({ ...input, startState: undefined }, tile.vehicle)
  assert.deepEqual(first.variants, second.variants)
  const place = tile.orders[0].pickup,
    at = new Date("2026-11-03T05:00:00Z")
  const onward = await planVehicle({ ...input, startState: { place, availableAt: at } }, tile.vehicle)
  assert.ok(onward.variants.length)
  assert.ok(onward.variants.every((p) => p.schedule.startAt.getTime() === at.getTime()))
  assert.ok(onward.variants.every((p) => !p.segments.length || p.segments[0].from.id === place.id))
})
