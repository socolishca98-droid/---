import "./helpers/ts-resolver.mjs"
// Controlled evidence research on three fixed dates from the existing market/ABC fixtures.
// Synthetic facts and permissive guards are explicitly separate from production shadow.
import test from "node:test"
import assert from "node:assert/strict"
const { fromBuilderLoad } = await import("../lib/routing/availability-adapters.ts")
const { assessLoadAvailability: assess } = await import("../lib/routing/load-availability.ts")
const { classifyCandidate: classify } = await import("../lib/routing/candidate-classifier.ts")
const now = "2026-10-22T12:55:00.000Z",
  expiry = "2026-10-23T12:55:00.000Z",
  end = "2026-10-23T06:55:00.000Z"
const loads = ["2026-10-21T23:55:00.000Z", "2026-10-22T11:55:00.000Z", "2026-10-22T13:55:00.000Z"].map(
  (loadingDate, i) => ({
    id: `cache-${i}`,
    loadId: `ext-${i}`,
    status: "new",
    loadingDate,
    scannedAt: "2026-10-22T12:40:00.000Z",
  })
)
const unknown = { access: "unknown", demo: "unknown", excludedLocally: "unknown", logistRejected: "unknown" }
const permissive = { access: "allowed", demo: "no", excludedLocally: false, logistRejected: false }
const policy = { now, maxObservationAgeMs: 3600000 } // explicitly synthetic, never a production default
const clean = (x) => JSON.parse(JSON.stringify(x))
const control = loads.map((l) => fromBuilderLoad(l))
const clone = () => control.map(clean)
const one = (change) => clone().map(change)
const factual = {
  control: clone(),
  ttl: one((x) => ({ ...x, retention: { kind: "deadline", expiresAt: expiry } })),
  origin: one((x) => ({ ...x, origin: "external" })),
  source: one((x) => ({ ...x, source: "ati_exchange" })),
  verified: one((x) => ({ ...x, observation: { ...x.observation, reliability: "verified" } })),
  policy: clone(),
  end: one((x) => ({ ...x, pickup: { ...x.pickup, end: { kind: "instant", value: end } } })),
  active: one((x) => ({ ...x, sourceStatus: "active" })),
  ttlOrigin: one((x) => ({ ...x, origin: "external", retention: { kind: "deadline", expiresAt: expiry } })),
  verifiedPolicy: one((x) => ({ ...x, observation: { ...x.observation, reliability: "verified" } })),
  // minimum supporting facts for useful comparison; stored loadingDate remains unchanged
  sufficient: one((x) => ({
    ...x,
    origin: "external",
    source: "ati_exchange",
    localStatus: "allowed",
    retention: { kind: "deadline", expiresAt: expiry },
    observation: { ...x.observation, reliability: "verified" },
  })),
}
factual.sufficientEnd = factual.sufficient.map((x) => ({
  ...clean(x),
  pickup: { ...x.pickup, end: { kind: "instant", value: end } },
}))
factual.sufficientActive = factual.sufficient.map((x) => ({ ...clean(x), sourceStatus: "active" }))
factual.sufficientBoth = factual.sufficientEnd.map((x) => ({ ...clean(x), sourceStatus: "active" }))
const expected = {
  ttl: ["retention"],
  origin: ["origin"],
  source: ["source"],
  verified: ["observation"],
  policy: [],
  end: ["pickup"],
  active: ["sourceStatus"],
}
for (const [name, keys] of Object.entries(expected))
  test(`evidence ${name} changes only its independent field`, () => {
    for (let i = 0; i < loads.length; i++) {
      const changed = Object.keys(control[i]).filter(
        (k) => JSON.stringify(control[i][k]) !== JSON.stringify(factual[name][i][k])
      )
      assert.deepEqual(changed.sort(), keys.slice().sort())
      assert.equal(factual[name][i].pickup.start.value, loads[i].loadingDate)
      assert.equal(factual[name][i].observation.at, loads[i].scannedAt)
    }
  })
test("combinations preserve raw start and observation; missing guards never silently become allowed", () => {
  for (const xs of Object.values(factual))
    for (let i = 0; i < xs.length; i++) {
      assert.equal(xs[i].pickup.start.value, loads[i].loadingDate)
      assert.equal(xs[i].observation.at, loads[i].scannedAt)
    }
  for (const [name, xs] of Object.entries(factual)) {
    const context = [
      "policy",
      "verifiedPolicy",
      "sufficient",
      "sufficientEnd",
      "sufficientActive",
      "sufficientBoth",
    ].includes(name)
      ? policy
      : { now }
    const out = { assessment: {}, real: {}, research: {}, reasons: {}, freshness: {}, retention: {}, window: {} }
    for (const x of xs) {
      const a = assess(x, context),
        r = classify(a, unknown),
        p = classify(a, permissive)
      assert.ok(!["STANDARD_CANDIDATE", "CONDITIONAL_CANDIDATE"].includes(r.kind))
      for (const [obj, k] of [
        ["assessment", a.category],
        ["real", r.kind],
        ["research", p.kind],
        ["freshness", a.freshness],
        ["retention", a.retention],
        ["window", a.window],
      ])
        out[obj][k] = (out[obj][k] ?? 0) + 1
      for (const reason of a.reasons) out.reasons[reason] = (out.reasons[reason] ?? 0) + 1
    }
    console.log("FACTORS " + JSON.stringify({ name, count: xs.length, context, ...out }))
  }
})
