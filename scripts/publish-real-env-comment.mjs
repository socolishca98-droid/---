// Publish a sanitized diagnostic report to the associated same-repository PR.
import { spawnSync } from "node:child_process"
import { readFileSync, existsSync } from "node:fs"
import { pathToFileURL } from "node:url"
import path from "node:path"
import { makeRedactor } from "./real-env-verify.mjs"

export const MARKER = "<!-- real-env-verify -->"
export function commentParts(report, { sha, runId, max = 60000 }) {
  const failures = [...report.matchAll(/^\|\s*\d+[a-z]?\.[^|]*\|\s*FAIL\s*\|/gim)].length
  const statuses = new Map(
    [...report.matchAll(/^\|\s*(\d+[a-z]?)\.[^|]*\|\s*(PASS|FAIL|SKIP)\s*\|/gim)].map((m) => [
      m[1].toLowerCase(),
      m[2].toUpperCase(),
    ])
  )
  const missing = [
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
    "7b",
    "7c",
    "7d",
    "8b",
    "8c",
    "10",
    "10b",
    "11",
    "11a",
  ].filter((id) => statuses.get(id) !== "PASS")
  const limited = /^ОГРАНИЧЕНИЯ ШАГА 11:/m.test(report)
  const verdict = failures
    ? `КРАСНЫЙ (${failures} FAIL-шагов)`
    : missing.length
      ? `КРАСНЫЙ (неполная таблица: ${missing.join(", ")})`
      : limited
        ? "ЗЕЛЁНЫЙ С ОГРАНИЧЕНИЯМИ (маркер успеха недопустим)"
        : "ЗЕЛЁНЫЙ (0 FAIL-шагов)"
  const chunks = Array.from({ length: Math.max(1, Math.ceil(report.length / max)) }, (_, i) =>
    report.slice(i * max, (i + 1) * max)
  )
  return chunks.map(
    (chunk, i) =>
      `${MARKER}\nreal-env-verify, коммит ${sha.slice(0, 7)}, запуск ${runId}, ВЕРДИКТ: ${verdict}${chunks.length > 1 ? ` — часть ${i + 1} из ${chunks.length}` : ""}\n\n${chunk}`
  )
}
function gh(args, input) {
  const r = spawnSync("gh", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] })
  if (r.status !== 0) throw Error("GitHub API operation failed")
  return r.stdout
}
export function publish({
  env = process.env,
  exec = gh,
  reportPath = "artifacts/real-env-report.md",
  log = console.log,
} = {}) {
  const event = env.GITHUB_EVENT_NAME ?? "",
    repo = env.GITHUB_REPOSITORY ?? "",
    headRepo = env.PR_HEAD_REPO ?? ""
  if (event === "pull_request" && headRepo !== repo) {
    log("Пропуск: PR из форка.")
    return { skipped: true }
  }
  let number = env.PR_NUMBER ?? ""
  if (!number && event === "workflow_dispatch") {
    const list = JSON.parse(
      exec(["pr", "list", "--repo", repo, "--head", env.GITHUB_REF_NAME, "--state", "open", "--json", "number"])
    )
    number = String(list[0]?.number ?? "")
  }
  if (!/^\d+$/.test(number)) {
    log("PR для ветки не найден; комментарий пропущен.")
    return { skipped: true }
  }
  let report = existsSync(reportPath)
    ? readFileSync(reportPath, "utf8")
    : "# Отчёт не создан\n\n| Шаг | Статус | Время, мс |\n|---|---|---:|\n| 0. Подготовка | FAIL | 0 |\n"
  let password = ""
  if (env.REAL_ENV_PASSWORD_FILE && existsSync(env.REAL_ENV_PASSWORD_FILE))
    password = readFileSync(env.REAL_ENV_PASSWORD_FILE, "utf8").trim()
  report = makeRedactor("", { ...env, POSTGRES_PASSWORD: password })(report)
  const old = exec([
    "api",
    "--paginate",
    `repos/${repo}/issues/${number}/comments?per_page=100`,
    "--jq",
    ".[] | {id,body}",
  ])
  for (const line of old.split("\n").filter(Boolean)) {
    const c = JSON.parse(line)
    if (typeof c.body === "string" && c.body.startsWith(MARKER) && Number.isSafeInteger(c.id))
      exec(["api", "--method", "DELETE", `repos/${repo}/issues/comments/${c.id}`])
  }
  const parts = commentParts(report, {
    sha: env.PR_HEAD_SHA || env.GITHUB_SHA || "unknown",
    runId: env.GITHUB_RUN_ID || "unknown",
  })
  for (const body of parts)
    exec(
      ["api", "--method", "POST", `repos/${repo}/issues/${number}/comments`, "--input", "-"],
      JSON.stringify({ body })
    )
  log(`Опубликовано частей отчёта: ${parts.length}.`)
  return { skipped: false, parts: parts.length }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    publish()
  } catch {
    console.error("Не удалось опубликовать отчёт в PR; проверьте права токена.")
    process.exitCode = 1
  }
}
