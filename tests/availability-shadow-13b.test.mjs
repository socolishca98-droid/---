import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
const { rememberCache, rememberOrder, inheritDiagnosticMetadata, diagnosticRecord, runAvailabilityShadow } =
  await import("../lib/routing/availability-diagnostics.ts")
const { mergeLoads, mergeRecentLoads } = await import("../lib/logist-mobile/pool.ts")
const { isFresh } = await import("../lib/logist-mobile/route-builder.ts")
const { requestServerPlan } = await import("../lib/routing/client.ts")
let shadowFlag = "1"
process.env.NODE_ENV = "development"
globalThis.window = { sessionStorage: { getItem: () => shadowFlag } }
const now = new Date("2026-10-22T12:55:00Z"),
  end = "2026-10-23T12:55:00.000Z"
const load = (id, extra = {}) => ({
  id,
  loadId: id,
  fromCity: "Москва",
  toCity: "Рязань",
  weightKg: 1000,
  volumeM3: 2,
  cargoType: "x",
  priceRub: 100000,
  priceWithNds: null,
  distanceKm: 200,
  firmName: null,
  firmUrl: null,
  contactPhone: null,
  loadingDate: now.toISOString(),
  scannedAt: now.toISOString(),
  status: "new",
  fromPoint: { lat: 55, lng: 37 },
  toPoint: { lat: 54, lng: 39 },
  ...extra,
})
const cache = (l, extra = {}) =>
  rememberCache(l, {
    id: l.id,
    atiLoadId: l.loadId,
    status: l.status,
    loadingDate: l.loadingDate,
    scannedAt: l.scannedAt,
    expiresAt: end,
    ...extra,
  })
const own = (l) => rememberOrder(l, { id: l.id, status: "agreed", archivedAt: null, routeId: null })
test("disabled metadata projection does not allocate a shadow record", () => {
  shadowFlag = "0"
  const l = load("disabled")
  cache(l)
  assert.equal(diagnosticRecord(l), undefined)
  shadowFlag = "1"
})
test("metadata projection is disabled outside development and tolerates blocked session storage", () => {
  const l = load("production")
  process.env.NODE_ENV = "production"
  cache(l)
  assert.equal(diagnosticRecord(l), undefined)
  process.env.NODE_ENV = "development"
  const get = window.sessionStorage.getItem
  window.sessionStorage.getItem = () => {
    throw Error("blocked")
  }
  assert.doesNotThrow(() => cache(l))
  assert.equal(diagnosticRecord(l), undefined)
  window.sessionStorage.getItem = get
})
test("absence from render excludes is not treated as proven no exclusion", () => {
  const page = readFileSync("app/lm/routes/assistant/page.tsx", "utf8")
  assert.match(page, /excludedLocally: excluded\.has\(load\.id\) \? true : "unknown"/)
})
test("metadata is non-enumerable, identity-stable, and not transmitted through JSON", () => {
  const x = load("a"),
    before = JSON.stringify(x)
  assert.equal(cache(x), x)
  assert.equal(JSON.stringify(x), before)
  assert.equal(diagnosticRecord(x).kind, "cache")
  const clone = inheritDiagnosticMetadata(x, { ...x })
  assert.equal(diagnosticRecord(clone).kind, "cache")
  assert.equal(JSON.stringify(clone), before)
})
test("merge chooses complete versions and each keeps only its own evidence", () => {
  const a = cache(load("id", { scannedAt: "2026-10-22T10:00:00.000Z" }), { expiresAt: "2026-10-23T00:00:00.000Z" }),
    b = cache(load("id", { scannedAt: now.toISOString() }), { expiresAt: "2026-10-24T00:00:00.000Z" })
  assert.equal(mergeLoads([a], [b])[0], a)
  const x = mergeRecentLoads([a], [b])[0]
  assert.equal(x, b)
  assert.equal(diagnosticRecord(x).row.expiresAt, "2026-10-24T00:00:00.000Z")
})
test("same string ID is not a metadata key and absent archive stays unknown", () => {
  const c = cache(load("same")),
    o = rememberOrder(load("same", { isOwnOrder: true }), { id: "same", status: "agreed", routeId: null })
  assert.equal(diagnosticRecord(c).kind, "cache")
  assert.equal(diagnosticRecord(o).kind, "order")
  assert.equal("archivedAt" in diagnosticRecord(o).row, false)
})
test("disabled makes no callback; exception is isolated; enabled outputs only aggregate", () => {
  const l = cache(load("a"))
  let calls = 0,
    out
  const rec = (x) => {
    calls++
    return diagnosticRecord(x)
  }
  runAvailabilityShadow(false, [l], now, rec, () => {
    throw Error("must not run")
  })
  assert.equal(calls, 0)
  assert.doesNotThrow(() =>
    runAvailabilityShadow(
      true,
      [l],
      now,
      rec,
      () => {},
      () => {
        throw Error("forced")
      }
    )
  )
  runAvailabilityShadow(true, [l], now, rec, (x) => (out = x))
  assert.equal(out.total, 1)
  assert.equal(out.recheck, 1)
  assert.equal(JSON.stringify(out).includes('"a"'), false)
})
const groups = {
  empty: [],
  own: [own(load("own", { isOwnOrder: true }))],
  external: [cache(load("a"))],
  mixed: [cache(load("a", { bodyOverride: true })), own(load("b", { isOwnOrder: true }))],
  collision: [cache(load("same")), own(load("same", { isOwnOrder: true }))],
  large: Array.from({ length: 205 }, (_, i) => cache(load(`l${i}`))),
}
async function execute(rows, mode, offline, contactableOnly = false) {
  const input = rows.slice(),
    before = JSON.stringify(input)
  let stats
  runAvailabilityShadow(
    mode !== "off",
    input,
    now,
    diagnosticRecord,
    (x) => (stats = x),
    mode === "throws"
      ? () => {
          throw Error("forced")
        }
      : undefined
  )
  assert.equal(JSON.stringify(input), before)
  const usable = input.filter((x) => x.status === "new" && isFresh(x, now) && x.fromCity !== "—" && x.toCity !== "—")
  let body
  const options = {
    startCity: "Москва",
    startPoint: { lat: 55, lng: 37 },
    loads: usable,
    now,
    vehicles: [
      {
        id: "truck",
        plate: "synthetic",
        type: "Тент",
        capacity: 20000,
        volume: 90,
        status: "available",
        fuelConsumptionPer100: 30,
      },
    ],
    fuelPriceRubPerL: 62,
    allowOneWay: true,
    startRadiusKm: 300,
    minProfitPerKm: 0,
    keepIds: usable[0] ? [usable[0].id] : [],
    excludeIds: usable[1] ? [usable[1].id] : [],
    agreedPrices: usable[0] ? { [usable[0].id]: 123450 } : {},
    contactableOnly,
  }
  const result = await requestServerPlan(options, async (_url, init) => {
    body = JSON.parse(init.body)
    if (offline) throw Error("offline")
    return { ok: true, json: async () => ({ ok: false, message: "synthetic stop" }) }
  })
  return {
    sameRefs: usable.every((x, i) => x === input[i]),
    usable: usable.map((x) => x.id),
    body,
    result,
    statsPresent: !!stats,
  }
}
for (const [name, rows] of Object.entries(groups))
  for (const offline of [false, true])
    test(`real client shadow on/off/error: ${name}, ${offline ? "fallback" : "server refusal"}`, async () => {
      const a = await execute(rows, "off", offline),
        b = await execute(rows, "on", offline),
        c = await execute(rows, "throws", offline)
      const strip = ({ statsPresent, ...x }) => x
      assert.deepEqual(strip(b), strip(a))
      assert.deepEqual(strip(c), strip(a))
      assert.equal(b.statsPresent, true)
      assert.equal(c.statsPresent, false)
      if (offline && name === "external") {
        assert.equal(a.result.origin, "local")
        assert.ok(a.result.variants.length > 0)
      }
    })
test("request body preserves controls and 200 item cap in this synthetic harness", async () => {
  const mixed = await execute(groups.mixed, "on", false, true)
  assert.equal(mixed.body.contactableOnly, true)
  assert.deepEqual(mixed.body.selectedIds, ["a", "b"])
  assert.deepEqual(mixed.body.bodyOverrideIds, ["a"])
  assert.deepEqual(mixed.body.keepIds, ["a"])
  assert.deepEqual(mixed.body.excludeIds, ["b"])
  assert.deepEqual(mixed.body.agreedPrices, [{ id: "a", amount: 123450 }])
  const large = await execute(groups.large, "on", false)
  assert.equal(large.body.selectedIds.length, 200)
})
test("contactable-only control is invariant off/on/error even without known phones", async () => {
  const a = await execute(groups.mixed, "off", true, true),
    b = await execute(groups.mixed, "on", true, true),
    c = await execute(groups.mixed, "throws", true, true)
  const strip = ({ statsPresent, ...x }) => x
  assert.deepEqual(strip(b), strip(a))
  assert.deepEqual(strip(c), strip(a))
  assert.equal(a.body.contactableOnly, true)
})
test("actual page statically uses real loads before the explicit usableLoads filter", () => {
  const page = readFileSync("app/lm/routes/assistant/page.tsx", "utf8")
  const a = page.indexOf("  const usableLoads = useMemo("),
    b = page.indexOf("  /**\n   * Грузы с координатами", a)
  assert.ok(a >= 0 && b > a)
  const section = page.slice(a, b)
  assert.match(
    section,
    /loads\.filter\(\s*\(load\) =>\s*load\.status === "new" &&[\s\S]*?isFreshLoad\(load\) &&\s*shortCity\(load\.fromCity\) !== "—" &&\s*shortCity\(load\.toCity\) !== "—"/
  )
  assert.match(page, /runAvailabilityShadow\(true, loads, new Date\(\)/)
  assert.ok(page.indexOf("runAvailabilityShadow(true, loads") < a)
  assert.match(page, /process\.env\.NODE_ENV !== "development"/)
  assert.match(page, /route-availability-shadow/)
  assert.match(page, /rememberCache/)
  assert.match(page, /rememberOrder/)
})
