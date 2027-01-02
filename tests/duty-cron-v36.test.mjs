import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, chmodSync, rmSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"

const workflow = readFileSync(".github/workflows/duty-cron.yml", "utf8")
function step(name) {
  const heading = `      - name: ${name}`
  const part = workflow.split(heading)[1]?.split("\n      - name:")[0]
  assert.ok(part, `missing ${name}`)
  const lines = part.split("\n")
  const start = lines.findIndex((line) => line.trim() === "run: |")
  assert.notEqual(start, -1)
  return lines
    .slice(start + 1)
    .map((line) => line.replace(/^ {10}/, ""))
    .join("\n")
}

test("cron reports safe HTTP categories without exposing response bodies or secrets", () => {
  const dir = mkdtempSync(join(tmpdir(), "v36-cron-"))
  try {
    const curl = join(dir, "curl")
    writeFileSync(curl, '#!/bin/sh\nprintf "%s" "$FAKE_HTTP"\nexit "${FAKE_EXIT:-0}"\n')
    chmodSync(curl, 0o700)
    for (const name of ["Позвать дежурного", "Обновить официальные площадки по профилям"]) {
      for (const [status, fakeExit, expected, text] of [
        ["200", "0", 0, /HTTP 200.*выполнен/],
        ["401", "0", 1, /HTTP 401.*авторизация/],
        ["403", "0", 1, /HTTP 403.*авторизация/],
        ["503", "0", 1, /HTTP 503.*недоступны/],
        ["500", "0", 1, /HTTP 500.*ошибка сервера/],
        ["302", "0", 1, /HTTP 302.*неожиданный/],
        ["000", "7", 1, /HTTP 000.*связаться/],
      ]) {
        const result = spawnSync("bash", ["-eu", "-c", step(name)], {
          encoding: "utf8",
          env: {
            PATH: `${dir}:${process.env.PATH}`,
            CRON_SECRET: "synthetic-private-marker",
            FAKE_HTTP: status,
            FAKE_EXIT: fakeExit,
          },
        })
        assert.equal(result.status, expected, `${name} ${status}`)
        assert.match(result.stdout, text)
        assert.doesNotMatch(result.stdout + result.stderr, /synthetic-private-marker/)
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
