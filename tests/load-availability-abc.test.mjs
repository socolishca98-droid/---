import test from "node:test"
import assert from "node:assert/strict"
import { assessLoadAvailability as assess } from "../lib/routing/load-availability.ts"
const NOW = "2026-10-22T12:55:00.000Z",
  t = Date.parse(NOW)
const at = (delta) => new Date(t + delta).toISOString()
const instant = (value) => ({ kind: "instant", value })
const context = { now: NOW, maxObservationAgeMs: 3600000 }
const legs = [
  { id: "A", from: "Москва", to: "Рязань" },
  { id: "B", from: "Рязань", to: "Нижний Новгород" },
  { id: "C", from: "Нижний Новгород", to: "Москва" },
]
const B = () => ({
  origin: "external",
  source: "ati_exchange",
  sourceStatus: "active",
  localStatus: "allowed",
  pickup: { start: instant(at(-13 * 3600000)), end: { kind: "unknown" } },
  observation: { at: NOW, reliability: "verified" },
  retention: { kind: "deadline", expiresAt: at(86400000) },
})
const includes = (r, reason) => assert.ok(r.reasons.includes(reason), `missing ${reason}`)
test("A → B → C connects; B is review candidate, not a confirmed load", () => {
  assert.equal(legs[0].to, legs[1].from)
  assert.equal(legs[1].to, legs[2].from)
  const r = assess(B(), context)
  assert.equal(r.category, "REVIEW_REQUIRED")
  assert.equal(r.candidateForReview, true)
  assert.equal(r.automaticTemporalCandidate, false)
  includes(r, "PICKUP_END_UNKNOWN")
  includes(r, "PICKUP_START_PASSED")
})
test("B with confirmed expired end is excluded", () => {
  const b = B()
  b.pickup.end = instant(at(-1))
  assert.equal(assess(b, context).category, "EXCLUDED")
})
test("B with confirmed future end is temporally eligible", () => {
  const b = B()
  b.pickup.end = instant(at(3600000))
  assert.equal(assess(b, context).category, "ELIGIBLE")
})
test("B rejected locally is excluded", () => {
  const b = B()
  b.localStatus = "rejected"
  assert.equal(assess(b, context).category, "EXCLUDED")
})
test("B confirmed withdrawn is excluded", () => {
  const b = B()
  b.sourceStatus = "withdrawn"
  assert.equal(assess(b, context).category, "EXCLUDED")
})
test("B with old observation requires recheck", () => {
  const b = B()
  b.observation.at = at(-3600001)
  assert.equal(assess(b, context).category, "RECHECK_REQUIRED")
})
test("B with expired retention is excluded and not marked withdrawn", () => {
  const b = B()
  b.retention.expiresAt = at(-1)
  const r = assess(b, context)
  assert.equal(r.category, "EXCLUDED")
  includes(r, "RETENTION_OBSERVATION_CONFLICT")
  assert.ok(!r.reasons.includes("SOURCE_WITHDRAWN"))
})
test("B without dates remains review", () => {
  const b = B()
  b.pickup.start = { kind: "unknown" }
  const r = assess(b, context)
  assert.equal(r.category, "REVIEW_REQUIRED")
  includes(r, "PICKUP_START_UNKNOWN")
})
test("B late arrival rejects only that attachment", () => {
  const b = B()
  b.pickup.end = instant(at(1000))
  const r = assess(b, { ...context, arrivalAt: at(1001) })
  assert.equal(r.category, "ELIGIBLE")
  assert.equal(r.attachment, "LATE")
  assert.equal(r.attachmentTemporalCandidate, false)
})
test("B before future start requires waiting and further feasibility checks", () => {
  const b = B()
  b.pickup.start = instant(at(1000))
  b.pickup.end = instant(at(2000))
  const r = assess(b, { ...context, arrivalAt: NOW })
  assert.equal(r.attachment, "BEFORE_START")
  includes(r, "ARRIVAL_BEFORE_PICKUP_START")
})
test("B unknown publication status requires review", () => {
  const b = B()
  b.sourceStatus = "unknown"
  const r = assess(b, context)
  assert.equal(r.category, "REVIEW_REQUIRED")
  includes(r, "SOURCE_STATUS_UNKNOWN")
})
