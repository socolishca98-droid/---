import test from "node:test"
import assert from "node:assert/strict"
import { assessLoadAvailability as assess } from "../lib/routing/load-availability.ts"
const now = "2026-10-22T12:55:00.000Z",
  t = Date.parse(now),
  at = (n) => new Date(t + n).toISOString(),
  instant = (value) => ({ kind: "instant", value })
const base = () => ({
  origin: "own",
  localStatus: "allowed",
  pickup: { start: instant(at(100)), end: instant(at(1000)) },
})
const r = (arrivalAt, horizonAt = at(1500)) => assess(base(), { now, arrivalAt, horizonAt })
const has = (r, ...reasons) => reasons.forEach((x) => assert.ok(r.reasons.includes(x), `missing ${x}: ${r.reasons}`))
test("fully known load without ETA is not an uncertain load and no attachment is proven", () => {
  const x = assess(base(), { now })
  assert.equal(x.category, "ELIGIBLE")
  assert.equal(x.attachment, "NOT_EVALUATED")
  assert.equal(x.uncertain, false)
  assert.equal(x.attachmentUncertain, false)
  assert.equal(x.attachmentTemporalCandidate, false)
})
test("explicitly unknown ETA is attachment uncertainty only", () => {
  const x = r(null)
  assert.equal(x.attachment, "UNKNOWN")
  assert.equal(x.uncertain, false)
  assert.equal(x.attachmentUncertain, true)
})
test("invalid ETA does not invalidate the load", () => {
  const x = r("broken")
  assert.equal(x.category, "ELIGIBLE")
  assert.equal(x.attachment, "INVALID")
  assert.equal(x.attachmentTemporalCandidate, false)
  has(x, "ARRIVAL_INVALID")
})
test("at now before start can wait", () => {
  const x = r(now)
  assert.equal(x.attachment, "BEFORE_START")
  assert.equal(x.attachmentTemporalCandidate, true)
})
test("inside and at end are inclusive, not physical proof", () => {
  for (const [ms, state] of [
    [500, "WITHIN"],
    [1000, "AT_END"],
  ]) {
    const x = r(at(ms))
    assert.equal(x.attachment, state)
    assert.equal(x.attachmentTemporalCandidate, true)
  }
})
test("horizon -1ms and exactly horizon remain valid", () => {
  for (const a of [1499, 1500]) {
    const x = assess(
      { ...base(), pickup: { start: instant(now), end: instant(at(2000)) } },
      { now, arrivalAt: at(a), horizonAt: at(1500) }
    )
    assert.equal(x.attachment, "WITHIN")
    assert.ok(!x.reasons.includes("ARRIVAL_AFTER_HORIZON"))
  }
})
test("horizon +1ms but window open is attachment-only exclusion", () => {
  const x = assess(
    { ...base(), pickup: { start: instant(now), end: instant(at(2000)) } },
    { now, arrivalAt: at(1501), horizonAt: at(1500) }
  )
  assert.equal(x.category, "ELIGIBLE")
  assert.equal(x.candidateForReview, true)
  assert.equal(x.attachment, "AFTER_HORIZON")
  has(x, "ARRIVAL_AFTER_HORIZON")
})
test("late in window but before horizon preserves load", () => {
  const x = r(at(1001))
  assert.equal(x.attachment, "LATE")
  assert.equal(x.category, "ELIGIBLE")
  has(x, "ARRIVAL_AFTER_PICKUP_END")
})
test("late and after horizon record both independent reasons", () => {
  const x = r(at(1501))
  assert.equal(x.attachment, "AFTER_HORIZON")
  assert.equal(x.category, "ELIGIBLE")
  has(x, "ARRIVAL_AFTER_HORIZON", "ARRIVAL_AFTER_PICKUP_END")
})
test("at window end and beyond horizon record both", () => {
  const x = r(at(1000), at(900))
  assert.equal(x.attachment, "AFTER_HORIZON")
  has(x, "ARRIVAL_AFTER_HORIZON", "ARRIVAL_AT_PICKUP_END")
})
test("before now and before start records both", () => {
  const x = r(at(-1))
  assert.equal(x.category, "ELIGIBLE")
  assert.equal(x.attachment, "INVALID")
  has(x, "ARRIVAL_BEFORE_NOW", "ARRIVAL_BEFORE_PICKUP_START")
})
test("missing horizon is not fabricated; bad horizon is invalid context", () => {
  const a = assess(base(), { now, arrivalAt: at(500) })
  assert.equal(a.attachment, "WITHIN")
  assert.ok(!a.reasons.includes("ARRIVAL_AFTER_HORIZON"))
  const b = assess(base(), { now, arrivalAt: at(500), horizonAt: "bad" })
  assert.equal(b.category, "INVALID")
  has(b, "CONTEXT_INVALID")
})
