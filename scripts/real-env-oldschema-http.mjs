// Local HTTP exercise only. Caller must have validated the disposable database.
import { spawn } from "node:child_process"
import path from "node:path"
import { createServer } from "node:net"
export const requestPayload = (body, contentType = "application/json") =>
  contentType === "text/csv" ? body : JSON.stringify(body)
export async function exerciseOldSchemaHttp({
  root,
  env,
  prefix,
  password,
  port,
  full = true,
  checks = [],
  spawnProcess = spawn,
  fetchImpl = fetch,
}) {
  const target = new URL(env.DATABASE_URL)
  if (
    !["v16", "v16baseline", "v16flags", "v16probe"].includes(prefix) ||
    !["postgres:", "postgresql:"].includes(target.protocol) ||
    !["127.0.0.1", "localhost"].includes(target.hostname) ||
    !["/scratch_old_base", "/scratch_old_branch", "/scratch_new_tables"].includes(target.pathname) ||
    target.search ||
    target.hash ||
    env.DIRECT_URL !== env.DATABASE_URL
  )
    throw Error("HTTP fixture rejected")
  port ??= await new Promise((resolve, reject) => {
    const socket = createServer()
    socket.once("error", reject)
    socket.listen(0, "127.0.0.1", () => {
      const selected = socket.address().port
      socket.close((error) => (error ? reject(error) : resolve(selected)))
    })
  })
  const results = [],
    origin = `http://127.0.0.1:${port}`,
    server = spawnProcess(
      process.execPath,
      [path.join(root, "node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(port)],
      { cwd: root, env, stdio: "ignore" }
    )
  let serverError = false
  server.on("error", () => {
    serverError = true
  })
  try {
    let ready = false
    for (let i = 0; i < 45; i++) {
      if (serverError || server.exitCode !== null) break
      try {
        await fetchImpl(origin + "/login", { redirect: "manual", signal: AbortSignal.timeout(1000) })
        ready = true
        break
      } catch {
        await new Promise((r) => setTimeout(r, 1000))
      }
    }
    if (!ready) return [{ method: "START", path: "/login", status: 0, error: "сервер не запустился" }]
    let csrf = "",
      cookies = new Map()
    const request = async (method, pathname, body, reportPath = pathname, contentType = "application/json") => {
      const headers = {}
      if (cookies.size) headers.cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join("; ")
      if (body !== undefined) {
        headers["content-type"] = contentType
        headers["x-csrf-token"] = csrf
      }
      try {
        const res = await fetchImpl(origin + pathname, {
          method,
          headers,
          redirect: "manual",
          ...(body !== undefined ? { body: requestPayload(body, contentType) } : {}),
          signal: AbortSignal.timeout(30000),
        })
        for (const value of res.headers.getSetCookie()) {
          const pair = value.split(";")[0],
            eq = pair.indexOf("=")
          if (eq > 0) cookies.set(pair.slice(0, eq), pair.slice(eq + 1))
        }
        let data = {},
          bodyText = ""
        const responseType = res.headers.get("content-type") ?? ""
        if (responseType.includes("application/json")) data = await res.json()
        else bodyText = await res.text()
        const error =
          typeof data.error === "string"
            ? data.error
            : typeof data.message === "string" && (res.status >= 400 || data.success === false || data.ok === false)
              ? data.message
              : typeof data.code === "string" && (res.status >= 400 || data.success === false || data.ok === false)
                ? data.code
                : ""
        const outcome =
          typeof data.success === "boolean"
            ? `success=${data.success}`
            : typeof data.ok === "boolean"
              ? `ok=${data.ok}`
              : ""
        results.push({
          method,
          path: reportPath,
          status: res.status,
          error: error.replaceAll(password, "[скрыто]"),
          outcome,
          code: typeof data.code === "string" ? data.code : "",
          response: responseType.includes("application/json")
            ? { kind: "json", value: data }
            : { kind: "html", value: bodyText },
        })
        return { status: res.status, data }
      } catch {
        results.push({ method, path: reportPath, status: 0, error: "HTTP недоступен" })
        return { status: 0, data: {} }
      }
    }
    await request("GET", "/login")
    const token = await request("GET", "/api/auth/csrf")
    csrf = token.data.csrfToken ?? ""
    const login = await request("POST", "/api/auth/login", { email: `${prefix}@example.invalid`, password })
    if (login.status !== 200 || login.data.success !== true) {
      results.push({ method: "СКИП", path: "authenticated", status: 0, error: "вход не прошёл" })
      return results
    }
    for (const check of checks)
      await request(
        check.method,
        check.path,
        typeof check.body === "function" ? check.body(results) : check.body,
        check.reportPath ?? check.path,
        check.contentType
      )
    if (!full) return results
    for (const p of [
      "/api/vehicles",
      "/api/drivers",
      "/api/clients",
      "/api/orders",
      "/api/routes",
      "/api/payments",
      "/api/reports",
    ])
      await request("GET", p)
    for (const p of [
      "/lm",
      "/lm/fleet",
      "/lm/drivers",
      "/lm/clients",
      "/lm/orders",
      "/lm/routes",
      "/lm/routes/assistant",
      "/lm/payments",
      "/lm/reports",
    ])
      await request("GET", p)
    await request("POST", "/api/logist/routing/plan", {
      source: "ati",
      selectedIds: [`${prefix}-cache`],
      vehicleId: `${prefix}-vehicle`,
      start: { city: "Ярославль", point: { lat: 57.626, lng: 39.884 } },
      startRadiusKm: 100,
      detourKm: 150,
    })
    const prep = await request("POST", "/api/routes/prepare", {
      items: [
        {
          source: "cache",
          id: `${prefix}-cache`,
          agreedPrice: 75000,
          expectedCargo: {
            routeFrom: "Ярославль",
            routeTo: "Нижний Новгород",
            weight: 4000,
            volume: 15,
            truckType: "тент",
            loadingDate: null,
          },
        },
      ],
    })
    const orderId = prep.data.orders?.[0]?.id
    if (orderId) {
      const ops = [
          { kind: "load", orderId },
          { kind: "unload", orderId },
        ],
        planRequest = {
          orderIds: [orderId],
          vehicleId: `${prefix}-vehicle`,
          driverId: `${prefix}-driver`,
          operations: ops,
          returnToBase: true,
          maxHours: 180,
          start: { label: "Ярославль", point: { lat: 57.626, lng: 39.884 } },
        }
      const estimate = await request("POST", "/api/routes/estimate", planRequest)
      if (estimate.data.success && estimate.data.plan && estimate.data.orderPlaces?.[orderId]) {
        const e = estimate.data.plan.economics,
          expectedQuote = {
            revenue: Math.round(e.revenue),
            knownCostRub: Math.round(e.knownCostRub),
            netCommittedRub: Math.round(e.netCommittedRub),
            totalKm: Math.round(e.totalKm),
            status: e.status,
          }
        const expectedPoints = ops.map((op) => ({
          ...op,
          point:
            op.kind === "load"
              ? estimate.data.orderPlaces[op.orderId].fromPoint
              : estimate.data.orderPlaces[op.orderId].toPoint,
        }))
        const created = await request("POST", "/api/routes", {
          orderIds: [orderId],
          vehicleId: `${prefix}-vehicle`,
          driverId: `${prefix}-driver`,
          manualRoute: {
            operations: ops,
            expectedPoints,
            expectedQuote,
            expectedWarnings: estimate.data.plan.warnings,
            returnToBase: true,
            maxHours: 180,
            start: planRequest.start,
          },
        })
        const routeId = created.data.route?.id
        if (routeId) {
          await request(
            "PATCH",
            `/api/routes/${routeId}`,
            { notes: "Одноразовая проверка пересчёта" },
            "/api/routes/{routeId}"
          )
          await request("POST", `/api/routes/${routeId}/rebuild`, {}, "/api/routes/{routeId}/rebuild")
        } else results.push({ method: "СКИП", path: "/api/routes/{routeId}", status: 0, error: "рейс не создан" })
      } else results.push({ method: "СКИП", path: "/api/routes", status: 0, error: "предварительный расчёт не прошёл" })
    } else
      results.push({
        method: "СКИП",
        path: "/api/routes/estimate и /api/routes",
        status: 0,
        error: "подготовка не прошла",
      })
    return results
  } finally {
    server.kill("SIGTERM")
    await new Promise((resolve) => {
      if (server.exitCode !== null) return resolve()
      const timeout = setTimeout(resolve, 3000)
      server.once("exit", () => {
        clearTimeout(timeout)
        resolve()
      })
    })
  }
}

// Only named, documented fail-closed 503 responses are expected; all other
// 5xx (including any HTML page) must block the no-flags comparison.
export function expectedHttpStatus(row) {
  if (!Number.isInteger(row?.status) || row.status < 100) return false
  if (row.status < 500) return true
  return (
    row.status === 503 &&
    ((row.path === "/api/logist/routing/plan" && row.code === "manual_contacts_unavailable") ||
      (row.path === "/api/logist/routing/manual-import" &&
        ["manual_import_unavailable", "manual_store_unavailable"].includes(row.code)))
  )
}

// Compare only executed matching requests; missing or skipped entries remain unknown.
export function compareOldSchemaHttp(branch, baseline) {
  const key = (x) => x.method + " " + x.path,
    old = new Map(baseline.filter((x) => x.method !== "СКИП").map((x) => [key(x), x])),
    current = new Map(branch.filter((x) => x.method !== "СКИП").map((x) => [key(x), x]))
  const regression = [],
    missing = []
  for (const name of new Set([...old.keys(), ...current.keys()])) {
    const a = old.get(name),
      b = current.get(name)
    if (!a || !b || !a.status || !b.status) {
      missing.push(name)
      continue
    }
    const passed = (x) => x.status >= 200 && x.status < 300 && !/^(ok|success)=false$/.test(x.outcome ?? "")
    if (passed(a) && !passed(b)) regression.push(name)
  }
  return {
    regression,
    missing,
    compared: [...old.keys()].filter((k) => current.has(k) && old.get(k).status && current.get(k).status).length,
  }
}

// Volatile values are replaced, not removed: a missing field remains visible.
export const volatileFields = [
  "createdAt",
  "updatedAt",
  "csrfToken",
  "token",
  "accessToken",
  "refreshToken",
  "password",
  "passwordHash",
  "passwordSalt",
  "planTimeMs",
  "durationMs",
]
const volatile = new Set(volatileFields)
const identifier = (k) => k === "id" || /Id$/.test(k) || /Ids$/.test(k)
export function normalizeHttpBody(value) {
  if (Array.isArray(value)) return value.map(normalizeHttpBody)
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, volatile.has(k) ? "[переменное значение]" : normalizeHttpBody(value[k])])
    )
  return value
}
const typeOf = (v) => (v === undefined ? "отсутствует" : v === null ? "null" : Array.isArray(v) ? "array" : typeof v)
const preview = (value, redact) => {
  if (value === undefined) return "[отсутствует]"
  const text = JSON.stringify(value)
  return redact(text === undefined ? String(value) : text).slice(0, 200)
}
const entityDecode = (s) =>
  s
    .replace(/&#(?:x([\da-f]+)|(\d+));/gi, (_, hex, dec) => {
      const code = parseInt(hex || dec, hex ? 16 : 10)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "�"
    })
    .replace(
      /&(?:nbsp|amp|lt|gt|quot|apos);/gi,
      (x) =>
        ({ "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" })[x.toLowerCase()] ?? x
    )
// Compare markup as well as approximate visible text. Only the explicitly
// enumerated build noise is changed; ordinary attributes remain significant.
export function normalizeHtml(html) {
  const raw = String(html)
  const staticCount = [...raw.matchAll(/\b(?:src|href)\s*=\s*["']([^"']*)["']/gi)].filter((m) =>
    /\/_next\/static\//.test(m[1])
  ).length
  const text = entityDecode(
    raw
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<[^>]*>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim()
  let markup = raw
    .replace(/<script\b[^>]*>\s*self\.__next_f\.push\([\s\S]*?<\/script\s*>/gi, "<script>[RSC/Flight]</script>")
    .replace(/(?:<script>\[RSC\/Flight\]<\/script>\s*)+/g, "<script>[RSC/Flight]</script>")
    .replace(/(\bnonce\s*=\s*)(["'])[^"']*\2/gi, "$1$2[nonce]$2")
    .replace(/([?&](?:amp;)?dpl=)[^&#"'\s<>]+/gi, "$1[dpl]")
    .replace(/(\bdata-(?:dpl|deployment-id)\s*=\s*)(["'])[^"']*\2/gi, "$1$2[dpl]$2")
    .replace(/("buildId"\s*:\s*")[^"]*(")/g, "$1[buildId]$2")
    .replace(/(\/_next\/data\/)[^/"'?]+/g, "$1[buildId]")
    .replace(/(\/_next\/static\/)([^"'\s?<>]+)/g, (_all, prefix, asset) => {
      const segments = asset.split("/")
      if (
        segments.length > 1 &&
        !["chunks", "css", "media"].includes(segments[0]) &&
        /^[_A-Za-z0-9-]{8,}$/.test(segments[0])
      )
        segments[0] = "[buildId]"
      return (
        prefix +
        segments
          .join("/")
          // Turbopack emits 13-character base36-style content hashes (not just
          // hexadecimal); require a digit so ordinary named chunks remain visible.
          .replace(
            /(^|\/)(?=[a-z0-9_-]{13}\.(?:js|css|woff2?|map)$)(?=[a-z0-9_-]*\d)[a-z0-9_-]{13}(?=\.(?:js|css|woff2?|map)$)/gi,
            "$1[hash]"
          )
          .replace(/(^|[.\/-])[a-f0-9]{4,}(?=\.(?:js|css|woff2?|map)(?:$|\?))/gi, "$1[hash]")
      )
    })
  return { markup, text, staticCount }
}

// Wildcards match only a single numeric array index, never a property name.
function allowMatcher(entries, request) {
  const patterns = entries
    .filter((entry) => entry?.request === request && typeof entry.path === "string")
    .map((entry) => entry.path)
  return (path) => patterns.some((pattern) => pattern === path.replace(/\[\d+\]/g, "[*]"))
}
function approvedAddition(value, path, allows) {
  if (!allows(path)) return false
  if (Array.isArray(value))
    return value.every((child, index) =>
      child && typeof child === "object" ? approvedAddition(child, `${path}[${index}]`, allows) : true
    )
  if (value && typeof value === "object")
    return Object.keys(value).every((key) => approvedAddition(value[key], `${path}.${key}`, allows))
  return true
}
const CHECKBOX_LABEL =
  '<label class="m-3 block text-sm"><input type="checkbox"/> Только грузы с подтверждённым доступным контактом</label>'
function approvedHtml(branch, baseline, request, entries) {
  let result = branch
  if (entries.some((entry) => entry?.request === request && entry.kind === "contactable-checkbox-unchecked-v1")) {
    if (result.split(CHECKBOX_LABEL).length === 2 && !baseline.includes(CHECKBOX_LABEL))
      result = result.replace(CHECKBOX_LABEL, "")
  }
  // Only the single explicitly marked diagnostic section on this exact page.
  // Never span nested sections or erase a second copy / baseline content.
  if (entries.some((entry) => entry?.request === request && entry.kind === "scan-diagnostic-section-v33")) {
    const opening = '<section aria-label="Обновление и диагностика грузов" class="m-3 rounded-lg border p-3 text-sm">'
    if (result.split(opening).length === 2 && !baseline.includes(opening)) {
      const at = result.indexOf(opening),
        end = result.indexOf("</section>", at + opening.length)
      if (end !== -1 && !result.slice(at + opening.length, end).includes("<section"))
        result = result.slice(0, at) + result.slice(end + "</section>".length)
    }
  }
  return result
}

function jsonDifferences(branch, baseline, redact, allows = () => false) {
  const diffs = [],
    forward = new Map(),
    reverse = new Map()
  const keyOf = (x) => typeof x + ":" + x
  const bind = (a, b) => {
    const ak = keyOf(a),
      bk = keyOf(b)
    if (!forward.has(ak) && !reverse.has(bk)) {
      forward.set(ak, bk)
      reverse.set(bk, ak)
    }
  }
  // Equal identifiers are anchors, even if their containing arrays were
  // reordered. Do not permit the positional mapper to swap known identities.
  const ids = (node, key = "", idContext = false, out = new Set()) => {
    if (node == null) return out
    if ((identifier(key) || idContext) && (typeof node === "string" || typeof node === "number")) out.add(keyOf(node))
    else if (Array.isArray(node)) node.forEach((child) => ids(child, "", idContext || /Ids$/.test(key), out))
    else if (typeof node === "object") for (const [k, v] of Object.entries(node)) ids(v, k, false, out)
    return out
  }
  const aIds = ids(branch),
    bIds = ids(baseline)
  for (const k of aIds)
    if (bIds.has(k)) {
      forward.set(k, k)
      reverse.set(k, k)
    }
  // Discover remaining IDs on structurally corresponding fields first.
  const collect = (a, b, key = "", idContext = false) => {
    if (a == null || b == null || typeOf(a) !== typeOf(b) || volatile.has(key)) return
    if ((identifier(key) || idContext) && (typeof a === "string" || typeof a === "number")) {
      bind(a, b)
      return
    }
    if (Array.isArray(a)) {
      for (let i = 0; i < Math.min(a.length, b.length); i++) collect(a[i], b[i], "", idContext || /Ids$/.test(key))
      return
    }
    if (typeof a === "object") for (const k of Object.keys(a)) if (Object.hasOwn(b, k)) collect(a[k], b[k], k)
  }
  collect(branch, baseline)
  const add = (path, kind, a, b) => {
    if (path === "$.markup" && typeof a === "string" && typeof b === "string") {
      let i = 0
      while (i < Math.min(a.length, b.length) && a[i] === b[i]) i++
      const fragment = (s) => redact(s.slice(Math.max(0, i - 80), i + 160))
      diffs.push({
        path,
        kind,
        offset: i,
        branch: { type: "string", value: fragment(a) },
        baseline: { type: "string", value: fragment(b) },
      })
      return
    }
    diffs.push({
      path,
      kind,
      branch: { type: typeOf(a), value: preview(a, redact) },
      baseline: { type: typeOf(b), value: preview(b, redact) },
    })
  }
  const walk = (a, b, path, key = "", idContext = false) => {
    if (a === undefined || b === undefined) {
      if (a !== b && !(b === undefined && a !== undefined && approvedAddition(a, path, allows)))
        add(path, a === undefined ? "поле только в baseline" : "поле только в ветке", a, b)
      return
    }
    if (typeOf(a) !== typeOf(b)) {
      add(path, "разные типы", a, b)
      return
    }
    if (volatile.has(key)) return
    if (
      (typeof a === "string" || typeof a === "number") &&
      (identifier(key) || idContext || forward.has(keyOf(a)) || reverse.has(keyOf(b)))
    ) {
      const ak = keyOf(a),
        bk = keyOf(b)
      if ((forward.has(ak) && forward.get(ak) !== bk) || (reverse.has(bk) && reverse.get(bk) !== ak))
        add(path, "нарушено соответствие id", a, b)
      else if (identifier(key) || idContext) bind(a, b)
      else if (!forward.has(ak) || !reverse.has(bk)) add(path, "значения различаются", a, b)
      return
    }
    if (Array.isArray(a)) {
      for (let i = 0; i < Math.max(a.length, b.length); i++)
        walk(a[i], b[i], `${path}[${i}]`, "", idContext || /Ids$/.test(key))
      return
    }
    if (a && typeof a === "object") {
      const consumed = new Set()
      for (const name of Object.keys(a).sort()) {
        const mapping = forward.get("string:" + name),
          mapped = mapping?.startsWith("string:") ? mapping.slice(7) : undefined
        const other = Object.hasOwn(b, name) ? name : mapped && Object.hasOwn(b, mapped) ? mapped : name
        consumed.add(other)
        walk(a[name], b[other], `${path}.${name}`, name)
      }
      for (const name of Object.keys(b).sort())
        if (!consumed.has(name)) walk(undefined, b[name], `${path}.${name}`, name)
      return
    }
    if (!Object.is(a, b)) add(path, "значения различаются", a, b)
  }
  walk(branch, baseline, "$")
  return diffs
}
export function compareHttpBodies(
  branch,
  baseline,
  { redact = (x) => String(x), allowlist = { json: [], html: [] } } = {}
) {
  if (!Array.isArray(allowlist?.json) || !Array.isArray(allowlist?.html)) throw Error("invalid additive allowlist")
  const key = (x) => x.method + " " + x.path,
    a = new Map(branch.filter((x) => x.method !== "СКИП").map((x) => [key(x), x])),
    b = new Map(baseline.filter((x) => x.method !== "СКИП").map((x) => [key(x), x]))
  const missing = [],
    different = []
  let compared = 0
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(name),
      y = b.get(name)
    if (!x?.status || !y?.status || !x.response || !y.response) {
      missing.push(name)
      continue
    }
    compared++
    if (x.status !== y.status || x.response.kind !== y.response.kind) {
      different.push({
        request: name,
        diffs: [
          {
            path: "$response",
            kind: "разные типы или статус",
            branch: { type: x.response.kind, value: String(x.status) },
            baseline: { type: y.response.kind, value: String(y.status) },
          },
        ],
      })
      continue
    }
    let diffs
    if (x.response.kind === "html") {
      const xx = normalizeHtml(approvedHtml(x.response.value, y.response.value, name, allowlist.html)),
        yy = normalizeHtml(y.response.value)
      diffs = jsonDifferences(xx, yy, redact)
    } else diffs = jsonDifferences(x.response.value, y.response.value, redact, allowMatcher(allowlist.json, name))
    if (diffs.length) different.push({ request: name, diffs })
  }
  return { compared, missing, different }
}
