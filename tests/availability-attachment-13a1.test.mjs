import test from "node:test"
import assert from "node:assert/strict"
import { assessLoadAvailability as assess } from "../lib/routing/load-availability.ts"
import { classifyCandidate, classifyAttachment } from "../lib/routing/candidate-classifier.ts"
const now = "2026-10-22T12:55:00.000Z",
  t = Date.parse(now),
  at = (n) => new Date(t + n).toISOString(),
  i = (value) => ({ kind: "instant", value }),
  guard = { access: "allowed", demo: "no", excludedLocally: false, logistRejected: false }
const base = () => ({
  origin: "external",
  source: "ati_exchange",
  sourceStatus: "active",
  localStatus: "allowed",
  pickup: { start: i(at(1000)), end: i(at(5000)) },
  observation: { at: now, reliability: "verified" },
  retention: { kind: "deadline", expiresAt: at(100000) },
})
for (const conditional of [false, true])
  for (const [name, arrival, expected] of [
    ["omitted", undefined, "NOT_EVALUATED"],
    ["null", null, "UNKNOWN"],
    ["before start", at(500), "PRELIMINARY"],
    ["within", at(2000), "PRELIMINARY"],
    ["at end", at(5000), "PRELIMINARY"],
    ["late", at(5001), "BLOCKED"],
    ["after horizon", at(7001), "BLOCKED"],
    ["past", at(-1), "INVALID"],
  ])
    test(`${conditional ? "conditional" : "standard"} / ${name}`, () => {
      const b = base()
      if (conditional) b.sourceStatus = "unknown"
      const x = assess(b, { now, arrivalAt: arrival, horizonAt: at(7000), maxObservationAgeMs: 10000 })
      const pre = classifyCandidate(x, guard)
      assert.equal(pre.kind, conditional ? "CONDITIONAL_CANDIDATE" : "STANDARD_CANDIDATE")
      const out = classifyAttachment(x, pre)
      assert.equal(out.kind, conditional && expected === "PRELIMINARY" ? "CONDITIONAL" : expected)
      assert.equal(out.readyForTransport, false)
    })
test("forbidden and unknown permissions do not become candidate attachments", () => {
  const r = assess(base(), { now, arrivalAt: at(2000), maxObservationAgeMs: 10000 })
  assert.equal(classifyAttachment(r, classifyCandidate(r, { ...guard, access: "denied" })).kind, "BLOCKED")
  assert.equal(classifyAttachment(r, classifyCandidate(r, { ...guard, access: "unknown" })).kind, "RECHECK_REQUIRED")
})
test("a fabricated standard result cannot override the load exclusion or its uncertainty", () => {
  const a = base()
  a.localStatus = "rejected"
  let x = assess(a, { now, arrivalAt: at(2000), maxObservationAgeMs: 10000 })
  assert.equal(classifyAttachment(x, { kind: "STANDARD_CANDIDATE", reasons: [] }).kind, "BLOCKED")
  a.localStatus = "unknown"
  x = assess(a, { now, arrivalAt: at(2000), maxObservationAgeMs: 10000 })
  assert.equal(classifyAttachment(x, { kind: "STANDARD_CANDIDATE", reasons: [] }).kind, "RECHECK_REQUIRED")
  a.localStatus = "allowed"
  a.sourceStatus = "unknown"
  x = assess(a, { now, arrivalAt: at(2000), maxObservationAgeMs: 10000 })
  assert.equal(classifyAttachment(x, { kind: "STANDARD_CANDIDATE", reasons: [] }).kind, "CONDITIONAL")
})
test("known late or invalid attachment stays blocked even if candidate needs recheck", () => {
  const b = base()
  b.sourceStatus = "unknown"
  b.observation.reliability = "limited"
  for (const [eta, kind] of [
    [at(6000), "BLOCKED"],
    [at(-1), "INVALID"],
  ]) {
    const x = assess(b, { now, arrivalAt: eta, maxObservationAgeMs: 10000 })
    const pre = classifyCandidate(x, guard)
    assert.equal(pre.kind, "RECHECK_REQUIRED")
    assert.equal(classifyAttachment(x, pre).kind, kind)
  }
})
test("recheck does not erase the independently observed attachment state", () => {
  const b = base()
  b.observation.reliability = "limited"
  for (const [eta, state, uncertain] of [
    [undefined, "NOT_EVALUATED", false],
    [null, "UNKNOWN", true],
    [at(2000), "WITHIN", false],
  ]) {
    const a = assess(b, { now, arrivalAt: eta, maxObservationAgeMs: 10000 })
    const x = classifyAttachment(a, classifyCandidate(a, guard))
    assert.equal(x.kind, "RECHECK_REQUIRED")
    assert.equal(x.temporalState, state)
    assert.equal(x.attachmentUncertain, uncertain)
    assert.equal(x.readyForTransport, false)
  }
})
