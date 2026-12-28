import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const { fromBuilderLoad, fromAtiCache, fromOwnOrder, fromLoadOrder } =
  await import("../lib/routing/availability-adapters.ts")
const { assessLoadAvailability: assess } = await import("../lib/routing/load-availability.ts")
const { classifyCandidate, classifyAttachment } = await import("../lib/routing/candidate-classifier.ts")
const now = "2026-10-22T12:55:00.000Z",
  later = "2026-10-23T12:55:00.000Z"
const inst = (value) => ({ kind: "instant", value })
const cache = { id: "cache", atiLoadId: "external", status: "new", loadingDate: now, scannedAt: now, expiresAt: later }
const load = { id: "cache", loadId: "external", status: "new", loadingDate: now, scannedAt: now }
const order = { id: "external", window: { pickup: { from: now, to: later }, delivery: {} } }
const guards = { access: "allowed", demo: "no", excludedLocally: false, logistRejected: false }
const assessed = () =>
  assess(
    {
      origin: "external",
      source: "ati_exchange",
      sourceStatus: "active",
      localStatus: "allowed",
      pickup: { start: inst(now), end: inst(later) },
      observation: { at: now, reliability: "verified" },
      retention: { kind: "deadline", expiresAt: later },
    },
    { now, maxObservationAgeMs: 3600000, arrivalAt: now }
  )
for (const [name, project] of [
  ["builder", (e) => fromBuilderLoad(load, e)],
  ["cache", (e) => fromAtiCache(cache, e)],
  ["load-order", (e) => fromLoadOrder(order, { origin: "external", ...e })],
])
  test(`${name}: partial end preserves unconfirmed stored start`, () => {
    const x = project({ pickup: { end: inst(later) } })
    assert.equal(x.pickup.start.kind, "stored")
    assert.deepEqual(x.pickup.end, inst(later))
  })
test("load order: partial start preserves existing stored end", () => {
  const x = fromLoadOrder(order, { origin: "external", pickup: { start: inst(now) } })
  assert.equal(x.pickup.end.kind, "stored")
  assert.deepEqual(x.pickup.start, inst(now))
})
test("own order: partial evidence keeps unknown end", () => {
  const x = fromOwnOrder(
    { id: "o", status: "agreed", archivedAt: null, routeId: null },
    { pickup: { start: inst(now) } }
  )
  assert.equal(x.pickup.end.kind, "unknown")
})
test("null boundary is not silently treated as missing or unknown", () => {
  const x = fromAtiCache(cache, { pickup: { start: null } })
  assert.equal(assess(x, { now }).category, "INVALID")
})
test("sidecar rejection cannot be bypassed by primary new or hint allowed", () => {
  const x = fromAtiCache(cache, { sidecar: { localStatus: "rejected" }, localStatus: "allowed" })
  assert.equal(x.localStatus, "rejected")
  assert.equal(assess(x, { now }).category, "EXCLUDED")
})
test("sidecar imported cannot be bypassed by primary new", () => {
  const x = fromBuilderLoad(load, { origin: "external", sidecar: { localStatus: "imported" }, localStatus: "allowed" })
  assert.equal(x.localStatus, "imported")
  assert.equal(classifyCandidate(assess(x, { now }), guards).kind, "RECHECK_REQUIRED")
})
test("null guards and availability are handled safely", () => {
  for (const [a, g] of [
    [null, guards],
    [assessed(), null],
    [undefined, undefined],
  ])
    assert.ok(["INVALID", "RECHECK_REQUIRED"].includes(classifyCandidate(a, g).kind))
})
test("unknown category does not become standard", () => {
  const r = { ...assessed(), category: "future-category" }
  assert.ok(["INVALID", "RECHECK_REQUIRED"].includes(classifyCandidate(r, guards).kind))
})
test("invalid guards do not yield permission", () => {
  for (const g of [
    { ...guards, access: "invalid" },
    { ...guards, demo: undefined },
    { ...guards, excludedLocally: 0 },
  ])
    assert.ok(["INVALID", "RECHECK_REQUIRED"].includes(classifyCandidate(assessed(), g).kind))
})
test("fabricated contradictory eligible cannot hide local rejection", () => {
  const r = { ...assessed(), localStatus: "rejected", reasons: ["LOCAL_REJECTED"] }
  assert.notEqual(classifyCandidate(r, guards).kind, "STANDARD_CANDIDATE")
})
test("unknown origin review is not a conditional candidate", () => {
  const r = assess(
    {
      origin: "unknown",
      localStatus: "allowed",
      pickup: { start: inst(now), end: inst(later) },
      observation: { at: now, reliability: "verified" },
      retention: { kind: "deadline", expiresAt: later },
      sourceStatus: "active",
    },
    { now, maxObservationAgeMs: 3600000 }
  )
  const fabricated = { ...r, category: "REVIEW_REQUIRED" }
  assert.equal(classifyCandidate(fabricated, guards).kind, "RECHECK_REQUIRED")
})
test("unknown attachment is never undefined", () => {
  const r = { ...assessed(), attachment: "future-attachment" }
  const x = classifyAttachment(r, { kind: "STANDARD_CANDIDATE", reasons: [] })
  assert.ok(x && ["INVALID", "RECHECK_REQUIRED", "BLOCKED"].includes(x.kind))
  assert.equal(x.readyForTransport, false)
})
test("fabricated standard cannot bypass locally rejected state", () => {
  const r = { ...assessed(), localStatus: "rejected", reasons: ["LOCAL_REJECTED"] }
  assert.notEqual(classifyAttachment(r, { kind: "STANDARD_CANDIDATE", reasons: [] }).kind, "PRELIMINARY")
})
test("mismatched sidecar identity cannot supply another record pickup evidence", () => {
  const x = fromAtiCache(cache, { sidecar: { identity: { cacheId: "other" } }, pickup: { end: inst(later) } })
  assert.equal(x.pickup.end.kind, "unknown")
  assert.ok(x.conflicts.includes("IDENTITY_CONFLICT"))
})
test("mismatched load order identity cannot supply observation or retention from another row", () => {
  const x = fromLoadOrder(order, {
    origin: "external",
    sidecar: {
      identity: { externalId: "other" },
      observation: { at: now, reliability: "verified" },
      retention: { kind: "deadline", expiresAt: later },
    },
  })
  assert.ok(x.conflicts.includes("IDENTITY_CONFLICT"))
  assert.notEqual(x.observation?.reliability, "verified")
  assert.notEqual(x.retention?.kind, "deadline")
})
test("multiple independent guard exclusions are all recorded", () => {
  const x = classifyCandidate(assessed(), {
    access: "denied",
    demo: "yes",
    excludedLocally: true,
    logistRejected: true,
  })
  assert.equal(x.kind, "EXCLUDED")
  for (const r of ["ACCESS_DENIED", "DEMO_DATA", "LOCALLY_EXCLUDED", "LOGIST_REJECTED"])
    assert.ok(x.reasons.includes(r))
})
test("unknown fabricated reason cannot silently authorize review", () => {
  const x = classifyCandidate({ ...assessed(), category: "REVIEW_REQUIRED", reasons: ["FUTURE_REASON"] }, guards)
  assert.ok(["INVALID", "RECHECK_REQUIRED"].includes(x.kind))
})
test("fabricated eligible with withdrawn source or expired TTL never authorizes", () => {
  for (const patch of [
    { sourceStatus: "withdrawn" },
    { retention: "EXPIRED" },
    { window: "EXPIRED" },
    { freshness: "STALE" },
  ]) {
    const c = classifyCandidate({ ...assessed(), ...patch }, guards)
    assert.ok(!["STANDARD_CANDIDATE", "CONDITIONAL_CANDIDATE"].includes(c.kind))
  }
})
test("fabricated preliminary cannot override withdrawn source or expired TTL", () => {
  for (const patch of [
    { sourceStatus: "withdrawn" },
    { retention: "EXPIRED" },
    { window: "EXPIRED" },
    { freshness: "STALE" },
  ]) {
    const c = classifyAttachment({ ...assessed(), ...patch }, { kind: "STANDARD_CANDIDATE", reasons: [] })
    assert.ok(!["PRELIMINARY", "CONDITIONAL"].includes(c.kind))
  }
})
test("unproven own hint cannot promote a builder cache to own or erase expired external retention", () => {
  const x = fromBuilderLoad(
    { ...load, isOwnOrder: false },
    { origin: "own", sidecar: { retention: { kind: "deadline", expiresAt: "2026-10-22T12:54:59.000Z" } } }
  )
  assert.notEqual(x.origin, "own")
  assert.notEqual(x.retention.kind, "not_applicable")
})
test("independent observation timestamps do not prove version conflict or invalidate independently supplied facts", () => {
  const e = {
    sidecar: { observation: { at: "2026-10-22T11:55:00.000Z", reliability: "verified" } },
    observationReliability: "verified",
    sourceStatus: "active",
    pickup: { end: inst(later) },
  }
  const x = fromAtiCache(cache, e)
  assert.equal(x.observation.at, now)
  assert.equal(x.observation.reliability, "verified")
  assert.deepEqual(x.pickup.end, inst(later))
  assert.equal(x.sourceStatus, "active")
  assert.ok(!x.conflicts.includes("EVIDENCE_VERSION_CONFLICT"))
  assert.notEqual(x.pickup.start.kind, "instant")
})
test("verified observation without version or policy is not a publication conflict or permission", () => {
  const x = fromLoadOrder(order, { origin: "external", sidecar: { observation: { at: now, reliability: "verified" } } })
  assert.equal(x.observation.reliability, "verified")
  assert.ok(!x.conflicts.includes("EVIDENCE_VERSION_CONFLICT"))
  const r = assess(x, { now })
  assert.equal(r.category, "RECHECK_REQUIRED")
  assert.equal(classifyCandidate(r, guards).kind, "RECHECK_REQUIRED")
  assert.notEqual(x.sourceStatus, "active")
})
