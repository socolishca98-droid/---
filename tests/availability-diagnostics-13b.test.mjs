import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const { diagnoseAvailability } = await import("../lib/routing/availability-diagnostics.ts")
const now = new Date("2026-10-22T12:55:00Z"),
  later = "2026-10-23T12:55:00.000Z"
const load = (id) => ({
  id,
  loadId: id,
  loadingDate: "2026-10-22T12:55:00.000Z",
  status: "new",
  scannedAt: now.toISOString(),
})
const cache = (id) => ({ id, atiLoadId: id, status: "new", loadingDate: now, scannedAt: now, expiresAt: later })
const guards = { access: "allowed", demo: "no", excludedLocally: false, logistRejected: false }
test("pure aggregate partitions categories, separates origins and leaves records unchanged", () => {
  const loads = [load("a"), load("b"), load("c")],
    snapshot = structuredClone(loads),
    records = new Map([
      ["a", { kind: "cache", row: cache("a") }],
      ["b", { kind: "order", row: { id: "b", status: "agreed", archivedAt: null, routeId: null } }],
    ])
  const r = diagnoseAvailability(loads, now, (x) => records.get(x.id))
  assert.equal(r.total, 3)
  assert.equal(r.standard + r.conditional + r.recheck + r.excluded + r.invalid, 3)
  assert.equal(r.byOrigin.external.total, 1)
  assert.equal(r.byOrigin.own.total, 1)
  assert.equal(r.byOrigin.unknown.total, 1)
  assert.equal(r.byOrigin.own.missingRetention, 0)
  assert.equal(r.byOrigin.own.missingObservation, 0)
  assert.deepEqual(loads, snapshot)
})
test("missing guards and observation policy remain unknown, not permission", () => {
  const r = diagnoseAvailability([load("a")], now, () => ({ kind: "cache", row: cache("a") }))
  assert.equal(r.recheck, 1)
  assert.equal(r.standard + r.conditional, 0)
  assert.equal(r.reasonCounts.GUARDS_UNKNOWN, 1)
  assert.equal(r.reasonCounts.OBSERVATION_POLICY_UNKNOWN, 1)
})
test("with only explicit synthetic evidence, standard can be measured but does not change input", () => {
  const row = cache("a"),
    l = load("a")
  const r = diagnoseAvailability(
    [l],
    now,
    () => ({
      kind: "cache",
      row,
      guards,
      evidence: {
        source: "ati_exchange",
        sourceStatus: "active",
        observationReliability: "verified",
        pickup: { start: { kind: "instant", value: now }, end: { kind: "instant", value: later } },
      },
    }),
    3600000
  )
  assert.equal(r.standard, 1)
  assert.equal(r.recheck, 0)
  assert.equal(l.status, "new")
})
test("legacy comparison and origin reason counts are synthetic and explicit", () => {
  const l = { ...load("a"), loadingDate: "2026-10-21T23:55:00.000Z" }
  const r = diagnoseAvailability([l], now, () => ({ kind: "cache", row: cache("a"), guards }))
  assert.equal(r.legacyRejected, 1)
  assert.equal(r.recheck, 1)
  assert.equal(r.byOrigin.external.legacyRejected, 1)
  assert.equal(r.legacyRejectedNewStandard, 0)
})
