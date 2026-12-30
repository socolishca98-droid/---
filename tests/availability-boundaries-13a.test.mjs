import test from "node:test"
import assert from "node:assert/strict"
import { assessLoadAvailability as assess } from "../lib/routing/load-availability.ts"
const now = "2026-10-22T12:55:00.000Z",
  ms = Date.parse(now),
  at = (n) => new Date(ms + n).toISOString()
const i = (value) => ({ kind: "instant", value })
const own = () => ({ origin: "own", localStatus: "allowed", pickup: { start: i(at(-1000)), end: i(at(1000)) } })
test("ETA omitted is not evaluated, explicit null is unknown", () => {
  assert.equal(assess(own(), { now }).attachment, "NOT_EVALUATED")
  assert.equal(assess(own(), { now, arrivalAt: null }).attachment, "UNKNOWN")
})
test("arrival exactly at end is temporally possible, no operation feasibility guarantee", () => {
  const r = assess(own(), { now, arrivalAt: at(1000) })
  assert.equal(r.attachment, "AT_END")
  assert.equal(r.attachmentTemporalCandidate, true)
})
test("arrival later than horizon is attachment-specific, not global exclusion", () => {
  const r = assess(own(), { now, arrivalAt: at(900), horizonAt: at(800) })
  assert.equal(r.attachment, "AFTER_HORIZON")
  assert.equal(r.attachmentTemporalCandidate, false)
  assert.equal(r.category, "ELIGIBLE")
})
test("arrival before now is invalid for this attachment", () => {
  const r = assess(own(), { now, arrivalAt: at(-1) })
  assert.equal(r.attachment, "INVALID")
  assert.equal(r.attachmentTemporalCandidate, false)
})
test("own order is independent of original external cache expiry", () => {
  const x = own()
  x.retention = { kind: "deadline", expiresAt: at(-1) }
  const r = assess(x, { now })
  assert.equal(r.retention, "NOT_APPLICABLE")
  assert.equal(r.category, "ELIGIBLE")
})
test("unknown origin must not assume external retention applies", () => {
  const x = own()
  x.origin = "unknown"
  x.retention = { kind: "deadline", expiresAt: at(-1) }
  const r = assess(x, { now })
  assert.equal(r.retention, "UNKNOWN")
  assert.equal(r.candidateForReview, true)
  assert.ok(!r.reasons.includes("RETENTION_EXPIRED"))
})
