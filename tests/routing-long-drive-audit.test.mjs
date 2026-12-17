import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const { driveSegment } = createRequire(import.meta.url)("../.test-build/lib/routing/time.js")
const start = new Date("2026-01-01T00:00:00Z")
const state = { sinceRest: 0, restHours: 0, drivingHours: 0 }
const settings = { drivingLimitHours: 6, restHours: 11, openingHour: 0, preparationHours: 0 }
const elapsed = (result) => (result.arriveAt.getTime() - start.getTime()) / 3600000

test("очень длинное плечо не обрывается после 500 циклов движения и отдыха", () => {
  const result = driveSegment(start, 3006, state, settings)
  assert.equal(elapsed(result), 3006 + 500 * 11)
  assert.equal(result.restAdded, 500 * 11)
  assert.equal(result.state.drivingHours, 3006)
  assert.equal(result.state.sinceRest, 6)
})

test("длинное плечо учитывает начальное состояние и остаток после отдыха", () => {
  const result = driveSegment(start, 3001.5, { sinceRest: 4, restHours: 3, drivingHours: 4 }, settings)
  assert.equal(elapsed(result), 3001.5 + 500 * 11)
  assert.equal(result.state.sinceRest, 5.5)
  assert.equal(result.state.restHours, 5503)
  assert.equal(result.state.drivingHours, 3005.5)
})

test("граница нормы и нулевой отдых не добавляют лишний перерыв", () => {
  for (const hours of [6, 3000, 3006, 3006.25]) {
    const result = driveSegment(start, hours, state, { ...settings, restHours: 0 })
    assert.equal(elapsed(result), hours)
    assert.equal(result.restAdded, 0)
    assert.equal(result.state.sinceRest, hours % 6 || 6)
  }
})

test("ускоренный расчёт совпадает с независимым последовательным счётом смен", () => {
  let seed = 4919
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 600; i++) {
    const limit = 1 + Math.floor(random() * 12)
    const rest = Math.floor(random() * 12)
    const since = Math.floor(random() * (limit + 1))
    const hours = limit * (499 + Math.floor(random() * 200)) + Math.floor(random() * 4) / 4
    let left = hours
    let current = since
    let rests = 0
    while (left > 1e-9) {
      const chunk = Math.min(left, limit - current)
      left -= chunk
      current += chunk
      if (left > 1e-9) {
        rests++
        current = 0
      }
    }
    const result = driveSegment(
      start,
      hours,
      { sinceRest: since, restHours: 0, drivingHours: since },
      { ...settings, drivingLimitHours: limit, restHours: rest }
    )
    assert.equal(elapsed(result), hours + rests * rest, `случай ${i}`)
    assert.equal(result.restAdded, rests * rest, `случай ${i}`)
    assert.equal(result.state.sinceRest, current, `случай ${i}`)
  }
})
