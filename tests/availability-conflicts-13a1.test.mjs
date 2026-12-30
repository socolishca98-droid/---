import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const { fromBuilderLoad, fromAtiCache, fromOwnOrder, fromLoadOrder } =
  await import("../lib/routing/availability-adapters.ts")
const { assessLoadAvailability: assess } = await import("../lib/routing/load-availability.ts")
const { classifyCandidate } = await import("../lib/routing/candidate-classifier.ts")
const now = "2026-10-22T12:55:00.000Z",
  t = Date.parse(now),
  at = (n) => new Date(t + n).toISOString(),
  i = (value) => ({ kind: "instant", value }),
  ctx = { now, maxObservationAgeMs: 3600000 },
  g = { access: "allowed", demo: "no", excludedLocally: false, logistRejected: false }
const builder = { id: "db", loadId: "ext", status: "new", loadingDate: at(-1000), scannedAt: now },
  cache = { id: "db", atiLoadId: "ext", status: "new", loadingDate: at(-1000), scannedAt: now, expiresAt: at(3600000) }
const result = (x) => {
  const r = assess(x, ctx)
  return { r, c: classifyCandidate(r, g) }
}
test("legacy imported is preserved and cannot be upgraded by an allowed hint", () => {
  const x = fromAtiCache({ ...cache, status: "imported" }, { localStatus: "allowed" })
  assert.equal(x.localStatus, "imported")
  assert.equal(result(x).c.kind, "RECHECK_REQUIRED")
})
test("linked order blocks free external cache even for new status", () => {
  for (const status of ["new", "imported"]) {
    const x = fromAtiCache({ ...cache, status }, { linkedOrder: "present", localStatus: "allowed" })
    assert.equal(x.localStatus, "used")
    assert.equal(result(x).c.kind, "EXCLUDED")
  }
})
test("no link found never makes imported automatically eligible", () => {
  for (const linkedOrder of ["absent", "unknown"]) {
    const x = fromAtiCache({ ...cache, status: "imported" }, { linkedOrder })
    assert.equal(result(x).c.kind, "RECHECK_REQUIRED")
  }
})
test("unknown status cannot be silently promoted by unverified hint", () => {
  const x = fromAtiCache({ ...cache, status: "mystery" }, { localStatus: "allowed" })
  assert.notEqual(x.localStatus, "allowed")
  assert.equal(result(x).c.kind, "RECHECK_REQUIRED")
})
test("conflicting own flag and external origin requires recheck", () => {
  const x = fromBuilderLoad({ ...builder, isOwnOrder: true }, { origin: "external" })
  const { r, c } = result(x)
  assert.ok(r.reasons.includes("ORIGIN_CONFLICT"))
  assert.equal(c.kind, "RECHECK_REQUIRED")
})
test("known cache cannot become own or ignore expiry on contrary hint", () => {
  const x = fromAtiCache({ ...cache, expiresAt: at(-1) }, { origin: "own" }),
    { r, c } = result(x)
  assert.equal(x.origin, "external")
  assert.ok(r.reasons.includes("ORIGIN_CONFLICT"))
  assert.ok(r.reasons.includes("RETENTION_EXPIRED"))
  assert.equal(c.kind, "EXCLUDED")
})
test("linked or deleted cache does not transform standalone order into external", () => {
  for (const cacheId of ["old", null]) {
    const x = fromOwnOrder({ id: "o", status: "agreed", atiCacheId: cacheId, archivedAt: null, routeId: null })
    assert.equal(x.origin, "own")
    assert.equal(x.retention.kind, "not_applicable")
  }
})
test("isOwnOrder false or absent and prefixes are not provenance", () => {
  for (const x of [
    fromBuilderLoad({ ...builder, isOwnOrder: false }),
    fromBuilderLoad(builder),
    fromAtiCache({ ...cache, atiLoadId: "cargomart:fixture" }),
  ])
    assert.equal(x.source, "unknown")
  assert.equal(fromBuilderLoad({ ...builder, isOwnOrder: false }).origin, "unknown")
})
test("display fallback is not source proof and opposing proven sources conflict", () => {
  const a = fromAtiCache(cache, { displaySource: "ati_boards" })
  assert.equal(a.source, "unknown")
  const b = fromAtiCache(cache, { provenSource: "ati_boards", source: "ati_exchange" }),
    { r, c } = result(b)
  assert.ok(r.reasons.includes("SOURCE_CONFLICT"))
  assert.equal(c.kind, "RECHECK_REQUIRED")
})
test("LoadOrder sidecar retains explicitly supplied values without guessing", () => {
  const order = { id: "id", window: { pickup: { from: at(-1000) }, delivery: {} } }
  const x = fromLoadOrder(order, {
    origin: "external",
    source: "ati_exchange",
    localStatus: "allowed",
    sidecar: {
      observation: { at: now, reliability: "verified" },
      retention: { kind: "deadline", expiresAt: at(1000) },
    },
  })
  assert.equal(x.observation.at, now)
  assert.equal(x.retention.expiresAt, at(1000))
  assert.equal(x.pickup.end.kind, "unknown")
})
test("unknown statuses and missing archive or assignment stay unverified", () => {
  const x = fromOwnOrder({ id: "o", status: "agreed" }, { localStatus: "allowed" })
  assert.equal(x.localStatus, "unknown")
  assert.equal(result(x).c.kind, "RECHECK_REQUIRED")
})
test("conflicting builder own claim cannot hide separately proved expired external retention", () => {
  const x = fromBuilderLoad(
    { ...builder, isOwnOrder: true },
    { origin: "external", sidecar: { retention: { kind: "deadline", expiresAt: at(-1) } } }
  )
  const { r, c } = result(x)
  assert.ok(r.reasons.includes("ORIGIN_CONFLICT"))
  assert.ok(r.reasons.includes("RETENTION_EXPIRED"))
  assert.equal(c.kind, "EXCLUDED")
})
test("LoadOrder sidecar origin conflict retains applicable external expiry", () => {
  const x = fromLoadOrder(
    { id: "o", window: { pickup: {}, delivery: {} } },
    { origin: "own", sidecar: { origin: "external", retention: { kind: "deadline", expiresAt: at(-1) } } }
  )
  const { r, c } = result(x)
  assert.ok(r.reasons.includes("ORIGIN_CONFLICT"))
  assert.ok(r.reasons.includes("RETENTION_EXPIRED"))
  assert.equal(c.kind, "EXCLUDED")
})
test("contradictory sidecar and claimed origin conflict even when BuilderLoad origin is unknown", () => {
  const x = fromBuilderLoad(builder, {
    origin: "own",
    sidecar: { origin: "external", retention: { kind: "deadline", expiresAt: at(1000) } },
  })
  const { r, c } = result(x)
  assert.ok(r.reasons.includes("ORIGIN_CONFLICT"))
  assert.equal(c.kind, "RECHECK_REQUIRED")
})
test("unknown sidecar never overrides separately supplied source-local blockers", () => {
  const order = { id: "x", window: { pickup: {}, delivery: {} } }
  const x = fromLoadOrder(order, { origin: "external", localStatus: "allowed", sidecar: { localStatus: "rejected" } })
  assert.equal(result(x).c.kind, "EXCLUDED")
})
test("contradictory claim about Order itself cannot hide proven applicable external TTL", () => {
  const x = fromOwnOrder(
    { id: "o", status: "agreed", archivedAt: null, routeId: null },
    { origin: "external", sidecar: { retention: { kind: "deadline", expiresAt: at(-1) } } }
  )
  const { r, c } = result(x)
  assert.ok(r.reasons.includes("ORIGIN_CONFLICT"))
  assert.ok(r.reasons.includes("RETENTION_EXPIRED"))
  assert.equal(c.kind, "EXCLUDED")
})
test("all adapters leave immutable input objects and evidence unchanged", () => {
  const rows = [
      builder,
      cache,
      { id: "o", status: "agreed", archivedAt: null, routeId: null },
      { id: "x", window: { pickup: {}, delivery: {} } },
    ],
    snapshot = structuredClone(rows)
  fromBuilderLoad(rows[0], { origin: "external" })
  fromAtiCache(rows[1])
  fromOwnOrder(rows[2])
  fromLoadOrder(rows[3], { origin: "external" })
  assert.deepEqual(rows, snapshot)
})
test("explicit sidecar identity survives projection without claiming authorization", () => {
  const x = fromLoadOrder(
    { id: "route-id", window: { pickup: {}, delivery: {} } },
    { origin: "external", sidecar: { identity: { cacheId: "cache-id", externalId: "exchange-id" } } }
  )
  assert.deepEqual(x.identity, { cacheId: "cache-id", externalId: "exchange-id" })
})
test("sidecar for a different row or external id is not silently accepted", () => {
  for (const identity of [{ cacheId: "other" }, { externalId: "other" }]) {
    const x = fromAtiCache(cache, { sidecar: { identity } })
    const { r, c } = result(x)
    assert.ok(r.reasons.includes("IDENTITY_CONFLICT"))
    assert.equal(c.kind, "RECHECK_REQUIRED")
  }
})
