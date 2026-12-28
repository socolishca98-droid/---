import "./helpers/ts-resolver.mjs"
// Synthetic plans: precomputed economics and alternatives, no database or HTTP.
import test from "node:test"
import assert from "node:assert/strict"
const { logistActions, ACTION_PICKUP_MARGIN_MS } = await import("../lib/routing/logist-actions.ts")
const { planResponse } = await import("../lib/routing/api.ts")
const now = new Date("2026-10-22T12:00:00Z"),
  t = (n) => new Date(now.getTime() + n * 3600000)
const stop = (id, kind, n) => ({
  orderId: id,
  kind,
  place: { id: "p-" + id },
  arriveAt: t(n),
  startAt: t(n),
  endAt: t(n + 1),
})
const plan = {
  id: "P",
  vehicleId: "v",
  orderIds: ["A", "B"],
  economics: { netCommittedRub: 120000, netPerKm: 20 },
  stops: [stop("A", "load", 1), stop("A", "unload", 2), stop("B", "load", 3), stop("B", "unload", 4)],
  segments: [
    { kind: "deadhead", km: 50 },
    { kind: "loaded", orderId: "B", from: { id: "b1" }, to: { id: "b2" }, km: 100, hours: 2, source: "estimate" },
  ],
}
const alt = {
  ...plan,
  id: "Q",
  orderIds: ["B", "C"],
  economics: { netCommittedRub: 90000, netPerKm: 18 },
  stops: [stop("B", "load", 3), stop("B", "unload", 4), stop("C", "load", 6), stop("C", "unload", 7)],
}
const orders = [
  {
    id: "A",
    window: { pickup: { to: t(2).toISOString() } },
    availabilityExpiresAt: t(3),
    rate: { amount: 100000, status: "CONFIRMED" },
  },
  { id: "B", window: { pickup: {} }, rate: { amount: 90000, status: "CONFIRMED" } },
  { id: "U", window: { pickup: {} }, rate: { amount: 0, status: "UNKNOWN" } },
]
test("actions use actual alternative net and retain only exactly unchanged confirmed leg", () => {
  const actions = logistActions({
    plan,
    alternatives: [alt],
    orders,
    contactableIds: ["A"],
    confirmedPickupIds: ["B"],
    unpricedIds: ["U"],
    now,
  })
  const a = actions.find((x) => x.kind === "confirm_pickup" && x.orderId === "A")
  assert.ok(a)
  assert.equal(a.netIfDone, 120000)
  assert.equal(a.netIfRefused, 90000)
  assert.equal(a.impactRub, 30000)
  assert.equal(a.alternativePlanId, "Q")
  assert.deepEqual(a.confirmedLegsRemaining, ["B"])
  assert.equal(actions[0].impactRub, 30000)
  assert.ok(actions.some((x) => x.kind === "obtain_contact" && x.orderId === "A"))
  assert.ok(actions.some((x) => x.kind === "strengthen_leg"))
  const unknown = actions.find((x) => x.kind === "clarify_rate")
  assert.equal(unknown.orderId, "U")
  assert.equal(unknown.netIfDone, null)
  assert.equal(unknown.netIfRefused, 120000)
  assert.equal(ACTION_PICKUP_MARGIN_MS, 6 * 3600000)
})
test("no invented replacement when confirmed leg time changes", () => {
  const changed = { ...alt, stops: alt.stops.map((s) => (s.orderId === "B" ? { ...s, startAt: t(10) } : s)) }
  const x = logistActions({ plan, alternatives: [changed], orders, confirmedPickupIds: ["B"], now }).find(
    (x) => x.kind === "confirm_pickup"
  )
  assert.equal(x.netIfRefused, null)
  assert.equal(x.alternativePlanId, null)
  assert.deepEqual(x.confirmedLegsRemaining, [])
})
test("feature off leaves serialized response identical; on includes actions", () => {
  const output = { readiness: { blockers: [] }, summary: {}, plan: null, actions: [{ kind: "x" }] }
  const old = process.env.ROUTE_LOGIST_ACTIONS
  try {
    delete process.env.ROUTE_LOGIST_ACTIONS
    const off = JSON.stringify(planResponse(output))
    assert.equal(off, JSON.stringify(planResponse({ ...output, actions: undefined })))
    process.env.ROUTE_LOGIST_ACTIONS = "1"
    assert.deepEqual(planResponse(output).actions, [{ kind: "x" }])
  } finally {
    if (old === undefined) delete process.env.ROUTE_LOGIST_ACTIONS
    else process.env.ROUTE_LOGIST_ACTIONS = old
  }
})
