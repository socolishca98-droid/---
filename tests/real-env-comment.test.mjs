import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { commentParts, publish } from "../scripts/publish-real-env-comment.mjs"

test("comment has fail verdict and splits into marked bounded parts", () => {
  const report = "| 2. Установка | FAIL | 1 |\n" + "a".repeat(120001)
  const parts = commentParts(report, { sha: "abcdef012345", runId: "42" })
  assert.equal(parts.length, 3)
  assert.ok(parts.every((x) => x.startsWith("<!-- real-env-verify -->\n")))
  assert.match(parts[0], /abcdef0.*КРАСНЫЙ \(1 FAIL-шагов\).*часть 1 из 3/)
  assert.match(commentParts("| 1. OK | PASS | 0 |", { sha: "abcdef0", runId: "1" })[0], /КРАСНЫЙ.*неполная таблица/)
  const complete = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "7b", "7c", "7d", "8b", "8c", "10", "10b", "11", "11a"]
    .map((n) => `| ${n}. OK | PASS | 0 |`)
    .join("\n")
  assert.match(commentParts(complete, { sha: "abcdef0", runId: "1" })[0], /ЗЕЛЁНЫЙ/)
  assert.match(
    commentParts(complete.replace("| 7d. OK | PASS | 0 |", ""), { sha: "abcdef0", runId: "1" })[0],
    /КРАСНЫЙ.*7d/
  )
  assert.match(
    commentParts(complete.replace("| 8c. OK | PASS | 0 |", ""), { sha: "abcdef0", runId: "1" })[0],
    /КРАСНЫЙ.*8c/
  )
  assert.match(
    commentParts(complete + '\nОГРАНИЧЕНИЯ ШАГА 11: ["нет признака"]', { sha: "abcdef0", runId: "1" })[0],
    /ЗЕЛЁНЫЙ С ОГРАНИЧЕНИЯМИ.*маркер успеха недопустим/
  )
  assert.match(
    commentParts(complete.replace("| 11. OK | PASS |", "| 11. OK | SKIP |"), { sha: "abcdef0", runId: "1" })[0],
    /КРАСНЫЙ/
  )
  assert.match(
    commentParts(complete.replace("| 10b. OK | PASS |", "| 10b. OK | SKIP |"), { sha: "abcdef0", runId: "1" })[0],
    /КРАСНЫЙ/
  )
})
test("publish deletes marked comments, redacts and skips fork", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ci-comment-"))
  try {
    const file = path.join(dir, "report"),
      password = path.join(dir, "secret")
    writeFileSync(file, "| 2. Установка | FAIL | 1 |\nplain-secret ghp_123456789012345678901234567890\n")
    writeFileSync(password, "plain-secret")
    const calls = [],
      exec = (args, input) => {
        calls.push({ args, input })
        return args.includes("--paginate")
          ? JSON.stringify({ id: 11, body: "<!-- real-env-verify -->\nold" }) +
              "\n" +
              JSON.stringify({ id: 12, body: "unrelated" })
          : "{}"
      }
    const env = {
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_REPOSITORY: "a/b",
      PR_HEAD_REPO: "a/b",
      PR_NUMBER: "60",
      PR_HEAD_SHA: "abcd1234",
      GITHUB_RUN_ID: "3",
      REAL_ENV_PASSWORD_FILE: password,
    }
    const result = publish({ env, exec, reportPath: file, log() {} })
    assert.equal(result.parts, 1)
    assert.match(calls[1].args.join(" "), /DELETE.*11/)
    assert.doesNotMatch(calls[2].input, /plain-secret|ghp_123456/)
    const n = calls.length
    assert.equal(publish({ env: { ...env, PR_HEAD_REPO: "fork/b" }, exec, reportPath: file, log() {} }).skipped, true)
    assert.equal(calls.length, n)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("11a gates the report, informative 11b never blocks", () => {
  const complete =
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "7b", "7c", "7d", "8b", "8c", "10", "10b", "11", "11a"]
      .map((n) => `| ${n}. OK | PASS | 0 |`)
      .join("\n") + "\n| 11b. Flags | INFO | 0 |\n11b: доказано 1 из 13"
  assert.match(commentParts(complete, { sha: "abc", runId: "1" })[0], /ЗЕЛЁНЫЙ/)
  assert.match(
    commentParts(complete.replace("| 11a. OK | PASS |", "| 11a. OK | FAIL |"), { sha: "abc", runId: "1" })[0],
    /КРАСНЫЙ/
  )
})
