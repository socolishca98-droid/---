import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
const d = JSON.parse(
  execFileSync(
    process.execPath,
    ["--import", "./tests/support/node-typescript-offline-111.mjs", "tests/availability-external-cases-13a1.mjs"],
    { encoding: "utf8", env: { ...process.env, TZ: "UTC", NODE_NO_WARNINGS: "1" } }
  )
)
const get = (name) => d.cases.find((x) => x.name === name)
test("47 targeted external cases only", () => {
  assert.equal(d.cases.length, 47)
  assert.equal(new Set(d.cases.map((x) => x.name)).size, 47)
  for (const x of d.cases) assert.equal(x.adapter.origin, "external")
})
test("12h isFresh boundary is strict", () => {
  assert.equal(get("12h minus 1ms").isFresh, true)
  assert.equal(get("12h exactly").isFresh, false)
  assert.equal(get("12h plus 1ms").isFresh, false)
})
test("confirmed blockers and conflicts cannot be conditional", () => {
  for (const name of ["rejected", "taken", "expired", "withdrawn", "demo", "expired window"])
    assert.equal(get(name).classification, "EXCLUDED", name)
  assert.equal(get("source conflict").classification, "RECHECK_REQUIRED")
})
test("simultaneous late and horizon reasons survive", () => {
  let x = get("ETA beyond horizon and end")
  assert.ok(x.model.reasons.includes("ARRIVAL_AFTER_HORIZON"))
  assert.ok(x.model.reasons.includes("ARRIVAL_AFTER_PICKUP_END"))
  assert.equal(x.attachment, "BLOCKED")
})
