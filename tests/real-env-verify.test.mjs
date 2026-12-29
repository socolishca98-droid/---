import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  validateTarget,
  maskUrl,
  scrubEnv,
  main,
  DRY_RUN_PLAN,
  SQL_FILES,
  NODE_EXCLUDED,
  VITEST_SQL_EXCLUDED,
  parseTsc,
  runVerification,
  runSqlSuites,
  compareFailures,
  classifyBaselineFailures,
  compareTscBaseline,
  postgresSchema,
  DRAFT_TABLES,
  parseBuildObjects,
  buildObjects,
  dropBuildSql,
} from "../scripts/real-env-verify.mjs"
const local = "postgresql://user:pa%40ss@localhost:5432/test_db"
const env = {
  PATH: "/usr/bin",
  NODE_ENV: "test",
  ATI_TOKEN: "secretATI",
  OSRM_URL: "privateOSRM",
  PAYMENT_TOKEN: "paymentsecret",
  DATABASE_URL: "foreignurl",
}
const files = [
  "ok.test.mjs",
  "payment-ledger.test.mjs",
  "db-backup.test.mjs",
  "route-crew-postgres.test.mjs",
  "route-preparation-postgres.test.mjs",
]
function harness(options = {}) {
  const calls = [],
    reports = [],
    runner = async (input) => {
      calls.push(input)
      if (options.run) return options.run(input)
      return { code: 0, output: "ok" }
    }
  return {
    calls,
    reports,
    opts: {
      url: local,
      env,
      runner,
      files,
      prepareSchema: async () => "/tmp/fake/schema.prisma",
      reportPath: "fake-report",
      writeReport: async (p, s) => reports.push({ p, s }),
      ...options.opts,
    },
  }
}

test("SQL list matches ordered scripts actually called by the build script", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"))
  const build = pkg.scripts.build
  const scripts = [...build.matchAll(/node (scripts\/deploy-[a-z-]+\.mjs)/g)].map((x) => x[1])
  const found = scripts.flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/prisma\/deploy-migrations\/[\w.-]+\.sql/g)].map((x) => x[0])
  )
  assert.deepEqual(found, SQL_FILES)
})
test("guards reject invalid provider, nonlocal unsafe targets, production and nonempty DB", () => {
  for (const x of ["", "file:dev.db", "mysql://localhost/test", "postgresql:///test"])
    assert.equal(validateTarget(x).ok, false)
  for (const h of ["localhost", "127.0.0.1", "[::1]", "host.docker.internal"])
    assert.equal(validateTarget(`postgresql://u:p@${h}/db`).ok, true)
  assert.equal(validateTarget("postgresql://remote/test").ok, false)
  assert.equal(validateTarget("postgresql://remote/prod", { acknowledgeRemote: true }).ok, false)
  assert.equal(validateTarget("postgresql://remote/scratch", { acknowledgeRemote: true }).ok, true)
  assert.equal(validateTarget(local, { nodeEnv: "production" }).reason, "production_environment")
  assert.equal(validateTarget(local, { vercelEnv: "production" }).reason, "production_environment")
  assert.equal(validateTarget(local, { userTables: 1 }).reason, "database_not_empty")
  assert.equal(validateTarget(local, { userTables: 0 }).ok, true)
})
test("mask and scrub reject secret-bearing variables", () => {
  assert.doesNotMatch(maskUrl(local + "?token=secret#secret"), /pa%40ss|secret|user/)
  const safe = scrubEnv(env)
  assert.equal(safe.PATH, "/usr/bin")
  assert.equal(safe.OSRM_PUBLIC, "off")
  assert.equal(safe.ATI_BOARDS_OBSERVATIONS, "0")
  for (const k of ["ATI_TOKEN", "OSRM_URL", "PAYMENT_TOKEN", "DATABASE_URL"]) assert.equal(safe[k], undefined)
})
test("dry-run is full ordered SQL plan; no runner or writer invoked", async () => {
  const lines = [],
    errors = [],
    h = harness()
  const code = await main(
    [`--database-url=${local}`, "--dry-run"],
    env,
    { log: (x) => lines.push(x), error: (x) => errors.push(x) },
    h.opts
  )
  assert.equal(code, 0)
  assert.deepEqual(lines, DRY_RUN_PLAN)
  assert.deepEqual(h.calls, [])
  assert.deepEqual(h.reports, [])
  assert.deepEqual(errors, [])
  assert.deepEqual(
    lines.filter((x) => x.includes("prisma/deploy-migrations/")).map((x) => x.replace(/^\s*\d+\. /, "")),
    SQL_FILES
  )
})
test("guard runs before preparation, runner and report", async () => {
  const h = harness({
    opts: {
      env: { ...env, NODE_ENV: "production" },
      prepareSchema: () => {
        throw Error("must not run")
      },
    },
  })
  const r = await runVerification(h.opts)
  assert.equal(r.error, "production_environment")
  assert.deepEqual(h.calls, [])
  assert.deepEqual(h.reports, [])
})
test("steps continue after failure, sanitization applies to every invocation, report redacts credentials", async () => {
  const h = harness({
    run: async (x) =>
      x.step === 3
        ? { code: 1, output: `failure ${local} pa@ss secretATI` }
        : x.step === 5
          ? { code: 2, output: "a.ts(1,1): error TS1234: bad\na.ts(1,1): error TS1234: bad" }
          : { code: 0, output: "ok" },
  })
  const r = await runVerification(h.opts)
  assert.equal(r.steps.length, 9)
  assert.equal(r.steps.find((x) => x.name.startsWith("3.")).status, "FAIL")
  assert.ok(h.calls.some((x) => x.step === 8))
  assert.ok(h.calls.map((x) => x.step).every((n, i, a) => i === 0 || n >= a[i - 1]))
  for (const call of h.calls) {
    for (const key of ["ATI_TOKEN", "OSRM_URL", "PAYMENT_TOKEN"]) assert.equal(call.env[key], undefined)
    assert.equal(call.env.OSRM_PUBLIC, "off")
    if ([1, 2, 5].includes(call.step)) assert.equal(call.env.DATABASE_URL, undefined)
    if ([3, 4, 6].includes(call.step))
      assert.equal(
        call.env.DATABASE_URL,
        call.step === 4 && call.args.some((a) => a.endsWith("prisma/schema.prisma"))
          ? "file:./validation-only.db"
          : local
      )
  }
  assert.equal(h.reports.length, 1)
  assert.doesNotMatch(h.reports[0].s, /pa%40ss|pa@ss|secretATI|foreignurl/)
  assert.match(r.steps.find((x) => x.name.startsWith("5.")).output, /Диагностик: 2/)
})
test("nonempty DB refuses SQL; fake empty DB calls SQL files in exact order then diff", async () => {
  const blocked = harness({
    run: async (x) => (x.step === 6 ? { code: 2, output: "nonempty" } : { code: 0, output: "ok" }),
    opts: { withSqlSuites: true },
  })
  const first = await runVerification(blocked.opts)
  assert.equal(first.steps.find((x) => x.name.startsWith("6.")).status, "FAIL")
  assert.equal(blocked.calls.filter((x) => x.step === 6).length, 1)
  assert.ok(blocked.calls.filter((x) => x.step === 7).every((x) => x.env.ROUTE_CREW_TEST_DATABASE_URL === undefined))
  const empty = harness({ opts: { withSqlSuites: true } })
  await runVerification(empty.opts)
  const executions = empty.calls.filter((x) => x.step === 6 && x.args.includes("execute") && x.args.includes("--file"))
  assert.deepEqual(
    executions.map((x) =>
      x.args[x.args.indexOf("--file") + 1].replace(/^.*?prisma\//, "prisma/").replace(/^.*?docs\//, "docs/")
    ),
    [...SQL_FILES, ...SQL_FILES, "docs/draft-new-tables.sql"]
  )
  const step6 = empty.calls.filter((x) => x.step === 6)
  assert.ok(step6[0].args.includes("--to-empty"))
  assert.ok(step6[1].args.includes("push"))
  assert.ok(step6[1].args.includes("--skip-generate"))
  assert.ok(!step6[1].args.includes("--accept-data-loss"))
  assert.equal(step6.filter((x) => x.args.includes("--to-schema-datamodel")).length, 3)
  assert.ok(step6.at(-1).args.includes("--to-schema-datamodel"))
  const drops = step6.filter((x) => x.args.includes("--stdin"))
  assert.equal(drops.length, 2)
  const drop = drops[1]
  for (const table of DRAFT_TABLES) assert.ok(drop.input.includes(`DROP TABLE IF EXISTS "${table}" CASCADE;`))
  assert.ok(empty.calls.find((x) => x.step === 3).args.includes("/tmp/fake/schema.prisma"))
  assert.ok(empty.calls.find((x) => x.step === 4).args.includes("/tmp/fake/schema.prisma"))
  assert.equal(
    empty.calls.find((x) => x.args.some((a) => a.endsWith("route-crew-postgres.test.mjs"))).env
      .ROUTE_CREW_TEST_DATABASE_URL,
    local
  )
  assert.equal(
    empty.calls.find((x) => x.args.some((a) => a.endsWith("route-preparation-postgres.test.mjs"))).env
      .ROUTE_PREPARE_TEST_DATABASE_URL,
    local
  )
})
test("first failing SQL aborts the rest but later test steps still run", async () => {
  const h = harness({
    run: async (x) =>
      x.step === 6 && x.args.includes("execute") && x.args.includes("--file")
        ? { code: 1, output: "missing Order" }
        : { code: 0, output: "ok" },
  })
  const result = await runVerification(h.opts)
  assert.equal(result.steps.find((x) => x.name.startsWith("6.")).status, "FAIL")
  assert.equal(h.calls.filter((x) => x.step === 6 && x.args.includes("execute") && x.args.includes("--file")).length, 1)
  assert.match(result.steps.find((x) => x.name.startsWith("6.")).output, /НЕ ПРОВЕРЕНО/)
  assert.ok(h.calls.some((x) => x.step === 8))
})
test("SQL opt-in changes test exclusions and always runs separate in-memory isolation config", async () => {
  const off = harness(),
    on = harness({ opts: { withSqlSuites: true } })
  await runVerification(off.opts)
  await runVerification(on.opts)
  assert.equal(
    off.calls.filter((x) => x.step === 7).length,
    files.length - files.filter((x) => NODE_EXCLUDED.includes(x)).length
  )
  assert.equal(on.calls.filter((x) => x.step === 7).length, files.length)
  const v = off.calls.find((x) => x.step === 8)
  for (const p of VITEST_SQL_EXCLUDED) assert.ok(v.args.includes(p))
  assert.ok(on.calls.filter((x) => x.step === 8).some((x) => x.args.includes("vitest.isolation.config.ts")))
  assert.ok(!on.calls.find((x) => x.step === 8).args.includes("--exclude"))
})
test("tsc counts all diagnostics and keeps at most 30 unique; known and new failures are distinguished", () => {
  const lines = Array.from({ length: 40 }, (_, i) => `f${i}.ts(1,1): error TS1234: msg`)
  const p = parseTsc([...lines, lines[0]].join("\n"))
  assert.equal(p.count, 41)
  assert.equal(p.unique.length, 30)
  const rows = compareFailures(["payment-ledger.test.mjs", "novel.test.mjs"], ["client-import-transaction.test.ts"])
  assert.equal(rows.find((x) => x.name === "payment-ledger.test.mjs").status, "прежняя ошибка осталась")
  assert.match(rows.find((x) => x.name === "pricing-estimate.test.mjs").status, /ожидаемое улучшение/)
  assert.equal(rows.find((x) => x.name === "novel.test.mjs").status, "НОВОЕ падение")
})

test("PostgreSQL schema copy changes only the datasource provider", () => {
  const raw = readFileSync("prisma/schema.prisma", "utf8"),
    copy = postgresSchema(raw)
  assert.equal(copy.replace('provider = "postgresql"', 'provider = "sqlite"'), raw)
  assert.match(copy, /url\s*=\s*env\("DATABASE_URL"\)/)
  assert.throws(() => postgresSchema(raw.replace('provider = "sqlite"', 'provider = "mysql"')))
  for (const name of DRAFT_TABLES) {
    const block = raw.match(new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`))
    assert.ok(block, name)
    assert.doesNotMatch(block[1], /@@map\(/)
  }
})

test("R4 parses real files and removes each object before both SQL passes", async () => {
  const objects = buildObjects(),
    sql = dropBuildSql(objects)
  assert.deepEqual(objects.tables, [
    '"PaymentLedgerState"',
    '"PaymentLedgerEntry"',
    '"PaymentLedgerReview"',
    '"PaymentLedgerMigration"',
    '"PaymentLedgerVoid"',
    '"PaymentLedgerCorrectionMigration"',
    '"VehicleExpense"',
    '"VehicleExpenseMigration"',
    '"AssistantDraft"',
  ])
  assert.deepEqual(objects.types, [])
  assert.ok(objects.indexes.includes('"Order_organizationId_id_ledger_key"'))
  assert.ok(objects.indexes.includes('"Route_one_open_vehicle"'))
  assert.deepEqual(objects.functions, ['"payment_ledger_immutable"'])
  for (const name of objects.tables) assert.ok(sql.includes(`DROP TABLE IF EXISTS ${name} CASCADE;`))
  const parsed = parseBuildObjects([
    '-- CREATE TABLE "Fake" ()\nCREATE TABLE IF NOT EXISTS "Real"(id int); CREATE TYPE "MyType" AS ENUM (\'x\'); CREATE UNIQUE INDEX IF NOT EXISTS "Idx" ON "Real"(id);',
  ])
  assert.deepEqual(parsed.tables, ['"Real"'])
  assert.deepEqual(parsed.types, ['"MyType"'])
  assert.deepEqual(parseBuildObjects(['CREATE TABLE "A.B" (id int);']).tables, ['"A.B"'])
  assert.ok(dropBuildSql(parsed).includes('DROP TYPE IF EXISTS "MyType" CASCADE;'))
  const h = harness(),
    result = await runVerification(h.opts),
    calls = h.calls.filter((c) => c.step === 6)
  const mark = (c) =>
    c.args.includes("--to-empty")
      ? "empty"
      : c.args.includes("push")
        ? "push"
        : c.args.includes("--to-schema-datamodel")
          ? "diff"
          : c.args.includes("--stdin")
            ? c.input.includes("PaymentLedgerState")
              ? "drop-build"
              : "drop-draft"
            : c.args.includes("--file")
              ? c.args.some((x) => x.endsWith("draft-new-tables.sql"))
                ? "draft"
                : "build"
              : "?"
  assert.deepEqual(calls.map(mark), [
    "empty",
    "push",
    "diff",
    "drop-build",
    ...Array(10).fill("build"),
    "diff",
    "drop-draft",
    "draft",
    "diff",
  ])
  assert.match(result.steps[5].output, /6d таблицы:/)
  assert.match(result.report, /"VehicleExpenseMigration"/)
  assert.equal(calls.filter((c) => mark(c) === "build").length, 10)
})

test("R4 diff findings remain complete and do not fail schema step", async () => {
  let count = 0
  const full = Array.from({ length: 250 }, (_, i) => `DIFF-LINE-${i}`).join("\n")
  const h = harness({
    run: async (x) =>
      x.step === 6 && x.args.includes("--to-schema-datamodel") && ++count > 1
        ? { code: 2, output: full }
        : { code: 0, output: "ok" },
  })
  const result = await runVerification(h.opts)
  assert.equal(result.steps[5].status, "PASS")
  assert.match(result.report, /6e: НАХОДКА/)
  assert.match(result.report, /6f: НАХОДКА/)
  assert.ok(result.report.includes(full))
  assert.match(result.report, /DIFF-LINE-249/)
  assert.ok(h.calls.some((c) => c.step === 8))
})

test("R4 stops the database step on the first failure and continues 7 through 9", async () => {
  for (const failure of ["push", "first-diff", "drop-build", "build", "finding-error", "drop-draft", "draft"]) {
    let diffs = 0
    const h = harness({
      run: async (x) => {
        if (x.step !== 6) return { code: 0, output: "ok" }
        if (x.args.includes("--to-schema-datamodel")) diffs++
        const hit =
          (failure === "push" && x.args.includes("push")) ||
          (failure === "first-diff" && diffs === 1 && x.args.includes("--to-schema-datamodel")) ||
          (failure === "drop-build" && x.args.includes("--stdin") && x.input.includes("PaymentLedgerState")) ||
          (failure === "build" && x.args.includes("--file") && x.args.some((a) => a.includes("deploy-migrations"))) ||
          (failure === "finding-error" && diffs === 2 && x.args.includes("--to-schema-datamodel")) ||
          (failure === "drop-draft" && x.args.includes("--stdin") && x.input.includes("ExternalLoadObservation")) ||
          (failure === "draft" && x.args.includes("--file") && x.args.some((a) => a.endsWith("draft-new-tables.sql")))
        return { code: hit ? 1 : 0, output: failure }
      },
    })
    const r = await runVerification(h.opts)
    assert.equal(r.steps[5].status, "FAIL", failure)
    assert.ok(
      h.calls.some((c) => c.step === 7),
      failure
    )
    assert.ok(
      h.calls.some((c) => c.step === 8),
      failure
    )
    assert.equal(r.steps[8].name, "9. Итог")
  }
})

function dockerHarness(fail) {
  const calls = [],
    reports = [],
    logs = [],
    errors = []
  let n = 0
  const runner = async (c) => {
    calls.push(c)
    if (fail) return fail(c, calls)
    return { code: 0, output: "ok" }
  }
  return {
    calls,
    reports,
    logs,
    errors,
    env,
    io: { log: (s) => logs.push(s), error: (s) => errors.push(s) },
    deps: {
      runner,
      files,
      availablePort: async () => 45678,
      randomBytes: (size) => Buffer.alloc(size, ++n),
      prepareSchema: async () => "/tmp/fake/schema.prisma",
      reportPath: "fake-report",
      writeReport: async (p, s) => reports.push({ p, s }),
    },
  }
}
test("Docker fake runner version run ready verification stop rm; secrets scrubbed", async () => {
  const h = dockerHarness(),
    code = await main(["--start-docker", "--skip-install"], h.env, h.io, h.deps)
  assert.equal(code, 0, JSON.stringify(h.errors))
  const kinds = h.calls.map((c) => c.step)
  assert.deepEqual(kinds.slice(0, 3), ["docker-version", "docker-run", "docker-ready"])
  assert.deepEqual(kinds.slice(-2), ["docker-stop", "docker-rm"])
  const run = h.calls[1],
    password = run.env.POSTGRES_PASSWORD
  assert.match(run.args.join(" "), /127\.0\.0\.1:45678:5432/)
  assert.ok(run.args.includes("postgres:16"))
  assert.ok(password)
  assert.ok(!run.args.join(" ").includes(password))
  assert.ok(h.calls.some((c) => c.step === 6 && c.env.DATABASE_URL.includes(password)))
  assert.doesNotMatch(JSON.stringify([h.logs, h.errors, h.reports]), new RegExp(password))
  for (const c of h.calls) {
    for (const key of ["ATI_TOKEN", "OSRM_URL", "PAYMENT_TOKEN"]) assert.equal(c.env[key], undefined)
    assert.equal(c.env.OSRM_PUBLIC, "off")
    if (c.step !== "docker-run") assert.equal(c.env.POSTGRES_PASSWORD, undefined)
  }
})

test("Docker guards and dry-run execute no runner, Docker unavailability is clear", async () => {
  let h = dockerHarness()
  assert.equal(await main(["--start-docker"], { ...env, NODE_ENV: "production" }, h.io, h.deps), 2)
  assert.deepEqual(h.calls, [])
  h = dockerHarness()
  assert.equal(await main(["--start-docker"], { ...env, VERCEL_ENV: "production" }, h.io, h.deps), 2)
  assert.deepEqual(h.calls, [])
  h = dockerHarness()
  assert.equal(await main(["--start-docker", `--database-url=${local}`], env, h.io, h.deps), 2)
  assert.deepEqual(h.calls, [])
  h = dockerHarness()
  assert.equal(await main(["--start-docker", "--dry-run"], env, h.io, h.deps), 0)
  assert.deepEqual(h.calls, [])
  assert.ok(h.logs.some((x) => x.includes('"VehicleExpense"')))
  h = dockerHarness((c) => ({ code: c.step === "docker-version" ? 1 : 0, output: "credential should not leak" }))
  assert.equal(await main(["--start-docker"], env, h.io, h.deps), 1)
  assert.deepEqual(
    h.calls.map((c) => c.step),
    ["docker-version"]
  )
  assert.match(h.errors.join(" "), /Docker недоступен/)
})

test("Docker cleanup runs on failure, timeout and SIGINT", async () => {
  const { EventEmitter } = await import("node:events")
  for (const mode of ["run-fail", "ready-timeout", "verification-error", "sigint"]) {
    let tick = 0
    const signals = new EventEmitter()
    let h
    h = dockerHarness((c) => {
      if (mode === "run-fail" && c.step === "docker-run") return { code: 1, output: "failure" }
      if (mode === "ready-timeout" && c.step === "docker-ready") return { code: 1, output: "not ready" }
      if (mode === "verification-error" && c.step === 6) return { code: 1, output: "failure" }
      if (mode === "sigint" && c.step === "docker-ready") signals.emit("SIGINT")
      return { code: 0, output: "ok" }
    })
    h.deps.signals = signals
    h.deps.dockerNow = () => tick
    h.deps.sleep = async (ms) => {
      tick += ms
    }
    const code = await main(["--start-docker", "--skip-install"], env, h.io, h.deps)
    assert.equal(code, mode === "sigint" ? 130 : 1, mode)
    assert.deepEqual(
      h.calls.slice(-2).map((c) => c.step),
      ["docker-stop", "docker-rm"],
      mode
    )
    assert.equal(signals.listenerCount("SIGINT"), 0)
    assert.equal(signals.listenerCount("SIGTERM"), 0)
  }
})

test("summary file uses the same sanitized step table and CI report-only distinguishes findings from setup errors", async () => {
  const h = harness({
    run: async (x) => (x.step === 5 ? { code: 1, output: "bad test diagnostic" } : { code: 0, output: "ok" }),
  })
  const output = [],
    errors = []
  const code = await main(
    [`--database-url=${local}`, "--ci-report-only", "--summary-file=summary.md"],
    env,
    { log: (x) => output.push(x), error: (x) => errors.push(x) },
    h.opts
  )
  assert.equal(code, 0)
  assert.equal(h.reports.length, 2)
  assert.equal(h.reports[1].p, "summary.md")
  assert.match(h.reports[1].s, /\| 5\. TypeScript \| FAIL \|/)
  assert.doesNotMatch(JSON.stringify([h.reports, output, errors]), /pa%40ss|pa@ss|secretATI/)
  const blocked = harness()
  assert.equal(
    await main(
      [`--database-url=${local}`, "--ci-report-only"],
      { ...env, NODE_ENV: "production" },
      { log() {}, error() {} },
      blocked.opts
    ),
    2
  )
  assert.deepEqual(blocked.calls, [])
  assert.equal(
    await main([`--database-url=${local}`, "--summary-file="], env, { log() {}, error() {} }, blocked.opts),
    2
  )
})

test("known isolation is separate from truly new failures", () => {
  const rows = compareFailures([], [], { node: [], vitest: [], isolation: ["clients.test.ts"] }, [
    "clients.test.ts",
    "new-isolation.test.ts",
  ])
  assert.equal(rows.find((x) => x.name === "clients.test.ts").status, "прежняя ошибка осталась")
  assert.equal(rows.find((x) => x.name === "new-isolation.test.ts").status, "НОВОЕ падение")
  assert.equal(rows.find((x) => x.name === "api-isolation.test.ts").status, "не проверено")
})

test("both PostgreSQL and SQLite schema validations run; sqlite errors are redacted", async () => {
  const h = harness({
    run: async (x) =>
      x.step === 4 && x.env.DATABASE_URL?.startsWith("file:")
        ? { code: 1, output: "failed " + x.env.DATABASE_URL }
        : { code: 0, output: "ok" },
  })
  const result = await runVerification(h.opts)
  const step = result.steps.find((x) => x.name.startsWith("4."))
  assert.equal(step.status, "FAIL")
  assert.match(step.output, /PostgreSQL: PASS/)
  assert.match(step.output, /SQLite: FAIL/)
  assert.doesNotMatch(step.output, /file:\/\//)
})

test("baseline diagnostics compare normalized file and error, not shifted line numbers", () => {
  const old = "a.ts(1,2): error TS7006: bad\n",
    now = "a.ts(10,3): error TS7006: bad\nb.ts(2,1): error TS2339: new\n"
  const result = compareTscBaseline(now, Buffer.from(old).toString("base64"), "available")
  assert.match(result, /Baseline диагностик: 1; текущих: 2; отсутствуют на baseline: 1/)
  assert.match(result, /b\.ts/)
  assert.doesNotMatch(result, /a\.ts/)
  assert.match(compareTscBaseline(now, "", "failed"), /не получен/)
  assert.match(compareTscBaseline(now, "", "available"), /Baseline диагностик: 0; текущих: 2/)
})

test("SQL suites require local scratch_suites, prove emptiness and run each requested file", async () => {
  const calls = [],
    reports = [],
    runner = async (c) => {
      calls.push(c)
      return { code: 0, output: "ok" }
    },
    report = "| Шаг | Статус | Время, мс |\n| 9. Итог | PASS | 0 |\n"
  const opts = {
    env,
    runner,
    readReport: async () => report,
    writeReport: async (p, s) => reports.push(s),
    reportPath: "fake",
  }
  let result = await runSqlSuites({ ...opts, url: "postgresql://u:p@remote/scratch_suites" })
  assert.equal(result.error, "scratch_suites_local_only")
  assert.equal(calls.length, 0)
  result = await runSqlSuites({ ...opts, url: "postgresql://u:p@127.0.0.1/scratch_test" })
  assert.equal(result.error, "scratch_suites_local_only")
  assert.equal(calls.length, 0)
  const target = "postgresql://u:longfakepassword@127.0.0.1/scratch_suites"
  result = await runSqlSuites({ ...opts, url: target })
  assert.equal(result.ok, true)
  assert.equal(calls.filter((c) => c.step === "7b").length, 7)
  assert.equal(calls.filter((c) => c.step === "8b").length, 3)
  assert.ok(calls[0].args.includes("--to-empty"))
  assert.match(reports[0], /\| 7b\. SQL Node \| PASS \|/)
  assert.doesNotMatch(reports[0], /longfakepassword/)
  for (const c of calls.filter((c) => c.step === "7b")) {
    assert.equal(c.env.ROUTE_CREW_TEST_DATABASE_URL, target)
    assert.match(c.env.NODE_OPTIONS, /offline-network-guard/)
    assert.doesNotMatch(c.env.NODE_OPTIONS, /node-typescript-offline/)
  }
})
test("SQL suites report failed test build even when the individual tests pass", async () => {
  const result = await runSqlSuites({
    url: "postgresql://u:p@localhost/scratch_suites",
    env,
    runner: async (call) => ({ code: call.step === "7b-build" ? 2 : 0, output: "synthetic" }),
    readReport: async () => "| 9. Итог | PASS | 0 |\n",
    writeReport: async () => {},
  })
  assert.equal(result.ok, false)
  assert.deepEqual(
    result.rows.map((row) => row.status),
    ["FAIL", "PASS"]
  )
})
test("SQL suites refuse nonempty DB before executing tests", async () => {
  const calls = []
  const result = await runSqlSuites({
    url: "postgresql://u:p@localhost/scratch_suites",
    env,
    runner: async (c) => {
      calls.push(c)
      return { code: 2, output: "not empty" }
    },
    readReport: async () => "| 9. Итог | PASS | 0 |\n",
    writeReport: async () => {},
  })
  assert.equal(result.ok, false)
  assert.equal(calls.length, 1)
  assert.equal(result.rows[1].status, "SKIP")
})

test("a known file failing for a different reason reports both improvement and new failure", () => {
  const rows = compareFailures(
    [],
    [],
    { isolation: ["clients.test.ts"], isolationPrior: { "clients.test.ts": false } },
    ["clients.test.ts"]
  )
  const statuses = rows.filter((x) => x.name === "clients.test.ts").map((x) => x.status)
  assert.ok(statuses.some((x) => x.startsWith("ожидаемое улучшение")))
  assert.ok(statuses.some((x) => x.startsWith("НОВОЕ падение")))
})

test("baseline file comparison distinguishes old, regression, fixed, missing and unavailable", async () => {
  const { baselineFailureTable } = await import("../scripts/real-env-verify.mjs")
  const old = {
    node: { available: true, files: ["old", "regression", "fixed", "removed"], fail: ["old", "fixed", "removed"] },
    main: { available: false },
    isolation: { available: false },
  }
  const now = {
    node: { available: true, files: ["old", "regression", "fixed", "new"], fail: ["old", "regression", "new"] },
    main: { available: true },
    isolation: { available: true },
  }
  const text = baselineFailureTable(Buffer.from(JSON.stringify(old)).toString("base64"), now)
  assert.match(text, /old \| FAIL \| FAIL \| падает на обеих/)
  assert.match(text, /regression \| PASS \| FAIL \| РЕГРЕССИЯ ВЕТКИ/)
  assert.match(text, /fixed \| FAIL \| PASS \| исправлено/)
  assert.match(text, /new \| нет файла \| FAIL \| сравнение недоступно/)
  assert.match(text, /main \| недоступен/)
})

test("step 10 refuses remote, wrong-name, production and nonempty targets before build", async () => {
  const { runBuildCheck } = await import("../scripts/real-env-verify.mjs")
  const calls = [],
    writes = [],
    runner = async (c) => {
      calls.push(c)
      return { code: 0, output: "ok" }
    }
  const options = {
    env,
    runner,
    readReport: async () => "| 9. Итог | PASS | 0 |\n",
    writeReport: async (p, s) => writes.push(s),
    prepareSchema: async () => "/tmp/fake/schema.prisma",
  }
  for (const url of [
    "postgresql://u:p@remote/scratch_build",
    "postgresql://u:p@localhost/db",
    "postgresql://u:p@localhost/scratch_suites",
  ])
    assert.equal((await runBuildCheck({ ...options, url })).error, "scratch_build_local_only")
  assert.equal(
    (
      await runBuildCheck({
        ...options,
        url: "postgresql://u:p@localhost/scratch_build",
        env: { ...env, NODE_ENV: "production" },
      })
    ).error,
    "scratch_build_local_only"
  )
  assert.equal(calls.length, 0)
  const url = "postgresql://u:longfakepass@localhost/scratch_build"
  const blocked = await runBuildCheck({
    ...options,
    url,
    runner: async (c) => {
      calls.push(c)
      return { code: 2, output: "not empty" }
    },
  })
  assert.equal(blocked.ok, false)
  assert.equal(calls.length, 1)
  assert.match(writes[0], /\| 10\. Сборка \| FAIL/)
  calls.length = 0
  const success = await runBuildCheck({ ...options, url })
  assert.equal(success.ok, true)
  assert.deepEqual(
    calls.map((x) => x.step),
    ["10-preflight", "10-push", "10-build"]
  )
  assert.deepEqual(calls[2].args, ["run", "build"])
  assert.doesNotMatch(writes[1], /longfakepass/)
})

test("only the two ledger Node files use experimental transform types", async () => {
  const h = harness({ opts: { files: ["ok.test.mjs", "payment-ledger-overview.test.mjs", "payment-ledger.test.mjs"] } })
  await runVerification(h.opts)
  const calls = h.calls.filter((c) => c.step === 7)
  for (const call of calls) {
    const name = call.args.at(-1)
    assert.equal(
      call.args.includes("--experimental-transform-types"),
      /payment-ledger(?:-overview)?\.test\.mjs$/.test(name)
    )
  }
})

test("baseline classifications distinguish known, new, regression and unavailable", () => {
  const part = (files, fail, available = true) => ({ files, fail, available })
  const baseline = {
    node: part(["known", "regression", "fixed"], ["known", "fixed"]),
    main: part([], []),
    isolation: part([], [], false),
  }
  const current = {
    node: part(["known", "regression", "new", "fixed"], ["known", "regression", "new"]),
    main: part([], []),
    isolation: part([], []),
  }
  const encoded = Buffer.from(JSON.stringify(baseline)).toString("base64")
  assert.deepEqual(classifyBaselineFailures(encoded, current), {
    known: ["node / known"],
    novel: ["node / new"],
    regressions: ["node / regression"],
    unavailable: ["isolation"],
  })
  assert.equal(classifyBaselineFailures("not-json", current), null)
})

test("10b allows only an empty, exact local fourth scratch DB and production only in build children", async () => {
  const { runBuildProdCheck } = await import("../scripts/real-env-verify.mjs")
  const calls = [],
    writes = []
  const runner = async (c) => {
    calls.push(c)
    return {
      code: 0,
      output:
        c.step.includes("before") || c.step.includes("after")
          ? "[]"
          : c.step.startsWith("10b-build-")
            ? ["payment-ledger", "vehicle-expenses", "route-crew-uniqueness", "assistant-draft"]
                .map((x) => `[10b] deploy-entry deploy-${x}.mjs`)
                .join("\n")
            : "ok",
    }
  }
  const base = {
    env: { PATH: "/usr/bin", NODE_ENV: "test" },
    runner,
    readReport: async () => "| 9. Итог | PASS | 0 |\n",
    writeReport: async (_p, s) => writes.push(s),
    prepareSchema: async () => "/tmp/schema.prisma",
  }
  const url = "postgresql://u:secretfake@127.0.0.1:5432/scratch_buildprod"
  for (const bad of [
    "postgresql://u:p@remote/scratch_buildprod",
    "postgresql://u:p@127.0.0.1/db",
    "postgresql://u:p@localhost/scratch_build",
    "postgresql://u:p@localhost/scratch_buildprod?host=remote",
  ])
    assert.equal((await runBuildProdCheck({ ...base, url: bad })).error, "scratch_buildprod_local_only")
  for (const extra of [
    { NODE_ENV: "production" },
    { VERCEL_ENV: "production" },
    { DIRECT_URL: "postgresql://u:p@remote/production" },
    { DATABASE_URL: "postgresql://u:p@remote/production" },
  ])
    assert.equal(
      (await runBuildProdCheck({ ...base, url, env: { ...base.env, ...extra } })).error,
      "scratch_buildprod_local_only"
    )
  assert.equal(calls.length, 0)
  const blocked = await runBuildProdCheck({
    ...base,
    url,
    runner: async (c) => {
      calls.push(c)
      return { code: 3, output: "not empty" }
    },
  })
  assert.equal(blocked.ok, false)
  assert.deepEqual(
    calls.map((c) => c.step),
    ["10b-preflight"]
  )
  assert.match(writes[0], /\| 10b\. Production build \| FAIL/)
  calls.length = 0
  const result = await runBuildProdCheck({ ...base, url })
  assert.equal(result.ok, true)
  assert.deepEqual(
    calls.map((c) => c.step),
    ["10b-preflight", "10b-push", "10b-drop", "10b-before", "10b-build-1", "10b-after-1", "10b-build-2", "10b-after-2"]
  )
  const { dropBuildSql, buildObjects } = await import("../scripts/real-env-verify.mjs")
  assert.equal(calls.find((c) => c.step === "10b-drop").input, dropBuildSql(buildObjects()))
  const dropFail = await runBuildProdCheck({
    ...base,
    url,
    runner: async (c) => {
      calls.push(c)
      return { code: c.step === "10b-drop" ? 1 : 0, output: "failed" }
    },
  })
  assert.equal(dropFail.ok, false)
  assert.match(dropFail.report, /10b DROP FAIL/)
  assert.equal(calls.at(-1).step, "10b-drop")
  for (const c of calls) {
    assert.equal(c.env.DATABASE_URL, url)
    assert.equal(c.env.DIRECT_URL, url)
  }
  for (const c of calls.filter((c) => c.step.startsWith("10b-build-"))) {
    assert.equal(c.env.VERCEL_ENV, "production")
    assert.equal(c.env.NODE_ENV, undefined)
    assert.match(c.env.NODE_OPTIONS, /offline-network-guard/)
  }
  assert.doesNotMatch(writes[1], /secretfake|postgresql:\/\//)
  const missing = await runBuildProdCheck({
    ...base,
    url,
    runner: async (c) => ({ code: 0, output: c.step.includes("before") || c.step.includes("after") ? "[]" : "ok" }),
  })
  assert.equal(missing.ok, false)
  assert.match(missing.report, /Сборка 1: FAIL/)
})
