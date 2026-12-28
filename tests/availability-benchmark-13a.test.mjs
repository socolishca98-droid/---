import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
const run = (tz) =>
  execFileSync(
    process.execPath,
    ["--import", "./tests/support/node-typescript-offline-111.mjs", "tests/availability-benchmark-13a.mjs"],
    { encoding: "utf8", env: { ...process.env, TZ: tz, NODE_NO_WARNINGS: "1" } }
  )
const text = run("UTC"),
  result = JSON.parse(text)
test("540 deterministic synthetic records in 36 distinct named scenarios", () => {
  assert.equal(result.total, 540)
  assert.equal(result.byScenario.length, 36)
  assert.equal(new Set(result.byScenario.map((x) => x.name)).size, 36)
  for (const view of Object.values(result.groups)) assert.equal(view.own.count + view.external.count, 540)
})
test("each class partitions all synthetic records", () => {
  for (const view of Object.values(result.groups))
    for (const g of Object.values(view))
      assert.equal(
        g.STANDARD_CANDIDATE + g.CONDITIONAL_CANDIDATE + g.RECHECK_REQUIRED + g.EXCLUDED + g.INVALID,
        g.count
      )
})
test("current projection loses all legacy candidates under naive automatic replacement in this fixture", () => {
  const g = result.policy.null.projection
  assert.equal(g.old, 532)
  assert.equal(g.naive, 0)
  assert.equal(g.lost, 532)
})
test("blocked access, demo, local exclusion and refusal cannot be conditional", () => {
  for (const name of ["локальное исключение", "отказ логиста", "доступ запрещён", "demo"]) {
    const x = result.byScenario.find((v) => v.name === name)
    assert.equal(x.EXCLUDED, 15)
    assert.equal(x.CONDITIONAL_CANDIDATE, 0)
  }
})
test("no hidden observation policy and explicit research thresholds are distinct", () => {
  assert.deepEqual(result.policiesMs, [null, 3600000, 43200000, 172800000])
  assert.notEqual(result.policy.null.evidence.RECHECK_REQUIRED, result.policy["43200000"].evidence.RECHECK_REQUIRED)
})
test("four timezones produce the same benchmark bytes", () => {
  for (const zone of ["Europe/Moscow", "Asia/Yekaterinburg", "Asia/Vladivostok"]) assert.equal(run(zone), text)
})
