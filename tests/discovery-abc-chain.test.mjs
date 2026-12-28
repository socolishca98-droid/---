import "./helpers/ts-resolver.mjs"
// Synthetic storage/transport only: real scanner, snapshot writer, client,
// handler, discovery, service, planner, validator and response conversion.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const { m, r, n, vehicle, fleet, nowIso } = await import("./support/economics-abc-fixture.mjs")
const { cityKey } = await import("../lib/routing/geo/address.ts")
const RealDate = Date,
  fixed = RealDate.parse(nowIso)
globalThis.Date = class extends RealDate {
  constructor(...a) {
    super(...(a.length ? a : [fixed]))
  }
  static now() {
    return fixed
  }
}
Object.assign(process.env, {
  NODE_ENV: "test",
  ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY: "1",
  OSRM_PUBLIC: "off",
  ROUTE_PRELIMINARY_MODE: "1",
  ROUTE_ORG_CACHE_DISCOVERY: "1",
  ATI_BOARDS_OBSERVATIONS: "1",
})
delete process.env.OSRM_URL
delete process.env.OSRM_FALLBACK_URLS
globalThis.fetch = async () => {
  throw Error("network forbidden")
}
const state = {
  boards: [],
  cache: [],
  observations: [],
  queries: [],
  active: true,
  approved: true,
  generation: "gen-a",
}
globalThis.__discovery = state
globalThis.__places = { Москва: m, Рязань: r, "Нижний Новгород": n }
globalThis.__key = cityKey
const project = (row, select) =>
  Object.fromEntries(
    Object.entries(select ?? {})
      .filter(([, v]) => v === true)
      .map(([k]) => [k, row[k]])
  )
const match = (row, w) =>
  Object.entries(w).every(([k, v]) => {
    if (k === "OR") return v.some((x) => match(row, x))
    if (k === "AND") return v.every((x) => match(row, x))
    if (v && typeof v === "object" && !(v instanceof Date))
      return (
        (!("in" in v) || v.in.includes(row[k])) &&
        (!("notIn" in v) || !v.notIn.includes(row[k])) &&
        (!("gt" in v) || row[k] > v.gt) &&
        (!("lte" in v) || row[k] <= v.lte)
      )
    return v instanceof Date ? row[k]?.getTime() === v.getTime() : row[k] === v
  })
const db = {
  $queryRaw: async () => [{ locked: "" }],
  atiConnection: {
    updateMany: async ({ where }) => ({
      count: Number(state.active && where.id === state.generation && where.organizationId === "synthetic"),
    }),
    findFirst: async ({ where }) =>
      state.active &&
      where.organizationId === "synthetic" &&
      (!where.id || where.id === state.generation) &&
      (!where.status || where.status === "active")
        ? { id: state.generation, firmId: "firm", contactId: "contact" }
        : null,
  },
  atiBoardsAccessScope: {
    findFirst: async ({ where }) =>
      state.approved &&
      where.organizationId === "synthetic" &&
      where.connectionGeneration === state.generation &&
      (!where.firmId || where.firmId === "firm") &&
      (!where.contactId || where.contactId === "contact") &&
      where.status === "APPROVED" &&
      new Date("2027-01-01T00:00:00Z") > where.validUntil.gt
        ? { id: "scope-a", firmId: "firm", contactId: "contact" }
        : null,
    updateMany: async () => ({ count: Number(state.approved) }),
  },
  atiCache: {
    createMany: async ({ data }) => {
      for (const row of data) state.cache.push({ ...row, id: "cache-" + row.atiLoadId })
      return { count: data.length }
    },
    findMany: async ({ where, select, take }) =>
      state.cache
        .filter((row) => match(row, where))
        .slice(0, take ?? state.cache.length)
        .map((row) => project(row, select)),
  },
  externalLoadObservation: {
    createMany: async ({ data }) => {
      for (const row of data)
        state.observations.push({ ...row, id: "obs-" + String(state.observations.length).padStart(5, "0") })
      return { count: data.length }
    },
    findMany: async ({ where, select, take, orderBy = [], cursor, skip = 0 }) => {
      state.queries.push(where)
      const found = state.observations
        .filter((row) => match(row, where))
        .sort((a, b) => {
          for (const clause of orderBy) {
            const [key, spec] = Object.entries(clause)[0],
              dir = typeof spec === "string" ? spec : spec.sort,
              an = a[key],
              bn = b[key]
            if (an == null || bn == null) {
              if (an == null && bn == null) continue
              const nullLast = typeof spec === "object" && spec.nulls === "last"
              return an == null ? (nullLast ? 1 : -1) : nullLast ? -1 : 1
            }
            const av = an instanceof Date ? an.getTime() : an,
              bv = bn instanceof Date ? bn.getTime() : bn
            if (av !== bv) return (av < bv ? -1 : 1) * (dir === "desc" ? -1 : 1)
          }
          return 0
        })
      const start = cursor ? found.findIndex((row) => row.id === cursor.id) + skip : skip
      if (cursor) assert.ok(start > 0, "cursor must be in the scoped result")
      const page = found.slice(start, start + (take ?? found.length))
      state.metrics?.push({
        kind: "find",
        key: where.routeFromKey?.in?.[0] ?? null,
        examined: state.observations.length,
        matched: found.length,
        returned: page.length,
        take,
        cursor: cursor?.id ?? null,
        skip,
        orderBy,
        ids: where.routeFromKey ? page.map((row) => row.externalId) : undefined,
      })
      return page.map((row) => (select ? project(row, select) : row))
    },
    groupBy: async ({ where }) => {
      state.latestIds = where.externalId.in
      let groups = new Map()
      for (const row of state.observations.filter((row) => match(row, where))) {
        if (!groups.has(row.externalId) || groups.get(row.externalId) < row.observedAt)
          groups.set(row.externalId, row.observedAt)
      }
      state.metrics?.push({ kind: "group", examined: state.observations.length, groups: groups.size })
      return [...groups].map(([externalId, observedAt]) => ({ externalId, _max: { observedAt } }))
    },
  },
  order: { findMany: async () => [] },
  client: { findMany: async () => [] },
  fleetSettings: { findFirst: async () => ({ ...fleet }) },
  vehicle: { findMany: async () => [{ ...vehicle, organizationId: "synthetic" }] },
}
db.$transaction = async (f) => f(db)
globalThis.__discoveryDb = db
const mocks = {
  "@/lib/prisma": `export const prisma=globalThis.__discoveryDb`,
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200}}}`,
  "@/lib/api-auth": `export async function requireStaffAuth(){return {user:{id:'u',role:'logist',organizationId:'synthetic'}}}`,
  "@/lib/sentry": `export function captureRouteError(label,error){console.error(label,error)}`,
  "./ati/http": `export const ATI_API_BASE='https://example.invalid';export const atiHeaders=()=>({});export const atiHttpError=()=> 'stub';export async function atiFetch(url){return {ok:true,json:async()=>url.includes('canView')?[{id:'board'}]:globalThis.__discovery.boards}}`,
  "./ati/ati-city-resolver": `export const resolveAtiCities=async()=>new Map([[1,{name:'Москва',region:''}],[2,{name:'Рязань',region:''}],[3,{name:'Нижний Новгород',region:''}],[4,{name:'Санкт-Петербург',region:''}],[5,{name:'Мурманск',region:''}]])`,
  "./optimizer": `import {rankVariants as actual, explainRejections} from ${JSON.stringify(pathToFileURL(path.join(process.cwd(), "lib/routing/optimizer.ts")).href)};export {explainRejections};export function rankVariants(plans,settings){globalThis.__discovery.rankInput=plans.slice();return actual(plans,settings)}`,
  "./index": `import { planFleet as actual } from ${JSON.stringify(pathToFileURL(path.join(process.cwd(), "lib/routing/index.ts")).href)};export async function planFleet(input){globalThis.__discovery.plannerInput=input;const result=await actual(input);globalThis.__discovery.plannerResult=result;return result}`,
  "./geo/geocode": `export const geocodeAddresses=async()=>new Map()`,
  "./ati/exchange-client": `export async function searchExchange(){return {loads:[],warnings:[]}}`,
  "./ati/base-region": `export const regionFromText=()=>null`,
  "./geo/route-geocoder": `export async function geocodeRoutePlaces(){throw Error('network prohibited')}`,
  "./geo/places": `export async function loadPlaces(cities){return {places:new Map(cities.map(c=>[globalThis.__key(c),globalThis.__places[c]]).filter(x=>x[1])),unresolved:[],statuses:new Map(),geocoded:[],stats:{}}};export async function regionOfCity(){return 'Москва'}`,
}
registerHooks({
  resolve(spec, ctx, next) {
    if (
      mocks[spec] &&
      (!spec.startsWith("./") ||
        ctx.parentURL?.endsWith("/lib/ati-client.ts") ||
        ctx.parentURL?.endsWith("/lib/routing/service.ts") ||
        (spec === "./optimizer" && ctx.parentURL?.endsWith("/lib/routing/index.ts")))
    )
      return next("data:text/javascript," + encodeURIComponent(mocks[spec]), ctx)
    if (spec.startsWith("@/")) spec = pathToFileURL(path.join(process.cwd(), spec.slice(2))).href
    return next(spec, ctx)
  },
  load(url, ctx, next) {
    const result = next(url, ctx)
    if (url.endsWith("/lib/routing/index.ts")) {
      let text = Buffer.from(result.source).toString("utf8")
      const point = "  const candidates = [...search.sequential, ...search.consolidated]"
      assert.ok(text.includes(point))
      text = text.replace(point, point + "\n  globalThis.__discovery.preCap = candidates.slice()")
      return { ...result, source: text }
    }
    if (!url.endsWith("/lib/routing/builder.ts")) return result
    let source = Buffer.from(result.source).toString("utf8")
    const seq = "  if (!exact) indices = sequentialCandidates(context, exactLimit, required)"
    const con = "  const candidates = consolidationCandidates(context, context.now, required)"
    const end = "  return [...chosen]\n}"
    assert.ok(
      source.includes(seq) && source.includes(con) && source.includes(end),
      "selector instrumentation anchors changed"
    )
    source = source.replace(seq, seq + "\n  globalThis.__discovery.modelSequential = indices.map(i => orders[i].id)")
    source = source.replace(con, con + "\n  globalThis.__discovery.modelConsolidated = candidates.map(o => o.id)")
    const seqEnd = "  markBestOnly(plans)\n  return plans\n}"
    assert.ok(source.includes(seqEnd))
    source = source.replace(
      seqEnd,
      `  globalThis.__discovery.coverage?.push({model:'sequential',completed:completed.length,unique:unique.size,ordered:ordered.length,plans:plans.length});\n` +
        seqEnd
    )
    const groupEnd = "  markBestOnly(ordered)\n  return ordered\n}"
    assert.ok(source.includes(groupEnd))
    source = source.replace(
      groupEnd,
      `  globalThis.__discovery.coverage?.push({model:'consolidated',maxGroup,ranked:ranked.length,shortlist:shortlist.length,considered:context.stats.consideredGroups,generated:plans.length,unique:bySet.size,returned:ordered.length,budgetLeft:budget.left,targetsCreated:plans.filter(p=>[290677,206205].includes(p.economics.netRub)).map(p=>({net:p.economics.netRub,orders:p.orderIds})),targetsReturned:ordered.filter(p=>[290677,206205].includes(p.economics.netRub)).map(p=>({net:p.economics.netRub,orders:p.orderIds}))});\n` +
        groupEnd
    )
    source = source.replace(
      end,
      `  globalThis.__discovery.seqTrace = {selected:[...chosen].map(i => orders[i].id), samples: orders.flatMap((order,i) => {if (!['A','B','C','filler-999'].includes(order.id)) return []; const start=starts.find(s=>s.index===i); const a=orders.findIndex(o=>o.id==='A'); return [{id:order.id,gross:gross[i],returnCost:emptyCost(returnKm[i]),startMerit:start?.merit??null,startRank:start?starts.indexOf(start)+1:null,linkAfterA:a<0||i===a?null:gross[i]-emptyCost(distance.segment(orders[a].delivery,order.pickup,'deadhead').km)-emptyCost(returnKm[i])+emptyCost(returnKm[a])}]} )};\n` +
        end
    )
    return { ...result, source }
  },
})
const { scanAtiLoads } = await import("../lib/ati-client.ts")
const { POST } = await import("../app/api/logist/routing/plan/route.ts")
const { discoverCandidates, requireDiscoveryScope } = await import("../lib/routing/candidate-discovery.ts")
const { requestServerPlan } = await import("../lib/routing/client.ts")
const { FUEL_PRICE_BY_DISTRICT } = await import("../lib/fleet/fuel-price.ts")
const { materialize, DistanceEngine, validatePlan } = await import("../lib/routing/index.ts")
const { orderFromAtiRow, vehicleFromRow, settingsFromOrg, regionsFromRows } = await import("../lib/routing/adapter.ts")
const item = (id, from, to, distance, date = null) => ({
  Id: id,
  BoardId: "board",
  Loading: { CityId: from.id, Latitude: from.p.lat, Longitude: from.p.lng, ...(date ? { FirstDate: date } : {}) },
  Unloading: { CityId: to.id, Latitude: to.p.lat, Longitude: to.p.lng },
  Distance: distance,
  Cargo: { Weight: 8, Volume: 20 },
  Payment: { SumWithNDS: 100000 },
  Transport: { CarType: 1 },
})
const M = { id: 1, p: m.point },
  R = { id: 2, p: r.point },
  N = { id: 3, p: n.point }
const ui = (id, from, to, distance) => ({
  id: "cache-" + id,
  loadId: id,
  organizationId: "synthetic",
  availabilityOrigin: "external",
  fromCity: from.city,
  toCity: to.city,
  fromPoint: from.point,
  toPoint: to.point,
  weightKg: 8000,
  volumeM3: 20,
  cargoType: null,
  truckType: "Тент",
  priceRub: 100000,
  priceStatus: "CONFIRMED",
  priceWithNds: null,
  distanceKm: distance,
  firmName: null,
  firmUrl: null,
  contactPhone: null,
  loadingDate: null,
  scannedAt: nowIso,
  expiresAt: "2026-10-24T12:55:00Z",
  status: "new",
})
const options = {
  preliminaryMode: true,
  candidateScope: "ORG_CACHE_DISCOVERY",
  preliminarySession: {},
  preliminaryUserId: "u",
  preliminaryOrganizationId: "synthetic",
  startCity: m.city,
  startPoint: m.point,
  returnCity: m.city,
  returnPoint: m.point,
  loads: [ui("A", m, r, 200), ui("C", n, m, 430)],
  vehicles: [vehicle],
  vehicleId: "truck",
  now: new Date(),
  maxHours: 168,
  startRadiusKm: 300,
  detourKm: 400,
  allowOneWay: false,
  keepIds: [],
  excludeIds: [],
}
const boardB = () => item("B", R, N, 400, "2026-10-21T23:55:00Z")
const competition = (fillerPrice = 100000) =>
  Array.from({ length: 1000 }, (_, i) =>
    i === 0
      ? item("A", M, R, 200)
      : i === 1
        ? item("C", N, M, 430)
        : i === 749
          ? boardB()
          : { ...item("filler-" + i, M, R, 200), Payment: { SumWithNDS: fillerPrice } }
  )
const noise = () =>
  Array.from({ length: 1000 }, (_, i) => {
    if (i === 0) return item("A", M, R, 200)
    if (i === 1) return item("C", N, M, 430)
    if (i === 749) return { ...boardB(), FirstDate: "2026-10-21T23:55:00Z" }
    const row = item(
      "noise-" + i,
      { id: 4, p: { lat: 59.9386, lng: 30.3141 } },
      { id: 5, p: { lat: 68.97, lng: 33.08 } },
      1000
    )
    if (i % 4 === 0) row.Cargo.Weight = 30
    if (i % 4 === 1) row.Cargo.Volume = 100
    if (i % 4 === 2) row.Transport.CarType = 4
    if (i % 4 === 3) row.FirstDate = "2026-10-19T12:00:00Z"
    return row
  })
async function saveMarket(boards, bPosition = 749) {
  state.cache = []
  state.observations = []
  state.queries = []
  state.boards = boards
  state.generation = "gen-a"
  state.approved = true
  state.active = true
  const result = await scanAtiLoads({
    token: "synthetic",
    organizationId: "synthetic",
    connectionGeneration: "gen-a",
    source: "boards",
    cityIds: [],
    filters: {},
  })
  assert.equal(result.success, true)
  assert.equal(state.observations.length, 1000)
  assert.equal(state.observations[bPosition].externalId, "B")
  assert.ok(!state.cache.slice(0, 300).some((x) => x.atiLoadId === "B"))
}
// Independent F-LONG fixture: only synthetic filler TTL is extended.
function extendFillerTTL() {
  const expiration = new Date(Date.now() + 9 * 86400000)
  for (const row of state.observations) if (row.externalId.startsWith("filler-")) row.expiresAt = expiration
  for (const row of state.cache) if (row.atiLoadId.startsWith("filler-")) row.expiresAt = expiration
}
async function run(extra = {}) {
  state.seqTrace = null
  state.modelSequential = null
  state.modelConsolidated = null
  state.coverage = []
  let body, response
  const result = await requestServerPlan({ ...options, ...extra }, async (_url, init) => {
    body = JSON.parse(init.body)
    response = await POST({ json: async () => body })
    return { ok: response.status === 200, status: response.status, json: async () => response.body }
  })
  return {
    body,
    response,
    result,
    input: state.plannerInput,
    full: state.plannerResult,
    rankInput: state.rankInput,
    models: { sequential: state.modelSequential, consolidated: state.modelConsolidated },
    seqTrace: state.seqTrace,
    coverage: state.coverage,
    preCap: state.preCap,
  }
}
function facts(x) {
  const v = x.response.body.perVehicle?.[0],
    p = v?.recommended
  return {
    legs: x.result.variants[0]?.route.legs.map((l) => l.load.loadId),
    net: p?.economics.netRub,
    empty: p?.economics.emptyKm,
    bPool: x.input?.orders.some((o) => o.id === "B"),
    bApi: v?.variants.some((q) => q.orderIds.includes("B")),
    bBuilt: x.full?.perVehicle[0]?.variants.map((q) => q.orderIds.includes("B")),
    summary: x.response.body.summary,
  }
}
const oldFuel = FUEL_PRICE_BY_DISTRICT["ЦФО"]
FUEL_PRICE_BY_DISTRICT["ЦФО"] = 70
// Fixed before optimizer runs: the economic candidates are materialized
// directly, not selected by searchSequential/planFleet.
test("direct discovery revalidates grant and rejects forged or revoked scope before observation reads", async () => {
  state.generation = "gen-a"
  state.active = true
  state.approved = true
  const scope = await requireDiscoveryScope("synthetic", new Date())
  const original = db.externalLoadObservation.groupBy
  let reads = 0
  db.externalLoadObservation.groupBy = async (args) => {
    reads++
    return original(args)
  }
  try {
    const valid = await discoverCandidates(scope, ["missing"], [], new Date(), 400, new Date(Date.now() + 3600000))
    assert.equal(valid.reason, undefined)
    assert.equal(reads, 1)
    reads = 0
    const forged = await discoverCandidates(
      { ...scope, scopeId: "forged" },
      ["missing"],
      [],
      new Date(),
      400,
      new Date()
    )
    assert.equal(forged.reason, "candidate_scope_unverified")
    assert.equal(reads, 0)
    state.approved = false
    const revoked = await discoverCandidates(scope, ["missing"], [], new Date(), 400, new Date())
    assert.equal(revoked.reason, "candidate_scope_unverified")
    assert.equal(reads, 0)
  } finally {
    state.approved = true
    db.externalLoadObservation.groupBy = original
  }
})
test("pre-calculation fixed 30000 and 500 markets without optimizer", async () => {
  for (const fillerPrice of [30000, 500]) {
    await saveMarket(competition(fillerPrice))
    const places = globalThis.__places
    const wanted = ["A", "B", "C", ...Array.from({ length: 7 }, (_, i) => "filler-" + (999 - i))]
    const rows = wanted.map((id) => state.observations.find((o) => o.externalId === id))
    assert.ok(rows.every(Boolean))
    assert.deepEqual(
      rows.slice(0, 3).map((o) => o.price),
      [100000, 100000, 100000]
    )
    assert.ok(rows.slice(3).every((o) => o.price === fillerPrice))
    const orders = rows.map(
      (o) =>
        orderFromAtiRow(
          {
            id: o.cacheId,
            atiLoadId: o.externalId,
            organisationId: "synthetic",
            routeFrom: o.routeFrom,
            routeTo: o.routeTo,
            distance: o.distance,
            weight: o.weight,
            volume: o.volume,
            truckType: o.truckType,
            price: o.price,
            priceStatus: o.priceStatus,
            loadingDate: o.loadingDate,
            unloadingDate: null,
          },
          new Map(),
          undefined,
          { pickup: places[o.routeFrom], delivery: places[o.routeTo] }
        ).order
    )
    assert.ok(orders.every(Boolean))
    const base = { ...m, id: `point:${m.point.lat.toFixed(6)},${m.point.lng.toFixed(6)}` },
      v = vehicleFromRow({ ...vehicle, organisationId: "synthetic" }, base, fleet, "Москва")
    v.returnBase = base
    const settings = {
        ...settingsFromOrg(fleet),
        maxRouteHours: 168,
        startRadiusKm: 300,
        pickupDetourKm: 400,
        minContributionPerKm: 12,
      },
      regions = regionsFromRows(["Москва", "Рязанская", "Нижегородская"])
    const measure = (sequence) => {
      const context = {
        orders,
        vehicle: v,
        settings,
        now: new Date(),
        distance: new DistanceEngine({ regions, requestBudget: 0 }),
        stats: {
          consideredStates: 0,
          prunedStates: 0,
          distanceCalls: 0,
          distanceCacheHits: 0,
          elapsedMs: 0,
          exact: false,
          exactSequential: false,
          exactConsolidated: false,
          exactLimit: 12,
          truncations: [],
        },
      }
      const built = materialize(
        context,
        sequence.flatMap((order) => [
          { kind: "load", order },
          { kind: "unload", order },
        ]),
        { model: "sequential", includeReturn: true, exact: false }
      )
      if (!built.plan) return { feasible: false, reason: built.infeasible }
      const validation = validatePlan(built.plan, orders, v, settings)
      return {
        feasible: validation.ok,
        issues: validation.issues,
        net: built.plan.economics.netRub,
        elapsed: (built.plan.schedule.endAt - built.plan.schedule.startAt) / 3600000,
      }
    }
    const [A, B, C, ...fillers] = orders,
      abc = measure([A, B, C]),
      ac = measure([A, C])
    const table = []
    for (let k = 1; k <= 7; k++) {
      const af = measure([A, ...fillers.slice(0, k)])
      assert.equal(af.net, 100000 + fillerPrice * k - 15300 * (k + 1))
      const combinations = []
      for (let before = 0; before <= k; before++)
        combinations.push({ before, ...measure([A, ...fillers.slice(0, before), C, ...fillers.slice(before, k)]) })
      const feasible = combinations.filter((x) => x.feasible)
      table.push({
        k,
        af,
        acFillersFeasible: feasible.length,
        acFillersBest: feasible.length ? Math.max(...feasible.map((x) => x.net)) : null,
        acFillersAll: combinations,
      })
    }
    const abcFillers = Array.from({ length: 5 }, (_, i) => ({
      k: i + 1,
      ...measure([A, B, C, ...fillers.slice(0, i + 1)]),
    }))
    const ctx = {
      orders,
      vehicle: v,
      settings,
      now: new Date(),
      distance: new DistanceEngine({ regions, requestBudget: 0 }),
      stats: {
        consideredStates: 0,
        prunedStates: 0,
        distanceCalls: 0,
        distanceCacheHits: 0,
        elapsedMs: 0,
        exact: false,
        exactSequential: false,
        exactConsolidated: false,
        exactLimit: 12,
        truncations: [],
      },
    }
    const joined = materialize(
      ctx,
      [
        { kind: "load", order: A },
        { kind: "load", order: fillers[0] },
        { kind: "unload", order: A },
        { kind: "unload", order: fillers[0] },
        { kind: "load", order: B },
        { kind: "unload", order: B },
        { kind: "load", order: C },
        { kind: "unload", order: C },
      ],
      { model: "consolidated", includeReturn: true, exact: false }
    )
    const grouped = joined.plan
      ? { net: joined.plan.economics.netRub, validation: validatePlan(joined.plan, orders, v, settings) }
      : { infeasible: joined.infeasible }
    console.log("FIXED-MARKET-PRECALC", JSON.stringify({ fillerPrice, abc, ac, table, abcFillers, grouped }))
    assert.equal(abc.net, 261622)
    assert.equal(ac.net, 162450)
    assert.ok(table.every((x) => x.af.net < abc.net && (x.acFillersBest === null || x.acFillersBest < abc.net)))
    if (fillerPrice === 30000) {
      assert.ok(abcFillers[0].feasible && abcFillers[0].net > abc.net)
      assert.ok(grouped.net > abc.net)
    } else {
      assert.ok(abcFillers.filter((x) => x.feasible).every((x) => x.net < abc.net))
      assert.ok(grouped.net < abc.net)
    }
  }
})
// Fixed 30k market: direct materialization BEFORE any call to planFleet.
test("dense-task independent 30000 pre-calculation", async () => {
  await saveMarket(competition(30000))
  const wanted = ["A", "B", "C", ...Array.from({ length: 7 }, (_, i) => "filler-" + (999 - i))]
  const snapshots = wanted.map((id) => state.observations.find((o) => o.externalId === id))
  assert.ok(snapshots.every(Boolean))
  const orders = snapshots.map(
    (o) =>
      orderFromAtiRow(
        {
          id: o.cacheId,
          atiLoadId: o.externalId,
          organisationId: "synthetic",
          routeFrom: o.routeFrom,
          routeTo: o.routeTo,
          distance: o.distance,
          weight: o.weight,
          volume: o.volume,
          truckType: o.truckType,
          price: o.price,
          priceStatus: o.priceStatus,
          loadingDate: o.loadingDate,
          unloadingDate: null,
        },
        new Map(),
        undefined,
        { pickup: globalThis.__places[o.routeFrom], delivery: globalThis.__places[o.routeTo] }
      ).order
  )
  assert.ok(orders.every(Boolean))
  const [A, B, C, ...fillers] = orders,
    base = { ...m, id: `point:${m.point.lat.toFixed(6)},${m.point.lng.toFixed(6)}` },
    v = vehicleFromRow({ ...vehicle, organisationId: "synthetic" }, base, fleet, "Москва")
  v.returnBase = base
  const settings = {
      ...settingsFromOrg(fleet),
      maxRouteHours: 168,
      startRadiusKm: 300,
      pickupDetourKm: 400,
      minContributionPerKm: 12,
    },
    regions = regionsFromRows(["Москва", "Рязанская", "Нижегородская"])
  const materializeMoves = (moves, diagnostic = false) => {
    const ctx = {
      orders,
      vehicle: v,
      settings: diagnostic ? { ...settings, maxRouteHours: 1000 } : settings,
      now: new Date(),
      distance: new DistanceEngine({ regions, requestBudget: 0 }),
      stats: {
        consideredStates: 0,
        prunedStates: 0,
        distanceCalls: 0,
        distanceCacheHits: 0,
        elapsedMs: 0,
        exact: false,
        exactSequential: false,
        exactConsolidated: false,
        exactLimit: 12,
        truncations: [],
      },
    }
    const result = materialize(ctx, moves, { model: "consolidated", includeReturn: true, exact: false })
    if (!result.plan) return { plan: null, reason: result.infeasible }
    return { plan: result.plan, validation: validatePlan(result.plan, orders, v, settings) }
  }
  const movesFor = (a) =>
    a.flatMap((order) => [
      { kind: "load", order },
      { kind: "unload", order },
    ])
  const abcTable = []
  for (let k = 0; k <= 6; k++) {
    const seq = [A, B, C, ...fillers.slice(0, k)],
      result = materializeMoves(movesFor(seq), true)
    assert.ok(result.plan)
    const p = result.plan,
      elapsed = (p.schedule.endAt - new Date()) / 3600000
    abcTable.push({
      k,
      orders: seq.length,
      elapsed,
      weight: 8000,
      volume: 20,
      net: p.economics.netRub,
      within168: elapsed <= 168,
      withinLegLimit: seq.length <= settings.maxLegs,
      validator: result.validation.ok,
    })
  }
  const partitions = (n) =>
    n === 0
      ? [[]]
      : [...partitions(n - 1).map((x) => [1, ...x]), ...(n >= 2 ? partitions(n - 2).map((x) => [2, ...x]) : [])]
  let best = null
  let tried = 0
  for (const includeC of [false, true])
    for (let k = 0; k <= 7 - (includeC ? 1 : 0); k++) {
      const legs = [A, ...fillers.slice(0, k)]
      for (const shape of partitions(legs.length))
        for (let insert = includeC ? 1 : shape.length; insert <= shape.length; insert++) {
          const moves = []
          let cursor = 0
          for (let g = 0; g <= shape.length; g++) {
            if (includeC && g === insert) moves.push({ kind: "load", order: C }, { kind: "unload", order: C })
            if (g === shape.length) break
            const group = legs.slice(cursor, cursor + shape[g])
            cursor += shape[g]
            for (const o of group) moves.push({ kind: "load", order: o })
            for (const o of group) moves.push({ kind: "unload", order: o })
          }
          const result = materializeMoves(moves)
          tried++
          if (!result.plan || !result.validation.ok) continue
          const elapsed = (result.plan.schedule.endAt - new Date()) / 3600000
          if (elapsed > 168) continue
          if (!best || result.plan.economics.netRub > best.net)
            best = {
              net: result.plan.economics.netRub,
              orders: result.plan.orderIds,
              elapsed,
              shape,
              insert,
              includeC,
              k,
              validator: result.validation.ok,
            }
        }
    }
  const pair = (a) => [
    { kind: "load", order: a[0] },
    { kind: "load", order: a[1] },
    { kind: "unload", order: a[0] },
    { kind: "unload", order: a[1] },
  ]
  const groupedABC5 = materializeMoves([
    ...pair([A, fillers[0]]),
    ...movesFor([B, C]),
    ...pair([fillers[1], fillers[2]]),
    ...pair([fillers[3], fillers[4]]),
  ])
  const grouped = groupedABC5.plan
    ? {
        net: groupedABC5.plan.economics.netRub,
        elapsed: (groupedABC5.plan.schedule.endAt - new Date()) / 3600000,
        validator: groupedABC5.validation.ok,
        ids: groupedABC5.plan.orderIds,
      }
    : null
  assert.ok(best)
  assert.equal(abcTable[5].net, 335122)
  assert.equal(abcTable[5].within168, true)
  assert.equal(abcTable[6].within168, false)
  assert.equal(abcTable[6].withinLegLimit, false)
  console.log(
    "DENSE-TASK-PRECALC",
    JSON.stringify({
      abcTable,
      groupedABC5: grouped,
      bestWithoutB: best,
      examinedPatterns: tried,
      gap: 335122 - best.net,
      limitedFamily: "one or two Moscow-Ryazan loads per trip, one C inserted between trips",
    })
  )
})
test("dense-task competitive 30000 paired runs", async () => {
  await saveMarket(competition(30000))
  extendFillerTTL()
  const allCache = state.cache,
    allObs = state.observations
  const selected = await run({ candidateScope: "SELECTED_ONLY" })
  state.cache = allCache.filter((x) => x.atiLoadId !== "B")
  state.observations = allObs.filter((x) => x.externalId !== "B")
  const without = await run()
  state.cache = allCache
  state.observations = allObs
  const withB = await run()
  const inspect = (x) => {
    const ranked = [...x.rankInput]
        .filter((p) => p.returned.kind !== "none")
        .sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub),
      position = ranked.findIndex((p) => p.orderIds.includes("B"))
    const f = facts(x)
    return {
      ...f,
      models: x.models,
      seqTrace: x.seqTrace,
      rankCount: x.rankInput.length,
      bRank: position < 0 ? null : position + 1,
      bBestNet: position < 0 ? null : ranked[position].economics.netCommittedRub,
      exact: x.full.perVehicle[0].stats.exact,
      truncations: [...new Set(x.full.perVehicle[0].stats.truncations)].slice(0, 5),
    }
  }
  const a = inspect(selected),
    b = inspect(without),
    c = inspect(withB)
  console.log(
    "DENSE-TASK-COMPETITIVE",
    JSON.stringify({ selected: a, without: b, withB: c, materializedABC5: 335122, gap: 335122 - c.net })
  )
  assert.equal(withB.response.status, 200)
  assert.ok(withB.response.body.validations.every((x) => x.ok))
  assert.ok(c.bPool)
  assert.equal(c.models.sequential.length, 12)
  assert.equal(c.models.consolidated.length, 12)
  assert.ok(c.legs.includes("B"), "B must reach winner")
  assert.ok(c.net >= b.net, "B market must not be worse")
  assert.ok(c.net >= 335122, "winner must match materialized ABC+5")
})
test("competitive retention: fixed 500 market", async () => {
  await saveMarket(competition(500))
  const allCache = state.cache,
    allObs = state.observations
  const selected = await run({ candidateScope: "SELECTED_ONLY" })
  state.cache = allCache.filter((x) => x.atiLoadId !== "B")
  state.observations = allObs.filter((x) => x.externalId !== "B")
  const without = await run()
  state.cache = allCache
  state.observations = allObs
  const withB = await run()
  const show = (x) => {
    const f = facts(x),
      ranked = x.rankInput
        ?.filter((p) => p.returned.kind !== "none")
        .sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub),
      pos = ranked?.findIndex((p) => p.orderIds.join(",") === "A,B,C")
    return {
      ...f,
      models: x.models,
      seqTrace: x.seqTrace,
      rankingCount: x.rankInput?.length,
      abcRawPosition: pos >= 0 ? pos + 1 : null,
    }
  }
  console.log(
    "COMPETITIVE-500",
    JSON.stringify({ selected: show(selected), without: show(without), withB: show(withB) })
  )
  assert.equal(selected.input.orders.length, 2)
  assert.equal(without.input.orders.length, 102)
  assert.equal(withB.input.orders.length, 103)
  assert.equal(withB.models.sequential.length, 12)
  assert.equal(withB.models.consolidated.length, 12)
  assert.ok(withB.models.sequential.includes("B"))
  assert.ok(withB.models.consolidated.includes("B"))
  assert.equal(show(withB).abcRawPosition, 1)
  assert.equal(withB.response.status, 200)
  assert.ok(withB.response.body.validations.every((v) => v.ok))
  assert.deepEqual(facts(withB).legs, ["A", "B", "C"])
  assert.equal(facts(withB).net, 261622)
  assert.equal(facts(withB).empty, 0)
  assert.equal(facts(withB).bPool, true)
  assert.equal(facts(withB).bApi, true)
  assert.ok(facts(withB).net >= facts(without).net)
})
test("deterministic market: real scanner through client produces AC and ABC", async () => {
  await saveMarket(noise())
  const noiseRows = state.observations.filter((o) => o.externalId.startsWith("noise-"))
  assert.equal(noiseRows.length, 997)
  assert.ok(noiseRows.every((o) => o.routeFrom === "Санкт-Петербург" && o.routeTo === "Мурманск"))
  assert.ok(noiseRows.some((o) => o.weight > 20000))
  assert.ok(noiseRows.some((o) => o.volume > 86))
  assert.ok(noiseRows.some((o) => o.truckType === "Рефрижератор"))
  assert.ok(noiseRows.some((o) => o.expiresAt <= new Date()))
  const selected = await run({ candidateScope: "SELECTED_ONLY" })
  assert.equal(selected.response.status, 200)
  assert.deepEqual(facts(selected).legs, ["A", "C"])
  assert.equal(facts(selected).net, 162450)
  assert.equal(facts(selected).empty, 391)
  state.queries = []
  const expanded = await run()
  assert.equal(expanded.response.status, 200, JSON.stringify(expanded.response.body))
  assert.deepEqual(expanded.body.selectedIds, ["A", "C"])
  assert.ok(!expanded.body.selectedIds.includes("B"))
  const f = facts(expanded)
  console.log(
    "DETERMINISTIC-ABC",
    JSON.stringify({
      selected: facts(selected),
      expanded: f,
      keys: state.queries.filter((q) => q.routeFromKey).map((q) => q.routeFromKey.in),
      validator: expanded.response.body.validations,
    })
  )
  assert.ok(state.queries.some((q) => q.routeFromKey?.in.includes("рязань")))
  assert.equal(f.bPool, true)
  assert.equal(f.bApi, true)
  assert.deepEqual(f.legs, ["A", "B", "C"])
  assert.equal(f.net, 261622)
  assert.equal(f.empty, 0)
  assert.ok(expanded.response.body.validations.every((v) => v.ok))
  assert.equal(expanded.response.body.discoveredLoads.find((l) => l.loadId === "B")?.serverDiscovered, true)
})
test("competitive market: paired runs and physical consistency", async () => {
  await saveMarket(competition())
  extendFillerTTL()
  const allCache = state.cache,
    allObs = state.observations
  const selected = await run({ candidateScope: "SELECTED_ONLY" })
  state.cache = allCache.filter((x) => x.atiLoadId !== "B")
  state.observations = allObs.filter((x) => x.externalId !== "B")
  const without = await run()
  state.cache = allCache
  state.observations = allObs
  const withB = await run()
  const [a, b, c] = [selected, without, withB].map(facts)
  const plan = withB.response.body.perVehicle[0].recommended
  const abcOrders = ["A", "B", "C"].map((id) => withB.input.orders.find((o) => o.id === id))
  assert.ok(abcOrders.every(Boolean))
  const context = {
    orders: withB.input.orders,
    vehicle: withB.input.vehicles[0],
    settings: withB.input.settings,
    now: withB.input.now,
    distance: new DistanceEngine({ regions: withB.input.regions, requestBudget: 0 }),
    stats: { ...withB.full.perVehicle[0].stats, truncations: [] },
  }
  const moves = abcOrders.flatMap((order) => [
    { kind: "load", order },
    { kind: "unload", order },
  ])
  const abc = materialize(context, moves, { model: "sequential", includeReturn: true, exact: false }).plan
  assert.ok(abc)
  assert.equal(validatePlan(abc, withB.input.orders, context.vehicle, context.settings).ok, true)
  assert.equal(abc.economics.netRub, 261622)
  const raw = [...withB.rankInput]
    .filter((p) => p.returned.kind !== "none")
    .sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub)
  const rawB = raw.findIndex((p) => p.orderIds.includes("B"))
  const search = withB.full.perVehicle[0].stats
  console.log(
    "COMPETITIVE-PAIRED",
    JSON.stringify({
      selected: a,
      without: b,
      withB: c,
      abcBenchmark: abc.economics.netRub,
      difference: c.net - abc.economics.netRub,
      models: withB.models,
      seqTrace: withB.seqTrace,
      rankInputCount: withB.rankInput.length,
      rawBProfitPosition: rawB < 0 ? null : rawB + 1,
      rawBNet: rawB < 0 ? null : raw[rawB].economics.netCommittedRub,
      searchStats: {
        exact: search.exact,
        exactLimit: search.exactLimit,
        truncations: [...new Set(search.truncations)].slice(0, 5),
      },
      completeVariants: withB.full.perVehicle[0].variants.map((v, i) => ({
        position: i + 1,
        orders: v.orderIds,
        net: v.economics.netCommittedRub,
      })),
      validations: withB.response.body.validations,
    })
  )
  assert.equal(rawB, -1)
  assert.equal(search.exact, false)
  assert.equal(a.net, 162450)
  assert.equal(b.bPool, false)
  assert.equal(c.bPool, true)
  assert.ok(c.net >= b.net)
  assert.ok(withB.response.body.validations.every((v) => v.ok))
  let onboard = 0,
    volume = 0,
    maxWeight = 0,
    maxVolume = 0
  for (const stop of plan.stops) {
    const row = withB.input.orders.find((o) => o.id === stop.orderId)
    if (stop.kind === "load") {
      onboard += row.weightKg
      volume += row.volumeM3
    } else if (stop.kind === "unload") {
      onboard -= row.weightKg
      volume -= row.volumeM3
    }
    maxWeight = Math.max(maxWeight, onboard)
    maxVolume = Math.max(maxVolume, volume)
    assert.ok(onboard >= 0 && onboard <= 20000 && volume >= 0 && volume <= 86)
  }
  assert.ok(maxWeight <= 20000)
  assert.ok(maxVolume <= 86)
  assert.equal(onboard, 0)
  assert.equal(volume, 0)
  assert.equal(plan.orderIds.length, 8)
  assert.ok(plan.segments.filter((s) => s.kind === "loaded").every((s) => s.weightKg <= 20000))
  assert.ok(plan.economics.netRub >= 677600)
  assert.ok(!plan.orderIds.includes("B"))
  assert.ok(withB.response.body.validations.every((v) => v.ok))
  assert.ok((Date.parse(plan.schedule.endAt) - Date.parse(nowIso)) / 3600000 <= 168)
})
test("scale synthetic 1000 and 20000 observations with bounded discovery", async () => {
  await saveMarket(competition(500))
  const sampleCache = state.cache.find((x) => x.atiLoadId === "filler-2"),
    sampleObs = state.observations.find((x) => x.externalId === "filler-2")
  for (const size of [1000, 20000]) {
    if (size === 20000)
      for (let i = 1000; i < 20000; i++) {
        const externalId = "filler-" + i,
          cacheId = "cache-" + externalId
        state.cache.push({ ...sampleCache, id: cacheId, atiLoadId: externalId })
        state.observations.push({ ...sampleObs, id: "obs-" + String(i).padStart(5, "0"), externalId, cacheId })
      }
    assert.equal(state.cache.length, size)
    assert.equal(state.observations[749].externalId, "B")
    state.metrics = []
    state.queries = []
    const x = await run()
    assert.equal(x.response.status, 200, JSON.stringify(x.response.body))
    const geo = state.metrics.filter((q) => q.key)
    const moscow = geo.filter((q) => q.key === "москва"),
      ryazan = geo.filter((q) => q.key === "рязань")
    const keyReject = state.observations.filter((o) => !["москва", "рязань"].includes(o.routeFromKey)).length
    const expired = state.observations.filter((o) => o.expiresAt <= new Date()).length
    const future = state.observations.filter(
      (o) => o.loadingDate && o.loadingDate > new Date(Date.now() + 168 * 3600000)
    ).length
    const stats = {
      size,
      syntheticVisits: state.metrics.reduce((sum, q) => sum + q.examined, 0),
      findReturned: state.metrics.filter((q) => q.kind === "find").reduce((sum, q) => sum + q.returned, 0),
      groupRows: state.metrics.filter((q) => q.kind === "group").reduce((sum, q) => sum + q.groups, 0),
      keyReject,
      expired,
      future,
      moscow,
      ryazan,
      pool: x.input.orders.length,
      incomplete: x.response.body.summary.incomplete,
      bPool: x.input.orders.some((o) => o.id === "B"),
      bRoute: facts(x).legs.includes("B"),
    }
    console.log("SYNTHETIC-SCALE", JSON.stringify(stats))
    assert.equal(stats.findReturned, x.response.body.summary.discovery.read)
    assert.equal(stats.syntheticVisits, size * 7)
    assert.equal(keyReject, 1)
    assert.equal(expired, 0)
    assert.equal(future, 0)
    assert.deepEqual(
      moscow.map((p) => p.returned),
      [50, 51]
    )
    assert.deepEqual(
      ryazan.map((p) => p.returned),
      [1]
    )
    assert.equal(new Set(moscow.flatMap((p) => p.ids)).size, 101)
    assert.equal(stats.pool, 103)
    assert.equal(stats.incomplete, true)
    assert.ok(stats.bPool && stats.bRoute)
  }
})
test("dense-key continuation finds B in 1000 and 20000 and reports boundedness", async () => {
  const boards = Array.from({ length: 1000 }, (_, i) =>
    i === 0
      ? item("A", M, R, 200)
      : i === 1
        ? item("C", N, M, 430)
        : i === 749
          ? boardB()
          : { ...item("dense-" + i, R, M, 200), Payment: { SumWithNDS: 5000 } }
  )
  await saveMarket(boards)
  const sampleCache = state.cache.find((x) => x.atiLoadId === "dense-2"),
    sampleObs = state.observations.find((x) => x.externalId === "dense-2")
  const results = []
  for (const size of [1000, 20000]) {
    if (size === 20000)
      for (let i = 1000; i < 20000; i++) {
        const externalId = "dense-" + i,
          cacheId = "cache-" + externalId
        state.cache.push({ ...sampleCache, id: cacheId, atiLoadId: externalId })
        state.observations.push({ ...sampleObs, id: "obs-" + String(i).padStart(5, "0"), externalId, cacheId })
      }
    assert.equal(state.observations[749].externalId, "B")
    const dense = state.observations.filter((o) => o.routeFromKey === "рязань")
    assert.ok(dense.length >= (size === 1000 ? 901 : 19001))
    assert.ok(
      dense.every(
        (o) =>
          o.fromLat === r.point.lat &&
          o.fromLng === r.point.lng &&
          o.weight === 8000 &&
          o.volume === 20 &&
          o.truckType === "Тент" &&
          o.expiresAt > new Date() &&
          (o.loadingDate === null || o.loadingDate <= new Date(Date.now() + 168 * 3600000)) &&
          o.distance > 0
      )
    )
    state.metrics = []
    const x = await run(),
      winner = x.full.perVehicle[0].recommended,
      pages = state.metrics.filter((q) => q.kind === "find" && q.key === "рязань")
    assert.ok(validatePlan(winner, x.input.orders, x.input.vehicles[0], x.input.settings).ok)
    for (const stop of winner.stops.filter((s) => s.kind === "load")) {
      const o = x.input.orders.find((v) => v.id === stop.orderId)
      assert.ok(!o.availabilityExpiresAt || stop.startAt < o.availabilityExpiresAt)
    }
    assert.equal(pages.length, 2)
    assert.equal(new Set(pages.flatMap((p) => p.ids)).size, 101)
    assert.deepEqual(pages[0].orderBy, [
      { price: { sort: "desc", nulls: "last" } },
      { distance: { sort: "asc", nulls: "last" } },
      { observedAt: "desc" },
      { id: "desc" },
    ])
    assert.equal(pages[1].skip, 1)
    const pool = x.input.orders.filter((o) => o.pickup.city === "Рязань")
    const value = {
      size,
      keyMatches: dense.length,
      pages: pages.map(({ ids, ...p }) => p),
      firstPageHasB: pages[0].ids.includes("B"),
      selectedFromKey: pool.length,
      read: x.response.body.summary.discovery?.read,
      incomplete: x.response.body.summary.incomplete,
      bPool: pool.some((o) => o.id === "B"),
      legs: facts(x).legs,
      net: facts(x).net,
      models: x.models,
    }
    console.log("DENSE-KEY", JSON.stringify(value))
    results.push(value)
  }
  for (const value of results) {
    assert.equal(value.incomplete, true)
    assert.equal(value.bPool, true)
    assert.equal(value.firstPageHasB, true)
    assert.equal(value.pages.length, 2)
    assert.equal(value.pages[0].returned, 50)
    assert.equal(value.pages[1].returned, 51)
    assert.ok(value.pages[1].cursor)
    assert.equal(value.selectedFromKey, 100)
    assert.deepEqual(
      value.legs.filter((id) => ["A", "B", "C"].includes(id)),
      ["A", "B", "C"]
    )
    assert.ok(value.net >= 261622)
  }
})
test("dense-key control: B reaches pool but inferior B is not recommended", async () => {
  const boards = Array.from({ length: 1000 }, (_, i) =>
    i === 0
      ? item("A", M, R, 200)
      : i === 1
        ? item("C", N, M, 430)
        : i === 749
          ? { ...boardB(), Payment: { SumWithNDS: 1 } }
          : { ...item("control-" + i, R, M, 200), Payment: i < 92 ? { SumWithNDS: 100000 } : {} }
  )
  await saveMarket(boards)
  state.metrics = []
  const x = await run()
  const f = facts(x)
  const pages = state.metrics.filter((q) => q.key === "рязань")
  const b = x.input.orders.find((o) => o.id === "B")
  assert.ok(b)
  assert.equal(b.rate.amount, 1)
  assert.equal(x.response.body.summary.incomplete, true)
  assert.ok(!f.legs.includes("B"))
  assert.ok(x.response.body.validations.every((v) => v.ok))
  assert.equal(pages.length, 2)
  assert.ok(pages[1].ids.includes("B"))
  console.log(
    "DENSE-KEY-CONTROL",
    JSON.stringify({
      bPool: true,
      bPrice: b.rate.amount,
      bPage: 2,
      net: f.net,
      legs: f.legs,
      incomplete: x.response.body.summary.incomplete,
    })
  )
})
test("security: generation, source, tenant, expiry, refusal, latest geography and flags", async (t) => {
  await saveMarket(noise())
  const o = state.observations.find((x) => x.externalId === "B"),
    cache = state.cache.find((x) => x.atiLoadId === "B")
  const check = async () => {
    const x = await run()
    assert.equal(x.response.status, 200, JSON.stringify(x.response.body))
    assert.equal(
      x.input.orders.some((v) => v.id === "B"),
      false
    )
    assert.ok(!x.response.body.perVehicle?.some((v) => v.variants.some((q) => q.orderIds.includes("B"))))
    return x
  }
  for (const [name, mutate] of [
    [
      "old-generation",
      () => {
        o.connectionGeneration = "gen-old"
      },
    ],
    [
      "unverified-source",
      () => {
        o.source = "ATI_EXCHANGE"
      },
    ],
    [
      "foreign-tenant",
      () => {
        o.organizationId = "other"
      },
    ],
    [
      "expired",
      () => {
        o.expiresAt = new Date(Date.now() - 1)
      },
    ],
    [
      "local-refused",
      () => {
        cache.status = "rejected"
      },
    ],
  ])
    await t.test(name, async () => {
      const before = { ...o },
        oldStatus = cache.status
      try {
        mutate()
        await check()
      } finally {
        Object.assign(o, before)
        cache.status = oldStatus
      }
    })
  await t.test("newest-loading-geography-wins", async () => {
    const newer = {
      ...o,
      id: "obs-zzzzzz",
      observedAt: new Date(Date.now() + 1000),
      routeFrom: "Санкт-Петербург",
      routeFromKey: "санкт-петербург",
      fromLat: 59.9386,
      fromLng: 30.3141,
    }
    state.observations.push(newer)
    try {
      await check()
    } finally {
      state.observations.pop()
    }
  })
  await t.test("dispatcher-exclusion", async () => {
    const x = await run({ excludeIds: ["cache-B"] })
    assert.equal(x.response.status, 200)
    assert.ok(x.body.excludeIds.includes("cache-B"))
    assert.equal(
      x.input.orders.some((v) => v.id === "B"),
      false
    )
  })
  await t.test("unapproved-scope-denied", async () => {
    state.approved = false
    try {
      const x = await run()
      assert.equal(x.response.status, 409)
    } finally {
      state.approved = true
    }
  })
  await t.test("production-context-denied", async () => {
    const old = process.env.NODE_ENV
    try {
      process.env.NODE_ENV = "production"
      const x = await run()
      assert.equal(x.response.status, 409)
    } finally {
      process.env.NODE_ENV = old
    }
  })
  await t.test("flag-off-does-not-expand-selection", async () => {
    const old = process.env.ROUTE_ORG_CACHE_DISCOVERY
    try {
      delete process.env.ROUTE_ORG_CACHE_DISCOVERY
      const selected = await run({ candidateScope: "SELECTED_ONLY" })
      assert.deepEqual(facts(selected).legs, ["A", "C"])
      assert.equal(
        selected.input.orders.some((v) => v.id === "B"),
        false
      )
      const denied = await run()
      assert.equal(denied.response.status, 409)
    } finally {
      process.env.ROUTE_ORG_CACHE_DISCOVERY = old
    }
  })
  await t.test("empty-selected", async () => {
    const x = await run({ candidateScope: "SELECTED_ONLY", loads: [] })
    assert.equal(x.response.status, 200)
    assert.deepEqual(x.body.selectedIds, [])
    assert.equal(x.response.body.summary.ordersInPool, 0)
  })
  await t.test("unpriced-B-commercial-thresholds", async () => {
    const before = { ...o },
      flag = process.env.ROUTE_COMMERCIAL_MODE
    try {
      o.price = null
      o.priceStatus = "NEGOTIATION_REQUIRED"
      process.env.ROUTE_COMMERCIAL_MODE = "1"
      const x = await run({ commercialMode: true })
      assert.equal(x.response.status, 200)
      assert.equal(x.input.orders.find((v) => v.id === "B")?.rate.amount, 0)
      const offer = x.response.body.commercial?.opportunities.find((v) => v.loadId === "B")
      console.log(
        "DISCOVERY-COMMERCIAL",
        JSON.stringify({ offer, summary: x.response.body.summary, legs: facts(x).legs })
      )
      assert.ok(offer)
      assert.deepEqual(offer.thresholds, { trip: 828, perKm: 2260, perHour: 99324 })
      assert.equal(x.response.body.perVehicle[0].recommended.economics.netRub, 162450)
      assert.equal(x.response.body.perVehicle[0].recommended.economics.revenueConfirmed, 200000)
    } finally {
      Object.assign(o, before)
      if (flag === undefined) delete process.env.ROUTE_COMMERCIAL_MODE
      else process.env.ROUTE_COMMERCIAL_MODE = flag
    }
  })
})
test("B at an alternate position still reaches the client", async () => {
  const market = noise()
  ;[market[499], market[749]] = [market[749], market[499]]
  await saveMarket(market, 499)
  const x = await run()
  assert.deepEqual(facts(x).legs, ["A", "B", "C"])
  assert.equal(facts(x).net, 261622)
})
test("coverage reproduction and 100k compatible grouping control", async () => {
  const makeOrders = async (price) => {
    await saveMarket(competition(price))
    extendFillerTTL()
    const scope = await requireDiscoveryScope("synthetic", new Date())
    const found = await discoverCandidates(scope, ["A", "C"], [], new Date(), 400, new Date(Date.now() + 168 * 3600000))
    assert.equal(found.observations.length, 103)
    assert.equal(new Set(found.observations.map((o) => o.externalId)).size, 103)
    assert.equal(found.observations.find((o) => o.externalId === "B").price, 100000)
    assert.ok(found.observations.filter((o) => o.externalId.startsWith("filler-")).every((o) => o.price === price))
    const orders = found.observations.map((o) => {
      const result = orderFromAtiRow(
        {
          id: o.cacheId,
          atiLoadId: o.externalId,
          organisationId: "synthetic",
          routeFrom: o.routeFrom,
          routeTo: o.routeTo,
          distance: o.distance,
          weight: o.weight,
          volume: o.volume,
          truckType: o.truckType,
          price: o.price,
          priceStatus: o.priceStatus,
          loadingDate: o.loadingDate,
          unloadingDate: null,
        },
        new Map(),
        undefined,
        { pickup: globalThis.__places[o.routeFrom], delivery: globalThis.__places[o.routeTo] }
      ).order
      if (result) result.availabilityExpiresAt = o.expiresAt
      return result
    })
    assert.ok(orders.every(Boolean))
    const base = { ...m, id: `point:${m.point.lat.toFixed(6)},${m.point.lng.toFixed(6)}` },
      v = vehicleFromRow({ ...vehicle, organisationId: "synthetic" }, base, fleet, "Москва")
    v.returnBase = base
    const settings = {
        ...settingsFromOrg(fleet),
        maxRouteHours: 168,
        startRadiusKm: 300,
        pickupDetourKm: 400,
        minContributionPerKm: 12,
      },
      regions = regionsFromRows(["Москва", "Рязанская", "Нижегородская"])
    const context = {
      orders,
      vehicle: v,
      settings,
      now: new Date(),
      distance: new DistanceEngine({ regions, requestBudget: 0 }),
      stats: {
        consideredStates: 0,
        prunedStates: 0,
        distanceCalls: 0,
        distanceCacheHits: 0,
        elapsedMs: 0,
        exact: false,
        exactSequential: false,
        exactConsolidated: false,
        exactLimit: 12,
        truncations: [],
      },
    }
    const get = (id) => {
        const o = orders.find((o) => o.id === id)
        assert.ok(o, id)
        return o
      },
      pair = (x, y) => [
        { kind: "load", order: get(x) },
        { kind: "load", order: get(y) },
        { kind: "unload", order: get(x) },
        { kind: "unload", order: get(y) },
      ],
      solo = (id) => [
        { kind: "load", order: get(id) },
        { kind: "unload", order: get(id) },
      ]
    const calc = (moves, model = "consolidated") => {
      const { plan, infeasible } = materialize(context, moves, { model, includeReturn: true, exact: false })
      assert.ok(plan, infeasible)
      const validation = validatePlan(plan, orders, v, settings)
      assert.ok(validation.ok, JSON.stringify(validation))
      return plan
    }
    const grouped = calc([
      ...pair("A", "filler-999"),
      ...solo("B"),
      ...solo("C"),
      ...pair("filler-998", "filler-997"),
      ...pair("filler-996", "filler-995"),
    ])
    const noB = calc([
      ...solo("A"),
      ...solo("C"),
      ...pair("filler-999", "filler-998"),
      ...pair("filler-997", "filler-996"),
      ...pair("filler-995", "filler-994"),
    ])
    const allSame = calc([
      ...pair("A", "filler-999"),
      ...pair("filler-998", "filler-997"),
      ...pair("filler-996", "filler-995"),
      ...pair("filler-994", "filler-993"),
    ])
    return { found, orders, v, settings, calc, solo, grouped, noB, allSame }
  }
  const fixed = await makeOrders(30000)
  assert.equal(fixed.grouped.economics.netRub, 378186)
  assert.equal(fixed.noB.economics.netRub, 293714)
  const sequential = fixed.calc(
    ["A", "B", "C", "filler-999", "filler-998", "filler-997", "filler-996", "filler-995"].flatMap(fixed.solo),
    "sequential"
  )
  assert.equal(sequential.economics.netRub, 335122)
  const allCache = state.cache,
    allObs = state.observations
  const selected = await run({ candidateScope: "SELECTED_ONLY" })
  state.cache = allCache.filter((x) => x.atiLoadId !== "B")
  state.observations = allObs.filter((x) => x.externalId !== "B")
  const without = await run()
  state.cache = allCache
  state.observations = allObs
  const withB = await run()
  const info = (x) => {
    const p = x.full.perVehicle[0].recommended
    assert.ok(validatePlan(p, x.input.orders, x.input.vehicles[0], x.input.settings).ok)
    const minimum = x.rankInput.filter(
      (p) =>
        x.input.settings.minContributionPerKm <= 0 ||
        (p.economics.totalKm > 0 &&
          p.economics.netCommittedRub / p.economics.totalKm >= x.input.settings.minContributionPerKm)
    )
    const profitable = minimum.filter((p) => p.economics.netCommittedRub > 0)
    const eligible = profitable.length ? profitable : minimum
    return {
      pool: x.input.orders.length,
      models: x.models,
      coverage: x.coverage,
      rank: x.rankInput.length,
      minimumPass: minimum.length,
      profitPass: profitable.length,
      unique: new Set(
        eligible.map(
          (p) => `${p.model}|${p.stops.map((s) => `${s.kind}:${s.orderId ?? ""}`).join(">")}|${p.returned.kind}`
        )
      ).size,
      winner: p,
    }
  }
  const result = {
    fixed: {
      count: fixed.found.observations.length,
      initial: fixed.found.initial,
      continuation: fixed.found.continuation,
      incomplete: fixed.found.incomplete,
      read: fixed.found.read,
    },
    sequential,
    grouped: fixed.grouped,
    noB: fixed.noB,
    selected: info(selected),
    without: info(without),
    withB: info(withB),
  }
  console.log("COVERAGE-REPRO", JSON.stringify(result))
  const expensive = await makeOrders(100000)
  console.log(
    "COVERAGE-100K-GROUPED",
    JSON.stringify({
      plan: expensive.allSame,
      validation: validatePlan(expensive.allSame, expensive.orders, expensive.v, expensive.settings),
    })
  )
  assert.ok(expensive.allSame.economics.netRub > 677600)
  const expensiveRun = await run()
  assert.ok(facts(expensiveRun).net >= 735019)
  assert.equal(facts(expensiveRun).bPool, true)
  assert.ok(!facts(expensiveRun).legs.includes("B"))
  assert.ok(expensiveRun.response.body.validations.every((v) => v.ok))
  console.log(
    "COVERAGE-100K-RUN",
    JSON.stringify({ facts: facts(expensiveRun), coverage: expensiveRun.coverage, rank: expensiveRun.rankInput.length })
  )
})
test("F-LONG: market acceptance and bounded ranking", async () => {
  await saveMarket(competition(30000))
  extendFillerTTL()
  const cache = state.cache,
    obs = state.observations
  const scope = await requireDiscoveryScope("synthetic", new Date())
  const fixed = await discoverCandidates(scope, ["A", "C"], [], new Date(), 400, new Date(Date.now() + 168 * 3600000))
  assert.equal(fixed.observations.length, 103)
  assert.equal(fixed.observations.find((o) => o.externalId === "B").price, 100000)
  assert.ok(fixed.observations.filter((o) => o.externalId.startsWith("filler-")).every((o) => o.price === 30000))
  const selected = await run({ candidateScope: "SELECTED_ONLY" })
  state.cache = cache.filter((o) => o.atiLoadId !== "B")
  state.observations = obs.filter((o) => o.externalId !== "B")
  const without = await run()
  state.cache = cache
  state.observations = obs
  const withB = await run()
  await saveMarket(competition(100000))
  extendFillerTTL()
  const expensive = await run()
  const inspect = (x) => {
    const winner = x.full.perVehicle[0].recommended
    const v = validatePlan(winner, x.input.orders, x.input.vehicles[0], x.input.settings)
    const eligible = x.rankInput.filter(
      (p) =>
        p.economics.totalKm > 0 &&
        p.economics.netCommittedRub / p.economics.totalKm >= x.input.settings.minContributionPerKm
    )
    const positive = eligible.filter((p) => p.economics.netCommittedRub > 0)
    const unique = new Set(
      positive.map(
        (p) => `${p.model}|${p.stops.map((s) => `${s.kind}:${s.orderId ?? ""}`).join(">")}|${p.returned.kind}`
      )
    ).size
    const best = (contains) =>
      x.rankInput
        .filter((p) => p.orderIds.includes("B") === contains)
        .sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub)[0]
    return {
      pool: x.input.orders.length,
      models: x.models,
      coverage: x.coverage,
      rank: x.rankInput.length,
      eligible: eligible.length,
      profitable: positive.length,
      unique,
      winner: {
        orders: winner.orderIds,
        net: winner.economics.netRub,
        empty: winner.economics.emptyKm,
        loaded: winner.economics.loadedKm,
        valid: v,
      },
      bestWithB: best(true)?.economics.netRub ?? null,
      bestWithoutB: best(false)?.economics.netRub ?? null,
      truncations: x.full.perVehicle[0].stats.truncations.filter((t) => t.includes("совместные продолжения")),
    }
  }
  console.log(
    "F-LONG-DEBUG",
    JSON.stringify({
      without: without.rankInput
        .filter((p) => p.model === "consolidated")
        .sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub)
        .slice(0, 12)
        .map((p) => ({
          net: p.economics.netRub,
          commit: p.economics.netCommittedRub,
          returned: p.returned.kind,
          orders: p.orderIds,
        })),
    })
  )
  const [a, b, c, d] = [selected, without, withB, expensive].map(inspect)
  console.log("SHARED-GENERATION", JSON.stringify({ selected: a, without: b, withB: c, expensive: d }))
  for (const x of [a, b, c, d]) {
    assert.ok(x.rank <= 100)
    assert.ok(x.winner.valid.ok)
  }
  assert.equal(a.winner.net, 162450)
  assert.equal(a.winner.empty, 391)
  assert.deepEqual(a.winner.orders, ["A", "C"])
  assert.ok(b.winner.net >= 293714)
  assert.ok(!b.winner.orders.includes("B"))
  assert.ok(c.winner.net >= 378186)
  assert.ok(c.winner.orders.includes("B"))
  assert.ok(d.winner.net >= 735019)
  assert.ok(!d.winner.orders.includes("B"))
})
test("F-TTL: independent expanded trip-pattern search", async () => {
  const results = []
  for (const [price, withB] of [
    [30000, true],
    [30000, false],
    [100000, true],
  ]) {
    await saveMarket(competition(price))
    if (!withB) {
      state.cache = state.cache.filter((o) => o.atiLoadId !== "B")
      state.observations = state.observations.filter((o) => o.externalId !== "B")
    }
    const x = await run(),
      f = facts(x),
      input = x.input
    const a = input.orders.find((o) => o.id === "A"),
      b = input.orders.find((o) => o.id === "B"),
      c = input.orders.find((o) => o.id === "C"),
      fillers = input.orders.filter((o) => o.id.startsWith("filler-")).slice(0, 6)
    assert.ok(a && c && fillers.length === 6)
    const ctx = {
      orders: input.orders,
      vehicle: input.vehicles[0],
      settings: input.settings,
      now: input.now,
      distance: new DistanceEngine({ regions: input.regions, requestBudget: 0 }),
      stats: { ...x.full.perVehicle[0].stats, truncations: [] },
    }
    let count = 0,
      best = null
    const budget = 16000,
      one = (o) => [
        { kind: "load", order: o },
        { kind: "unload", order: o },
      ],
      pair = (u, v) => [
        { kind: "load", order: u },
        { kind: "load", order: v },
        { kind: "unload", order: u },
        { kind: "unload", order: v },
      ]
    const visit = (moves, usedA, usedB, usedC, fi) => {
      if (++count > budget) return
      if (moves.length) {
        const r = materialize(ctx, moves, { model: "consolidated", includeReturn: true, exact: false })
        if (
          r.plan &&
          validatePlan(r.plan, input.orders, ctx.vehicle, ctx.settings).ok &&
          (!best || r.plan.economics.netRub > best.economics.netRub)
        )
          best = r.plan
      }
      if (moves.length / 2 >= 8) return
      const add = (ms, aa, bb, cc, ff) => {
        if ((moves.length + ms.length) / 2 <= 8) visit([...moves, ...ms], aa, bb, cc, ff)
      }
      if (!usedA) {
        add(one(a), true, usedB, usedC, fi)
        if (fi < fillers.length) add(pair(a, fillers[fi]), true, usedB, usedC, fi + 1)
      }
      if (b && !usedB) add(one(b), usedA, true, usedC, fi)
      if (!usedC) add(one(c), usedA, usedB, true, fi)
      if (fi < fillers.length) {
        add(one(fillers[fi]), usedA, usedB, usedC, fi + 1)
        if (fi + 1 < fillers.length) add(pair(fillers[fi], fillers[fi + 1]), usedA, usedB, usedC, fi + 2)
      }
    }
    visit([], false, false, false, 0)
    const winner = x.full.perVehicle[0].recommended
    for (const p of [winner, best]) {
      assert.ok(p)
      assert.ok(validatePlan(p, input.orders, ctx.vehicle, ctx.settings).ok)
      for (const st of p.stops.filter((s) => s.kind === "load")) {
        const o = input.orders.find((o) => o.id === st.orderId)
        assert.ok(!o.availabilityExpiresAt || st.startAt < o.availabilityExpiresAt)
      }
    }
    results.push({
      price,
      withB,
      pool: input.orders.length,
      net: f.net,
      empty: f.empty,
      orders: winner.orderIds,
      reference: best.economics.netRub,
      referenceOrders: best.orderIds,
      attempts: count,
      budget,
      ratio: (best.economics.netRub - f.net) / Math.max(1, f.net),
      rank: x.rankInput.length,
      truncations: x.full.perVehicle[0].stats.truncations.filter(
        (t) => t.includes("до ранжирования") || t.includes("совместные продолжения")
      ),
    })
  }
  console.log("F-TTL-EXPANDED", JSON.stringify(results))
  for (const r of results) assert.ok(r.net >= r.reference, `pipeline ${r.net} < checked ${r.reference}`)
})
test("F-TTL funnel instrumentation for independent references", async () => {
  const out = []
  for (const withB of [true, false]) {
    await saveMarket(competition(30000))
    if (!withB) {
      state.cache = state.cache.filter((o) => o.atiLoadId !== "B")
      state.observations = state.observations.filter((o) => o.externalId !== "B")
    }
    const x = await run(),
      target = withB ? 290677 : 206205
    const matching = (p) => p.economics.netRub === target && p.returned.kind !== "none"
    out.push({
      withB,
      pool: x.input.orders.length,
      models: x.models,
      search: x.coverage,
      preCap: x.preCap.length,
      preCapTarget: x.preCap
        .filter(matching)
        .map((p) => ({ model: p.model, orders: p.orderIds, net: p.economics.netRub })),
      rank: x.rankInput.length,
      rankTarget: x.rankInput.filter(matching).length,
      winner: facts(x).net,
    })
  }
  console.log("F-TTL-FUNNEL", JSON.stringify(out))
})
test("F-TTL determinism under repeat, permutation and identifier renaming", async () => {
  await saveMarket(competition(30000))
  const x = await run()
  const { planFleet } = await import("../lib/routing/index.ts")
  const base = { ...x.input, requestBudget: 0, osrmUrl: null, fallbackEndpoints: [], store: null }
  const calc = async (input) => (await planFleet(input)).perVehicle[0].recommended?.economics.netCommittedRub ?? null
  const p1 = (await planFleet(base)).perVehicle[0].recommended,
    p2 = (await planFleet(base)).perVehicle[0].recommended
  assert.deepEqual(p2, p1)
  const first = p1?.economics.netCommittedRub ?? null,
    second = p2?.economics.netCommittedRub ?? null,
    permuted = await calc({ ...base, orders: [...base.orders].reverse() })
  const ids = new Map(base.orders.map((o, i) => [o.id, "new-order-" + String(i).padStart(3, "0")]))
  const places = new Map()
  function rename(p) {
    if (!p) return p
    if (!places.has(p.id)) places.set(p.id, "new-place-" + places.size)
    return { ...p, id: places.get(p.id), city: "renamed-" + places.get(p.id) }
  }
  const orders = base.orders.map((o) => ({
    ...o,
    id: ids.get(o.id),
    pickup: rename(o.pickup),
    delivery: rename(o.delivery),
  }))
  const vehicles = base.vehicles.map((v) => ({ ...v, homeBase: rename(v.homeBase), returnBase: rename(v.returnBase) }))
  const renamed = await calc({
    ...base,
    orders,
    vehicles,
    requiredIds: base.requiredIds?.map((id) => ids.get(id) ?? id),
  })
  console.log("DETERMINISM-CHECK", JSON.stringify({ first, second, permuted, renamed }))
  assert.equal(second, first)
  assert.equal(permuted, first)
  assert.equal(renamed, first)
})
test("F-TTL independent reference chronology", async () => {
  for (const withB of [true, false]) {
    await saveMarket(competition(30000))
    if (!withB) {
      state.cache = state.cache.filter((o) => o.atiLoadId !== "B")
      state.observations = state.observations.filter((o) => o.externalId !== "B")
    }
    const x = await run(),
      input = x.input,
      get = (id) => {
        const o = input.orders.find((p) => p.id === id)
        assert.ok(o, id)
        return o
      },
      solo = (id) => [
        { kind: "load", order: get(id) },
        { kind: "unload", order: get(id) },
      ],
      pair = (a, b) => [
        { kind: "load", order: get(a) },
        { kind: "load", order: get(b) },
        { kind: "unload", order: get(a) },
        { kind: "unload", order: get(b) },
      ]
    const moves = withB
      ? [...pair("A", "filler-999"), ...solo("B"), ...solo("C")]
      : [...solo("A"), ...solo("C"), ...pair("filler-999", "filler-998")]
    const ctx = {
      orders: input.orders,
      vehicle: input.vehicles[0],
      settings: input.settings,
      now: input.now,
      distance: new DistanceEngine({ regions: input.regions, requestBudget: 0 }),
      stats: { ...x.full.perVehicle[0].stats, truncations: [] },
    }
    const result = materialize(ctx, moves, { model: "consolidated", includeReturn: true, exact: false })
    assert.ok(result.plan, result.infeasible)
    assert.ok(validatePlan(result.plan, input.orders, ctx.vehicle, ctx.settings).ok)
    for (const s of result.plan.stops.filter((s) => s.kind === "load"))
      assert.ok(!get(s.orderId).availabilityExpiresAt || s.startAt < get(s.orderId).availabilityExpiresAt)
    console.log(
      "F-TTL-REFERENCE-PLAN",
      JSON.stringify({
        withB,
        plan: result.plan,
        expiries: Object.fromEntries(result.plan.orderIds.map((id) => [id, get(id).availabilityExpiresAt])),
      })
    )
  }
})
test("beam pre-cap witness for all market fixtures", async () => {
  const results = []
  for (const long of [false, true])
    for (const [price, withB] of [
      [30000, true],
      [30000, false],
      [100000, true],
      [500, true],
    ]) {
      await saveMarket(competition(price))
      if (long) extendFillerTTL()
      if (!withB) {
        state.cache = state.cache.filter((x) => x.atiLoadId !== "B")
        state.observations = state.observations.filter((x) => x.externalId !== "B")
      }
      const x = await run()
      const winner = x.full.perVehicle[0].recommended
      assert.ok(validatePlan(winner, x.input.orders, x.input.vehicles[0], x.input.settings).ok)
      for (const stop of winner.stops.filter((s) => s.kind === "load")) {
        const o = x.input.orders.find((v) => v.id === stop.orderId)
        assert.ok(!o.availabilityExpiresAt || stop.startAt < o.availabilityExpiresAt)
      }
      if (price === 500) {
        assert.deepEqual(winner.orderIds, ["A", "B", "C"])
        assert.equal(winner.economics.netRub, 261622)
      }
      const max = (arr, key) => Math.max(...arr.map((p) => p.economics[key]))
      const pre = x.preCap,
        post = x.rankInput
      results.push({
        fixture: long ? "F-LONG" : "F-TTL",
        price,
        withB,
        pool: x.input.orders.length,
        pre: pre.length,
        post: post.length,
        bestNetBefore: max(pre, "netRub"),
        bestNetAfter: max(post, "netRub"),
        bestCommittedBefore: max(pre, "netCommittedRub"),
        bestCommittedAfter: max(post, "netCommittedRub"),
        bestReturningBefore: max(
          pre.filter((p) => p.returned.kind !== "none"),
          "netRub"
        ),
        bestReturningAfter: max(
          post.filter((p) => p.returned.kind !== "none"),
          "netRub"
        ),
        winner: facts(x).net,
        truncations: x.full.perVehicle[0].stats.truncations.filter(
          (t) => t.includes("beam:") || t.includes("до ранжирования")
        ),
      })
    }
  console.log("BEAM-CAP-WITNESS", JSON.stringify(results))
  for (const r of results) {
    assert.equal(r.bestNetAfter, r.bestNetBefore, JSON.stringify(r))
    assert.equal(r.bestCommittedAfter, r.bestCommittedBefore, JSON.stringify(r))
    assert.equal(r.bestReturningAfter, r.bestReturningBefore, JSON.stringify(r))
  }
})
test("shared pickup rejects expiry and closed window at actual loading time", async () => {
  await saveMarket(competition(30000))
  const x = await run()
  const a = x.input.orders.find((o) => o.id === "A"),
    f = x.input.orders.find((o) => o.id === "filler-999")
  assert.ok(a && f)
  const orders = [
    { ...a, availabilityExpiresAt: null },
    { ...f, availabilityExpiresAt: new Date("2026-10-22T15:30:00Z") },
  ]
  const ctx = {
    orders,
    vehicle: x.input.vehicles[0],
    settings: x.input.settings,
    now: x.input.now,
    distance: new DistanceEngine({ regions: x.input.regions, requestBudget: 0 }),
    stats: { ...x.full.perVehicle[0].stats, truncations: [] },
  }
  const [first, second] = orders
  const moves = [
    { kind: "load", order: first },
    { kind: "load", order: second },
    { kind: "unload", order: first },
    { kind: "unload", order: second },
  ]
  const build = () => materialize(ctx, moves, { model: "consolidated", includeReturn: true, exact: false })
  const expired = build()
  assert.equal(expired.plan, null)
  assert.match(expired.infeasible, /актуальности/)
  second.availabilityExpiresAt = null
  second.window = { ...second.window, pickup: { ...second.window.pickup, to: "2026-10-22T15:30:00Z" } }
  const closed = build()
  assert.equal(closed.plan, null)
  assert.match(closed.infeasible, /окно/)
  console.log(
    "PICKUP-GUARDS",
    JSON.stringify({
      expiresAt: "2026-10-22T15:30:00Z",
      expiryReason: expired.infeasible,
      windowReason: closed.infeasible,
    })
  )
})
test("labour diagnostic captures ABC plan", async () => {
  await saveMarket(noise())
  const x = await run()
  const p = x.full.perVehicle[0].recommended
  assert.equal(p.economics.netRub, 261622)
  assert.deepEqual(p.orderIds, ["A", "B", "C"])
  console.log("LABOUR-ABC", JSON.stringify(p))
})
test("labour advisory flag is a projection and does not change recommendation", async () => {
  const before = process.env.ROUTE_LABOUR_ADVISORY
  try {
    await saveMarket(noise())
    delete process.env.ROUTE_LABOUR_ADVISORY
    const off = await run()
    const p = off.response.body.perVehicle[0].recommended
    assert.ok(!Object.hasOwn(p, "advisory"))
    process.env.ROUTE_LABOUR_ADVISORY = "1"
    const on = await run()
    const q = on.response.body.perVehicle[0].recommended
    assert.deepEqual(q.orderIds, p.orderIds)
    assert.equal(q.economics.netRub, p.economics.netRub)
    assert.ok(Object.hasOwn(q, "advisory"))
    assert.equal(q.advisory.status, "estimated")
    assert.match(q.advisory.notice, /не фактические/)
    console.log("LABOUR-FLAG", JSON.stringify({ net: q.economics.netRub, advisory: q.advisory }))
    await saveMarket(competition(100000))
    const market = await run()
    const m = market.response.body.perVehicle[0].recommended
    console.log("LABOUR-FTTL-100K", JSON.stringify({ net: m.economics.netRub, advisory: m.advisory }))
    assert.equal(m.advisory.status, "estimated")
  } finally {
    if (before === undefined) delete process.env.ROUTE_LABOUR_ADVISORY
    else process.env.ROUTE_LABOUR_ADVISORY = before
  }
})
test("labour enforce flag excludes excessive observed daily driving", async () => {
  const previous = process.env.ROUTE_LABOUR_ENFORCE
  try {
    await saveMarket(competition(30000))
    extendFillerTTL()
    state.cache = state.cache.filter((o) => o.atiLoadId !== "B")
    state.observations = state.observations.filter((o) => o.externalId !== "B")
    delete process.env.ROUTE_LABOUR_ENFORCE
    const off = await run(),
      before = off.full.perVehicle[0].recommended
    assert.equal(before.economics.netRub, 293714)
    const { labourAdvisory } = await import("../lib/routing/labour-advisory.ts")
    const violates = (p) =>
      labourAdvisory(p, off.input.settings, off.input.vehicles[0].homeBase.timeZone ?? "UTC").violations.some((v) =>
        ["daily_extended_hours", "calendar_week_hours", "rolling_14_days_observed"].includes(v.reference)
      )
    const checkedViolation = off.rankInput.find(violates)
    assert.ok(checkedViolation)
    process.env.ROUTE_LABOUR_ENFORCE = "0"
    const explicitOff = await run()
    assert.deepEqual(explicitOff.full.perVehicle[0].variants, off.full.perVehicle[0].variants)
    assert.equal(explicitOff.full.perVehicle[0].stats.labourFilter, undefined)
    process.env.ROUTE_LABOUR_ENFORCE = "1"
    const on = await run(),
      r = on.full.perVehicle[0],
      after = r.recommended
    const report = r.stats.labourFilter
    assert.ok(report.excluded > 0)
    assert.ok(report.daily > 0)
    const signature = (p) => JSON.stringify(p.stops.map((s) => [s.kind, s.orderId, s.startAt]))
    assert.ok(!r.variants.some((p) => signature(p) === signature(checkedViolation)))
    for (const p of r.variants) {
      const a = labourAdvisory(p, on.input.settings, on.input.vehicles[0].homeBase.timeZone ?? "UTC")
      assert.ok(
        !a.violations.some((v) =>
          ["daily_extended_hours", "calendar_week_hours", "rolling_14_days_observed"].includes(v.reference)
        )
      )
    }
    if (after) assert.ok(after.economics.netCommittedRub <= before.economics.netCommittedRub)
    assert.ok(r.stats.truncations.some((v) => v.includes("оценка вождения")))
    console.log(
      "LABOUR-ENFORCE",
      JSON.stringify({ before: before.economics.netRub, after: after?.economics.netRub ?? null, report })
    )
  } finally {
    if (previous === undefined) delete process.env.ROUTE_LABOUR_ENFORCE
    else process.env.ROUTE_LABOUR_ENFORCE = previous
  }
})
test.after(() => {
  globalThis.Date = RealDate
  FUEL_PRICE_BY_DISTRICT["ЦФО"] = oldFuel
})
