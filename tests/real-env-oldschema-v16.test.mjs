import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { runOldSchema, validateOldSchemaTarget } from "../scripts/real-env-oldschema.mjs"
const url = "postgresql://tester:fakepassword@127.0.0.1:5432/scratch_old_branch"
const baselineUrl = "postgresql://tester:fakepassword@127.0.0.1:5432/scratch_old_base"
test("old-schema guard rejects remote, other databases, query overrides and production", async () => {
  for (const bad of [
    "postgresql://u:p@evil/scratch_oldschema",
    "postgresql://u:p@localhost/prod",
    "postgresql://u:p@localhost/scratch_oldschema?host=evil",
    "postgresql://u:p@localhost/scratch_oldschema_extra",
    "file:db",
  ])
    assert.equal(validateOldSchemaTarget(bad, {}), false)
  for (const env of [
    { NODE_ENV: "production" },
    { VERCEL_ENV: "production" },
    { DIRECT_URL: "postgresql://remote/prod" },
    { DATABASE_URL: "postgresql://remote/prod" },
  ])
    assert.equal(validateOldSchemaTarget(url, env), false)
  assert.equal(validateOldSchemaTarget(url, { NODE_ENV: "test", DIRECT_URL: url, DATABASE_URL: url }), true)
  let touched = false
  const r = await runOldSchema({
    url: "postgresql://u:p@evil/scratch_oldschema",
    runner: async () => {
      touched = true
    },
    probe: async () => {
      touched = true
    },
  })
  assert.equal(r.error, "scratch_oldschema_local_only")
  assert.equal(touched, false)
})
test("nonempty old schema prevents push and leaves an explicit FAIL", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oldschema-fake-")),
    reportPath = path.join(dir, "report")
  try {
    writeFileSync(reportPath, "| 9. Итог | PASS | 0 |\n")
    let calls = 0
    const result = await runOldSchema({
      url,
      baselineUrl,
      env: { NODE_ENV: "test" },
      reportPath,
      probe: async () => false,
      runner: async () => {
        calls++
      },
    })
    assert.equal(calls, 0)
    assert.equal(result.ok, false)
    assert.match(readFileSync(reportPath, "utf8"), /\| 11\. Старая схема и HTTP \| FAIL/)
    assert.match(result.report, /Каталог не пуст/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test("failed push blocks destructive drop and report redacts credentials", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oldschema-fake-")),
    reportPath = path.join(dir, "report")
  try {
    writeFileSync(reportPath, "| 9. Итог | PASS | 0 |\n")
    const calls = []
    const result = await runOldSchema({
      url,
      baselineUrl,
      env: { NODE_ENV: "test" },
      reportPath,
      probe: async () => true,
      runner: async (c) => {
        calls.push(c.step)
        return c.step === "11-baseline-schema"
          ? { code: 0, output: readFileSync("prisma/schema.prisma", "utf8") }
          : { code: 1, output: "error fakepassword" }
      },
    })
    assert.deepEqual(calls, ["11-baseline-schema", "11-push"])
    assert.equal(result.ok, false)
    assert.doesNotMatch(result.report, /fakepassword/)
    assert.match(result.report, /db push старой схемы: FAIL/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test("HTTP comparison catches semantic failures and does not hide missing cases", async () => {
  const { compareOldSchemaHttp } = await import("../scripts/real-env-oldschema-http.mjs")
  const old = [
    { method: "POST", path: "/plan", status: 200, outcome: "ok=true" },
    { method: "GET", path: "/page", status: 200 },
  ]
  assert.deepEqual(compareOldSchemaHttp([{ method: "POST", path: "/plan", status: 200, outcome: "ok=false" }], old), {
    regression: ["POST /plan"],
    missing: ["GET /page"],
    compared: 1,
  })
  assert.deepEqual(
    compareOldSchemaHttp(
      [
        { method: "POST", path: "/plan", status: 200, outcome: "ok=true" },
        { method: "GET", path: "/page", status: 200 },
      ],
      old
    ),
    { regression: [], missing: [], compared: 2 }
  )
})
test("v17 verdict requires every independent condition", async () => {
  const { oldSchemaVerdict, V18_SERVER_FLAGS } = await import("../scripts/real-env-oldschema.mjs")
  const good = {
    separateDatabases: true,
    contentCompared: true,
    flagPathsOld: true,
    flagPathsNew: true,
    observationFallback: true,
    flags: V18_SERVER_FLAGS.map((name) => ({
      name,
      old: { executed: true, status: 200 },
      new: { executed: true, proof: true },
    })),
  }
  assert.deepEqual(oldSchemaVerdict(good), { ok: true, failed: [] })
  for (const key of Object.keys(good).filter((key) => key !== "flags")) {
    const result = oldSchemaVerdict({ ...good, [key]: false })
    assert.equal(result.ok, false)
    assert.deepEqual(result.failed, [key])
  }
  assert.equal(oldSchemaVerdict({}).failed.length, 5 + V18_SERVER_FLAGS.length)
  for (let i = 0; i < good.flags.length; i++) {
    const flags = good.flags.map((row, j) => (i === j ? { ...row, old: { executed: true, status: 500 } } : row))
    assert.equal(oldSchemaVerdict({ ...good, flags }).ok, false)
  }
  const limited = good.flags.map((row, i) =>
    i === 0 ? { ...row, new: { executed: true, proof: false, reason: "нет признака" } } : row
  )
  assert.deepEqual(oldSchemaVerdict({ ...good, flags: limited }), {
    ok: true,
    failed: [],
    limitations: [V18_SERVER_FLAGS[0] + ": нет признака"],
  })
  const unproved = good.flags.map((row, i) => (i === 0 ? { ...row, new: { executed: true, proof: false } } : row))
  assert.equal(oldSchemaVerdict({ ...good, flags: unproved }).ok, false)
})
test("v17 content comparison preserves array order and detects missing and differing bodies", async () => {
  const { compareHttpBodies } = await import("../scripts/real-env-oldschema-http.mjs")
  const r = (value) => ({ method: "POST", path: "/plan", status: 200, response: { kind: "json", value } })
  assert.deepEqual(
    compareHttpBodies(
      [r({ id: "a", createdAt: "x", items: [1, 2], n: 3 })],
      [r({ id: "b", createdAt: "y", n: 3, items: [1, 2] })]
    ),
    { compared: 1, missing: [], different: [] }
  )
  assert.equal(compareHttpBodies([r({ items: [2, 1] })], [r({ items: [1, 2] })]).different.length, 1)
  assert.deepEqual(compareHttpBodies([], [r({})]).missing, ["POST /plan"])
  // v18 requires visible differences; pass the same kind of redactor as the report.
  const redactor = (x) => x.replace(/secret|other/g, "[REDACTED]")
  assert.doesNotMatch(
    JSON.stringify(
      compareHttpBodies([r({ token: "secret", value: "secret" })], [r({ token: "other", value: "other" })], {
        redact: redactor,
      })
    ),
    /secret|other/
  )
})
test("v17 paired targets reject wrong database, different service and production before probes", async () => {
  for (const pair of [
    { url, baselineUrl: url },
    { url, baselineUrl: baselineUrl.replace("5432", "5433") },
    { url, baselineUrl: baselineUrl.replace("fakepassword", "other") },
    { url: baselineUrl, baselineUrl: url },
  ]) {
    let touched = false
    const result = await runOldSchema({
      ...pair,
      env: { NODE_ENV: "test" },
      probe: async () => {
        touched = true
      },
      runner: async () => {
        touched = true
      },
    })
    assert.equal(result.error, "scratch_oldschema_local_only")
    assert.equal(touched, false)
  }
})
test("v18 JSON comparator retains field existence and reports all paths and values", async () => {
  const { compareHttpBodies } = await import("../scripts/real-env-oldschema-http.mjs")
  const r = (value) => ({ method: "POST", path: "/plan", status: 200, response: { kind: "json", value } })
  const result = compareHttpBodies([r({ extra: 1, createdAt: "now", price: 7 })], [r({ price: 8 })])
  assert.equal(result.different.length, 1)
  assert.deepEqual(
    result.different[0].diffs.map((d) => [d.path, d.kind]),
    [
      ["$.createdAt", "поле только в ветке"],
      ["$.extra", "поле только в ветке"],
      ["$.price", "значения различаются"],
    ]
  )
  assert.equal(result.different[0].diffs[2].branch.value, "7")
  assert.equal(result.different[0].diffs[2].baseline.value, "8")
})
test("v18 detects inconsistent repeated identifiers", async () => {
  const { compareHttpBodies } = await import("../scripts/real-env-oldschema-http.mjs")
  const r = (value) => ({ method: "POST", path: "/plan", status: 200, response: { kind: "json", value } })
  assert.equal(compareHttpBodies([r({ id: "A", orderId: "A" })], [r({ id: "B", orderId: "B" })]).different.length, 0)
  assert.equal(
    compareHttpBodies([r({ id: "A", orderId: "A" })], [r({ id: "B", orderId: "C" })]).different[0].diffs[0].kind,
    "нарушено соответствие id"
  )
})
test("v18 HTML ignores chunks and Flight but retains text and static link count", async () => {
  const { compareHttpBodies } = await import("../scripts/real-env-oldschema-http.mjs")
  const r = (value) => ({ method: "GET", path: "/lm", status: 200, response: { kind: "html", value } })
  const x =
    '<head><script src="/_next/static/aaaa.js"></script></head><main>Привет</main><script>self.__next_f.push("secret")</script>'
  const y =
    '<head><script src="/_next/static/bbbb.js"></script></head><main>Привет</main><script>self.__next_f.push("other")</script>'
  assert.equal(compareHttpBodies([r(x)], [r(y)]).different.length, 0)
  assert.equal(compareHttpBodies([r(x)], [r(y.replace("Привет", "Пока"))]).different.length, 1)
  assert.equal(compareHttpBodies([r(x)], [r(y.replace("/_next/static/bbbb.js", "/other.js"))]).different.length, 1)
  const turboA = '<link rel="stylesheet" href="/_next/static/chunks/3q0l-64djybag.css" data-precedence="next"/>'
  const turboB = turboA.replace("3q0l-64djybag", "39hw98kdw1rnb")
  assert.equal(compareHttpBodies([r(turboA)], [r(turboB)]).different.length, 0)
  assert.equal(
    compareHttpBodies([r(turboA)], [r(turboB.replace('data-precedence="next"', 'data-precedence="other"'))]).different
      .length,
    1
  )
  const named = turboA.replace("3q0l-64djybag", "named-styles")
  assert.equal(compareHttpBodies([r(named)], [r(named.replace("named-styles", "other-styles"))]).different.length, 1)
})
test("v18 ID references and dictionary keys use the same per-response map", async () => {
  const { compareHttpBodies } = await import("../scripts/real-env-oldschema-http.mjs")
  const r = (value) => ({ method: "POST", path: "/estimate", status: 200, response: { kind: "json", value } })
  const branch = {
    operations: [{ orderId: "A" }],
    orderPlaces: { A: { city: "Ярославль" } },
    capacity: [{ items: ["A"] }],
  }
  const baseline = {
    operations: [{ orderId: "B" }],
    orderPlaces: { B: { city: "Ярославль" } },
    capacity: [{ items: ["B"] }],
  }
  assert.deepEqual(compareHttpBodies([r(branch)], [r(baseline)]).different, [])
  baseline.capacity[0].items[0] = "C"
  assert.ok(compareHttpBodies([r(branch)], [r(baseline)]).different.length)
})
test("new-table target must be same local service and empty before any push", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oldschema-third-")),
    reportPath = path.join(dir, "report")
  const third = baselineUrl.replace("/scratch_old_base", "/scratch_new_tables")
  try {
    for (const bad of [
      url,
      third.replace("5432", "5433"),
      third.replace("127.0.0.1", "external.example"),
      third + "?host=external.example",
    ]) {
      let touched = false
      const result = await runOldSchema({
        url,
        baselineUrl,
        newTablesUrl: bad,
        env: { NODE_ENV: "test" },
        reportPath,
        probe: async () => {
          touched = true
        },
        runner: async () => {
          touched = true
        },
      })
      assert.equal(result.error, "scratch_oldschema_local_only")
      assert.equal(touched, false)
    }
    writeFileSync(reportPath, "| 9. Итог | PASS | 0 |\n")
    let calls = 0
    const result = await runOldSchema({
      url,
      baselineUrl,
      newTablesUrl: third,
      env: { NODE_ENV: "test" },
      reportPath,
      probe: async (target) => target !== third,
      runner: async () => {
        calls++
      },
    })
    assert.equal(result.ok, false)
    assert.equal(calls, 0)
    assert.match(result.report, /Каталог не пуст/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test("HTTP probe serializes JSON login and sends CSV raw", async () => {
  const { requestPayload } = await import("../scripts/real-env-oldschema-http.mjs")
  assert.equal(
    requestPayload({ email: "fixture@example.invalid", password: "fixture" }),
    ' {"email":"fixture@example.invalid","password":"fixture"}'.trim()
  )
  assert.equal(requestPayload("откуда;куда\nA;B", "text/csv"), "откуда;куда\nA;B")
})

test("HTTP helper executes login and CSV requests with no network", async () => {
  const { exerciseOldSchemaHttp } = await import("../scripts/real-env-oldschema-http.mjs")
  const requests = []
  let killed = false
  const server = {
    exitCode: null,
    on() {},
    kill() {
      killed = true
      this.exitCode = 0
    },
  }
  const response = (data) => ({
    status: 200,
    headers: { get: () => "application/json", getSetCookie: () => [] },
    json: async () => data,
  })
  const fetchImpl = async (address, options) => {
    const u = new URL(address)
    requests.push({ path: u.pathname, ...options })
    if (u.pathname === "/api/auth/csrf") return response({ csrfToken: "fake-csrf" })
    if (u.pathname === "/api/auth/login") return response({ success: true })
    return response({ ok: true })
  }
  const csv = "откуда;куда\nA;B"
  const result = await exerciseOldSchemaHttp({
    root: process.cwd(),
    env: { DATABASE_URL: url, DIRECT_URL: url },
    prefix: "v16",
    password: "dummy",
    port: 12345,
    full: false,
    checks: [{ method: "POST", path: "/csv", body: csv, contentType: "text/csv" }],
    spawnProcess: () => server,
    fetchImpl,
  })
  assert.equal(killed, true)
  assert.equal(result.find((x) => x.path === "/api/auth/login").status, 200)
  assert.equal(result.find((x) => x.path === "/csv").status, 200)
  const login = requests.find((x) => x.path === "/api/auth/login")
  assert.equal(login.headers["content-type"], "application/json")
  assert.deepEqual(JSON.parse(login.body), { email: "v16@example.invalid", password: "dummy" })
  assert.equal(login.headers["x-csrf-token"], "fake-csrf")
  const post = requests.find((x) => x.path === "/csv")
  assert.equal(post.headers["content-type"], "text/csv")
  assert.equal(post.body, csv)
})
test("old 503 is accepted only for documented protective errors", async () => {
  const { validOldFlagResponse } = await import("../scripts/real-env-oldschema.mjs")
  assert.equal(
    validOldFlagResponse("ROUTE_MANUAL_ORDER_CONTACTS", {
      executed: true,
      status: 503,
      code: "manual_contacts_unavailable",
    }),
    true
  )
  assert.equal(
    validOldFlagResponse("ROUTE_MANUAL_IMPORT_STORE", {
      executed: true,
      status: 503,
      code: "manual_import_unavailable",
    }),
    true
  )
  for (const old of [
    { executed: true, status: 503 },
    { executed: true, status: 500, code: "manual_contacts_unavailable" },
    { executed: true, status: 503, code: "unexpected" },
    { executed: false, status: 503, code: "manual_contacts_unavailable" },
  ])
    assert.equal(validOldFlagResponse("ROUTE_MANUAL_ORDER_CONTACTS", old), false)
  assert.equal(
    validOldFlagResponse("ROUTE_RATE_ESTIMATE", { executed: true, status: 503, code: "manual_contacts_unavailable" }),
    false
  )
})

test("HTML comparison retains ordinary class, href and data attributes", async () => {
  const { compareHttpBodies } = await import("../scripts/real-env-oldschema-http.mjs")
  const r = (value) => ({ method: "GET", path: "/lm", status: 200, response: { kind: "html", value } })
  const base = '<a class="one" href="/orders" data-state="new" nonce="abc">Открыть</a>'
  for (const altered of [
    base.replace("one", "two"),
    base.replace("/orders", "/routes"),
    base.replace('data-state="new"', 'data-state="old"'),
  ])
    assert.equal(compareHttpBodies([r(base)], [r(altered)]).different.length, 1)
  assert.equal(compareHttpBodies([r(base)], [r(base.replace('nonce="abc"', 'nonce="xyz"'))]).different.length, 0)
})
test("fixed diagnostic clock covers Date call, constructor and now only in child process", async () => {
  const { spawnSync } = await import("node:child_process")
  const result = spawnSync(
    process.execPath,
    [
      "--require",
      "./scripts/real-env-fixed-clock.cjs",
      "-e",
      `console.log(JSON.stringify([Date.now(),new Date().toISOString(),new Date(0).toISOString(),Date()]))`,
    ],
    { env: { ...process.env, V19_FIXED_NOW: "2026-12-28T10:00:00.000Z" }, encoding: "utf8" }
  )
  assert.equal(result.status, 0, result.stderr)
  const value = JSON.parse(result.stdout)
  assert.equal(value[0], Date.parse("2026-12-28T10:00:00.000Z"))
  assert.equal(value[1], "2026-12-28T10:00:00.000Z")
  assert.equal(value[2], "1970-01-01T00:00:00.000Z")
  assert.match(value[3], /2026/)
})

test("11a independently requires databases, coverage, status, pages and classified differences", async () => {
  const { oldSchemaVerdictA, flagEvidence11B } = await import("../scripts/real-env-oldschema.mjs")
  const good = { separateDatabases: true, bodyCoverage: true, statusesOK: true, lmPagesOK: true, bodyDifferences: [] }
  assert.deepEqual(oldSchemaVerdictA(good), { ok: true, failed: [] })
  for (const key of ["separateDatabases", "bodyCoverage", "statusesOK", "lmPagesOK"])
    assert.deepEqual(oldSchemaVerdictA({ ...good, [key]: false }).failed, [key])
  for (const diff of [
    [{ classification: "г", proof: "регрессия" }],
    [{ classification: "а", proof: "" }],
    [{ classification: null, proof: null }],
  ])
    assert.deepEqual(oldSchemaVerdictA({ ...good, bodyDifferences: diff }).failed, ["bodyDifferences"])
  assert.equal(
    oldSchemaVerdictA({ ...good, bodyDifferences: [{ classification: "а", proof: "доказанное время" }] }).ok,
    true
  )
  assert.equal(flagEvidence11B([]).filter((x) => x.proven).length, 0)
  assert.equal(oldSchemaVerdictA(good).ok, true)
})

test("11A accepts only documented 503 and golden fixture keeps full JSON fields", async () => {
  const { expectedHttpStatus, compareHttpBodies } = await import("../scripts/real-env-oldschema-http.mjs")
  assert.equal(
    expectedHttpStatus({ status: 503, path: "/api/logist/routing/plan", code: "manual_contacts_unavailable" }),
    true
  )
  assert.equal(
    expectedHttpStatus({ status: 503, path: "/api/logist/routing/manual-import", code: "manual_store_unavailable" }),
    true
  )
  for (const row of [
    { status: 500, path: "/lm" },
    { status: 503, path: "/lm", code: "manual_contacts_unavailable" },
    { status: 503, path: "/api/logist/routing/plan", code: "unknown" },
    { status: 0 },
  ])
    assert.equal(expectedHttpStatus(row), false)
  const fixture = JSON.parse(readFileSync("tests/fixtures/route-plan-baseline-2f8e6ee-fixed.json", "utf8"))
  assert.equal(fixture.summary.now, "2026-12-28T10:00:00.000Z")
  const row = (value) => ({
    method: "POST",
    path: "/api/logist/routing/plan",
    status: 200,
    response: { kind: "json", value },
  })
  assert.equal(compareHttpBodies([row(fixture)], [row(fixture)]).different.length, 0)
  const mutated = structuredClone(fixture)
  mutated.extraGoldenField = true
  assert.equal(compareHttpBodies([row(mutated)], [row(fixture)]).different.length, 1)
})

test("v20 allowlist admits only documented extra object fields; old data, types and arrays stay strict", async () => {
  const { compareHttpBodies } = await import("../scripts/real-env-oldschema-http.mjs")
  const r = (value) => ({ method: "POST", path: "/plan", status: 200, response: { kind: "json", value } })
  const allowlist = {
    json: [
      { request: "POST /plan", path: "$.extra" },
      { request: "POST /plan", path: "$.extra.known" },
    ],
    html: [],
  }
  const cmp = (a, b) => compareHttpBodies([r(a)], [r(b)], { allowlist }).different
  const base = { price: 7, ordered: [1, 2], obj: { required: true } }
  assert.equal(cmp({ ...base, extra: { known: 1 } }, base).length, 0)
  for (const a of [
    { ...base, unlisted: 1 },
    { ...base, extra: { known: 1, unknown: 2 } },
    { ...base, price: 8 },
    { ...base, price: "7" },
    { ...base, ordered: [2, 1] },
    { price: 7, ordered: [1, 2], obj: {} },
  ])
    assert.equal(cmp(a, base).length, 1)
  assert.equal(cmp({ items: [{ id: "B" }, { id: "A" }] }, { items: [{ id: "A" }, { id: "B" }] }).length, 1)
  assert.equal(
    compareHttpBodies([{ ...r({ ...base, extra: { known: 1 } }), path: "/other" }], [{ ...r(base), path: "/other" }], {
      allowlist,
    }).different.length,
    1
  )
})
test("v20 exact unchecked contact control is the only approved HTML addition", async () => {
  const { compareHttpBodies } = await import("../scripts/real-env-oldschema-http.mjs")
  const r = (value) => ({ method: "GET", path: "/lm/routes/assistant", status: 200, response: { kind: "html", value } })
  const label =
    '<label class="m-3 block text-sm"><input type="checkbox"/> Только грузы с подтверждённым доступным контактом</label>'
  const base = "<main><p>Текст</p></main>",
    branch = base.replace("<p>", label + "<p>")
  const allowlist = {
    json: [],
    html: [{ request: "GET /lm/routes/assistant", kind: "contactable-checkbox-unchecked-v1" }],
  }
  const cmp = (a, b) => compareHttpBodies([r(a)], [r(b)], { allowlist }).different.length
  assert.equal(cmp(branch, base), 0)
  assert.equal(cmp(branch.replace('type="checkbox"', 'type="checkbox" checked=""'), base), 1)
  assert.equal(cmp(branch.replace("m-3", "m-4"), base), 1)
  assert.equal(cmp(branch.replace("Текст", "Иной текст"), base), 1)
  assert.equal(cmp(branch + label, base), 1)
})

test("v33 excludes only the one marked diagnostics section on the assistant page", async () => {
  const { compareHttpBodies } = await import("../scripts/real-env-oldschema-http.mjs")
  const row = (html, path = "/lm/routes/assistant") => ({
    method: "GET",
    path,
    status: 200,
    response: { kind: "html", value: html },
  })
  const section =
    '<section aria-label="Обновление и диагностика грузов" class="m-3 rounded-lg border p-3 text-sm"><h2>Диагностика</h2><p>Текст</p></section>'
  const base = "<main><p>Другой текст</p></main>"
  const html = base.replace("<p>", section + "<p>")
  const allowlist = { json: [], html: [{ request: "GET /lm/routes/assistant", kind: "scan-diagnostic-section-v33" }] }
  const count = (a, b = base, path = "/lm/routes/assistant") =>
    compareHttpBodies([row(a, path)], [row(b, path)], { allowlist }).different.length
  assert.equal(count(html), 0)
  assert.equal(count(html.replace("Другой текст", "Изменён")), 1)
  assert.equal(count(html + section), 1)
  assert.equal(count(html, base, "/other"), 1)
  assert.equal(count(html.replace("m-3", "m-4")), 1)
  assert.equal(count(html.replace("<h2>", "<section><h2>")), 1)
})
