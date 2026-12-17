import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
const require = createRequire(import.meta.url)
const { rankVariants } = require("../.test-build/lib/routing/optimizer.js")
const { DEFAULT_SETTINGS } = require("../.test-build/lib/routing/types.js")

function plan(id, ids, net) {
  return {
    id,
    model: "sequential",
    orderIds: ids,
    stops: ids.map((orderId) => ({ kind: "load", orderId })),
    returned: { kind: "loaded" },
    economics: { netCommittedRub: net, totalKm: 100 },
    warnings: [],
  }
}
test("alternatives prefer different loads over permutations while keeping best recommendation", () => {
  const input = [plan("best", ["a", "b"], 100), plan("same", ["b", "a"], 99), plan("different", ["a", "c"], 90)]
  const output = rankVariants(input, { ...DEFAULT_SETTINGS, ranking: "profit", minContributionPerKm: 0 }, 2)
  assert.deepEqual(
    output.variants.map((p) => p.id),
    ["best", "different"]
  )
  assert.equal(output.recommended.id, "best")
})
test("same-load variants remain available if no different composition exists", () => {
  const output = rankVariants(
    [plan("best", ["a", "b"], 100), plan("same", ["b", "a"], 99)],
    { ...DEFAULT_SETTINGS, ranking: "profit", minContributionPerKm: 0 },
    3
  )
  assert.deepEqual(
    output.variants.map((p) => p.id),
    ["best", "same"]
  )
})
