#!/usr/bin/env node
// Isolated diagnostic for CI. Never run the real mode from the agent sandbox.
import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { createServer } from "node:net"
import { readFileSync, readdirSync, mkdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs"
import { pathToFileURL, fileURLToPath } from "node:url"
import path from "node:path"

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
export const SQL_FILES = [
  "prisma/deploy-migrations/2026-12-11-payment-ledger.postgres.sql",
  "prisma/deploy-migrations/2026-12-12-payment-ledger-corrections.postgres.sql",
  "prisma/deploy-migrations/2026-12-13-vehicle-expenses.postgres.sql",
  "prisma/deploy-migrations/2026-12-14-route-crew-uniqueness.postgres.sql",
  "prisma/deploy-migrations/2026-12-14-assistant-draft.postgres.sql",
]
export const NODE_EXCLUDED = [
  "db-backup-integration.test.mjs",
  "db-backup.test.mjs",
  "payment-ledger-adapter.test.mjs",
  "payment-ledger-schema.test.mjs",
  "payment-ledger-service.test.mjs",
  "route-crew-postgres.test.mjs",
  "route-preparation-postgres.test.mjs",
]
export const VITEST_SQL_EXCLUDED = [
  "**/assistant-draft-migration*",
  "**/vehicle-expense-migration*",
  "**/ledger-api-integration*",
]
export const KNOWN_NODE = ["payment-ledger-overview.test.mjs", "payment-ledger.test.mjs", "pricing-estimate.test.mjs"]
export const KNOWN_NODE_CAUSES = {
  "payment-ledger-overview.test.mjs":
    "прежняя причина: Node strip-only не поддерживал parameter property; теперь применяется transform-types",
  "payment-ledger.test.mjs":
    "прежняя причина: Node strip-only не поддерживал parameter property; теперь применяется transform-types",
  "pricing-estimate.test.mjs":
    "после generate: Cannot redefine property: prisma; до generate встречался отсутствующий Prisma Client; сравнивать причины отдельно",
}
export const KNOWN_VITEST = ["client-import-transaction.test.ts"]
export const KNOWN_ISOLATION = [
  "api-isolation",
  "client-sync",
  "clients-export",
  "clients",
  "date-inputs",
  "orders-process",
  "payments",
  "reports",
  "route-estimate",
  "route-prepare",
  "routing-assistant",
  "password-reset",
].map((x) => x + ".test.ts")
export const DRAFT_TABLES = [
  "ExternalLoadObservation",
  "AtiBoardsAccessScope",
  "ManualOrderContact",
  "ManualImportedLoad",
]
// Parse only identifiers from repository DDL, never interpolate arbitrary SQL.
const ID = '(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)'
const QUALIFIED = `${ID}(?:\\s*\\.\\s*${ID})?`
function normalizeName(name) {
  return [...name.matchAll(new RegExp(ID, "g"))].map(([part]) =>
    part.startsWith('"') ? part.slice(1, -1).replace(/""/g, '"') : part.toLowerCase()
  )
}
function quoteName(parts) {
  return parts.map((part) => '"' + part.replace(/"/g, '""') + '"').join(".")
}
export function parseBuildObjects(sqlTexts) {
  const found = { tables: [], types: [], indexes: [], functions: [] },
    seen = new Set()
  const specs = [
    ["tables", `\\bCREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${QUALIFIED})`],
    ["types", `\\bCREATE\\s+TYPE\\s+(${QUALIFIED})`],
    ["indexes", `\\bCREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?(${QUALIFIED})`],
    ["functions", `\\bCREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+(${QUALIFIED})\\s*\\(\\s*\\)`],
  ]
  for (const raw of sqlTexts) {
    const sql = raw.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\r\n]*/g, " ")
    for (const [kind, pattern] of specs)
      for (const m of sql.matchAll(new RegExp(pattern, "gi"))) {
        const parts = normalizeName(m[1]),
          name = quoteName(parts),
          key = kind + ":" + name
        if (!seen.has(key)) {
          seen.add(key)
          found[kind].push(name)
        }
      }
  }
  return found
}
export function buildObjects() {
  return parseBuildObjects(SQL_FILES.map((file) => readFileSync(path.join(ROOT, file), "utf8")))
}
export function dropBuildSql(objects) {
  return (
    [
      ...objects.tables.map((n) => `DROP TABLE IF EXISTS ${n} CASCADE;`),
      ...objects.types.map((n) => `DROP TYPE IF EXISTS ${n} CASCADE;`),
      ...objects.indexes.map((n) => `DROP INDEX IF EXISTS ${n} CASCADE;`),
      ...objects.functions.map((n) => `DROP FUNCTION IF EXISTS ${n}() CASCADE;`),
    ].join("\n") + "\n"
  )
}
const OBJECTS = buildObjects()
export const DRY_RUN_PLAN = [
  "DRY RUN: команды не выполняются, соединения не создаются, файлы не записываются.",
  "1. Окружение: Node, npm, HEAD, дата.",
  "2. npm ci --ignore-scripts (кроме --skip-install).",
  "3. prisma generate (временная PostgreSQL-копия схемы).",
  "4. prisma validate (та же копия).",
  "5. tsc --noEmit: число диагностик и первые 30 уникальных.",
  "6a. diff пустоты PostgreSQL; код 2 запрещает дальнейшие действия с БД.",
  "6b. prisma db push --skip-generate по PostgreSQL-копии.",
  "6c. diff между БД и PostgreSQL-копией.",
  `6d. R4 DROP CASCADE: таблицы: ${OBJECTS.tables.join(", ")}.`,
  `   Типы: ${OBJECTS.types.join(", ") || "нет"}.`,
  `   Индексы: ${OBJECTS.indexes.join(", ") || "нет"}.`,
  `   Функции: ${OBJECTS.functions.join(", ") || "нет"}.`,
  "   Затем применить последовательно дважды:",
  ...SQL_FILES.map((f, i) => `   ${i + 1}. ${f}`),
  "6e. Diff после build-SQL: расхождение — находка.",
  `6f. DROP TABLE IF EXISTS ... CASCADE: ${DRAFT_TABLES.join(", ")}; затем docs/draft-new-tables.sql и diff (расхождение — находка).`,
  "7. Node: последовательно, отдельный процесс на файл; DB/SQL только с --with-sql-suites.",
  "8. Vitest: SQL/PGlite только с --with-sql-suites.",
  "9. Итог и сравнение известных ошибок в artifacts/real-env-report.md.",
]
/** Same provider substitution as scripts/make-postgres-schema.mjs; DIRECT_URL
 * is deliberately not inherited. The original URL expression is preserved. */
export function postgresSchema(raw) {
  const providers = [...raw.matchAll(/provider\s*=\s*"sqlite"/g)]
  if (providers.length !== 1 || !/url\s*=\s*env\("DATABASE_URL"\)/.test(raw))
    throw Error("unexpected canonical datasource")
  return raw.replace(/provider\s*=\s*"sqlite"/, 'provider = "postgresql"')
}

export function validateTarget(raw, { acknowledgeRemote = false, nodeEnv = "", vercelEnv = "", userTables } = {}) {
  if ([nodeEnv, vercelEnv].some((value) => String(value).toLowerCase() === "production"))
    return { ok: false, reason: "production_environment" }
  let url
  try {
    url = new URL(raw)
  } catch {
    return { ok: false, reason: "invalid_url" }
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol)) return { ok: false, reason: "postgres_required" }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "")
  if (!hostname) return { ok: false, reason: "invalid_host" }
  let database
  try {
    database = decodeURIComponent(url.pathname.slice(1))
  } catch {
    return { ok: false, reason: "invalid_database" }
  }
  if (!database || database.includes("/")) return { ok: false, reason: "invalid_database" }
  const local = ["localhost", "127.0.0.1", "::1", "host.docker.internal"].includes(hostname)
  if (!local && (!acknowledgeRemote || !/(test|tmp|scratch)/i.test(database)))
    return { ok: false, reason: "remote_requires_throwaway_ack_and_name" }
  if (userTables !== undefined && (!Number.isSafeInteger(userTables) || userTables < 0 || userTables > 0))
    return { ok: false, reason: "database_not_empty" }
  return { ok: true }
}
export function maskUrl(raw) {
  try {
    const u = new URL(raw)
    if (u.username) u.username = "REDACTED"
    if (u.password) u.password = "REDACTED"
    u.search = ""
    u.hash = ""
    return u.toString()
  } catch {
    return "[INVALID URL REDACTED]"
  }
}
export function scrubEnv(input) {
  const out = {}
  for (const [key, value] of Object.entries(input)) {
    if (
      /ATI|OSRM|PAYMENT|LEDGER|DEPLOY|TOKEN|SECRET|PASSWORD|PASSWD|API.?KEY|PRIVATE.?KEY|DATABASE_URL|DIRECT_URL|POSTGRES_URL|S3_ACCESS_KEY|AUTH|COOKIE/i.test(
        key
      )
    )
      continue
    out[key] = value
  }
  out.OSRM_PUBLIC = "off"
  out.NODE_ENV = "test"
  out.ATI_BOARDS_OBSERVATIONS = "0"
  return out
}
export function makeRedactor(url, env = {}) {
  const secrets = [url]
  try {
    const u = new URL(url)
    for (const x of [u.password, ...u.searchParams.values()])
      if (x) {
        secrets.push(x)
        try {
          secrets.push(decodeURIComponent(x))
        } catch {}
      }
  } catch {}
  for (const [k, v] of Object.entries(env))
    if (
      typeof v === "string" &&
      v.length >= 3 &&
      /ATI|OSRM|PAYMENT|LEDGER|DEPLOY|TOKEN|SECRET|PASSWORD|PASSWD|API.?KEY|PRIVATE.?KEY|DATABASE_URL|DIRECT_URL|POSTGRES_URL|S3_ACCESS_KEY|AUTH|COOKIE/i.test(
        k
      )
    )
      secrets.push(v)
  const unique = [...new Set(secrets.filter(Boolean))].sort((a, b) => b.length - a.length)
  return (text) =>
    unique
      .reduce((out, s) => out.split(s).join("[REDACTED]"), String(text ?? ""))
      .replace(/\bpostgres(?:ql)?:\/\/[^\s`\"']+/gi, "[CONNECTION REDACTED]")
      .replace(
        /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,})\b/g,
        "[TOKEN REDACTED]"
      )
      .replace(/\x1b\[[0-9;]*m/g, "")
}
export function parseTsc(text) {
  const lines = String(text)
    .split(/\r?\n/)
    .filter((x) => /\berror TS\d+:/.test(x))
  return { count: lines.length, unique: [...new Set(lines)].slice(0, 30) }
}
export function compareTscBaseline(current, base64, state) {
  if (state !== "available") return `Baseline: не получен; состояние ${state || "неизвестно"}; сравнение недоступно.`
  let baseline
  try {
    baseline = Buffer.from(base64, "base64").toString("utf8")
  } catch {
    return "Baseline: не удалось прочитать диагностики."
  }
  const lines = (text) =>
    String(text)
      .split(/\r?\n/)
      .filter((x) => /\berror TS\d+:/.test(x))
  const key = (line) => line.replace(/\(\d+,\d+\)(?=:\s*error TS)/, "")
  const old = lines(baseline),
    seen = new Set(old.map(key)),
    now = lines(current),
    novel = now.filter((line) => !seen.has(key(line)))
  return `Baseline диагностик: ${old.length}; текущих: ${now.length}; отсутствуют на baseline: ${novel.length}\n${novel.join("\n")}`
}
export function compareFailures(nodeFailures, vitestFailures, coverage = {}, isolationFailures = []) {
  const rows = []
  for (const [kind, expected, actual] of [
    ["Node", KNOWN_NODE, nodeFailures],
    ["Vitest", KNOWN_VITEST, vitestFailures],
    ["Изоляционный набор", KNOWN_ISOLATION, isolationFailures],
  ]) {
    for (const name of expected) {
      const seen =
        kind === "Node"
          ? coverage.node?.includes(name)
          : kind === "Vitest"
            ? coverage.vitest?.includes(name)
            : coverage.isolation?.includes(name)
      const causes =
        kind === "Node" ? coverage.nodePrior : kind === "Vitest" ? coverage.vitestPrior : coverage.isolationPrior
      const different = actual.includes(name) && causes?.[name] === false
      rows.push({
        kind,
        name,
        status: different
          ? "ожидаемое улучшение (прежняя причина не обнаружена)"
          : actual.includes(name)
            ? "прежняя ошибка осталась"
            : seen === false
              ? "не проверено"
              : "ожидаемое улучшение (ошибка не обнаружена)",
      })
      if (different) rows.push({ kind, name, status: "НОВОЕ падение (другая причина)" })
    }
    for (const name of actual) if (!expected.includes(name)) rows.push({ kind, name, status: "НОВОЕ падение" })
  }
  return rows
}
// Baseline comparison is independent of historical signatures. A file absent
// from baseline is new, not silently counted as an improvement or regression.
export function classifyBaselineFailures(encoded, current) {
  let baseline
  try {
    baseline = JSON.parse(Buffer.from(encoded ?? "", "base64").toString("utf8"))
  } catch {
    return null
  }
  const groups = { known: [], novel: [], regressions: [], unavailable: [] }
  for (const kind of ["node", "main", "isolation"]) {
    const old = baseline[kind],
      now = current[kind]
    if (!old?.available || !now?.available) {
      groups.unavailable.push(kind)
      continue
    }
    for (const name of now.fail) {
      const label = `${kind} / ${name}`
      if (!old.files.includes(name)) groups.novel.push(label)
      else if (old.fail.includes(name)) groups.known.push(label)
      else groups.regressions.push(label)
    }
  }
  return groups
}
// Compare only files that failed on either side; absence or incomplete runs is never a PASS.
export function baselineFailureTable(encoded, current) {
  let baseline
  try {
    baseline = JSON.parse(Buffer.from(encoded ?? "", "base64").toString("utf8"))
  } catch {
    return "Baseline тестов недоступен; сравнение не выполнено."
  }
  const rows = ["| Набор / файл | baseline | текущий | вывод |", "|---|---|---|---|"]
  for (const kind of ["node", "main", "isolation"]) {
    const old = baseline[kind],
      now = current[kind]
    if (!old?.available || !now?.available) {
      rows.push(`| ${kind} | недоступен | — | сравнение не выполнено |`)
      continue
    }
    for (const name of [...new Set([...old.fail, ...now.fail])].sort()) {
      const a = old.files.includes(name) ? (old.fail.includes(name) ? "FAIL" : "PASS") : "нет файла",
        b = now.files.includes(name) ? (now.fail.includes(name) ? "FAIL" : "PASS") : "нет файла"
      const conclusion =
        a === "FAIL" && b === "FAIL"
          ? "падает на обеих (старое)"
          : a === "PASS" && b === "FAIL"
            ? "РЕГРЕССИЯ ВЕТКИ"
            : a === "FAIL" && b === "PASS"
              ? "исправлено"
              : "сравнение недоступно"
      rows.push(`| ${kind} / ${name} | ${a} | ${b} | ${conclusion} |`)
    }
  }
  for (const [name, details] of Object.entries(baseline.node?.details ?? {}))
    if (details.length) rows.push(`\nBaseline ${name}: ${details.join(" / ")}`)
  return rows.join("\n")
}
export async function spawnRunner({ command, args, env, cwd = ROOT, timeoutMs = 300000, input, signal }) {
  if (signal?.aborted) return { code: 130, output: "interrupted" }
  return new Promise((resolve) => {
    let output = "",
      done = false
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      shell: false,
    })
    const append = (chunk) => {
      output += chunk.toString()
    }
    child.stdout?.on("data", append)
    child.stderr?.on("data", append)
    const abort = () => child.kill("SIGTERM")
    signal?.addEventListener("abort", abort, { once: true })
    if (input !== undefined) {
      child.stdin?.on("error", () => {})
      child.stdin?.end(input)
    }
    const timer = setTimeout(() => {
      child.kill("SIGKILL")
    }, timeoutMs)
    child.on("error", (e) => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener("abort", abort)
      resolve({ code: 1, output: String(e) })
    })
    child.on("close", (code, signal) => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener("abort", abort)
      resolve({ code: code ?? 1, output: output + (signal ? `\nterminated: ${signal}` : "") })
    })
  })
}
function tail40(text) {
  return String(text).split(/\r?\n/).slice(-40).join("\n")
}
function tail60(text) {
  return String(text).split(/\r?\n/).slice(-60).join("\n")
}
export async function runVerification({
  url,
  acknowledgeRemote = false,
  env = process.env,
  skipInstall = false,
  withSqlSuites = false,
  runner = spawnRunner,
  files,
  reportPath = path.join(ROOT, "artifacts/real-env-report.md"),
  summaryPath,
  writeReport,
  prepareSchema,
  clock = () => Date.now(),
  signal,
} = {}) {
  const guard = validateTarget(url, { nodeEnv: env.NODE_ENV ?? "", vercelEnv: env.VERCEL_ENV ?? "", acknowledgeRemote })
  if (!guard.ok) return { ok: false, error: guard.reason, steps: [] }
  const safe = scrubEnv(env),
    redact = makeRedactor(url, env),
    steps = []
  let nodeFailures = [],
    vitestFailures = [],
    isolationFailures = [],
    nodeObserved = [],
    vitestObserved = [],
    isolationObserved = [],
    nodePrior = {},
    vitestPrior = {},
    isolationPrior = {},
    sqlSafe = false,
    vitestExecuted = false,
    nodeExecuted = false
  const execute = async (step, command, args, extra = {}, cwd = ROOT, input) => {
    if (signal?.aborted) throw Error("interrupted")
    let result
    try {
      result = await runner({ step, command, args, env: { ...safe, ...extra }, cwd, input, signal })
    } catch (e) {
      if (signal?.aborted) throw e
      result = { code: 1, output: String(e) }
    }
    if (signal?.aborted) throw Error("interrupted")
    return { code: result?.code ?? 1, output: redact(result?.output ?? "") }
  }
  const section = async (name, fn) => {
    const started = clock()
    let r
    try {
      r = await fn()
    } catch (e) {
      if (signal?.aborted) throw e
      r = { status: "FAIL", output: redact(String(e)) }
    }
    steps.push({ name, status: r.status, ms: Math.max(0, clock() - started), output: redact(r.output ?? "") })
    return r
  }
  let tmp, tmpschema
  try {
    // Use the project provider substitution without modifying its canonical file;
    // the URL remains env("DATABASE_URL") and DIRECT_URL is not inherited.
    if (prepareSchema) {
      tmpschema = await prepareSchema()
    } else {
      mkdirSync(path.join(ROOT, "artifacts"), { recursive: true })
      tmp = mkdtempSync(path.join(ROOT, "artifacts/real-env-schema-"))
      tmpschema = path.join(tmp, "schema.prisma")
      const raw = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
      writeFileSync(tmpschema, postgresSchema(raw))
    }
    await section("1. Окружение", async () => {
      const n = await execute(1, process.execPath, ["--version"]),
        npm = await execute(1, "npm", ["--version"]),
        git = await execute(1, "git", ["rev-parse", "HEAD"])
      return {
        status: n.code || npm.code || git.code ? "FAIL" : "PASS",
        output: `Дата: ${new Date(clock()).toISOString()}\nNode: ${n.output.trim()}\nnpm: ${npm.output.trim()}\nHEAD: ${git.output.trim()}`,
      }
    })
    await section("2. Установка", async () => {
      if (skipInstall) return { status: "SKIP", output: "--skip-install" }
      const r = await execute(2, "npm", ["ci", "--ignore-scripts"])
      return {
        status: r.code ? "FAIL" : "PASS",
        output: r.code ? tail40(r.output) : "npm ci --ignore-scripts завершён",
      }
    })
    const cli = path.join(ROOT, "node_modules/prisma/build/index.js")
    const prisma = async (step, args, extra = {}, input) =>
      execute(
        step,
        process.execPath,
        [cli, ...args],
        extra,
        step === 3 || step === 4 ? path.dirname(tmpschema) : ROOT,
        input
      )
    await section("3. Prisma generate", async () => {
      const r = await prisma(3, ["generate", "--schema", tmpschema], { DATABASE_URL: url })
      return {
        status: r.code ? "FAIL" : "PASS",
        output: r.code ? r.output : "PostgreSQL-клиент сгенерирован из временной копии схемы",
      }
    })
    await section("4. Prisma validate", async () => {
      const r = await prisma(4, ["validate", "--schema", tmpschema], { DATABASE_URL: url })
      const sqliteUrl = "file:./validation-only.db"
      const sqlite = await execute(
        4,
        process.execPath,
        [cli, "validate", "--schema", path.join(ROOT, "prisma/schema.prisma")],
        { DATABASE_URL: sqliteUrl }
      )
      return {
        status: r.code || sqlite.code ? "FAIL" : "PASS",
        output: `PostgreSQL: ${r.code ? "FAIL\n" + r.output : "PASS"}\nSQLite: ${sqlite.code ? "FAIL\n" + sqlite.output.split(sqliteUrl).join("[REDACTED]") : "PASS"}`,
      }
    })
    await section("5. TypeScript", async () => {
      const r = await execute(5, process.execPath, [path.join(ROOT, "node_modules/typescript/bin/tsc"), "--noEmit"])
      const parsed = parseTsc(r.output)
      return {
        status: r.code ? "FAIL" : "PASS",
        output: `Диагностик: ${parsed.count}; первые уникальные:\n${parsed.unique.join("\n")}\n${compareTscBaseline(r.output, env.BASELINE_TSC_B64, env.BASELINE_STATE)}${r.code ? "\nПоследние строки:\n" + tail40(r.output) : ""}`,
      }
    })
    await section("6. PostgreSQL схема", async () => {
      const check = await prisma(6, ["migrate", "diff", "--from-url", url, "--to-empty", "--exit-code"], {
        DATABASE_URL: url,
      })
      if (check.code !== 0)
        return {
          status: "FAIL",
          output:
            check.code === 2
              ? "БД не пуста: SQL не выполнялся."
              : `Пустоту не удалось подтвердить: SQL не выполнялся.\n${tail40(check.output)}`,
        }
      sqlSafe = true
      const trace = ["6a: пустая БД подтверждена"]
      const dbEnv = { DATABASE_URL: url }
      const push = await prisma(6, ["db", "push", "--skip-generate", "--schema", tmpschema], dbEnv)
      if (push.code) return { status: "FAIL", output: `${trace.join("\n")}\n6b db push: ошибка\n${push.output}` }
      trace.push("6b: db push выполнен")
      async function diff(label, allowFinding = false) {
        const r = await prisma(
          6,
          ["migrate", "diff", "--from-url", url, "--to-schema-datamodel", tmpschema, "--exit-code", "--script"],
          dbEnv
        )
        if (r.code === 2 && allowFinding) {
          trace.push(`${label}: НАХОДКА — расхождение со схемой (полный diff):\n${r.output}`)
          return null
        }
        if (r.code)
          return {
            status: "FAIL",
            output: `${trace.join("\n")}\n${label}: ${r.code === 2 ? "найдены расхождения" : "ошибка"}\n${r.output}`,
          }
        trace.push(`${label}: расхождений нет`)
        return null
      }
      let fail = await diff("6c")
      if (fail) return fail
      const objects = buildObjects()
      if (!objects.tables.length)
        return { status: "FAIL", output: `${trace.join("\n")}\n6d: CREATE TABLE не найден; отказ` }
      trace.push(
        `6d таблицы: ${objects.tables.join(", ")}`,
        `6d типы: ${objects.types.join(", ") || "нет"}`,
        `6d индексы: ${objects.indexes.join(", ") || "нет"}`,
        `6d функции: ${objects.functions.join(", ") || "нет"}`
      )
      const dropBuild = await prisma(6, ["db", "execute", "--stdin", "--url", url], dbEnv, dropBuildSql(objects))
      if (dropBuild.code)
        return { status: "FAIL", output: `${trace.join("\n")}\n6d DROP: ошибка\n${tail40(dropBuild.output)}` }
      trace.push("6d: DROP выполнен")
      const buildStatus = [1, 2].flatMap((pass) => SQL_FILES.map((file) => ({ pass, file, status: "НЕ ПРОВЕРЕНО" })))
      for (const item of buildStatus) {
        const r = await prisma(6, ["db", "execute", "--file", path.join(ROOT, item.file), "--url", url], dbEnv)
        item.status = r.code ? "ОШИБКА" : "OK"
        if (r.code)
          return {
            status: "FAIL",
            output: `${trace.join("\n")}\n${buildStatus.map((x) => `6d проход ${x.pass}: ${x.status} ${x.file}`).join("\n")}\nОшибка:\n${tail40(r.output)}`,
          }
      }
      trace.push(...buildStatus.map((x) => `6d проход ${x.pass}: ${x.status} ${x.file}`))
      fail = await diff("6e", true)
      if (fail) return fail
      const dropSql = DRAFT_TABLES.map((name) => `DROP TABLE IF EXISTS "${name}" CASCADE;`).join("\n") + "\n"
      const dropped = await prisma(6, ["db", "execute", "--stdin", "--url", url], dbEnv, dropSql)
      if (dropped.code)
        return { status: "FAIL", output: `${trace.join("\n")}\n6f DROP: ошибка\n${tail40(dropped.output)}` }
      trace.push(`6f DROP: ${DRAFT_TABLES.join(", ")}`)
      const draft = await prisma(
        6,
        ["db", "execute", "--file", path.join(ROOT, "docs/draft-new-tables.sql"), "--url", url],
        dbEnv
      )
      if (draft.code)
        return { status: "FAIL", output: `${trace.join("\n")}\n6f draft: ошибка\n${tail40(draft.output)}` }
      trace.push("6f: черновик применён")
      fail = await diff("6f", true)
      if (fail) return fail
      return { status: "PASS", output: trace.join("\n") }
    })
    const allFiles =
      files ??
      readdirSync(path.join(ROOT, "tests"))
        .filter((x) => x.endsWith(".test.mjs"))
        .sort()
    await section("7. Node test", async () => {
      nodeExecuted = true
      const output = []
      let passed = 0,
        skipped = 0
      for (const file of allFiles) {
        if ((!withSqlSuites || (!sqlSafe && file.startsWith("route-"))) && NODE_EXCLUDED.includes(file)) {
          skipped++
          continue
        }
        const extra = {
          NODE_OPTIONS: `--require=${path.join(ROOT, "tests/support/offline-network-guard.cjs")} --import=${path.join(ROOT, "tests/support/node-typescript-offline-111.mjs")}`,
          TZ: "UTC",
          NODE_NO_WARNINGS: "1",
        }
        if (withSqlSuites && sqlSafe) {
          if (file === "route-crew-postgres.test.mjs") extra.ROUTE_CREW_TEST_DATABASE_URL = url
          if (file === "route-preparation-postgres.test.mjs") extra.ROUTE_PREPARE_TEST_DATABASE_URL = url
        }
        nodeObserved.push(file)
        const flags = ["payment-ledger-overview.test.mjs", "payment-ledger.test.mjs"].includes(file)
          ? ["--experimental-transform-types"]
          : []
        const r = await execute(7, process.execPath, [...flags, "--test", path.join(ROOT, "tests", file)], extra)
        if (r.code) {
          nodeFailures.push(file)
          if (KNOWN_NODE.includes(file))
            nodePrior[file] =
              file === "pricing-estimate.test.mjs"
                ? /\.prisma\/client\/default|@prisma\/client did not initialize/.test(r.output)
                : /ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX/.test(r.output)
          output.push(`${file}:\n${tail60(r.output)}`)
        } else passed++
      }
      return {
        status: nodeFailures.length ? "FAIL" : "PASS",
        output: `Файлы: pass=${passed}, fail=${nodeFailures.length}, skipped=${skipped}\n${output.join("\n")}`,
      }
    })
    await section("8. Vitest", async () => {
      vitestExecuted = true
      const args = [path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run"]
      if (!withSqlSuites) for (const p of VITEST_SQL_EXCLUDED) args.push("--exclude", p)
      const extra = { NODE_OPTIONS: `--require=${path.join(ROOT, "tests/support/offline-network-guard.cjs")}` }
      const r = await execute(8, process.execPath, args, extra)
      const isolation = await execute(
        8,
        process.execPath,
        [path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "--config", "vitest.isolation.config.ts"],
        extra
      )
      const findFailures = (output) => [
        ...new Set([...output.matchAll(/\bFAIL\s+(\S+\.(?:test|spec)\.[cm]?[jt]sx?)/g)].map((m) => m[1])),
      ]
      const mainFiles = findFailures(r.output),
        isolationFiles = findFailures(isolation.output)
      vitestFailures = mainFiles.map((x) => path.basename(x))
      isolationFailures = isolationFiles.map((x) => path.basename(x))
      for (const name of KNOWN_VITEST) if (r.code === 0 || r.output.includes(name)) vitestObserved.push(name)
      for (const name of KNOWN_ISOLATION)
        if (isolation.code === 0 || isolation.output.includes(name)) isolationObserved.push(name)
      if (r.code && !vitestFailures.length) vitestFailures.push("(Vitest завершился с ошибкой до обнаружения файла)")
      if (isolation.code && !isolationFailures.length)
        isolationFailures.push("(изоляция завершилась с ошибкой до обнаружения файла)")
      const details = []
      for (const [config, names] of [
        ["main", mainFiles],
        ["isolation", isolationFiles],
      ])
        for (const name of names) {
          const args = [
            path.join(ROOT, "node_modules/vitest/vitest.mjs"),
            "run",
            name,
            ...(config === "isolation" ? ["--config", "vitest.isolation.config.ts"] : []),
          ]
          const one = await execute(8, process.execPath, args, extra)
          if (config === "isolation" && KNOWN_ISOLATION.includes(path.basename(name)))
            isolationPrior[path.basename(name)] = /\.prisma\/client\/default|@prisma\/client did not initialize/.test(
              one.output
            )
          if (config === "main" && KNOWN_VITEST.includes(path.basename(name)))
            vitestPrior[path.basename(name)] = /\.prisma\/client\/default|@prisma\/client did not initialize/.test(
              one.output
            )
          details.push(
            `${config}: ${name} — повторный запуск для диагностики (код ${one.code}):\n${tail60(one.output)}`
          )
        }
      return {
        status: r.code || isolation.code ? "FAIL" : "PASS",
        output: `Основной набор:\n${tail60(r.output)}\nИзоляция:\n${tail60(isolation.output)}\n${details.join("\n")}`,
      }
    })
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  }
  const summaryStarted = clock()
  const comparison =
    nodeExecuted && vitestExecuted
      ? compareFailures(
          nodeFailures,
          vitestFailures,
          {
            node: nodeObserved,
            vitest: vitestObserved,
            isolation: isolationObserved,
            nodePrior,
            vitestPrior,
            isolationPrior,
          },
          isolationFailures
        )
      : []
  steps.push({
    name: "9. Итог",
    status: comparison.length ? "PASS" : "FAIL",
    ms: Math.max(0, clock() - summaryStarted),
    output: comparison.length
      ? "Сравнение с известными ошибками включено в отчёт."
      : "Нет достаточных результатов для сравнения.",
  })
  const lines = [
    "# Отчёт проверки тестовой среды",
    "",
    `Дата: ${new Date(clock()).toISOString()}`,
    "База: одноразовая PostgreSQL (адрес скрыт)",
    "",
    "| Шаг | Статус | Время, мс |",
    "|---|---|---:|",
    ...steps.map((s) => `| ${s.name} | ${s.status} | ${s.ms} |`),
    "",
    "## Исторические сигнатуры и ожидаемые улучшения (не классификация baseline)",
    "",
    ...comparison
      .filter((x) => !x.status.startsWith("НОВОЕ падение"))
      .map(
        (x) =>
          `- ${x.kind}: ${x.name} — ${x.status}${KNOWN_NODE_CAUSES[x.name] ? "; " + KNOWN_NODE_CAUSES[x.name] : ""}`
      ),
    "",
    "## Отличия от исторических сигнатур (не классификация baseline)",
    "",
    ...comparison
      .filter((x) => x.status.startsWith("НОВОЕ падение"))
      .map((x) => `- ${x.kind}: ${x.name} — ${x.status}`),
    "",
  ]
  const allVitestFiles = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? allVitestFiles(path.join(dir, entry.name))
        : /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name)
          ? [path.join(dir, entry.name)]
          : []
    )
  try {
    const all = allVitestFiles(path.join(ROOT, "__tests__")).filter(
      (f) => !/(assistant-draft-migration|vehicle-expense-migration|ledger-api-integration)/.test(f)
    )
    const current = {
      node: { files: nodeObserved, fail: nodeFailures, available: nodeExecuted },
      main: {
        files: all.filter((f) => !f.includes("/isolation/")).map((f) => path.basename(f)),
        fail: vitestFailures,
        available: vitestExecuted,
      },
      isolation: {
        files: all.filter((f) => f.includes("/isolation/")).map((f) => path.basename(f)),
        fail: isolationFailures,
        available: vitestExecuted,
      },
    }
    const classified = classifyBaselineFailures(env.BASELINE_TESTS_B64, current)
    for (const [title, key] of [
      ["Известные по baseline", "known"],
      ["Новые файлы с падениями", "novel"],
      ["Регрессии относительно baseline", "regressions"],
      ["Наборы без сравнения", "unavailable"],
    ]) {
      const entries = classified?.[key]
      lines.push(
        `## ${title}`,
        entries
          ? entries.length
            ? entries.map((x) => `- ${x}`).join("\n")
            : "Нет."
          : "Baseline недоступен; классификация не выполнена.",
        ""
      )
    }
    lines.push("## Сравнение файлов с baseline", baselineFailureTable(env.BASELINE_TESTS_B64, current), "")
  } catch {
    lines.push("## Сравнение файлов с baseline", "Сравнение недоступно.", "")
  }
  for (const s of steps) {
    if (!s.output) continue
    lines.push(`## ${s.name}`, "```", s.output, "```", "")
  }
  const report = redact(lines.join("\n"))
  const write =
    writeReport ??
    (async (p, text) => {
      mkdirSync(path.dirname(p), { recursive: true })
      writeFileSync(p, text)
    })
  await write(reportPath, report)
  if (summaryPath) {
    const table = [
      "| Шаг | Статус | Время, мс |",
      "|---|---|---:|",
      ...steps.map((s) => `| ${s.name} | ${s.status} | ${s.ms} |`),
      "",
    ].join("\n")
    await write(summaryPath, redact(table))
  }
  return {
    ok: steps.every((s) => s.status === "PASS" || s.status === "SKIP"),
    steps,
    nodeFailures,
    vitestFailures,
    comparison,
    report,
  }
}
export async function runSqlSuites({
  url,
  env = process.env,
  runner = spawnRunner,
  reportPath = path.join(ROOT, "artifacts/real-env-report.md"),
  readReport,
  writeReport,
} = {}) {
  const guard = validateTarget(url, { nodeEnv: env.NODE_ENV ?? "", vercelEnv: env.VERCEL_ENV ?? "" })
  let parsed
  try {
    parsed = new URL(url)
  } catch {}
  if (
    !guard.ok ||
    !parsed ||
    !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname) ||
    parsed.pathname !== "/scratch_suites"
  )
    return { ok: false, error: "scratch_suites_local_only" }
  const redact = makeRedactor(url, env),
    safe = scrubEnv(env),
    guardPath = path.join(ROOT, "tests/support/offline-network-guard.cjs")
  const run = async (step, command, args, extra = {}) => {
    try {
      const r = await runner({ step, command, args, cwd: ROOT, env: { ...safe, ...extra } })
      return { code: r?.code ?? 1, output: redact(r?.output ?? "") }
    } catch (e) {
      return { code: 1, output: redact(String(e)) }
    }
  }
  const cli = path.join(ROOT, "node_modules/prisma/build/index.js")
  const empty = await run(
    "7b-preflight",
    process.execPath,
    [cli, "migrate", "diff", "--from-url", url, "--to-empty", "--exit-code"],
    { DATABASE_URL: url }
  )
  const rows = [],
    logs = []
  if (empty.code) {
    rows.push({ name: "7b. SQL Node", status: "FAIL" }, { name: "8b. SQL Vitest", status: "SKIP" })
    logs.push(`Пустоту scratch_suites подтвердить не удалось; наборы не запускались.\n${empty.output}`)
  } else {
    logs.push("Пустота scratch_suites подтверждена.")
    const build = await run("7b-build", "npm", ["run", "test:build"])
    logs.push(`Подготовка .test-build (код ${build.code}):\n${build.output}`)
    // These suites deliberately import the compiled .test-build files. The
    // ordinary offline TS shim rewrites those imports to raw TypeScript.
    const extra = {
      ROUTE_CREW_TEST_DATABASE_URL: url,
      ROUTE_PREPARE_TEST_DATABASE_URL: url,
      NODE_OPTIONS: `--require=${guardPath}`,
      TZ: "UTC",
      NODE_NO_WARNINGS: "1",
    }
    // A failed compilation cannot be masked by passing tests or stale output.
    let bad = Number(Boolean(build.code))
    for (const file of NODE_EXCLUDED) {
      const r = await run("7b", process.execPath, ["--test", path.join(ROOT, "tests", file)], extra)
      bad += Number(Boolean(r.code))
      logs.push(`Node ${file}: ${r.code ? "FAIL" : "PASS"}\n${r.output}`)
    }
    rows.push({ name: "7b. SQL Node", status: bad ? "FAIL" : "PASS" })
    bad = 0
    for (const file of [
      "assistant-draft-migration.test.ts",
      "vehicle-expense-migration.test.ts",
      "ledger-api-integration.test.ts",
    ]) {
      const r = await run(
        "8b",
        process.execPath,
        [path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run", path.join(ROOT, "__tests__", file)],
        { NODE_OPTIONS: `--require=${guardPath}`, TZ: "UTC" }
      )
      bad += Number(Boolean(r.code))
      logs.push(`Vitest ${file}: ${r.code ? "FAIL" : "PASS"}\n${r.output}`)
    }
    rows.push({ name: "8b. SQL Vitest", status: bad ? "FAIL" : "PASS" })
  }
  const prior = readReport ? await readReport(reportPath) : readFileSync(reportPath, "utf8")
  const table = rows.map((row) => `| ${row.name} | ${row.status} | 0 |`).join("\n")
  if (!/\| 9\. Итог \|[^\n]*\n/.test(prior)) throw Error("missing report table")
  const updated =
    prior.replace(/(\| 9\. Итог \|[^\n]*\n)/, `${table}\n$1`) +
    `\n## SQL-наборы на отдельной scratch_suites\n\`\`\`\n${logs.join("\n\n")}\n\`\`\`\n`
  const report = redact(updated)
  if (writeReport) await writeReport(reportPath, report)
  else writeFileSync(reportPath, report)
  return { ok: rows.every((x) => x.status === "PASS"), rows, report }
}
// Step 10 is only allowed on a new local, exactly named scratch_build database.
export async function runBuildCheck({
  url,
  env = process.env,
  runner = spawnRunner,
  reportPath = path.join(ROOT, "artifacts/real-env-report.md"),
  readReport,
  writeReport,
  prepareSchema,
} = {}) {
  const guard = validateTarget(url, { nodeEnv: env.NODE_ENV ?? "", vercelEnv: env.VERCEL_ENV ?? "" })
  let parsed
  try {
    parsed = new URL(url)
  } catch {}
  if (
    !guard.ok ||
    !parsed ||
    !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname) ||
    parsed.pathname !== "/scratch_build"
  )
    return { ok: false, error: "scratch_build_local_only" }
  const redact = makeRedactor(url, env),
    safe = scrubEnv(env),
    cli = path.join(ROOT, "node_modules/prisma/build/index.js")
  const run = async (step, command, args, extra = {}) => {
    try {
      const result = await runner({ step, command, args, cwd: ROOT, env: { ...safe, ...extra }, timeoutMs: 900000 })
      return { code: result?.code ?? 1, output: redact(result?.output ?? "") }
    } catch (e) {
      return { code: 1, output: redact(String(e)) }
    }
  }
  let tmp, schema
  const logs = []
  let status = "FAIL"
  try {
    const check = await run(
      "10-preflight",
      process.execPath,
      [cli, "migrate", "diff", "--from-url", url, "--to-empty", "--exit-code"],
      { DATABASE_URL: url }
    )
    if (check.code)
      logs.push(`Пустоту scratch_build подтвердить не удалось; db push и build не запускались.\n${check.output}`)
    else {
      logs.push("Пустота scratch_build подтверждена.")
      if (prepareSchema) schema = await prepareSchema()
      else {
        mkdirSync(path.join(ROOT, "artifacts"), { recursive: true })
        tmp = mkdtempSync(path.join(ROOT, "artifacts/real-env-build-schema-"))
        schema = path.join(tmp, "schema.prisma")
        writeFileSync(schema, postgresSchema(readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")))
      }
      const push = await run("10-push", process.execPath, [cli, "db", "push", "--skip-generate", "--schema", schema], {
        DATABASE_URL: url,
      })
      if (push.code) logs.push(`db push FAIL:\n${push.output}`)
      else {
        logs.push(
          "db push PASS; команда vercel.json: npm run build. VERCEL_ENV не задан, deploy-SQL штатно пропускается."
        )
        const build = await run("10-build", "npm", ["run", "build"], {
          DATABASE_URL: url,
          NODE_OPTIONS: `--require=${path.join(ROOT, "tests/support/offline-network-guard.cjs")}`,
        })
        status = build.code ? "FAIL" : "PASS"
        logs.push(`npm run build ${status}; последние 80 строк:\n${build.output.split(/\r?\n/).slice(-80).join("\n")}`)
      }
    }
  } catch (e) {
    logs.push(`Ошибка подготовки шага 10: ${redact(String(e))}`)
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  }
  const prior = readReport ? await readReport(reportPath) : readFileSync(reportPath, "utf8")
  if (!/\| 9\. Итог \|[^\n]*\n/.test(prior)) throw Error("missing report table")
  const report = redact(
    prior.replace(/(\| 9\. Итог \|[^\n]*\n)/, `$1| 10. Сборка | ${status} | 0 |\n`) +
      `\n## 10. Сборка на scratch_build\n\`\`\`\n${logs.join("\n\n")}\n\`\`\`\n`
  )
  if (writeReport) await writeReport(reportPath, report)
  else writeFileSync(reportPath, report)
  return { ok: status === "PASS", status, report }
}
// No real production target is accepted: production is enabled only inside
// two child builds, after strict URL and empty-catalog guards on the fourth DB.
export async function runBuildProdCheck({
  url,
  env = process.env,
  runner = spawnRunner,
  reportPath = path.join(ROOT, "artifacts/real-env-report.md"),
  readReport,
  writeReport,
  prepareSchema,
} = {}) {
  const guard = validateTarget(url, { nodeEnv: env.NODE_ENV ?? "", vercelEnv: env.VERCEL_ENV ?? "" })
  let parsed
  try {
    parsed = new URL(url)
  } catch {}
  if (
    !guard.ok ||
    !parsed ||
    !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname) ||
    parsed.pathname !== "/scratch_buildprod" ||
    parsed.search ||
    parsed.hash ||
    (env.DATABASE_URL && env.DATABASE_URL !== url) ||
    (env.DIRECT_URL && env.DIRECT_URL !== url)
  )
    return { ok: false, error: "scratch_buildprod_local_only" }
  const redact = makeRedactor(url, env),
    safe = scrubEnv(env),
    cli = path.join(ROOT, "node_modules/prisma/build/index.js"),
    probe = path.join(ROOT, "scripts/real-env-buildprod-probe.mjs")
  const db = { DATABASE_URL: url, DIRECT_URL: url },
    run = async (step, command, args, extra = {}, input) => {
      try {
        const r = await runner({
          step,
          command,
          args,
          input,
          cwd: ROOT,
          env: { ...safe, ...db, ...extra },
          timeoutMs: 900000,
        })
        return { code: r?.code ?? 1, output: redact(r?.output ?? "") }
      } catch (e) {
        return { code: 1, output: redact(String(e)) }
      }
    }
  const logs = []
  let status = "FAIL",
    tmp,
    schema
  const builds = []
  try {
    const empty = await run("10b-preflight", process.execPath, [probe, "--empty"])
    if (empty.code) logs.push(`Проверка пустоты FAIL; db push и сборки не запускались.\n${empty.output}`)
    else {
      logs.push("Пустота каталога scratch_buildprod подтверждена.")
      if (prepareSchema) schema = await prepareSchema()
      else {
        mkdirSync(path.join(ROOT, "artifacts"), { recursive: true })
        tmp = mkdtempSync(path.join(ROOT, "artifacts/real-env-buildprod-schema-"))
        schema = path.join(tmp, "schema.prisma")
        writeFileSync(schema, postgresSchema(readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")))
      }
      const push = await run("10b-push", process.execPath, [cli, "db", "push", "--skip-generate", "--schema", schema])
      if (push.code) logs.push(`db push FAIL:\n${push.output}`)
      else {
        logs.push("db push PASS")
        const objects = buildObjects()
        if (!objects.tables.length) throw Error("10b: CREATE TABLE не найден; DROP и сборки запрещены")
        const drop = await run(
          "10b-drop",
          process.execPath,
          [cli, "db", "execute", "--stdin", "--url", url],
          {},
          dropBuildSql(objects)
        )
        if (drop.code) throw Error(`10b DROP FAIL: ${drop.output}`)
        logs.push(`10b R4 DROP PASS: ${JSON.stringify(objects)}`)
        const before = await run("10b-before", process.execPath, [probe, "--inventory"])
        logs.push(`Объекты после db push: ${before.code ? "FAIL" : before.output}`)
        let inventoriesOk = before.code === 0
        for (let i = 1; i <= 2; i++) {
          const build = await run(`10b-build-${i}`, "npm", ["run", "build"], {
            NODE_ENV: undefined,
            VERCEL_ENV: "production",
            NODE_OPTIONS: `--require=${path.join(ROOT, "tests/support/offline-network-guard.cjs")} --require=${path.join(ROOT, "tests/support/production-build-trace.cjs")}`,
          })
          const entries = [
            ...new Set([...build.output.matchAll(/\[10b\] deploy-entry (deploy-[a-z-]+\.mjs)/g)].map((m) => m[1])),
          ]
          const required = [
            "deploy-payment-ledger.mjs",
            "deploy-vehicle-expenses.mjs",
            "deploy-route-crew-uniqueness.mjs",
            "deploy-assistant-draft.mjs",
          ]
          const verified =
            build.code === 0 &&
            required.every((name) => entries.includes(name)) &&
            !/migration skipped|protection skipped/i.test(build.output)
          builds.push(verified)
          logs.push(
            `Сборка ${i}: ${verified ? "PASS" : "FAIL"} (код ${build.code}); вход в deploy-скрипты по выводу: ${entries.join(", ") || "не зафиксирован"}. Последние 80 строк:\n${build.output.split(/\r?\n/).slice(-80).join("\n")}`
          )
          const inventory = await run(`10b-after-${i}`, process.execPath, [probe, "--inventory"])
          if (inventory.code) inventoriesOk = false
          logs.push(`Объекты после сборки ${i}: ${inventory.code ? "FAIL" : inventory.output}`)
          if (!before.code && !inventory.code) {
            try {
              const old = new Set(JSON.parse(before.output).map((x) => JSON.stringify(x)))
              const added = JSON.parse(inventory.output).filter((x) => !old.has(JSON.stringify(x)))
              logs.push(`Новые объекты после сборки ${i}: ${JSON.stringify(added)}`)
            } catch {
              inventoriesOk = false
              logs.push("Не удалось сравнить каталоги.")
            }
          }
        }
        if (builds.length === 2 && builds.every(Boolean) && inventoriesOk) status = "PASS"
      }
    }
  } catch (e) {
    logs.push(`Ошибка шага 10b: ${redact(String(e))}`)
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  }
  const prior = readReport ? await readReport(reportPath) : readFileSync(reportPath, "utf8")
  if (!/\| 9\. Итог \|[^\n]*\n/.test(prior)) throw Error("missing report table")
  const report = redact(
    prior.replace(/(\| 9\. Итог \|[^\n]*\n)/, `$1| 10b. Production build | ${status} | 0 |\n`) +
      `\n## 10b. Две production-сборки на scratch_buildprod\n\`\`\`\n${logs.join("\n\n")}\n\`\`\`\n`
  )
  if (writeReport) await writeReport(reportPath, report)
  else writeFileSync(reportPath, report)
  return { ok: status === "PASS", status, builds, report }
}
export async function availablePort() {
  const server = createServer()
  return await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      server.close((err) => (err ? reject(err) : resolve(address.port)))
    })
  })
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function dockerVerification(env, flags, io, deps) {
  const runner = deps.runner ?? spawnRunner,
    safe = scrubEnv(env),
    controller = new AbortController(),
    signals = deps.signals ?? process
  const random = deps.randomBytes ?? randomBytes,
    name = `route-verify-${random(12).toString("hex")}`,
    password = random(24).toString("hex")
  const redact = makeRedactor(`postgresql://postgres:${password}@127.0.0.1/scratch_test`, {
    ...env,
    POSTGRES_PASSWORD: password,
  })
  const docker = async (step, args, extra = {}, useSignal = true, timeoutMs = 10000) => {
    if (useSignal && controller.signal.aborted) throw Error("interrupted")
    try {
      const r = await runner({
        step,
        command: "docker",
        args,
        env: { ...safe, ...extra },
        cwd: ROOT,
        timeoutMs,
        ...(useSignal ? { signal: controller.signal } : {}),
      })
      if (useSignal && controller.signal.aborted) throw Error("interrupted")
      return { code: r?.code ?? 1, output: redact(r?.output ?? "") }
    } catch (e) {
      if (controller.signal.aborted && useSignal) throw Error("interrupted")
      return { code: 1, output: redact(String(e)) }
    }
  }
  const interrupt = () => controller.abort()
  signals.on("SIGINT", interrupt)
  signals.on("SIGTERM", interrupt)
  let attempted = false,
    exit = 1,
    cleanupFailed = false
  try {
    const version = await docker("docker-version", ["version", "--format", "{{.Server.Version}}"])
    if (version.code) {
      io.error("Docker недоступен: установите Docker и запустите демон.")
      return 1
    }
    const port = await (deps.availablePort ?? availablePort)()
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("invalid port")
    const url = `postgresql://postgres:${password}@127.0.0.1:${port}/scratch_test`
    if (!validateTarget(url, { nodeEnv: env.NODE_ENV ?? "", vercelEnv: env.VERCEL_ENV ?? "" }).ok)
      throw Error("invalid test target")
    attempted = true
    const started = await docker(
      "docker-run",
      [
        "run",
        "-d",
        "--name",
        name,
        "-p",
        `127.0.0.1:${port}:5432`,
        "-e",
        "POSTGRES_PASSWORD",
        "-e",
        "POSTGRES_DB=scratch_test",
        "postgres:16",
      ],
      { POSTGRES_PASSWORD: password },
      true,
      30000
    )
    if (started.code) {
      io.error("Не удалось запустить одноразовый PostgreSQL в Docker.")
      return 1
    }
    const now = deps.dockerNow ?? Date.now,
      sleep = deps.sleep ?? pause,
      deadline = now() + 60000
    let ready = false
    while (now() < deadline) {
      const remaining = Math.max(1, deadline - now())
      const r = await docker(
        "docker-ready",
        ["exec", name, "pg_isready", "-U", "postgres", "-d", "scratch_test"],
        {},
        true,
        Math.min(3000, remaining)
      )
      if (r.code === 0) {
        ready = true
        break
      }
      if (controller.signal.aborted) throw Error("interrupted")
      await sleep(Math.min(1000, Math.max(0, deadline - now())))
    }
    if (!ready) {
      io.error("PostgreSQL в Docker не готов за 60 секунд.")
      return 1
    }
    const result = await runVerification({
      ...deps,
      url,
      env,
      acknowledgeRemote: false,
      skipInstall: flags.has("--skip-install"),
      withSqlSuites: flags.has("--with-sql-suites"),
      signal: controller.signal,
    })
    io.log(
      `Отчёт: ${deps.reportPath ?? "artifacts/real-env-report.md"}; ${result.ok ? "PASS" : "есть ошибки или ограничения"}`
    )
    exit = result.ok ? 0 : 1
  } catch (e) {
    io.error(
      controller.signal.aborted
        ? "Проверка прервана; выполняется очистка Docker."
        : "Ошибка подготовки стенда; подробности скрыты."
    )
    exit = controller.signal.aborted ? 130 : 1
  } finally {
    if (attempted) {
      const stopped = await docker("docker-stop", ["stop", "--time", "5", name], {}, false)
      const removed = await docker("docker-rm", ["rm", "-f", name], {}, false)
      cleanupFailed = Boolean(removed.code)
      if (cleanupFailed) io.error(`Не удалось удалить контейнер ${name}; проверьте docker ps -a.`)
      else if (stopped.code) io.log("Контейнер удалён; остановка вернула ошибку.")
    }
    signals.removeListener("SIGINT", interrupt)
    signals.removeListener("SIGTERM", interrupt)
  }
  return cleanupFailed ? 1 : exit
}
export async function main(args, env = process.env, io = { log: console.log, error: console.error }, deps = {}) {
  const flags = new Set(args.filter((x) => x.startsWith("--") && !x.includes("="))),
    allowed = new Set([
      "--skip-install",
      "--with-sql-suites",
      "--dry-run",
      "--i-know-this-is-a-throwaway-db",
      "--start-docker",
      "--ci-report-only",
      "--sql-suites-only",
      "--build-only",
      "--buildprod-only",
    ])
  if (
    [...flags].some((x) => !allowed.has(x)) ||
    args.some((x) => !x.startsWith("--")) ||
    args.some((x) => x.includes("=") && !x.startsWith("--database-url=") && !x.startsWith("--summary-file="))
  ) {
    io.error("Неизвестный аргумент.")
    return 2
  }
  const urls = args.filter((x) => x.startsWith("--database-url=")),
    summaries = args.filter((x) => x.startsWith("--summary-file=")),
    useDocker = flags.has("--start-docker")
  if (
    summaries.length > 1 ||
    (summaries.length === 1 && !summaries[0].slice("--summary-file=".length)) ||
    (useDocker &&
      (summaries.length ||
        flags.has("--ci-report-only") ||
        flags.has("--sql-suites-only") ||
        flags.has("--build-only") ||
        flags.has("--buildprod-only")))
  ) {
    io.error("Некорректные параметры отчёта.")
    return 2
  }
  const summaryPath = summaries.length ? summaries[0].slice("--summary-file=".length) : undefined
  if ((useDocker && urls.length) || (!useDocker && urls.length !== 1)) {
    io.error("Выберите ровно один из --start-docker и --database-url.")
    return 2
  }
  const url = useDocker
    ? "postgresql://postgres:placeholder@127.0.0.1:5432/scratch_test"
    : urls[0].slice("--database-url=".length)
  const ack = flags.has("--i-know-this-is-a-throwaway-db"),
    guard = validateTarget(url, {
      nodeEnv: env.NODE_ENV ?? "",
      vercelEnv: env.VERCEL_ENV ?? "",
      acknowledgeRemote: ack,
    })
  if (!guard.ok) {
    io.error(`Отказ защиты: ${guard.reason}.`)
    return 2
  }
  if (flags.has("--dry-run")) {
    if (useDocker) io.log("Docker: version → run postgres:16 → pg_isready → проверка → stop → rm (dry-run).")
    for (const line of DRY_RUN_PLAN) io.log(line)
    return 0
  }
  if (useDocker) return await dockerVerification(env, flags, io, deps)
  if (flags.has("--buildprod-only")) {
    const result = await runBuildProdCheck({ ...deps, url, env })
    if (result.error) {
      io.error(`Отказ защиты: ${result.error}.`)
      return 2
    }
    io.log("Production-сборки записаны в отчёт.")
    return result.ok || flags.has("--ci-report-only") ? 0 : 1
  }
  if (flags.has("--build-only")) {
    const result = await runBuildCheck({ ...deps, url, env })
    if (result.error) {
      io.error(`Отказ защиты: ${result.error}.`)
      return 2
    }
    io.log("Сборка записана в отчёт.")
    return result.ok || flags.has("--ci-report-only") ? 0 : 1
  }
  if (flags.has("--sql-suites-only")) {
    if (!flags.has("--with-sql-suites")) {
      io.error("SQL-наборы требуют явного разрешения.")
      return 2
    }
    const result = await runSqlSuites({ ...deps, url, env })
    if (result.error) {
      io.error(`Отказ защиты: ${result.error}.`)
      return 2
    }
    io.log("SQL-наборы записаны в отчёт.")
    return result.ok || flags.has("--ci-report-only") ? 0 : 1
  }
  const r = await runVerification({
    ...deps,
    url,
    acknowledgeRemote: ack,
    env,
    skipInstall: flags.has("--skip-install"),
    withSqlSuites: flags.has("--with-sql-suites"),
    summaryPath,
  })
  io.log(
    `Отчёт: ${deps.reportPath ?? "artifacts/real-env-report.md"}; ${r.ok ? "PASS" : "есть ошибки или ограничения"}`
  )
  return r.ok || (flags.has("--ci-report-only") && r.steps.length === 9) ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code
    })
    .catch(() => {
      console.error("Ошибка проверки; подробности не выведены во избежание утечки секретов.")
      process.exitCode = 1
    })
