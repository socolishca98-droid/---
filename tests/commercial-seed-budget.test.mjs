import test from "node:test"
import assert from "node:assert/strict"
import { remainingCommercialSeedBudget } from "../lib/routing/commercial-seed-budget.ts"
test("seeds receive only the unused quota, including legacy overshoot", () => {
  for (const [nominal, used, left] of [
    [400000, 3, 399997],
    [400000, 400000, 0],
    [400000, 400001, 0],
    [250000, 250003, 0],
    [0, 0, 0],
  ])
    assert.equal(remainingCommercialSeedBudget(nominal, used), left)
  for (const value of [-1, NaN, Infinity, 1.5]) {
    assert.throws(() => remainingCommercialSeedBudget(value, 0), RangeError)
    assert.throws(() => remainingCommercialSeedBudget(1, value), RangeError)
  }
})
