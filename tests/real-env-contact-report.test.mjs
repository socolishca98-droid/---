import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"

const script = path.resolve("scripts/real-env-contact-report.mjs")
test("marker report appends a blocking result and redacts disposable database credentials", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "v28-report-"))
  try {
    mkdirSync(path.join(root, "artifacts"))
    const report = path.join(root, "artifacts/real-env-report.md")
    const password = path.join(root, "password"),
      log = path.join(root, "log")
    writeFileSync(report, "| 9. Итог | PASS | 0 |\n")
    writeFileSync(password, "synthetic-marker-password")
    writeFileSync(
      log,
      "failure synthetic-marker-password postgresql://demo:synthetic-marker-password@127.0.0.1/scratch_test"
    )
    const run = (status) =>
      spawnSync(process.execPath, [script], {
        cwd: root,
        env: { ...process.env, V28_CONTACT_LOG: log, V28_PASSWORD_FILE: password, V28_CONTACT_STATUS: status },
        encoding: "utf8",
      })
    assert.equal(run("1").status, 0)
    const result = readFileSync(report, "utf8")
    assert.match(result, /\| 8c\. Contact markers PostgreSQL \| FAIL \| 0 \|/)
    assert.doesNotMatch(result, /synthetic-marker-password|postgresql:\/\//)
    assert.notEqual(run("0").status, 0, "a duplicate row must fail closed")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
