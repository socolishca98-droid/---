import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
const x = JSON.parse(
  execFileSync(
    process.execPath,
    ["--import", "./tests/support/node-typescript-offline-111.mjs", "tests/availability-abc-13a1.mjs"],
    { encoding: "utf8", env: { ...process.env, TZ: "UTC", NODE_NO_WARNINGS: "1" } }
  )
)
test("B stays unknown, not active", () => {
  assert.equal(x.phases.isFresh, false)
  assert.equal(x.phases.limitedPolicy.class, "RECHECK_REQUIRED")
  assert.equal(x.phases.verified.class, "CONDITIONAL_CANDIDATE")
  assert.equal(x.phases.verifiedEnd.sourceStatus, "unknown")
})
test("same B can be excluded, late or conditionally considered with different ETA", () => {
  assert.equal(x.phases.rejected.class, "EXCLUDED")
  assert.equal(x.phases.expired.class, "EXCLUDED")
  assert.equal(x.phases.late.attachmentClass, "BLOCKED")
  assert.equal(x.phases.otherETA.attachmentClass, "CONDITIONAL")
})
test("offline server finds research A B C and validates both comparisons", () => {
  assert.deepEqual(x.abc.orders, ["A", "B", "C"])
  assert.equal(x.abc.validation.ok, true)
  assert.deepEqual(x.ac.orders, ["A", "C"])
  assert.equal(x.ac.validation.ok, true)
  assert.equal(x.abc.stats.exact, false)
})
