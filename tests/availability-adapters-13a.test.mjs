import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const { fromBuilderLoad, fromAtiCache, fromOwnOrder, fromLoadOrder } =
  await import("../lib/routing/availability-adapters.ts")
const { assessLoadAvailability: assess } = await import("../lib/routing/load-availability.ts")
const { classifyCandidate } = await import("../lib/routing/candidate-classifier.ts")
const now = "2026-10-22T12:55:00.000Z",
  iso = "2026-10-23T12:55:00.000Z"
const builder = { id: "i", loadId: "x", status: "new", loadingDate: iso, scannedAt: now }
const cache = {
  id: "i",
  atiLoadId: "x",
  status: "new",
  loadingDate: new Date(iso),
  scannedAt: new Date(now),
  expiresAt: new Date(iso),
}
const ctx = { now, maxObservationAgeMs: 3600000 }
const gates = { access: "allowed", demo: "no", excludedLocally: false, logistRejected: false }
test("builder Date serialization is stored, new is not external active, missing origin unknown", () => {
  const x = fromBuilderLoad(builder)
  assert.equal(x.origin, "unknown")
  assert.equal(x.pickup.start.kind, "stored")
  assert.equal(x.pickup.end.kind, "unknown")
  assert.equal(x.sourceStatus, "unknown")
})
test("cache projection retains external retention and observation but does not assert active", () => {
  const x = fromAtiCache(cache)
  assert.equal(x.origin, "external")
  assert.equal(x.retention.kind, "deadline")
  assert.equal(x.observation.reliability, "limited")
  assert.equal(x.sourceStatus, "unknown")
  assert.equal(x.localStatus, "allowed")
})
test("own order never imports cache expiration or delivery deadline as pickup", () => {
  const x = fromOwnOrder({
    id: "a",
    status: "agreed",
    deadline: new Date(now),
    atiCacheId: "old",
    expiresAt: new Date(now),
  })
  assert.equal(x.origin, "own")
  assert.equal(x.retention.kind, "not_applicable")
  assert.equal(x.pickup.end.kind, "unknown")
})
test("LoadOrder requires origin context and does not invent original precision", () => {
  const x = fromLoadOrder({ id: "i", window: { pickup: { from: iso, to: iso }, delivery: {} } }, { origin: "external" })
  assert.equal(x.pickup.start.kind, "stored")
  assert.equal(x.pickup.end.kind, "stored")
  assert.equal(x.sourceStatus, "unknown")
})
test("cache new is local state not publication", () => assert.equal(fromAtiCache(cache).sourceStatus, "unknown"))
test("classification cannot bypass exclusion, refusal, access or demo", () => {
  const a = assess(fromAtiCache(cache), ctx)
  for (const g of [{ excludedLocally: true }, { logistRejected: true }, { access: "denied" }, { demo: "yes" }])
    assert.equal(classifyCandidate(a, { ...gates, ...g }).kind, "EXCLUDED")
})
test("classification cannot bypass availability exclusions or invalid dates", () => {
  const x = fromAtiCache({ ...cache, status: "rejected" })
  assert.equal(classifyCandidate(assess(x, ctx), gates).kind, "EXCLUDED")
  const b = fromAtiCache({ ...cache, loadingDate: "broken" })
  assert.equal(classifyCandidate(assess(b, ctx), gates).kind, "INVALID")
})
test("unknown authorization or demo is recheck, never permission", () => {
  const r = assess(fromOwnOrder({ id: "a", status: "agreed" }), ctx)
  assert.equal(classifyCandidate(r, { ...gates, access: "unknown" }).kind, "RECHECK_REQUIRED")
  assert.equal(classifyCandidate(r, { ...gates, demo: "unknown" }).kind, "RECHECK_REQUIRED")
})
test("explicit evidence can carry a verified end without manufacturing one", () => {
  const x = fromAtiCache(cache, {
    pickup: { start: { kind: "instant", value: now }, end: { kind: "instant", value: iso } },
    sourceStatus: "active",
    observationReliability: "verified",
    source: "ati_exchange",
  })
  assert.equal(assess(x, ctx).category, "ELIGIBLE")
  assert.equal(classifyCandidate(assess(x, ctx), gates).kind, "STANDARD_CANDIDATE")
})
test("evidence cannot overwrite a known blocked local state", () => {
  for (const status of ["rejected", "taken", "expired"]) {
    const x = fromAtiCache({ ...cache, status }, { localStatus: "allowed" })
    assert.equal(assess(x, ctx).category, "EXCLUDED", status)
  }
  const x = fromOwnOrder({ id: "a", status: "rejected" }, { localStatus: "allowed" })
  assert.equal(assess(x, ctx).category, "EXCLUDED")
})
test("synthetic own BuilderLoad new does not prove underlying order is locally allowed", () => {
  const x = fromBuilderLoad({ ...builder, isOwnOrder: true })
  assert.equal(x.localStatus, "unknown")
})
