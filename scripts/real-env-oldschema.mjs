// v16 partial diagnostic: ONLY a disposable local scratch_oldschema database.
// It intentionally reports FAIL until the complete baseline/flag/mutation HTTP
// matrix is implemented. Never use this script against an existing database.
import { randomBytes } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import pg from "pg"
import {
  exerciseOldSchemaHttp,
  compareOldSchemaHttp,
  compareHttpBodies,
  volatileFields,
  expectedHttpStatus,
} from "./real-env-oldschema-http.mjs"
import {
  ROOT,
  buildObjects,
  dropBuildSql,
  makeRedactor,
  postgresSchema,
  scrubEnv,
  spawnRunner,
  validateTarget,
} from "./real-env-verify.mjs"

export function validateOldSchemaTarget(raw, env = {}) {
  const guard = validateTarget(raw, { nodeEnv: env.NODE_ENV ?? "", vercelEnv: env.VERCEL_ENV ?? "" })
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    return false
  }
  return Boolean(
    guard.ok &&
    ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname) &&
    ["/scratch_old_base", "/scratch_old_branch", "/scratch_new_tables"].includes(parsed.pathname) &&
    !parsed.search &&
    !parsed.hash &&
    (!env.DATABASE_URL || env.DATABASE_URL === raw) &&
    (!env.DIRECT_URL || env.DIRECT_URL === raw)
  )
}
export async function isEmptyOldSchema(url) {
  if (!validateOldSchemaTarget(url, { NODE_ENV: process.env.NODE_ENV, VERCEL_ENV: process.env.VERCEL_ENV }))
    throw Error("scratch_oldschema_local_only")
  const client = new pg.Client({ connectionString: url })
  try {
    await client.connect()
    const { rows } = await client.query(
      `SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema' AND c.relkind IN ('r','p','v','m','S','i') UNION ALL SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema' UNION ALL SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema' AND t.typtype IN ('e','d','r','m') AND t.typrelid=0 LIMIT 1`
    )
    return rows.length === 0
  } finally {
    await client.end().catch(() => {})
  }
}
export async function runOldSchema({
  url,
  baselineUrl,
  newTablesUrl,
  env = process.env,
  runner = spawnRunner,
  probe = isEmptyOldSchema,
  reportPath = path.join(ROOT, "artifacts/real-env-report.md"),
} = {}) {
  if (
    !validateOldSchemaTarget(url, env) ||
    !validateOldSchemaTarget(baselineUrl, { NODE_ENV: env.NODE_ENV, VERCEL_ENV: env.VERCEL_ENV }) ||
    new URL(url).pathname !== "/scratch_old_branch" ||
    new URL(baselineUrl).pathname !== "/scratch_old_base"
  )
    return { ok: false, error: "scratch_oldschema_local_only" }
  const b = new URL(baselineUrl),
    a = new URL(url)
  if (a.protocol !== b.protocol || a.host !== b.host || a.username !== b.username || a.password !== b.password)
    return { ok: false, error: "scratch_oldschema_local_only" }
  if (newTablesUrl) {
    if (!validateOldSchemaTarget(newTablesUrl, { NODE_ENV: env.NODE_ENV, VERCEL_ENV: env.VERCEL_ENV }))
      return { ok: false, error: "scratch_oldschema_local_only" }
    const n = new URL(newTablesUrl)
    if (
      n.pathname !== "/scratch_new_tables" ||
      a.protocol !== n.protocol ||
      a.host !== n.host ||
      a.username !== n.username ||
      a.password !== n.password
    )
      return { ok: false, error: "scratch_oldschema_local_only" }
  }
  const redactBranch = makeRedactor(url, env),
    redactBase = makeRedactor(baselineUrl, env),
    redact = (x) => redactBase(redactBranch(x)),
    safe = scrubEnv(env)
  for (const key of Object.keys(safe)) if (/^(ROUTE_|NEXT_PUBLIC_ROUTE_|VERCEL)/.test(key)) delete safe[key]
  delete safe.OLD_BASE_DATABASE_URL
  const db = { DATABASE_URL: url, DIRECT_URL: url },
    guard = path.join(ROOT, "tests/support/offline-network-guard.cjs"),
    fixedClock = path.join(ROOT, "scripts/real-env-fixed-clock.cjs")
  const run = async (step, cmd, args, { input, extra = {}, cwd = ROOT } = {}) => {
    const result = await runner({
      step,
      command: cmd,
      args,
      input,
      cwd,
      env: { ...safe, ...db, ...extra },
      timeoutMs: 900000,
    })
    return { code: result.code, output: redact(result.output ?? "") }
  }
  const logs = []
  let tmp
  const evidence = {
    separateDatabases: false,
    contentCompared: false,
    flagPathsOld: false,
    flagPathsNew: false,
    observationFallback: false,
    flags: [],
    bodyCoverage: false,
    statusesOK: false,
    lmPagesOK: false,
    bodyDifferences: [],
  }
  const flagMatrix = new Map()
  let newContact, newImport, newCounts
  try {
    if (!(await probe(url)) || !(await probe(baselineUrl)) || (newTablesUrl && !(await probe(newTablesUrl))))
      throw Error("Каталог не пуст; db push, DROP и сборка запрещены")
    logs.push("Каталоги scratch_old_branch и scratch_old_base пусты: PASS")
    const old = await run("11-baseline-schema", "git", [
      "show",
      "2f8e6eea7fd5bb7b8c78c460b6b8a20d61df502c:prisma/schema.prisma",
    ])
    if (old.code) throw Error("Схема baseline недоступна в checkout")
    tmp = mkdtempSync(path.join(tmpdir(), "old-schema-v16-"))
    const schema = path.join(tmp, "schema.prisma")
    writeFileSync(schema, postgresSchema(old.output))
    const cli = path.join(ROOT, "node_modules/prisma/build/index.js")
    const objects = buildObjects()
    if (!objects.tables.length) throw Error("Список build-SQL объектов пуст; DROP запрещён")
    for (const target of [url, baselineUrl, ...(newTablesUrl ? [newTablesUrl] : [])]) {
      const targetEnv = { DATABASE_URL: target, DIRECT_URL: target }
      const push = await run("11-push", process.execPath, [cli, "db", "push", "--skip-generate", "--schema", schema], {
        extra: targetEnv,
      })
      if (push.code) throw Error("db push старой схемы: FAIL\n" + push.output.split("\n").slice(-25).join("\n"))
      const drop = await run("11-drop", process.execPath, [cli, "db", "execute", "--stdin", "--url", target], {
        input: dropBuildSql(objects),
        extra: targetEnv,
      })
      if (drop.code) throw Error("R4 DROP: FAIL\n" + drop.output.split("\n").slice(-25).join("\n"))
    }
    logs.push("Обе базы: db push схемы 2f8e6ee и R4 DROP объектов пяти build-SQL: PASS")
    const build = await run("11-build", "npm", ["run", "build"], {
      extra: {
        NODE_ENV: undefined,
        VERCEL_ENV: "production",
        NODE_OPTIONS: `--require=${guard} --require=${path.join(ROOT, "tests/support/production-build-trace.cjs")}`,
      },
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
    const buildOk =
      build.code === 0 &&
      required.every((x) => entries.includes(x)) &&
      !/migration skipped|protection skipped/i.test(build.output)
    logs.push(
      `Production build ветки на старой схеме: ${buildOk ? "PASS" : "FAIL"}; deploy: ${entries.join(", ") || "нет"}`
    )
    if (!buildOk) throw Error(build.output.split("\n").slice(-35).join("\n"))
    // Disposable credentials are never printed. Two tenants use the same old
    // schema so neither scenario can mutate the other tenant's fixture.
    const secret = randomBytes(32).toString("hex"),
      password = randomBytes(24).toString("hex"),
      fixtureNow = "2026-12-28T10:00:00.000Z"
    const seed = async (prefix, target = url) =>
      run(
        "11-seed-" + prefix,
        process.execPath,
        [
          "--import",
          path.join(ROOT, "tests/support/node-typescript-offline-111.mjs"),
          path.join(ROOT, "scripts/real-env-oldschema-seed.mjs"),
        ],
        {
          extra: {
            DATABASE_URL: target,
            DIRECT_URL: target,
            V16_TEST_PASSWORD: password,
            V16_FIXTURE_PREFIX: prefix,
            V16_FIXTURE_NOW: fixtureNow,
            V19_FIXED_NOW: fixtureNow,
            NODE_OPTIONS: `--require=${guard} --require=${fixedClock}`,
          },
        }
      )
    const firstSeed = await seed("v16")
    if (firstSeed.code) throw Error("Тестовые данные ветки: FAIL (seed не завершился)")
    logs.push("Тестовые данные ветки созданы только в scratch_old_branch: PASS")
    if (newTablesUrl) {
      const newBuild = await run("11-new-build", "npm", ["run", "build"], {
        extra: {
          DATABASE_URL: newTablesUrl,
          DIRECT_URL: newTablesUrl,
          NODE_ENV: undefined,
          VERCEL_ENV: "production",
          NODE_OPTIONS: `--require=${guard} --require=${path.join(ROOT, "tests/support/production-build-trace.cjs")}`,
        },
      })
      const newEntries = [
        ...new Set([...newBuild.output.matchAll(/\[10b\] deploy-entry (deploy-[a-z-]+\.mjs)/g)].map((m) => m[1])),
      ]
      if (
        newBuild.code ||
        !required.every((x) => newEntries.includes(x)) ||
        /migration skipped|protection skipped/i.test(newBuild.output)
      )
        throw Error("Production build scratch_new_tables: FAIL")
      const newSeed = await seed("v16", newTablesUrl)
      if (newSeed.code) throw Error("Данные scratch_new_tables: FAIL")
      const draft = await run(
        "11-new-draft",
        process.execPath,
        [cli, "db", "execute", "--file", path.join(ROOT, "docs/draft-new-tables.sql"), "--url", newTablesUrl],
        { extra: { DATABASE_URL: newTablesUrl, DIRECT_URL: newTablesUrl } }
      )
      if (draft.code)
        throw Error(
          "Черновик SQL только на scratch_new_tables: FAIL\n" + draft.output.split("\n").slice(-12).join("\n")
        )
      logs.push(
        "scratch_new_tables: тот же db push, R4, build, seed; черновик четырёх новых таблиц применён только там: PASS"
      )
    } else logs.push("scratch_new_tables не предоставлена: матрица новых таблиц не проверена")
    const appEnv = { ...safe, ...db, NODE_ENV: "production", AUTH_SECRET: secret, NODE_OPTIONS: `--require=${guard}` }
    const comparisonEnv = {
      ...appEnv,
      V19_FIXED_NOW: fixtureNow,
      NODE_OPTIONS: `--require=${guard} --require=${fixedClock}`,
    }
    logs.push(
      "Часы сравнительного стенда: " +
        fixtureNow +
        " (Date.now и new Date без аргументов; время PostgreSQL и performance не заморожены)"
    )
    const branch = await exerciseOldSchemaHttp({ root: ROOT, env: comparisonEnv, prefix: "v16", password })
    const format = (r) =>
      `${r.method} ${r.path}: HTTP ${r.status || "нет"}${r.outcome ? "; " + r.outcome : ""}${r.code ? "; код: " + r.code : ""}${r.error ? "; ошибка: " + r.error : ""}`
    logs.push("HTTP ветки:\n" + branch.map(format).join("\n"))

    // Archive, never checkout/switch a branch. The baseline uses exactly the
    // same lockfile and a temporary local copy of installed dependencies.
    const baseline = path.join(tmp, "baseline"),
      archive = path.join(tmp, "baseline.tar")
    const archived = await run("11-baseline-archive", "git", [
      "archive",
      "--format=tar",
      "-o",
      archive,
      "2f8e6eea7fd5bb7b8c78c460b6b8a20d61df502c",
    ])
    if (archived.code) throw Error("Baseline исходники недоступны")
    mkdirSync(baseline)
    const extracted = await run("11-baseline-extract", "tar", ["-xf", archive, "-C", baseline])
    if (extracted.code) throw Error("Baseline архив не распакован")
    if (
      readFileSync(path.join(ROOT, "package-lock.json"), "utf8") !==
      readFileSync(path.join(baseline, "package-lock.json"), "utf8")
    )
      throw Error("Baseline lockfile отличается; совместное использование зависимостей запрещено")
    const copied = await run("11-baseline-dependencies", "cp", ["-a", path.join(ROOT, "node_modules"), baseline])
    if (copied.code) throw Error("Не удалось скопировать зависимости baseline")
    const baselineSeed = await seed("v16", baselineUrl)
    if (baselineSeed.code) throw Error("Тестовые данные baseline: FAIL (seed не завершился)")
    const oldBuild = await run("11-baseline-build", "npm", ["run", "build"], {
      cwd: baseline,
      extra: {
        DATABASE_URL: baselineUrl,
        DIRECT_URL: baselineUrl,
        NODE_ENV: undefined,
        VERCEL_ENV: "production",
        NODE_OPTIONS: `--require=${guard} --require=${path.join(ROOT, "tests/support/production-build-trace.cjs")}`,
      },
    })
    const oldEntries = [
      ...new Set([...oldBuild.output.matchAll(/\[10b\] deploy-entry (deploy-[a-z-]+\.mjs)/g)].map((m) => m[1])),
    ]
    if (
      oldBuild.code ||
      !required.every((x) => oldEntries.includes(x)) ||
      /migration skipped|protection skipped/i.test(oldBuild.output)
    )
      throw Error("Production build baseline: FAIL\n" + oldBuild.output.split("\n").slice(-25).join("\n"))
    logs.push("Production build baseline на отдельной старой БД: PASS")
    const oldHttp = await exerciseOldSchemaHttp({
      root: baseline,
      env: { ...comparisonEnv, DATABASE_URL: baselineUrl, DIRECT_URL: baselineUrl },
      prefix: "v16",
      password,
    })
    logs.push("HTTP baseline:\n" + oldHttp.map(format).join("\n"))
    evidence.separateDatabases = true
    const reportRedact = (x) => redact(String(x)).split(secret).join("[REDACTED]").split(password).join("[REDACTED]")
    const allowlist = JSON.parse(readFileSync(path.join(ROOT, "docs/route-builder-additive-fields.json"), "utf8"))
    const bodies = compareHttpBodies(branch, oldHttp, { redact: reportRedact, allowlist })
    logs.push(
      "Нормализуемые JSON-поля: " +
        volatileFields.join(", ") +
        "; имена ключей сохраняются; id сопоставляются по первому появлению с проверкой ссылок; порядок массивов сохраняется. HTML: сравниваются нормализованная разметка, видимый текст и число static-ссылок; удаляется только перечисленный шум buildId, hashes, nonce, dpl и RSC/Flight."
    )
    logs.push("Сопоставление тел: " + JSON.stringify(bodies))
    const baselinePlan = oldHttp.find((row) => row.method === "POST" && row.path === "/api/logist/routing/plan")
    if (baselinePlan?.status === 200 && baselinePlan.response?.kind === "json")
      logs.push("V19_BASELINE_PLAN_FIXTURE: " + reportRedact(JSON.stringify(baselinePlan.response.value)))
    const golden = JSON.parse(
      readFileSync(path.join(ROOT, "tests/fixtures/route-plan-baseline-2f8e6ee-fixed.json"), "utf8")
    )
    const goldenRow = {
      method: "POST",
      path: "/api/logist/routing/plan",
      status: 200,
      response: { kind: "json", value: golden },
    }
    const goldenComparison = compareHttpBodies(
      branch.filter((row) => row.method === goldenRow.method && row.path === goldenRow.path),
      [goldenRow],
      { redact: reportRedact, allowlist }
    )
    const branchPlan = branch.find((row) => row.method === goldenRow.method && row.path === goldenRow.path)
    const goldenExact =
      branchPlan?.status === 200 &&
      branchPlan.response?.kind === "json" &&
      goldenComparison.compared === 1 &&
      !goldenComparison.missing.length &&
      !goldenComparison.different.length
    logs.push(
      "Golden полный JSON без флагов (baseline 2f8e6ee, фиксированное время): совпадение с allowlist=" +
        goldenExact +
        "; диагностические отличия=" +
        JSON.stringify(goldenComparison)
    )
    evidence.contentCompared = bodies.compared >= 25 && !bodies.missing.length && !bodies.different.length
    const comparison = compareOldSchemaHttp(branch, oldHttp)
    logs.push("Сопоставление HTTP статусов и ok/success: " + JSON.stringify(comparison) + "; пропуски не являются PASS")
    evidence.bodyCoverage = bodies.compared >= 25 && !bodies.missing.length
    // No unreviewed difference is implicitly assigned an acceptable class.
    evidence.bodyDifferences = bodies.different.map((item) => ({
      request: item.request,
      classification: null,
      proof: null,
    }))
    if (
      !goldenExact ||
      goldenComparison.compared !== 1 ||
      goldenComparison.missing.length ||
      goldenComparison.different.length
    )
      evidence.bodyDifferences.push({ request: "golden plan", classification: null, proof: null })
    evidence.statusesOK =
      branch.every((row) => row.method !== "СКИП" && Number.isInteger(row.status) && expectedHttpStatus(row)) &&
      oldHttp.every((row) => row.method !== "СКИП" && Number.isInteger(row.status) && expectedHttpStatus(row)) &&
      !comparison.regression.length &&
      !comparison.missing.length
    const paths = []
    const walkLm = (dir, relative = "") => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walkLm(path.join(dir, entry.name), relative + "/" + entry.name)
        else if (entry.name === "page.tsx") paths.push("/lm" + relative)
      }
    }
    walkLm(path.join(ROOT, "app/lm"))
    const resolvePage = (template) =>
      template
        .replace("[driverId]", "v16-driver")
        .replace(
          "[id]",
          template.startsWith("/lm/clients/")
            ? "v16-client"
            : template.startsWith("/lm/drivers/")
              ? "v16-driver"
              : template.startsWith("/lm/fleet/")
                ? "v16-vehicle"
                : template.startsWith("/lm/orders/")
                  ? "v16-order"
                  : "v16-route"
        )
    const pageChecks = paths.map((template) => ({ method: "GET", path: resolvePage(template), reportPath: template }))
    const pageResults = await exerciseOldSchemaHttp({
      root: ROOT,
      env: comparisonEnv,
      prefix: "v16",
      password,
      full: false,
      checks: pageChecks,
    })
    logs.push("Страницы /lm и вложенные (параметры — синтетические ID):\n" + pageResults.map(format).join("\n"))
    evidence.lmPagesOK =
      paths.length > 0 &&
      paths.every((p) => {
        const row = pageResults.find((r) => r.path === p)
        return row && row.status >= 200 && row.status < 500
      })

    // Re-generate the branch client before the subsequent feature probes.
    const restore = await run(
      "11-restore-client",
      process.execPath,
      [path.join(ROOT, "scripts/prisma-schema.mjs"), "generate"],
      { extra: { NODE_OPTIONS: `--require=${guard}` } }
    )
    if (restore.code) throw Error("Не удалось восстановить Prisma Client ветки")
    if (newTablesUrl) {
      const newEnv = {
        ...appEnv,
        DATABASE_URL: newTablesUrl,
        DIRECT_URL: newTablesUrl,
        ROUTE_MANUAL_ORDER_CONTACTS: "1",
      }
      const contacts = await exerciseOldSchemaHttp({
        root: ROOT,
        env: newEnv,
        prefix: "v16",
        password,
        full: false,
        checks: [
          { method: "PUT", path: "/api/orders/v16-order/manual-contact", body: { phone: "+79991112233" } },
          { method: "GET", path: "/api/orders/v16-order/manual-contact" },
        ],
      })
      logs.push("scratch_new_tables: ручной контакт PUT/GET\n" + contacts.map(format).join("\n"))
      const contactGet = contacts.findLast((r) => r.method === "GET" && r.path.endsWith("/manual-contact"))
      newContact = {
        executed: !!contactGet?.status,
        proof:
          contactGet?.status === 200 &&
          contactGet.response?.value?.origin === "MANUAL" &&
          contactGet.response?.value?.phone === "+79991112233",
      }
      logs.push("Признак контакта: " + JSON.stringify(newContact))
      const day = new Date(Date.parse(fixtureNow) + 3 * 86400000).toISOString().slice(0, 10)
      const csv = `откуда;куда;дата погрузки с;вес т;ставка ₽;внешний номер\nЯрославль;Нижний Новгород;${day};4;75000;v18-import-1`
      const imported = await exerciseOldSchemaHttp({
        root: ROOT,
        env: {
          ...appEnv,
          DATABASE_URL: newTablesUrl,
          DIRECT_URL: newTablesUrl,
          ROUTE_MANUAL_IMPORT: "1",
          ROUTE_MANUAL_IMPORT_STORE: "1",
        },
        prefix: "v16",
        password,
        full: false,
        checks: [
          { method: "POST", path: "/api/logist/routing/manual-import", body: csv, contentType: "text/csv" },
          { method: "GET", path: "/api/logist/routing/manual-import" },
        ],
      })
      logs.push("scratch_new_tables: импорт POST/GET\n" + imported.map(format).join("\n"))
      const getImport = imported.findLast((r) => r.method === "GET" && r.path.endsWith("/manual-import"))
      newImport = {
        executed: !!getImport?.status,
        proof:
          getImport?.status === 200 &&
          getImport.response?.value?.stored === true &&
          Array.isArray(getImport.response?.value?.accepted) &&
          getImport.response.value.accepted.length > 0,
      }
      logs.push("Признак импорта: " + JSON.stringify(newImport))
      const client = new pg.Client({ connectionString: newTablesUrl })
      try {
        await client.connect()
        const count = await client.query(
          'SELECT (SELECT count(*)::int FROM "ManualOrderContact" WHERE "organizationId"=$1) AS contacts, (SELECT count(*)::int FROM "ManualImportedLoad" WHERE "organizationId"=$1) AS imports',
          ["v16-org"]
        )
        newCounts = count.rows[0]
        logs.push("Количество строк своей организации: " + JSON.stringify(newCounts))
      } finally {
        await client.end()
      }
    }
    const flagsSeed = await seed("v16flags")
    if (flagsSeed.code) throw Error("Тестовые данные флагов: FAIL (seed не завершился)")
    const safeFlags = {
      ROUTE_PRELIMINARY_MODE: "1",
      ROUTE_COMMERCIAL_MODE: "1",
      ROUTE_RATE_ESTIMATE: "1",
      ROUTE_LABOUR_ADVISORY: "1",
      ROUTE_LABOUR_ENFORCE: "1",
      ROUTE_LEG_RECALC: "1",
      ROUTE_LOGIST_ACTIONS: "1",
      ROUTE_MANUAL_IMPORT: "1",
    }
    const flagRun = await exerciseOldSchemaHttp({
      root: ROOT,
      env: { ...appEnv, ...safeFlags },
      prefix: "v16flags",
      password,
    })
    logs.push(
      "HTTP с перечисленными флагами без новых таблиц (не является подтверждением безопасности): " +
        Object.keys(safeFlags).join(", ") +
        "\n" +
        flagRun.map(format).join("\n")
    )
    const manual = await exerciseOldSchemaHttp({
      root: ROOT,
      env: { ...appEnv, ROUTE_MANUAL_ORDER_CONTACTS: "1" },
      prefix: "v16flags",
      password,
      full: false,
      checks: [
        { method: "GET", path: "/api/orders/v16flags-order/manual-contact" },
        {
          method: "POST",
          path: "/api/logist/routing/plan",
          body: {
            source: "orders",
            selectedIds: ["v16flags-order"],
            contactableOnly: true,
            vehicleId: "v16flags-vehicle",
          },
        },
      ],
    })
    logs.push("HTTP с ROUTE_MANUAL_ORDER_CONTACTS=1:\n" + manual.map(format).join("\n"))
    const oldContact = manual.find((r) => r.path.endsWith("/manual-contact"))
    if (oldContact && newContact) {
      newContact.proof &&= Number(newCounts?.contacts) > 0
      flagMatrix.set("ROUTE_MANUAL_ORDER_CONTACTS", {
        name: "ROUTE_MANUAL_ORDER_CONTACTS",
        old: { executed: !!oldContact.status, status: oldContact.status, code: oldContact.code },
        new: newContact,
      })
    }
    const oldDay = new Date(Date.parse(fixtureNow) + 3 * 86400000).toISOString().slice(0, 10)
    const oldCsv = `откуда;куда;дата погрузки с;вес т;ставка ₽;внешний номер\nЯрославль;Нижний Новгород;${oldDay};4;75000;v18-import-1`
    const oldImport = await exerciseOldSchemaHttp({
      root: ROOT,
      env: { ...appEnv, ROUTE_MANUAL_IMPORT: "1" },
      prefix: "v16flags",
      password,
      full: false,
      checks: [{ method: "POST", path: "/api/logist/routing/manual-import", body: oldCsv, contentType: "text/csv" }],
    })
    logs.push("HTTP ROUTE_MANUAL_IMPORT=1, POST text/csv, без хранения:\n" + oldImport.map(format).join("\n"))
    const oldImportPost = oldImport.find((r) => r.method === "POST" && r.path.endsWith("/manual-import"))
    if (oldImportPost && newImport) {
      const body = oldImportPost.response?.value
      const oldProof =
        oldImportPost.status === 200 && body?.ok === true && Array.isArray(body.accepted) && body.accepted.length > 0
      if (oldProof)
        flagMatrix.set("ROUTE_MANUAL_IMPORT", {
          name: "ROUTE_MANUAL_IMPORT",
          old: { executed: true, status: oldImportPost.status },
          new: newImport,
        })
    }
    const stored = await exerciseOldSchemaHttp({
      root: ROOT,
      env: { ...appEnv, ROUTE_MANUAL_IMPORT: "1", ROUTE_MANUAL_IMPORT_STORE: "1" },
      prefix: "v16flags",
      password,
      full: false,
      checks: [
        { method: "POST", path: "/api/logist/routing/manual-import", body: oldCsv, contentType: "text/csv" },
        { method: "GET", path: "/api/logist/routing/manual-import" },
      ],
    })
    logs.push("HTTP с ROUTE_MANUAL_IMPORT=1, ROUTE_MANUAL_IMPORT_STORE=1:\n" + stored.map(format).join("\n"))
    const oldStore = stored.find((r) => r.path.endsWith("/manual-import"))
    if (oldStore && newImport) {
      newImport.proof &&= Number(newCounts?.imports) > 0
      flagMatrix.set("ROUTE_MANUAL_IMPORT_STORE", {
        name: "ROUTE_MANUAL_IMPORT_STORE",
        old: { executed: !!oldStore.status, status: oldStore.status, code: oldStore.code },
        new: newImport,
      })
    }
    const discovery = await exerciseOldSchemaHttp({
      root: ROOT,
      env: {
        ...appEnv,
        ROUTE_ORG_CACHE_DISCOVERY: "1",
        ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY: "1",
        ROUTE_PRELIMINARY_MODE: "1",
        ATI_BOARDS_OBSERVATIONS: "1",
      },
      prefix: "v16flags",
      password,
      full: false,
      checks: [
        {
          method: "POST",
          path: "/api/logist/routing/plan",
          body: {
            source: "ati",
            selectedIds: ["v16flags-cache"],
            candidateScope: "ORG_CACHE_DISCOVERY",
            preliminaryMode: true,
          },
        },
      ],
    })
    logs.push("HTTP discovery/observations в production NODE_ENV:\n" + discovery.map(format).join("\n"))
    const probeSeed = await seed("v16probe")
    if (probeSeed.code) throw Error("Тестовые данные отдельных флагов: FAIL (seed не завершился)")
    for (const [mode, target] of [["old", url], ...(newTablesUrl ? [["new", newTablesUrl]] : [])]) {
      const observation = await run(
        "11-observations-" + mode,
        process.execPath,
        [
          "--import",
          path.join(ROOT, "tests/support/node-typescript-offline-111.mjs"),
          path.join(ROOT, "scripts/real-env-observation-v18.mjs"),
        ],
        {
          extra: {
            DATABASE_URL: target,
            DIRECT_URL: target,
            NODE_ENV: "test",
            V18_PROBE_MODE: mode,
            NODE_OPTIONS: `--require=${guard}`,
          },
        }
      )
      logs.push(
        "PostgreSQL observations " +
          mode +
          ": " +
          (observation.code ? "FAIL" : "результат") +
          "\n" +
          observation.output.trim()
      )
    }
    // Actual opt-in parameters and observable response markers; do not infer a
    // flag's execution from a 200. Both databases get equivalent requests.
    for (const [label, target, prefix] of [
      ["old", url, "v16probe"],
      ...(newTablesUrl ? [["new", newTablesUrl, "v16"]] : []),
    ]) {
      const active = {
        ROUTE_PRELIMINARY_MODE: "1",
        ROUTE_COMMERCIAL_MODE: "1",
        ROUTE_RATE_ESTIMATE: "1",
        ROUTE_LABOUR_ADVISORY: "1",
        ROUTE_LABOUR_ENFORCE: "1",
        ROUTE_LEG_RECALC: "1",
        ROUTE_LOGIST_ACTIONS: "1",
      }
      const body = {
        source: "orders",
        selectedIds: [`${prefix}-order`],
        vehicleId: `${prefix}-vehicle`,
        preliminaryMode: true,
        commercialMode: true,
        confirmedPickupIds: [`${prefix}-order`],
      }
      const rows = await exerciseOldSchemaHttp({
        root: ROOT,
        env: { ...appEnv, DATABASE_URL: target, DIRECT_URL: target, ...active },
        prefix,
        password,
        full: false,
        checks: [
          { method: "POST", path: "/api/logist/routing/plan", body },
          { method: "POST", path: "/api/logist/routing/recalculate", body: {} },
        ],
      })
      const value = rows.find((x) => x.path === "/api/logist/routing/plan")?.response?.value ?? {}
      const markers = {
        ROUTE_PRELIMINARY_MODE: value.preliminaryMode === true,
        ROUTE_COMMERCIAL_MODE: Object.hasOwn(value, "commercial"),
        ROUTE_LEG_RECALC: value.legRecalcEnabled === true,
        ROUTE_LOGIST_ACTIONS: Array.isArray(value.actions),
        ROUTE_LABOUR_ADVISORY:
          Array.isArray(value.perVehicle) && value.perVehicle.some((x) => (x.variants ?? []).some((v) => v.advisory)),
        ROUTE_LABOUR_ENFORCE:
          Array.isArray(value.perVehicle) &&
          value.perVehicle.some((x) => x.stats && Object.hasOwn(x.stats, "labourFilter")),
        ROUTE_RATE_ESTIMATE: JSON.stringify(value.commercial ?? {}).includes("rateEstimate"),
      }
      const planResult = rows.find((x) => x.path === "/api/logist/routing/plan")
      for (const name of Object.keys(markers)) {
        const row = flagMatrix.get(name) ?? { name }
        if (label === "old" && markers[name] === true)
          row.old = { executed: !!planResult?.status, status: planResult?.status }
        if (label === "new")
          row.new =
            markers[name] === true
              ? { executed: !!planResult?.status, proof: true }
              : { executed: !!planResult?.status, proof: false, reason: "наблюдаемый признак не получен" }
        flagMatrix.set(name, row)
      }
      logs.push(
        "Параметры: POST /api/logist/routing/plan " +
          JSON.stringify(body) +
          "; POST /api/logist/routing/recalculate {} (" +
          label +
          ")\n" +
          rows.map(format).join("\n") +
          "\nНаблюдаемые признаки: " +
          JSON.stringify(markers) +
          "; false означает не доказано."
      )
    }
    // Attempt a real prefix recalculation with only its flag enabled. The
    // confirmed stops and planning instant come from this server's own plan.
    for (const [label, target, prefix] of [
      ["old", url, "v16probe"],
      ...(newTablesUrl ? [["new", newTablesUrl, "v16"]] : []),
    ]) {
      const selectedIds = [`${prefix}-order`, `${prefix}-cache`],
        vehicleId = `${prefix}-vehicle`
      // One completed order leaves the independently selected cache load for continuation.
      const planBody = { source: "orders", selectedIds: [`${prefix}-order`], vehicleId, horizonHours: 168 }
      let recalcBody
      const rows = await exerciseOldSchemaHttp({
        root: ROOT,
        env: { ...appEnv, DATABASE_URL: target, DIRECT_URL: target, ROUTE_LEG_RECALC: "1" },
        prefix,
        password,
        full: false,
        checks: [
          { method: "POST", path: "/api/logist/routing/plan", body: planBody },
          {
            method: "POST",
            path: "/api/logist/routing/recalculate",
            body: (results) => {
              const value = results.find((x) => x.path === "/api/logist/routing/plan")?.response?.value
              const currentPlan = value?.perVehicle?.[0]?.recommended
              recalcBody = {
                selectedIds,
                vehicleId,
                planStartAt: value?.planStartAt,
                planOptions: { source: "both", horizonHours: 168 },
                currentPlan,
                confirmedLegs: Array.from(
                  { length: (currentPlan?.stops ?? []).filter((stop) => stop.kind === "unload").length },
                  (_, index) => index + 1
                ),
                rejectedIds: [],
              }
              return recalcBody
            },
          },
        ],
      })
      const attempt = rows.find((x) => x.path === "/api/logist/routing/recalculate")
      logs.push(
        "Изолированный ROUTE_LEG_RECALC (" +
          label +
          "): план " +
          JSON.stringify(planBody) +
          "; пересчёт " +
          JSON.stringify(recalcBody) +
          "\n" +
          rows.map(format).join("\n") +
          "\nТело пересчёта: " +
          JSON.stringify(attempt?.response?.value ?? null)
      )
    }
    for (const flag of [
      "ROUTE_PRELIMINARY_MODE",
      "ROUTE_COMMERCIAL_MODE",
      "ROUTE_RATE_ESTIMATE",
      "ROUTE_LABOUR_ADVISORY",
      "ROUTE_LABOUR_ENFORCE",
      "ROUTE_LEG_RECALC",
      "ROUTE_LOGIST_ACTIONS",
      "ROUTE_MANUAL_IMPORT",
      "ROUTE_MANUAL_IMPORT_STORE",
      "ROUTE_MANUAL_ORDER_CONTACTS",
      "ROUTE_ORG_CACHE_DISCOVERY",
      "ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY",
      "ATI_BOARDS_OBSERVATIONS",
    ]) {
      const probe = await exerciseOldSchemaHttp({
        root: ROOT,
        env: { ...appEnv, [flag]: "1" },
        prefix: "v16probe",
        password,
        full: false,
        checks: [
          {
            method: "POST",
            path: "/api/logist/routing/plan",
            body: {
              source: "orders",
              selectedIds: ["v16probe-order"],
              vehicleId: "v16probe-vehicle",
              ...(flag === "ROUTE_MANUAL_ORDER_CONTACTS" ? { contactableOnly: true } : {}),
            },
          },
        ],
      })
      logs.push("HTTP только " + flag + "=1:\n" + probe.map(format).join("\n"))
    }
    for (const flag of [
      "NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE",
      "NEXT_PUBLIC_ROUTE_COMMERCIAL_MODE",
      "NEXT_PUBLIC_ROUTE_ORG_CACHE_DISCOVERY",
    ]) {
      const publicBuild = await run("11-public-build-" + flag, "npm", ["run", "build"], {
        extra: {
          NODE_ENV: undefined,
          VERCEL_ENV: "production",
          [flag]: "1",
          NODE_OPTIONS: `--require=${guard} --require=${path.join(ROOT, "tests/support/production-build-trace.cjs")}`,
        },
      })
      const observed = [
        ...new Set([...publicBuild.output.matchAll(/\[10b\] deploy-entry (deploy-[a-z-]+\.mjs)/g)].map((m) => m[1])),
      ]
      if (
        publicBuild.code ||
        !required.every((name) => observed.includes(name)) ||
        /migration skipped|protection skipped/i.test(publicBuild.output)
      ) {
        logs.push("Build " + flag + ": FAIL\n" + publicBuild.output.split("\n").slice(-20).join("\n"))
        continue
      }
      const publicHttp = await exerciseOldSchemaHttp({
        root: ROOT,
        env: { ...appEnv, [flag]: "1" },
        prefix: "v16probe",
        password,
        full: false,
        checks: [{ method: "GET", path: "/lm/routes/assistant" }],
      })
      logs.push("Build/HTTP " + flag + "=1 (браузер и гидратация не проверены):\n" + publicHttp.map(format).join("\n"))
    }
    evidence.flags = [...flagMatrix.values()]
    evidence.flagPathsOld = V18_SERVER_FLAGS.every((name) => {
      const row = flagMatrix.get(name)
      return validOldFlagResponse(name, row?.old)
    })
    evidence.flagPathsNew = V18_SERVER_FLAGS.every((name) => {
      const row = flagMatrix.get(name)
      return (
        row?.new?.executed === true &&
        (row.new.proof === true || (typeof row.new.reason === "string" && row.new.reason.trim().length > 0))
      )
    })
    logs.push("Собранные признаки флагов: " + JSON.stringify(evidence.flags))
    logs.push(
      "НЕ ВЫПОЛНЕНО: матрица реальных путей каждого флага на старой и новой схеме, неблокирующая запись observations и браузерное поведение. Неподтверждённые условия не считаются PASS."
    )
  } catch (error) {
    logs.push("Остановка шага 11: " + redact(error instanceof Error ? error.message : String(error)))
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  }
  const verdict = oldSchemaVerdictA(evidence),
    flagReport = flagEvidence11B(evidence.flags)
  logs.push("Условия шага 11a: " + JSON.stringify(verdict))
  logs.push(
    "11b: доказано " +
      flagReport.filter((x) => x.proven).length +
      " из " +
      V18_SERVER_FLAGS.length +
      "\n" +
      flagReport.map((x) => x.name + ": " + (x.proven ? "доказано" : "не доказано") + " — " + x.reason).join("\n")
  )
  const prior = readFileSync(reportPath, "utf8")
  if (!/\| 9\. Итог \|[^\n]*\n/.test(prior)) throw Error("missing report table")
  const status = verdict.ok ? "PASS" : "FAIL"
  const report = redact(
    prior.replace(
      /(\| 9\. Итог \|[^\n]*\n)/,
      `$1| 11. Старая схема и HTTP | ${status} | 0 |\n| 11a. Сравнение без флагов | ${status} | 0 |\n| 11b. Флаги (информация) | INFO | 0 |\n`
    ) +
      "\n## 11a и 11b. Старая схема и HTTP\n```\n" +
      logs.join("\n") +
      "\n```\n"
  )
  writeFileSync(reportPath, report)
  return { ok: verdict.ok, report }
}
export const V18_SERVER_FLAGS = [
  "ATI_BOARDS_OBSERVATIONS",
  "ROUTE_MANUAL_ORDER_CONTACTS",
  "ROUTE_MANUAL_IMPORT",
  "ROUTE_MANUAL_IMPORT_STORE",
  "ROUTE_ORG_CACHE_DISCOVERY",
  "ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY",
  "ROUTE_PRELIMINARY_MODE",
  "ROUTE_COMMERCIAL_MODE",
  "ROUTE_RATE_ESTIMATE",
  "ROUTE_LABOUR_ADVISORY",
  "ROUTE_LABOUR_ENFORCE",
  "ROUTE_LEG_RECALC",
  "ROUTE_LOGIST_ACTIONS",
]
export function oldSchemaVerdictA(evidence = {}) {
  const failed = ["separateDatabases", "bodyCoverage", "statusesOK", "lmPagesOK"].filter(
    (key) => evidence[key] !== true
  )
  if (
    !Array.isArray(evidence.bodyDifferences) ||
    evidence.bodyDifferences.some(
      (item) => !["а", "б", "в"].includes(item?.classification) || typeof item.proof !== "string" || !item.proof.trim()
    )
  )
    failed.push("bodyDifferences")
  return { ok: failed.length === 0, failed }
}
export function flagEvidence11B(flags = []) {
  return V18_SERVER_FLAGS.map((name) => {
    const row = flags.find((item) => item?.name === name)
    // The contact probe is independent on each schema; grouped plan markers
    // are not isolated flag executions and therefore do not prove a flag.
    const proven =
      name === "ROUTE_MANUAL_ORDER_CONTACTS" &&
      validOldFlagResponse(name, row?.old) &&
      row?.new?.executed === true &&
      row.new.proof === true
    return {
      name,
      proven,
      reason: proven
        ? "отдельный HTTP и строки организации"
        : "нет изолированного полного доказательства на двух схемах",
    }
  })
}

export function validOldFlagResponse(flag, old) {
  if (old?.executed !== true || !Number.isInteger(old.status)) return false
  if (old.status >= 100 && old.status < 500) return true
  return (
    old.status === 503 &&
    ((flag === "ROUTE_MANUAL_ORDER_CONTACTS" && old.code === "manual_contacts_unavailable") ||
      (flag === "ROUTE_MANUAL_IMPORT_STORE" &&
        ["manual_import_unavailable", "manual_store_unavailable"].includes(old.code)))
  )
}
export function oldSchemaVerdict(evidence = {}) {
  const names = ["separateDatabases", "contentCompared", "flagPathsOld", "flagPathsNew", "observationFallback"]
  const failed = names.filter((name) => evidence[name] !== true),
    limitations = []
  const flags = Array.isArray(evidence.flags) ? evidence.flags : []
  for (const flag of V18_SERVER_FLAGS) {
    const rows = flags.filter((item) => item?.name === flag)
    if (rows.length !== 1) {
      failed.push("flag:" + flag)
      continue
    }
    const row = rows[0]
    if (!validOldFlagResponse(flag, row.old)) {
      failed.push("old:" + flag)
      continue
    }
    if (row.new?.executed !== true) {
      failed.push("new:" + flag)
      continue
    }
    if (row.new.proof !== true) {
      if (typeof row.new.reason === "string" && row.new.reason.trim())
        limitations.push(flag + ": " + row.new.reason.trim())
      else failed.push("proof:" + flag)
    }
  }
  return limitations.length ? { ok: failed.length === 0, failed, limitations } : { ok: failed.length === 0, failed }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runOldSchema({
    url: process.env.DATABASE_URL ?? "",
    baselineUrl: process.env.OLD_BASE_DATABASE_URL ?? "",
    newTablesUrl: process.env.NEW_TABLES_DATABASE_URL ?? "",
  })
    .then((r) => {
      if (r.error) {
        console.error("Отказ защиты шага 11:", r.error)
        process.exitCode = 2
      }
    })
    .catch(() => {
      console.error("Шаг 11 не завершён")
      process.exitCode = 1
    })
}
