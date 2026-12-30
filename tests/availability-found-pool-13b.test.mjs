import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
const { isFresh } = await import("../lib/logist-mobile/route-builder.ts")
const { mergeLoads, mergeRecentLoads } = await import("../lib/logist-mobile/pool.ts")
const {
  rememberCache,
  rememberOrder,
  inheritDiagnosticMetadata,
  diagnosticRecord,
  diagnoseAvailability,
  runAvailabilityShadow,
} = await import("../lib/routing/availability-diagnostics.ts")
const { requestServerPlan } = await import("../lib/routing/client.ts")
const { mergePreliminaryInputs } = await import("../lib/routing/preliminary-pool.ts")
process.env.NODE_ENV = "development"
let flag = "1"
globalThis.window = { sessionStorage: { getItem: () => flag } }
const now = new Date("2026-10-22T12:55:00.000Z"),
  future = "2026-10-23T12:55:00.000Z",
  past = "2026-10-22T12:54:59.000Z"
const B = (patch = {}) => ({
  id: "cache-B",
  loadId: "external-B",
  fromCity: "Рязань",
  toCity: "Нижний Новгород",
  fromPoint: { lat: 54.6269, lng: 39.6916 },
  toPoint: { lat: 56.3269, lng: 44.0059 },
  loadingDate: "2026-10-21T23:55:00.000Z",
  scannedAt: now.toISOString(),
  status: "new",
  weightKg: 5000,
  volumeM3: 20,
  cargoType: "Палеты",
  truckType: "Тент",
  priceRub: 100000,
  priceWithNds: null,
  distanceKm: 400,
  firmName: null,
  firmUrl: null,
  contactPhone: null,
  ...patch,
})
const remember = (l, extra = {}) =>
  rememberCache(l, {
    id: l.id,
    atiLoadId: l.loadId,
    status: l.status,
    loadingDate: l.loadingDate,
    scannedAt: l.scannedAt,
    expiresAt: future,
    ...extra,
  })
const vehicle = {
  id: "truck",
  plate: "synthetic",
  type: "Тент",
  capacity: 20000,
  volume: 90,
  status: "available",
  fuelConsumptionPer100: 30,
}
const options = (loads) => ({
  startCity: "Рязань",
  startPoint: { lat: 54.6269, lng: 39.6916 },
  loads,
  now,
  vehicles: [vehicle],
  fuelPriceRubPerL: 62,
  allowOneWay: true,
  maxHours: 120,
  startRadiusKm: 100,
  detourKm: 100,
  minProfitPerKm: 0,
  contactableOnly: false,
})
const reply = async () => ({ ok: true, status: 200, json: async () => ({ ok: false, message: "synthetic refusal" }) })
async function request(loads, { on = true, throws = false, offline = false, exclude = [] } = {}) {
  let body, stats
  const input = options(loads)
  input.excludeIds = exclude
  const result = await requestServerPlan(
    input,
    async (_url, init) => {
      body = JSON.parse(init.body)
      if (offline) throw Error("offline")
      return reply()
    },
    on
      ? {
          now,
          sink: (x) => {
            stats = x
            if (throws) throw Error("diagnostic failure")
          },
        }
      : undefined
  )
  return { body, stats, result }
}
// This reproduces only the documented page assembly for fixtures with loadId.
// React, callbacks, scan and restore endpoint are NOT executed here.
function syntheticAssembly(initial, found, extra) {
  const usable = initial.filter((x) => x.status === "new" && isFresh(x, now) && x.fromCity !== "—" && x.toCity !== "—")
  let combined = found.length ? mergeRecentLoads(usable, found) : usable
  if (found.length) {
    const seen = new Set()
    combined = combined.filter((x) => {
      const key = `ati:${x.loadId}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  return { usable, pool: mergeRecentLoads(combined, extra) }
}
test("page statically retains the usableLoads filter and observes the pool before request", () => {
  const src = readFileSync("app/lm/routes/assistant/page.tsx", "utf8")
  const a = src.indexOf("  const usableLoads = useMemo("),
    b = src.indexOf("  /**\n   * Грузы с координатами", a)
  assert.ok(a >= 0 && b > a)
  const usable = src.slice(a, b)
  assert.match(
    usable,
    /loads\.filter\(\s*\(load\) =>\s*load\.status === "new" &&[\s\S]*?isFreshLoad\(load\) &&\s*shortCity\(load\.fromCity\) !== "—" &&\s*shortCity\(load\.toCity\) !== "—"/
  )
  assert.match(usable, /\[loads, excludeIds, calls, organization\?\.id\]/)
  assert.match(src, /runAvailabilityShadow\(true, pool, now/)
  assert.ok(
    src.indexOf("runAvailabilityShadow(true, pool, now") <
      src.indexOf("requestServerPlan(planOptions, undefined, selectionShadow)")
  )
  assert.match(src, /workingFreshnessCheck: "unknown"/)
  assert.match(src, /inheritDiagnosticMetadata\(load, \{ \.\.\.load, bodyOverride: true \}\)/)
})
test("same old B: initial, found, extra, restore-like, rediscovery and simultaneous paths", async () => {
  const b = remember(B())
  assert.equal(isFresh(b, now), false)
  const paths = {
    A: [[b], [], []],
    B: [[], [b], []],
    C: [[], [], [b]],
    D: [[], [{ ...b }], []],
    E: [[b], [b], []],
    F: [[b], [b], [b]],
  }
  for (const [name, args] of Object.entries(paths)) {
    const { usable, pool } = syntheticAssembly(...args)
    assert.equal(usable.length, 0, name)
    assert.equal(pool.length, name === "A" ? 0 : 1, name)
    const x = await request(pool)
    assert.deepEqual(x.body.selectedIds, name === "A" ? [] : ["external-B"], name)
    const summary = diagnoseAvailability(pool, now, diagnosticRecord)
    if (name !== "A") assert.equal(summary.legacyRejected, 1, name)
    if (name === "D") assert.equal(summary.recordsWithoutMetadata, 1)
    else if (name !== "A") assert.equal(summary.recordsWithMetadata, 1)
    if (name !== "A") {
      const f = await request(pool, { offline: true })
      assert.equal(f.result.origin, "local")
      assert.equal(f.result.variants.length, 0, name)
    }
  }
})
test("freshness, status, TTL and exclusion are distinct on synthetic initial and found paths", async () => {
  const variants = [
    ["fresh", { loadingDate: now.toISOString() }, true, true],
    ["rejected", { status: "rejected" }, false, false],
    ["taken", { status: "taken" }, false, false],
    ["imported", { status: "imported" }, false, false],
    ["expiredTTL", {}, false, true],
    ["unknownDate", { loadingDate: null }, true, true],
    ["locallyExcluded", {}, false, true],
  ]
  for (const [name, patch, fresh, statusNew] of variants) {
    const b = remember(B(patch), name === "expiredTTL" ? { expiresAt: past } : {})
    assert.equal(isFresh(b, now), fresh, name)
    assert.equal(b.status === "new", statusNew, name)
    const initial = syntheticAssembly([b], [], []).pool,
      found = syntheticAssembly([], [b], []).pool
    assert.equal(initial.length, fresh && statusNew ? 1 : 0, name)
    assert.equal(found.length, 1, name)
    const got = await request(found, { exclude: name === "locallyExcluded" ? [b.id] : [] })
    assert.deepEqual(got.body.selectedIds, ["external-B"])
    if (name === "locallyExcluded") assert.deepEqual(got.body.excludeIds, ["external-B"])
    const r = diagnoseAvailability(found, now, diagnosticRecord)
    if (["rejected", "taken", "expiredTTL"].includes(name)) assert.equal(r.excluded, 1, name)
    if (name === "imported") assert.equal(r.recheck, 1, name)
  }
})
test("WeakMap metadata follows same object copies but never a newer unrelated object with same ID", () => {
  const original = remember(B()),
    pointCopy = inheritDiagnosticMetadata(original, { ...original, fromPoint: { lat: 54, lng: 39 } }),
    bodyCopy = inheritDiagnosticMetadata(pointCopy, { ...pointCopy, bodyOverride: true })
  assert.equal(diagnosticRecord(bodyCopy).kind, "cache")
  const newer = B({ scannedAt: "2026-10-22T12:56:00.000Z" })
  assert.equal(mergeLoads([original], [newer])[0], original)
  const picked = mergeRecentLoads([original], [newer])[0]
  assert.equal(picked, newer)
  assert.equal(diagnosticRecord(picked), undefined)
  assert.equal(diagnoseAvailability([picked], now, diagnosticRecord).recordsWithoutMetadata, 1)
})
for (const n of [0, 1, 199, 200, 201, 300, 600])
  test(`actual client selection ${n}: off/on/throw, 200 cap and unchanged request`, async () => {
    const rows = Array.from({ length: n }, (_, i) =>
      remember(B({ id: `c${i}`, loadId: `x${i}`, loadingDate: i % 2 ? now.toISOString() : "2026-10-21T23:55:00.000Z" }))
    )
    const frozen = JSON.stringify(rows)
    const a = await request(rows, { on: false }),
      b = await request(rows),
      c = await request(rows, { throws: true })
    assert.deepEqual(b.body, a.body)
    assert.deepEqual(c.body, a.body)
    assert.deepEqual(b.result, a.result)
    assert.deepEqual(c.result, a.result)
    assert.equal(JSON.stringify(rows), frozen)
    assert.equal(b.stats.beforeLimit, n)
    assert.equal(b.stats.selectedCount, Math.min(200, n))
    assert.equal(b.stats.uniqueSelectedIds, Math.min(200, n))
    assert.equal(b.stats.removedBySelectionLimit, Math.max(0, n - 200))
    assert.equal(b.stats.legacyWouldRejectButSelected, Math.ceil(Math.min(200, n) / 2))
    assert.equal(a.stats, undefined)
    assert.ok(!JSON.stringify(b.stats).includes("x0"))
  })
test("real selected string collision is counted by proven kind, never conflated as identity", async () => {
  const c = remember(B({ id: "cache", loadId: "same" })),
    o = rememberOrder(B({ id: "order", loadId: "same", isOwnOrder: true }), {
      id: "order",
      status: "agreed",
      routeId: null,
      archivedAt: null,
    })
  const x = await request([c, o])
  assert.deepEqual(x.body.selectedIds, ["same", "same"])
  assert.equal(x.stats.uniqueSelectedIds, 1)
  assert.equal(x.stats.crossKindIdCollisions, 1)
  assert.equal(x.stats.crossKindObjects, 2)
})
test("shadow disabled, production, blocked storage and repeated requests do not invoke callback", async () => {
  let hits = 0
  const l = remember(B())
  for (const [env, f] of [
    ["development", "0"],
    ["production", "1"],
  ]) {
    process.env.NODE_ENV = env
    flag = f
    await requestServerPlan(options([l]), reply, { now, sink: () => hits++ })
  }
  process.env.NODE_ENV = "development"
  flag = "1"
  assert.equal(hits, 0)
  const a = await request([l]),
    b = await request([l])
  assert.deepEqual(a.body, b.body)
  assert.deepEqual(a.stats, b.stats)
})
test("diagnostic aggregates distinguish assessment, classifier, origins, guards and counterfactual fresh", () => {
  const cache = remember(B()),
    own = rememberOrder(B({ id: "own", loadId: "own", isOwnOrder: true }), {
      id: "own",
      status: "agreed",
      archivedAt: null,
      routeId: null,
    }),
    unknown = B({ id: "missing", loadId: "missing" })
  const r = diagnoseAvailability([cache, own, unknown], now, diagnosticRecord)
  assert.equal(r.total, 3)
  assert.equal(r.recordsWithMetadata, 2)
  assert.equal(r.recordsWithoutMetadata, 1)
  assert.equal(r.unknownOrigin, 1)
  assert.equal(r.metadataLostAfterMapping, 0)
  assert.equal(r.byOrigin.external.total, 1)
  assert.equal(r.byOrigin.own.total, 1)
  assert.equal(r.byOrigin.unknown.total, 1)
  assert.equal(r.guardsUnknown, 3)
  assert.equal(r.legacyRejected, 3)
  assert.equal(
    Object.values(r.assessmentCategories).reduce((a, b) => a + b, 0),
    3
  )
  assert.equal(
    Object.values(r.windows).reduce((a, b) => a + b, 0),
    3
  )
  assert.equal(r.standard + r.conditional + r.recheck + r.excluded + r.invalid, 3)
})
test("variants through all six synthetic assembly paths retain only the filters actually modelled", async () => {
  for (const [name, patch, expiry] of [
    ["fresh", { loadingDate: now.toISOString() }, future],
    ["rejected", { status: "rejected" }, future],
    ["taken", { status: "taken" }, future],
    ["imported", { status: "imported" }, future],
    ["expiredTTL", {}, past],
    ["unknownDate", { loadingDate: null }, future],
    ["locallyExcluded", {}, future],
  ]) {
    const b = remember(B(patch), { expiresAt: expiry })
    const restoreAllowed = !["rejected", "taken", "expired", "archived"].includes(b.status)
    const restore = restoreAllowed ? [{ ...b }] : []
    const paths = {
      A: [[b], [], []],
      B: [[], [b], []],
      C: [[], [], [b]],
      D: [[], restore, []],
      E: [[b], [b], []],
      F: [[b], [b], [b]],
    }
    for (const [path, args] of Object.entries(paths)) {
      const { pool } = syntheticAssembly(...args)
      const expected = path === "A" ? b.status === "new" && isFresh(b, now) : path === "D" ? restoreAllowed : true
      assert.equal(pool.length, Number(expected), `${name}/${path}`)
      const got = await request(pool, { exclude: name === "locallyExcluded" ? [b.id] : [] })
      assert.equal(got.body.selectedIds.length, Number(expected), `${name}/${path}`)
      if (expected) {
        const r = diagnoseAvailability(pool, now, diagnosticRecord)
        assert.equal(r.total, 1)
        assert.equal(r.standard + r.conditional + r.recheck + r.excluded + r.invalid, 1)
      }
      const fallback = await request(pool, { offline: true, exclude: name === "locallyExcluded" ? [b.id] : [] })
      assert.equal(fallback.result.origin, "local")
      if (!isFresh(b, now) || b.status !== "new" || name === "locallyExcluded")
        assert.equal(fallback.result.variants.length, 0, `${name}/${path} fallback`)
    }
  }
})
test("on/off/throw preserves real request controls and server refusal", async () => {
  const a = remember(B({ bodyOverride: true, loadingDate: now.toISOString() })),
    b = remember(B({ id: "c2", loadId: "e2", loadingDate: now.toISOString() }))
  const opt = {
    ...options([a, b]),
    keepIds: [a.id],
    excludeIds: [b.id],
    agreedPrices: { [a.id]: 123450 },
    contactableOnly: true,
  }
  async function run(mode) {
    let body
    const result = await requestServerPlan(
      opt,
      async (_url, init) => {
        body = JSON.parse(init.body)
        return { ok: false, status: 403, json: async () => ({ message: "synthetic refusal" }) }
      },
      mode === "off"
        ? undefined
        : {
            now,
            sink: () => {
              if (mode === "throw") throw Error("diagnostic")
            },
          }
    )
    return { body, result }
  }
  const off = await run("off"),
    on = await run("on"),
    broken = await run("throw")
  assert.deepEqual(on, off)
  assert.deepEqual(broken, off)
  assert.deepEqual(off.body.keepIds, ["external-B"])
  assert.deepEqual(off.body.excludeIds, ["e2"])
  assert.deepEqual(off.body.bodyOverrideIds, ["external-B"])
  assert.deepEqual(off.body.agreedPrices, [{ id: "external-B", amount: 123450 }])
  assert.equal(off.body.contactableOnly, true)
  assert.equal(off.result.origin, "server")
  assert.match(off.result.note, /synthetic refusal/)
})
test("diagnostic callback errors cannot activate fallback or hide offline outcome", async () => {
  const l = remember(B({ loadingDate: now.toISOString() }))
  for (const offline of [false, true]) {
    const a = await request([l], { on: false, offline }),
      b = await request([l], { throws: true, offline })
    assert.deepEqual(a.body, b.body)
    assert.deepEqual(a.result, b.result)
    assert.equal(b.result.origin, offline ? "local" : "server")
  }
})
test("on/off/throw preserves a successful server response and does not call fallback", async () => {
  const l = remember(B({ loadingDate: now.toISOString() }))
  async function run(mode) {
    let body
    const result = await requestServerPlan(
      options([l]),
      async (_url, init) => {
        body = JSON.parse(init.body)
        return { ok: true, status: 200, json: async () => ({ ok: true, perVehicle: [], contactPhones: [] }) }
      },
      mode === "off"
        ? undefined
        : {
            now,
            sink: () => {
              if (mode === "throw") throw Error("diagnostic")
            },
          }
    )
    return { body, result }
  }
  const a = await run("off"),
    b = await run("on"),
    c = await run("throw")
  assert.deepEqual(b, a)
  assert.deepEqual(c, a)
  assert.equal(a.result.origin, "server")
})
test("early operational validation emits no misleading selection callback", async () => {
  let calls = 0
  const opt = { ...options([remember(B())]), startPoint: null }
  const r = await requestServerPlan(
    opt,
    () => {
      throw Error("no fetch")
    },
    { now, sink: () => calls++ }
  )
  assert.equal(calls, 0)
  assert.equal(r.origin, "local")
})
test("own Order withdrawn-source classifier concern is not counted as proven block", () => {
  const l = B({ id: "own", loadId: "own", isOwnOrder: true })
  const r = diagnoseAvailability([l], now, () => ({
    kind: "order",
    row: { id: "own", status: "agreed", routeId: null, archivedAt: null },
    evidence: { sourceStatus: "withdrawn" },
    guards: { access: "allowed", demo: "no", excludedLocally: false, logistRejected: false },
  }))
  assert.equal(r.classifiedExclusions, 1)
  assert.equal(r.provenBlocks, 0)
})
test("current-call exclude guard classifies matching pool objects without removing them from selectedIds", async () => {
  const b = remember(B()),
    { pool } = syntheticAssembly([], [b], []),
    excluded = new Set([b.id])
  const r = diagnoseAvailability(pool, now, (l) => ({
    ...diagnosticRecord(l),
    guards: {
      access: "unknown",
      demo: "unknown",
      excludedLocally: excluded.has(l.id) ? true : "unknown",
      logistRejected: "unknown",
    },
  }))
  assert.equal(r.excluded, 1)
  assert.equal(r.provenBlocks, 1)
  const q = await request(pool, { exclude: [b.id] })
  assert.equal(q.body.selectedIds.length, 1)
  assert.equal(q.body.excludeIds.length, 1)
})
test("throwing sessionStorage access does not interrupt actual client request or activate callback", async () => {
  const b = remember(B({ loadingDate: now.toISOString() }))
  const a = await request([b], { on: false })
  const previous = window.sessionStorage.getItem
  window.sessionStorage.getItem = () => {
    throw Error("sessionStorage blocked")
  }
  try {
    let body,
      hits = 0
    const result = await requestServerPlan(
      options([b]),
      async (_url, init) => {
        body = JSON.parse(init.body)
        return reply()
      },
      {
        now,
        sink: () => {
          hits++
        },
      }
    )
    assert.equal(hits, 0)
    assert.deepEqual(body, a.body)
    assert.deepEqual(result, a.result)
  } finally {
    window.sessionStorage.getItem = previous
  }
})
test("diagnostic metadata stays out of the actual operational JSON including selection shadow", async () => {
  const l = remember(B({ loadingDate: now.toISOString() }), { expiresAt: "2029-01-01T00:00:00.000Z" })
  const before = JSON.stringify(l)
  let body,
    emissions = 0
  const result = await requestServerPlan(
    options([l]),
    async (_url, init) => {
      body = JSON.parse(init.body)
      return { ok: false, status: 403, json: async () => ({ message: "synthetic 403" }) }
    },
    {
      now,
      sink: () => {
        emissions++
      },
    }
  )
  assert.equal(emissions, 1)
  assert.equal(JSON.stringify(l), before)
  assert.equal(result.origin, "server")
  assert.match(result.note, /synthetic 403/)
  assert.deepEqual(body.selectedIds, ["external-B"])
  for (const key of ["expiresAt", "scannedAt", "loadingDate", "observationReliability", "sourceStatus", "guards"])
    assert.equal(Object.hasOwn(body, key), false, key)
  assert.ok(!JSON.stringify(body).includes("2029-01-01T00:00:00.000Z"))
})

test("working pool reacts to a new refusal and to switching organisation", () => {
  const b = { ...B(), organizationId: "org-a", availabilityOrigin: "external", expiresAt: future }
  const resolve = (excluded, org) => mergePreliminaryInputs([b], [], [b], now, new Set(excluded), org)
  assert.deepEqual(
    resolve([], "org-a").map((x) => x.id),
    ["cache-B"]
  )
  assert.deepEqual(resolve(["cache-B"], "org-a"), [])
  assert.deepEqual(resolve([], "org-b"), [])
})
