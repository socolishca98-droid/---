import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const { isFresh } = await import("../lib/logist-mobile/route-builder.ts")
const { fromBuilderLoad, fromAtiCache } = await import("../lib/routing/availability-adapters.ts")
const { assessLoadAvailability: assess } = await import("../lib/routing/load-availability.ts")
const { classifyCandidate } = await import("../lib/routing/candidate-classifier.ts")
const now = "2026-10-22T12:55:00.000Z",
  ms = Date.parse(now),
  at = (n) => new Date(ms + n).toISOString(),
  H = 3600000
const legs = [
  ["Москва", "Рязань"],
  ["Рязань", "Нижний Новгород"],
  ["Нижний Новгород", "Москва"],
]
const b = { id: "b-cache", loadId: "b-external", status: "new", loadingDate: at(-13 * H), scannedAt: now }
const row = {
  id: b.id,
  atiLoadId: b.loadId,
  status: b.status,
  loadingDate: b.loadingDate,
  scannedAt: now,
  expiresAt: at(H),
}
const context = { now, maxObservationAgeMs: H }
const gates = { access: "allowed", demo: "no", excludedLocally: false, logistRejected: false }
test("A→B→C with Ryazan and Nizhny: B is currently rejected by real isFresh", () => {
  assert.equal(legs[0][1], legs[1][0])
  assert.equal(legs[1][1], legs[2][0])
  assert.equal(isFresh(b, new Date(now)), false)
})
test("B BuilderLoad has unknown origin, active state, end and retention", () => {
  const x = fromBuilderLoad(b),
    r = assess(x, context)
  assert.equal(x.origin, "unknown")
  assert.equal(x.sourceStatus, "unknown")
  assert.equal(x.pickup.end.kind, "unknown")
  assert.equal(r.automaticTemporalCandidate, false)
  assert.equal(classifyCandidate(r, gates).kind, "RECHECK_REQUIRED")
})
test("B server projection preserves cache expiry but active and end still unproven", () => {
  const x = fromAtiCache(row, { source: "ati_exchange" }),
    r = assess(x, context)
  assert.equal(r.retention, "VALID")
  assert.equal(r.sourceStatus, "unknown")
  assert.ok(r.reasons.includes("PICKUP_END_UNKNOWN"))
  assert.equal(classifyCandidate(r, gates).kind, "RECHECK_REQUIRED")
})
test("verified observation alone never invents active or pickup end", () => {
  const r = assess(fromAtiCache(row, { source: "ati_exchange", observationReliability: "verified" }), context)
  assert.equal(r.category, "REVIEW_REQUIRED")
  assert.ok(r.reasons.includes("SOURCE_STATUS_UNKNOWN"))
  assert.ok(r.reasons.includes("PICKUP_END_UNKNOWN"))
  assert.equal(classifyCandidate(r, gates).kind, "CONDITIONAL_CANDIDATE")
})
test("confirmed rejection and cache expiry cannot become conditional", () => {
  for (const patch of [{ status: "rejected" }, { expiresAt: at(-1) }]) {
    const r = assess(fromAtiCache({ ...row, ...patch }), context)
    assert.equal(classifyCandidate(r, gates).kind, "EXCLUDED")
  }
})
