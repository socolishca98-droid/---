import "./helpers/ts-resolver.mjs"
// Characterization: real client, service/loadPool, adapter, contact resolver, kernel and fallback;
// synthetic page assembly, Prisma/geo/planFleet stubs. No React, SQL or HTTP.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const { isFresh } = await import("../lib/logist-mobile/route-builder.ts")
const { mergeRecentLoads } = await import("../lib/logist-mobile/pool.ts")
const { requestServerPlan } = await import("../lib/routing/client.ts")
const { planVehicle } = await import("../lib/routing/index.ts")
const { fromAtiCache } = await import("../lib/routing/availability-adapters.ts")
const { assessLoadAvailability } = await import("../lib/routing/load-availability.ts")
const { classifyCandidate } = await import("../lib/routing/candidate-classifier.ts")
const { rememberCache, diagnosticRecord, diagnoseAvailability } =
  await import("../lib/routing/availability-diagnostics.ts")
const { cityKey } = await import("../lib/routing/geo/address.ts")
const { extractPhones } = await import("../lib/clients/normalize.ts")

const stub = {
  "@/lib/prisma": `export const prisma=globalThis.__matrixPrisma`,
  "@/lib/org": `export function scopedWhere(id,extra={}){return {organizationId:id,...extra}}`,
  "./geo/route-geocoder": `export async function geocodeRoutePlaces(){throw Error('network prohibited')}`,
  "./geo/ati-points": `export function atiOrderPlaces(){return {pickup:null,delivery:null}}`,
  "./geo/places": `export async function loadPlaces(cities){return {places:new Map(cities.map(c=>[globalThis.__matrixCityKey(c),globalThis.__matrixPlaces[c]]).filter(x=>x[1])),unresolved:[],statuses:new Map(),geocoded:[],geoStats:{}}}; export async function regionOfCity(){return 'Москва'}`,
  "./index": `export async function planFleet(input){globalThis.__matrixPlanInput=input;return {perVehicle:[],validations:[],plans:[],stats:{}}}`,
}
registerHooks({
  resolve(s, c, next) {
    if (stub[s] && (!s.startsWith("./") || c.parentURL?.endsWith("/lib/routing/service.ts")))
      return next("data:text/javascript," + encodeURIComponent(stub[s]), c)
    if (s.startsWith("@/")) s = pathToFileURL(path.join(process.cwd(), s.slice(2))).href
    return next(s, c)
  },
})
globalThis.__matrixCityKey = cityKey
const m = {
  id: "Москва",
  city: "Москва",
  region: "Москва",
  point: { lat: 55.7558, lng: 37.6173 },
  timeZone: "Europe/Moscow",
}
const r = {
  id: "Рязань",
  city: "Рязань",
  region: "Рязанская",
  point: { lat: 54.6269, lng: 39.6916 },
  timeZone: "Europe/Moscow",
}
globalThis.__matrixPlaces = { Москва: m, Рязань: r }
const state = { row: null, queries: [], orderQueries: [], returned: [] }
globalThis.__matrixPrisma = {
  fleetSettings: {
    findFirst: async () => ({
      baseAddress: "Москва",
      baseLat: m.point.lat,
      baseLng: m.point.lng,
      baseRegion: "Москва",
      operatingCostPerKm: 15,
    }),
  },
  vehicle: {
    findMany: async () => [
      {
        id: "truck",
        organizationId: "synthetic",
        plate: "TEST",
        type: "Тент",
        capacity: 20000,
        volume: 86,
        fuelConsumptionPer100: 30,
        operatingCostPerKm: 15,
        status: "available",
      },
    ],
  },
  atiCache: {
    findMany: async (args) => {
      state.queries.push(args)
      const row = state.row,
        w = args.where
      const expires = row?.expiresAt == null ? null : new Date(row.expiresAt).getTime()
      const yes =
        row &&
        row.organizationId === w.organizationId &&
        (!w.status?.in || w.status.in.includes(row.status)) &&
        (!w.status?.notIn || !w.status.notIn.includes(row.status)) &&
        (!w.atiLoadId?.in || w.atiLoadId.in.includes(row.atiLoadId)) &&
        (!w.atiLoadId?.notIn || !w.atiLoadId.notIn.includes(row.atiLoadId)) &&
        (!w.OR || !row.loadingDate || new Date(row.loadingDate) <= w.OR[1].loadingDate.lte) &&
        (!w.expiresAt?.gt || (expires !== null && expires > new Date(w.expiresAt.gt).getTime())) &&
        (!w.expiresAt?.lte || (expires !== null && expires <= new Date(w.expiresAt.lte).getTime()))
      const rows = yes ? [row] : []
      if (w.status) state.returned = rows.map((x) => x.atiLoadId)
      return rows.map((row) =>
        Object.fromEntries(
          Object.entries(args.select ?? {})
            .filter(([, v]) => v === true)
            .map(([k]) => [
              k,
              ["expiresAt", "loadingDate", "scannedAt"].includes(k) && row[k] != null ? new Date(row[k]) : row[k],
            ])
        )
      )
    },
  },
  order: {
    findMany: async (args) => {
      state.orderQueries.push(args)
      return []
    },
  },
  client: { findMany: async () => [] },
}
const { planForOrganisation } = await import("../lib/routing/service.ts")
process.env.NODE_ENV = "development"
globalThis.window = { sessionStorage: { getItem: () => "1" } }
const now = new Date("2026-10-22T12:55:00.000Z")
// Both the query TTL and the fixture clock must use the same instant.
const realDateNow = Date.now
Date.now = () => now.getTime()
test.after(() => {
  Date.now = realDateNow
})
// Deliberately non-dialable synthetic placeholder accepted by the current parser.
const PHONE = "+7 000 000 00 00"
assert.equal(extractPhones(PHONE).length, 1)
const control = Object.freeze({
  status: "new",
  loadingDate: "2026-10-22T11:55:00.000Z",
  expiresAt: "2026-10-23T12:55:00.000Z",
  scannedAt: "2026-10-22T12:54:00.000Z",
  price: 100000,
  contact: PHONE,
  excluded: false,
  declined: false,
  contactableOnly: false,
})
const changes = {
  CONTROL: {},
  A: { loadingDate: "2026-10-21T23:55:00.000Z" },
  B: { status: "rejected" },
  C: { status: "taken" },
  D: { status: "imported" },
  E: { status: "expired" },
  F: { expiresAt: "2026-10-22T12:54:59.999Z" },
  G: { expiresAt: "2026-10-22T12:55:00.000Z" },
  H: { expiresAt: null },
  I: { loadingDate: null },
  J: { excluded: true },
  K: { declined: true },
  L: { price: null },
  M: { contact: null },
  N: { contact: null, contactableOnly: true },
  O: { contactableOnly: true },
}
const expectedDiff = {
  CONTROL: [],
  A: ["loadingDate"],
  B: ["status"],
  C: ["status"],
  D: ["status"],
  E: ["status"],
  F: ["expiresAt"],
  G: ["expiresAt"],
  H: ["expiresAt"],
  I: ["loadingDate"],
  J: ["excluded"],
  K: ["declined"],
  L: ["price"],
  M: ["contact"],
  N: ["contact", "contactableOnly"],
  O: ["contactableOnly"],
}
const vehicle = {
  id: "truck",
  plate: "TEST",
  type: "Тент",
  capacity: 20000,
  volume: 86,
  status: "available",
  fuelConsumptionPer100: 30,
  operatingCostPerKm: 15,
}
function representations(x) {
  const l = {
    id: "cache-1",
    loadId: "external-1",
    fromCity: m.city,
    toCity: r.city,
    fromPoint: m.point,
    toPoint: r.point,
    weightKg: 8000,
    volumeM3: 20,
    cargoType: "synthetic",
    truckType: "Тент",
    priceRub: x.price,
    priceWithNds: null,
    priceStatus: x.price === null ? "UNKNOWN" : "CONFIRMED",
    distanceKm: 200,
    firmName: null,
    firmUrl: null,
    contactPhone: x.contact,
    loadingDate: x.loadingDate,
    scannedAt: x.scannedAt,
    status: x.status,
  }
  const db = {
    id: l.id,
    atiLoadId: l.loadId,
    organizationId: "synthetic",
    routeFrom: l.fromCity,
    routeTo: l.toCity,
    distance: l.distanceKm,
    weight: l.weightKg,
    volume: l.volumeM3,
    truckType: l.truckType,
    price: x.price,
    priceRaw: null,
    priceStatus: l.priceStatus,
    priceType: null,
    firmId: null,
    firmName: null,
    contactPhone: x.contact,
    rawJson: null,
    loadingDate: x.loadingDate,
    unloadingDate: null,
    scannedAt: x.scannedAt,
    expiresAt: x.expiresAt,
    status: x.status,
  }
  return { load: l, db }
}
const projectionDiff = {
  CONTROL: [[], []],
  A: [["loadingDate"], ["loadingDate"]],
  B: [["status"], ["status"]],
  C: [["status"], ["status"]],
  D: [["status"], ["status"]],
  E: [["status"], ["status"]],
  F: [[], ["expiresAt"]],
  G: [[], ["expiresAt"]],
  H: [[], ["expiresAt"]],
  I: [["loadingDate"], ["loadingDate"]],
  J: [[], []],
  K: [[], []],
  L: [
    ["priceRub", "priceStatus"],
    ["price", "priceStatus"],
  ],
  M: [["contactPhone"], ["contactPhone"]],
  N: [["contactPhone"], ["contactPhone"]],
  O: [[], []],
}
const names = Object.keys(changes),
  results = []
async function run(name, path) {
  const x = { ...control, ...changes[name] },
    { load, db } = representations(x)
  const diff = Object.keys(control).filter((k) => !Object.is(control[k], x[k]))
  assert.deepEqual(diff.sort(), expectedDiff[name].slice().sort())
  const before = representations(control),
    changedLoad = Object.keys(load).filter((k) => JSON.stringify(load[k]) !== JSON.stringify(before.load[k])),
    changedDb = Object.keys(db).filter((k) => JSON.stringify(db[k]) !== JSON.stringify(before.db[k]))
  assert.deepEqual(changedLoad.slice().sort(), projectionDiff[name][0].slice().sort())
  assert.deepEqual(changedDb.slice().sort(), projectionDiff[name][1].slice().sort())
  rememberCache(load, {
    id: load.id,
    atiLoadId: load.loadId,
    status: load.status,
    loadingDate: load.loadingDate,
    scannedAt: load.scannedAt,
    expiresAt: x.expiresAt,
  })
  const diagnostic = diagnosticRecord(load)
  assert.ok(diagnostic)
  // STATIC page declineLoad sets both callsRef[localId] and excludeRef[localId].
  const excluded = x.excluded || x.declined,
    excludes = excluded ? [load.id] : []
  const guards = {
    access: "unknown",
    demo: "unknown",
    excludedLocally: excluded ? true : "unknown",
    logistRejected: x.declined ? true : "unknown",
  }
  const assessment = assessLoadAvailability(fromAtiCache(diagnostic.row), { now })
  const candidate = classifyCandidate(assessment, guards)
  const shadow = diagnoseAvailability([load], now, () => ({ ...diagnostic, guards }))
  assert.equal(
    shadow[
      {
        RECHECK_REQUIRED: "recheck",
        EXCLUDED: "excluded",
        INVALID: "invalid",
        STANDARD_CANDIDATE: "standard",
        CONDITIONAL_CANDIDATE: "conditional",
      }[candidate.kind]
    ],
    1
  )
  const fresh = isFresh(load, now),
    statusPass = load.status === "new"
  let actualFreshCalled = false
  const initial = path === "P1" ? [load] : [],
    found = path === "P2" ? [load] : [],
    extra = path === "P3" ? [load] : []
  const usable = initial.filter(
    (l) => l.status === "new" && ((actualFreshCalled = true), isFresh(l, now)) && l.fromCity !== "—" && l.toCity !== "—"
  )
  const merged = found.length ? mergeRecentLoads(usable, found) : usable
  const seen = new Set()
  const dedup = found.length
    ? merged.filter((l) => {
        const key = `ati:${l.loadId}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
    : merged
  const pool = mergeRecentLoads(dedup, extra)
  const opts = {
    startCity: m.city,
    startPoint: m.point,
    loads: pool,
    vehicles: [vehicle],
    vehicleId: "truck",
    fuelPriceRubPerL: 70,
    now,
    maxHours: 72,
    startRadiusKm: 300,
    detourKm: 150,
    minProfitPerKm: 0,
    allowOneWay: true,
    contactableOnly: x.contactableOnly,
    excludeIds: excludes,
    keepIds: [],
  }
  let body
  const fallback = await requestServerPlan(opts, async (_url, init) => {
    body = JSON.parse(init.body)
    throw Error("synthetic network failure")
  })
  state.row = db
  state.queries = []
  state.orderQueries = []
  state.returned = []
  globalThis.__matrixPlanInput = null
  const service = await planForOrganisation({
    organisationId: "synthetic",
    now,
    source: body.source,
    geocodeMissing: false,
    selectedIds: body.selectedIds,
    excludeIds: body.excludeIds,
    contactableOnly: body.contactableOnly,
    vehicleId: "truck",
    horizonHours: body.horizonHours,
    startRadiusKm: body.startRadiusKm,
    detourKm: body.detourKm,
    allowOneWay: body.allowOneWay,
    start: body.start,
    poolLimit: body.poolLimit,
  })
  const query = state.queries[0],
    input = globalThis.__matrixPlanInput
  let core = null
  if (input) {
    const safe = {
      ...input,
      osrmUrl: null,
      fallbackEndpoints: [],
      requestBudget: 0,
      store: null,
      fetchImpl: async () => {
        throw Error("network prohibited")
      },
    }
    const p = await planVehicle(safe, input.vehicles[0])
    core = {
      inSearch: input.orders.map((o) => o.id),
      used: p.recommended?.orderIds ?? [],
      unpriced: p.unpriced,
      rejected: p.rejected,
      hasPlan: !!p.recommended,
    }
  }
  const result = {
    name,
    path,
    diff,
    changedLoad,
    changedDb,
    fresh,
    statusPass,
    actualFreshCalled,
    usable: usable.length,
    merged: merged.length,
    dedup: dedup.length,
    pool: pool.length,
    selected: body.selectedIds,
    exclude: body.excludeIds,
    dbReturned: state.returned,
    loadPool: service.summary.ordersInPool,
    usableServer: service.summary.ordersUsable,
    serverBlockers: service.readiness.blockers,
    query: query.where,
    orderQuery: state.orderQueries[0]?.where,
    core,
    fallbackUsed: fallback.variants[0]?.route.legs.map((l) => l.load.loadId) ?? [],
    fallbackOrigin: fallback.origin,
    diagnosis: {
      assessment: assessment.category,
      window: assessment.window,
      freshness: assessment.freshness,
      retention: assessment.retention,
      localStatus: assessment.localStatus,
      reasons: assessment.reasons,
      candidate: candidate.kind,
      candidateReasons: candidate.reasons,
      guards,
    },
  }
  if (name === "CONTROL") {
    assert.equal(fresh, true)
    assert.deepEqual(body.selectedIds, ["external-1"])
    assert.equal(service.summary.ordersInPool, 1)
    assert.deepEqual(core?.used, ["external-1"])
    assert.deepEqual(result.fallbackUsed, ["external-1"])
  }
  assert.equal(actualFreshCalled, path === "P1" && statusPass)
  assert.equal(result.selected.includes("external-1"), pool.length === 1)
  if (excluded && pool.length) assert.deepEqual(body.excludeIds, ["external-1"])
  if (!pool.length) assert.deepEqual(core?.used ?? [], [])
  return result
}
for (const name of names)
  test(`isolated ${name}: initial, found, extra`, async () => {
    for (const p of ["P1", "P2", "P3"]) {
      const result = await run(name, p)
      results.push(result)
      console.log("MATRIX " + JSON.stringify(result))
    }
  })
test("each business factor changes only its listed control fields", () => {
  assert.equal(results.length, 48)
  for (const result of results) assert.deepEqual(result.diff.slice().sort(), expectedDiff[result.name].slice().sort())
})

test("characterize service status, exclusion, price and contact boundaries", () => {
  const get = (name, path) => results.find((r) => r.name === name && r.path === path)
  for (const path of ["P1", "P2", "P3"]) {
    // F/G/H: expired, boundary or unknown technical TTL fail closed on the
    // server. The legacy UI projection in this fixture has no expiresAt.
    for (const name of ["F", "G", "H"]) {
      const r = get(name, path)
      assert.deepEqual(r.dbReturned, [])
      assert.equal(r.core, null)
      assert.equal(r.usableServer, 0)
      assert.deepEqual(r.fallbackUsed, ["external-1"])
    }
    for (const name of ["I", "M"]) {
      assert.deepEqual(get(name, path).core?.used, ["external-1"])
      assert.deepEqual(get(name, path).fallbackUsed, ["external-1"])
    }
    for (const name of ["J", "K"]) {
      const r = get(name, path)
      assert.deepEqual(r.selected, ["external-1"])
      assert.deepEqual(r.exclude, ["external-1"])
      assert.equal(r.usableServer, 0)
      assert.equal(r.core, null)
      assert.deepEqual(r.fallbackUsed, [])
    }
    const l = get("L", path)
    assert.deepEqual(l.selected, ["external-1"])
    assert.equal(l.loadPool, 1)
    assert.deepEqual(l.core.inSearch, ["external-1"])
    assert.equal(l.core.unpriced[0].status, "UNKNOWN")
    assert.deepEqual(l.core.used, [])
    assert.deepEqual(l.fallbackUsed, [])
    for (const name of ["N", "O"]) {
      const r = get(name, path)
      assert.deepEqual(r.selected, ["external-1"])
      assert.deepEqual(r.dbReturned, ["external-1"])
      assert.equal(r.loadPool, 0)
      assert.equal(r.core, null)
      assert.deepEqual(r.fallbackUsed, [])
    }
  }
  for (const path of ["P2", "P3"]) {
    for (const name of ["B", "C", "D", "E"]) {
      const r = get(name, path)
      assert.deepEqual(r.selected, ["external-1"])
      assert.deepEqual(r.dbReturned, [])
      assert.equal(r.core, null)
      assert.deepEqual(r.fallbackUsed, [])
    }
    const r = get("A", path)
    assert.deepEqual(r.selected, ["external-1"])
    assert.deepEqual(r.core.used, ["external-1"])
    assert.deepEqual(r.fallbackUsed, [])
  }
  const query = get("CONTROL", "P1").query
  assert.deepEqual(query.status.in, ["new"])
  assert.deepEqual(query.status.notIn, ["rejected", "taken", "expired", "imported", "archived", "withdrawn"])
  assert.deepEqual(query.atiLoadId.in, ["external-1"])
  assert.equal(new Date(query.expiresAt.gt).getTime(), now.getTime())
})
