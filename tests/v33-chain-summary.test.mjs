import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"

test("v33 reporting fails closed for skipped/missing cases and hides raw failure text", () => {
  const dir = mkdtempSync(join(tmpdir(), "v33-report-")),
    file = join(dir, "report.json")
  try {
    const names = [
      "button POST → both simulated sources → cache → route",
      "scheduled boards endpoint → cache → route; no scheduled webapi expansion",
    ]
    const run = (items, code = "0") => {
      writeFileSync(file, JSON.stringify({ testResults: [{ assertionResults: items }] }))
      return spawnSync(process.execPath, ["scripts/v33-chain-summary.mjs", file, code], { encoding: "utf8" })
    }
    const ok = run(names.map((title) => ({ title, status: "passed" })))
    assert.equal(ok.status, 0)
    assert.match(ok.stdout, /manual-refresh: PASS/)
    const reportFile = join(dir, "gate.md")
    writeFileSync(reportFile, "| 9. Итог | PASS | 0 |\n")
    const withReport = spawnSync(process.execPath, ["scripts/v33-chain-summary.mjs", file, "0", reportFile], {
      encoding: "utf8",
    })
    assert.equal(withReport.status, 0)
    assert.match(readFileSync(reportFile, "utf8"), /\| 7d\. PostgreSQL v33 refresh and schedule \| PASS \|/)
    assert.notEqual(spawnSync(process.execPath, ["scripts/v33-chain-summary.mjs", file, "0", reportFile]).status, 0)
    assert.notEqual(run([{ title: names[0], status: "passed" }]).status, 0)
    assert.notEqual(
      run([
        { title: names[0], status: "passed" },
        { title: names[0], status: "passed" },
      ]).status,
      0
    )
    assert.notEqual(run(names.map((title) => ({ title, status: "pending" }))).status, 0)
    const fail = run(
      [
        {
          title: names[0],
          status: "failed",
          failureMessages: ["AssertionError SECRET_TOKEN +79991112233 v33-postgres-chain.test.ts:45:4"],
        },
        { title: names[1], status: "passed" },
      ],
      "1"
    )
    assert.notEqual(fail.status, 0)
    assert.match(fail.stdout, /line=45/)
    assert.doesNotMatch(fail.stdout, /SECRET_TOKEN|79991112233/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
