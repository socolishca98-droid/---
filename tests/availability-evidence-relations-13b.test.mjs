import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const { fromAtiCache, fromLoadOrder, fromOwnOrder } = await import("../lib/routing/availability-adapters.ts")
const { assessLoadAvailability } = await import("../lib/routing/load-availability.ts")
const { classifyCandidate } = await import("../lib/routing/candidate-classifier.ts")
const now = "2026-10-22T12:55:00.000Z",
  past = "2026-10-22T12:54:59.000Z",
  future = "2026-10-23T12:55:00.000Z"
const cache = { id: "cache", atiLoadId: "external", status: "new", loadingDate: now, scannedAt: now, expiresAt: future }
const guards = { access: "allowed", demo: "no", excludedLocally: false, logistRejected: false }
const side = (expiresAt) => ({
  identity: { cacheId: "cache", externalId: "external" },
  retention: { kind: "deadline", expiresAt },
})
const assess = (x) => assessLoadAvailability(x, { now, maxObservationAgeMs: 3600000 })
test("applicable expired secondary deadline is not erased by later primary deadline", () => {
  const x = fromAtiCache(cache, { sidecar: side(past) }),
    r = assess(x)
  assert.ok(r.reasons.includes("RETENTION_CONFLICT"))
  assert.ok(r.reasons.includes("RETENTION_EXPIRED"))
  assert.equal(classifyCandidate(r, guards).kind, "EXCLUDED")
})
test("expired primary remains decisive against later secondary deadline", () => {
  const x = fromAtiCache({ ...cache, expiresAt: past }, { sidecar: side(future) }),
    r = assess(x)
  assert.ok(r.reasons.includes("RETENTION_CONFLICT"))
  assert.ok(r.reasons.includes("RETENTION_EXPIRED"))
})
test("two different unexpired applicable deadlines require recheck", () => {
  const x = fromAtiCache(cache, { sidecar: side("2026-10-24T12:55:00.000Z") }),
    r = assess(x)
  assert.ok(r.reasons.includes("RETENTION_CONFLICT"))
  assert.equal(classifyCandidate(r, guards).kind, "RECHECK_REQUIRED")
})
test("equivalent deadline instants are not a conflict", () => {
  const x = fromAtiCache(cache, { sidecar: side("2026-10-23T15:55:00+03:00") })
  assert.ok(!x.conflicts.includes("RETENTION_CONFLICT"))
})
test("foreign identity cannot impose its retention", () => {
  const x = fromAtiCache(cache, {
      sidecar: { identity: { cacheId: "other" }, retention: { kind: "deadline", expiresAt: past } },
    }),
    r = assess(x)
  assert.ok(r.reasons.includes("IDENTITY_CONFLICT"))
  assert.ok(!r.reasons.includes("RETENTION_EXPIRED"))
})
test("standalone Order does not inherit historical cache TTL", () => {
  const x = fromOwnOrder(
    { id: "order", atiCacheId: "cache", status: "agreed", routeId: null, archivedAt: null },
    { sidecar: side(past) }
  )
  assert.equal(x.retention.kind, "not_applicable")
  assert.ok(!assess(x).reasons.includes("RETENTION_EXPIRED"))
})
test("unrelated observation timestamps do not assert a publication conflict", () => {
  const x = fromAtiCache(cache, { sidecar: { observation: { at: past, reliability: "verified" } } })
  assert.ok(!x.conflicts.includes("EVIDENCE_VERSION_CONFLICT"))
  assert.equal(x.observation.at, now)
})
test("ordinary verified observation alone does not establish publication status or permission", () => {
  const x = fromLoadOrder(
      { id: "external", window: { pickup: { from: now }, delivery: {} } },
      { origin: "external", sidecar: { observation: { at: now, reliability: "verified" } } }
    ),
    r = assess(x)
  assert.notEqual(r.category, "ELIGIBLE")
  assert.equal(classifyCandidate(r, guards).kind, "RECHECK_REQUIRED")
})
test("explicit historical external cache sidecar cannot transform standalone Order", () => {
  const x = fromOwnOrder(
      { id: "order", atiCacheId: "cache", status: "agreed", routeId: null, archivedAt: null },
      {
        sidecar: {
          origin: "external",
          identity: { cacheId: "cache", externalId: "external" },
          retention: { kind: "deadline", expiresAt: past },
          localStatus: "rejected",
        },
      }
    ),
    r = assess(x)
  assert.equal(x.origin, "own")
  assert.equal(x.retention.kind, "not_applicable")
  assert.equal(x.localStatus, "allowed")
  assert.ok(!r.reasons.includes("RETENTION_EXPIRED"))
  assert.ok(!r.reasons.includes("LOCAL_REJECTED"))
})
test("secondary unknown identity cannot impose expired retention on cache", () => {
  const x = fromAtiCache(cache, { sidecar: { retention: { kind: "deadline", expiresAt: past } } })
  assert.ok(!assess(x).reasons.includes("RETENTION_EXPIRED"))
})
test("malformed secondary must not erase known expired primary", () => {
  const x = fromAtiCache({ ...cache, expiresAt: past }, { sidecar: side("invalid") }),
    r = assess(x)
  assert.ok(r.reasons.includes("RETENTION_EVIDENCE_INVALID"))
  assert.ok(r.reasons.includes("RETENTION_EXPIRED"))
  assert.equal(r.category, "EXCLUDED")
})
test("independent local prohibitions survive a linked-order used status", () => {
  const x = fromAtiCache(
      { ...cache, status: "rejected" },
      { linkedOrder: "present", sidecar: { localStatus: "expired" } }
    ),
    r = assess(x)
  for (const reason of ["LOCAL_REJECTED", "LOCAL_ALREADY_USED", "LOCAL_EXPIRED"])
    assert.ok(r.reasons.includes(reason), reason)
  assert.equal(r.category, "EXCLUDED")
})
test("sidecar without identity cannot promote incomparable evidence into permission", () => {
  const instant = (value) => ({ kind: "instant", value })
  const evidence = {
    origin: "external",
    source: "ati_exchange",
    sourceStatus: "active",
    localStatus: "allowed",
    pickup: { start: instant(now), end: instant(future) },
    sidecar: {
      localStatus: "allowed",
      observation: { at: now, reliability: "verified" },
      retention: { kind: "deadline", expiresAt: future },
    },
  }
  const x = fromLoadOrder({ id: "external", window: { pickup: { from: now, to: future }, delivery: {} } }, evidence),
    r = assess(x)
  assert.ok(!x.conflicts.includes("IDENTITY_CONFLICT"))
  assert.ok(r.reasons.includes("EVIDENCE_RELATION_UNKNOWN"))
  assert.equal(classifyCandidate(r, guards).kind, "RECHECK_REQUIRED")
})
