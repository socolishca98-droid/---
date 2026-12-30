import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { labourAdvisory, filterLabourPlans } from "../lib/routing/labour-advisory.ts"
const data = JSON.parse(readFileSync("tests/fixtures/labour-chronologies.json", "utf8"))
const settings = { drivingLimitHours: 9, restHours: 11 }
test("historical chronology reports 10.95-hour day and reconstructed rests", () => {
  const r = labourAdvisory(data["293714"], settings, "Europe/Moscow")
  assert.equal(r.status, "estimated")
  assert.equal(r.maxDaily.date, "2026-10-23")
  assert.equal(r.maxDaily.drivingHours, 10.95)
  assert.equal(r.rests.length, 4)
  assert.ok(r.violations.some((x) => x.reference === "daily_extended_hours" && x.excess === 0.95))
  assert.match(r.notice, /не фактические/)
})
test("short modeled drive has no exceeded reference", () => {
  const a = { id: "p", point: { lat: 55, lng: 37 } },
    b = { id: "q", point: { lat: 56, lng: 37 } },
    start = new Date("2026-10-22T10:00:00Z"),
    arrive = new Date("2026-10-22T11:00:00Z")
  const plan = {
    schedule: { startAt: start },
    stops: [
      { kind: "load", orderId: "x", place: a, arriveAt: start, endAt: start },
      { kind: "unload", orderId: "x", place: b, arriveAt: arrive, endAt: arrive },
    ],
    segments: [{ orderId: "x", to: b, hours: 1 }],
  }
  const r = labourAdvisory(plan, settings, "Europe/Moscow")
  assert.equal(r.status, "estimated")
  assert.deepEqual(r.violations, [])
  assert.equal(r.rolling7Hours, 1)
})
test("inconsistent chronology fails closed as unavailable, not a compliant result", () => {
  const p = structuredClone(data["261622"])
  p.segments[0].hours = 100
  assert.equal(labourAdvisory(p, settings, "Europe/Moscow").status, "unavailable")
})

test("optional filter removes the historical 293714 chronology with 10.95h daily", () => {
  const plan = data["293714"]
  const r = filterLabourPlans([plan], settings, "Europe/Moscow")
  assert.equal(r.counts.excluded, 1)
  assert.equal(r.counts.daily, 1)
  assert.deepEqual(r.accepted, [])
})
test("optional filter counts weekly and observed two-week excesses", () => {
  const a = { id: "a", point: { lat: 55, lng: 37 } },
    b = { id: "b", point: { lat: 56, lng: 37 } },
    start = new Date("2026-10-19T00:00:00Z"),
    arrive = new Date(start.getTime() + (100 + 11 * 11) * 3600000)
  const plan = {
    schedule: { startAt: start },
    stops: [
      { kind: "load", orderId: "x", place: a, arriveAt: start, endAt: start },
      { kind: "unload", orderId: "x", place: b, arriveAt: arrive, endAt: arrive },
    ],
    segments: [{ orderId: "x", to: b, hours: 100 }],
  }
  const result = filterLabourPlans([plan], settings, "UTC")
  assert.equal(result.counts.excluded, 1)
  assert.equal(result.counts.weekly, 1)
  assert.equal(result.counts.twoWeeks, 1)
})
