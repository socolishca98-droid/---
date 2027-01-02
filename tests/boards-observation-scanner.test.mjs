import "./helpers/ts-resolver.mjs"
// Real scanner, boards adapter and observation saver; synthetic transport and
// transactional Prisma double. Not a real ATI contract, SQL or concurrency test.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const state = {
  generation: "gen-a",
  active: true,
  scope: true,
  org: "org-a",
  cache: [],
  observations: [],
  boards: [],
  exchange: [],
  queries: [],
  audit: [],
  exchangeCalls: 0,
  exchangeBlocked: false,
  defer: null,
}
globalThis.__obs = state
const db = {
  auditLog: {
    findFirst: async ({ where }) =>
      state.audit.find(
        (row) =>
          row.organizationId === where.organizationId &&
          row.action === where.action &&
          row.createdAt >= where.createdAt.gte
      ) ?? null,
    create: async ({ data }) => {
      const row = { ...data, id: `audit-${state.audit.length}`, createdAt: new Date() }
      state.audit.push(row)
      return row
    },
  },
  $queryRaw: async () => [{ locked: "" }],
  atiConnection: {
    updateMany: async ({ where }) => ({
      count: Number(state.active && state.generation === where.id && state.org === where.organizationId),
    }),
    findFirst: async () => ({ firmId: state.firm ?? "firm-a", contactId: state.contact ?? "contact-a" }),
  },
  atiBoardsAccessScope: {
    findFirst: async ({ where }) =>
      state.scope && where.organizationId === state.org && where.connectionGeneration === state.generation
        ? { id: "scope-a", firmId: "firm-a", contactId: "contact-a" }
        : null,
    updateMany: async ({ where }) => ({
      count: Number(state.scope && where.connectionGeneration === state.generation),
    }),
  },
  atiCache: {
    findMany: async ({ where }) =>
      state.cache.filter((r) => r.organizationId === where.organizationId && where.atiLoadId.in.includes(r.atiLoadId)),
    createMany: async ({ data }) => {
      for (const row of data) state.cache.push({ ...row, id: "cache-" + row.atiLoadId })
      return { count: data.length }
    },
  },
  externalLoadObservation: {
    findMany: async ({ where }) =>
      state.observations.filter(
        (r) =>
          r.organizationId === where.organizationId &&
          r.connectionGeneration === where.connectionGeneration &&
          r.accessScope === where.accessScope &&
          r.source === where.source &&
          r.observedAt.getTime() === where.observedAt.getTime() &&
          where.externalId.in.includes(r.externalId)
      ),
    createMany: async ({ data }) => {
      state.observations.push(...data)
      return { count: data.length }
    },
  },
}
db.$transaction = async (fn) => fn(db)
globalThis.__obsDb = db
const mocks = {
  "@/lib/prisma": `export const prisma=globalThis.__obsDb`,
  "./ati/http": `export const ATI_API_BASE='https://example.invalid';export const atiHeaders=()=>({});export const atiHttpError=()=> 'stub';export async function atiFetch(url){const s=globalThis.__obs;s.queries.push(url.includes('canView')?'boards':'loads');if(url.includes('canView'))return {ok:true,json:async()=>[{id:'board'}]};if(s.defer)await s.defer;return {ok:true,json:async()=>s.boards}}`,
  "./ati/ati-city-resolver": `export const resolveAtiCities=async()=>new Map([[1,{name:'Москва',region:''}],[2,{name:'Рязань',region:''}],[3,{name:'Нижний Новгород',region:''}]])`,
  "./geo/geocode": `export const geocodeAddresses=async()=>new Map()`,
  "./ati/exchange-client": `export async function searchExchange(){const s=globalThis.__obs;s.exchangeCalls++;if(s.exchangeDeferred)await s.exchangeDeferred;if(s.exchangeBlocked)return {loads:[],pages:0,requests:1,blocked:'rate',httpStatus:429,warnings:['Поиск сайта ATI ограничил запросы (429)'],pageLimitReached:false};return {loads:s.exchange,pages:1,warnings:[],pageLimitReached:false}}`,
  "./ati/base-region": `export const regionFromText=()=>null`,
}
registerHooks({
  resolve(spec, ctx, next) {
    if (mocks[spec] && (spec === "@/lib/prisma" || ctx.parentURL?.endsWith("/lib/ati-client.ts")))
      return next("data:text/javascript," + encodeURIComponent(mocks[spec]), ctx)
    if (spec.startsWith("@/")) spec = pathToFileURL(path.join(process.cwd(), spec.slice(2))).href
    return next(spec, ctx)
  },
})
globalThis.fetch = async () => {
  throw Error("network forbidden")
}
const { scanAtiLoads } = await import("../lib/ati-client.ts")
const { boardSnapshot, saveBoardObservations } = await import("../lib/ati/boards-observation.ts")
const item = (id, extra = {}) => ({
  Id: id,
  BoardId: "board-1",
  Loading: { CityId: 1, Latitude: 55.75, Longitude: 37.6 },
  Unloading: { CityId: 2, Latitude: 54.6, Longitude: 39.7 },
  Distance: 200,
  Cargo: { Weight: 8, Volume: 20 },
  Payment: { SumWithNDS: 100000 },
  Transport: { CarType: 1 },
  ...extra,
})
const scan = (generation = "gen-a", source = "boards") =>
  scanAtiLoads({
    token: "synthetic",
    organizationId: "org-a",
    connectionGeneration: generation,
    source,
    cityIds: source === "boards" ? [] : [151],
    filters: {},
  })
test("actual byboards mapping saves isolated scoped snapshot, never legacy phone or raw response", async () => {
  process.env.ATI_BOARDS_OBSERVATIONS = "1"
  state.boards = [item("A")]
  state.cache = []
  state.observations = []
  const res = await scan()
  assert.equal(res.success, true)
  assert.equal(res.count, 1)
  assert.equal(state.observations.length, 1)
  const o = state.observations[0]
  assert.equal(o.source, "ATI_BOARDS")
  assert.equal(o.connectionGeneration, "gen-a")
  assert.equal(o.accessScope, "scope-a")
  assert.equal(o.boardId, "board-1")
  assert.equal(o.externalId, "A")
  assert.equal(o.price, 100000)
  assert.equal(o.contactPhone, undefined)
  assert.equal(o.rawJson, undefined)
  assert.equal(o.routeFrom, "Москва")
})
test("reobservation does not carry stale fields and does not revive a refusal", async () => {
  state.cache = [
    { id: "historic", atiLoadId: "A", organizationId: "org-a", status: "new", contactPhone: "old", price: 4444 },
  ]
  state.observations = []
  state.boards = [item("A", { Distance: null, Cargo: {}, Payment: {} })]
  assert.equal((await scan()).success, true)
  const o = state.observations[0]
  assert.equal(o.distance, null)
  assert.equal(o.weight, null)
  assert.equal(o.price, null)
  assert.equal(state.cache[0].price, 4444)
  assert.equal(o.contactPhone, undefined)
  state.cache[0].status = "rejected"
  state.observations = []
  await scan()
  assert.equal(state.observations.length, 0)
  assert.equal(state.cache[0].status, "rejected")
})
test("missing scope, wrong organization or late old generation fails before any cache writes", async () => {
  state.cache = []
  state.observations = []
  state.boards = [item("B")]
  state.scope = false
  assert.equal((await scan()).success, false)
  assert.equal(state.cache.length, 0)
  state.scope = true
  state.firm = "changed-firm"
  assert.equal((await scan()).success, false)
  assert.equal(state.cache.length, 0)
  delete state.firm
  state.active = false
  assert.equal((await scan()).success, false)
  assert.equal(state.cache.length, 0)
  state.active = true
  let release
  state.defer = new Promise((r) => {
    release = r
  })
  const pending = scan()
  await new Promise((r) => setImmediate(r))
  state.generation = "gen-b"
  release()
  const res = await pending
  assert.equal(res.success, false)
  assert.equal(state.cache.length, 0)
  assert.equal(state.observations.length, 0)
  state.defer = null
  state.generation = "gen-a"
  await assert.rejects(
    () =>
      saveBoardObservations({
        organizationId: "other",
        connectionGeneration: "gen-a",
        startedAt: new Date(),
        loads: [{ id: "x", loading: { location: { city: "X" } }, unloading: { location: { city: "Y" } } }],
      }),
    /boards_connection_changed/
  )
})
test("same external id from the unverified source cannot donate its fields to boards snapshot", async () => {
  state.cache = []
  state.observations = []
  state.boards = [item("A")]
  state.exchange = [
    {
      id: "A",
      source: "exchange",
      loading: { location: { city: "Москва" } },
      unloading: { location: { city: "Тула" } },
      rate: { price: 999999 },
      load: { weight: 30 },
      route: { distance: 900 },
    },
  ]
  const result = await scan("gen-a", "both")
  assert.equal(result.success, true)
  assert.equal(state.observations.length, 1)
  assert.equal(state.observations[0].price, 100000)
  assert.equal(state.observations[0].routeTo, "Рязань")
  assert.equal(state.observations[0].source, "ATI_BOARDS")
  state.exchange = []
})
test("late unverified-source response is also blocked before legacy cache write", async () => {
  state.cache = []
  state.observations = []
  state.exchange = [
    {
      id: "late",
      source: "exchange",
      loading: { location: { city: "Москва" } },
      unloading: { location: { city: "Рязань" } },
      rate: { price: 123 },
      load: { weight: 3 },
      route: { distance: 100 },
    },
  ]
  let release
  state.exchangeDeferred = new Promise((r) => {
    release = r
  })
  const pending = scan("gen-a", "exchange")
  await new Promise((r) => setImmediate(r))
  state.generation = "gen-b"
  release()
  const result = await pending
  assert.equal(result.success, false)
  assert.equal(state.cache.length, 0)
  assert.equal(state.observations.length, 0)
  state.exchange = []
  state.exchangeDeferred = null
  state.generation = "gen-a"
})
test("synthetic 1000-item boards response persists B at position 750 without optimizer", async () => {
  state.cache = []
  state.observations = []
  state.queries = []
  state.boards = Array.from({ length: 1000 }, (_, i) =>
    item(
      i === 749 ? "B" : `filler-${i}`,
      i === 749
        ? {
            Loading: { CityId: 2, Latitude: 54.6269, Longitude: 39.6916 },
            Unloading: { CityId: 3, Latitude: 56.2965, Longitude: 43.9361 },
            Distance: 400,
          }
        : {}
    )
  )
  const result = await scan()
  assert.equal(result.success, true)
  assert.equal(state.observations.length, 1000)
  assert.equal(state.observations[749].externalId, "B")
  assert.equal(state.observations[749].routeFrom, "Рязань")
  assert.equal(state.observations[749].routeTo, "Нижний Новгород")
  assert.deepEqual(state.queries, ["boards", "loads"])
  console.log(
    "SYNTHETIC-PERSISTENCE",
    JSON.stringify({ records: state.observations.length, position: 750, optimizer: "NOT TESTED" })
  )
})
test("snapshot refuses malformed inputs and never infers the board identity", () => {
  assert.equal(boardSnapshot({ id: "x" }, new Date()), null)
  const mapped = {
    id: "x",
    loading: { location: { city: "X" } },
    unloading: { location: { city: "Y" } },
    load: {},
    rate: {},
  }
  const s = boardSnapshot(mapped, new Date())
  assert.equal(s.boardId, null)
  assert.equal(s.price, null)
  assert.equal(s.distance, null)
})
test("missing new tables fall back to generation-locked legacy cache without observations", async () => {
  process.env.ATI_BOARDS_OBSERVATIONS = "1"
  state.boards = [item("fallback")]
  state.cache = []
  state.observations = []
  state.generation = "gen-a"
  state.active = true
  const old = db.atiBoardsAccessScope.findFirst
  db.atiBoardsAccessScope.findFirst = async () => {
    throw Object.assign(new Error("sensitive diagnostic"), {
      code: "P2021",
      meta: { table: "public.AtiBoardsAccessScope" },
    })
  }
  try {
    const result = await scan()
    assert.equal(result.success, true)
    assert.equal(state.cache.length, 1)
    assert.equal(state.observations.length, 0)
    assert.equal(state.cache[0].contactPhone, null)
    state.cache = []
    const manual = await scanAtiLoads({
      token: "synthetic",
      organizationId: "org-a",
      connectionGeneration: "gen-a",
      source: "boards",
      manualMode: true,
      filters: {},
    })
    assert.equal(manual.success, true)
    assert.equal(state.cache.length, 1)
    assert.equal(state.observations.length, 0)
    assert.equal(manual.loads[0].contactPhone, null)
  } finally {
    db.atiBoardsAccessScope.findFirst = old
  }
})
test("only specifically missing new observation tables qualify for fallback", async () => {
  const { isMissingBoardObservationStorage: f } = await import("../lib/ati-client.ts")
  assert.equal(f({ code: "P2021", meta: { table: "public.ExternalLoadObservation" } }), true)
  assert.equal(
    f({ code: "P2010", meta: { code: "42P01", message: 'relation "AtiBoardsAccessScope" does not exist' } }),
    true
  )
  assert.equal(f({ code: "42P01", message: 'relation "ExternalLoadObservation" does not exist' }), true)
  assert.equal(f(new Error('relation "ExternalLoadObservation" does not exist')), true)
  assert.equal(f({ code: "P2021", meta: { table: "public.AtiCache" } }), false)
  assert.equal(
    f({ code: "P2010", meta: { code: "42501", message: "permission denied for AtiBoardsAccessScope" } }),
    false
  )
  assert.equal(f(new Error("boards_scope_unverified")), false)
})

test("retry at the same observation time is idempotent; changed payload fails closed", async () => {
  process.env.ATI_BOARDS_OBSERVATIONS = "1"
  state.cache = []
  state.observations = []
  state.active = true
  state.scope = true
  state.generation = "gen-a"
  const at = new Date("2026-12-01T00:00:00Z"),
    row = {
      id: "retry",
      loading: { location: { city: "Москва" } },
      unloading: { location: { city: "Рязань" } },
      load: { weight: 4 },
      rate: { price: 50000 },
    }
  const input = { organizationId: "org-a", connectionGeneration: "gen-a", startedAt: at, loads: [row] }
  await saveBoardObservations(input)
  await saveBoardObservations(input)
  assert.equal(state.observations.length, 1)
  await assert.rejects(
    () => saveBoardObservations({ ...input, loads: [{ ...row, rate: { price: 60000 } }] }),
    /boards_observation_conflict/
  )
  assert.equal(state.observations.length, 1)
})

test("blocked webapi stops remaining regions and persists a tenant-scoped cooldown", async (t) => {
  const previous = process.env.ATI_WEBAPI_ENABLED
  process.env.ATI_WEBAPI_ENABLED = "1"
  t.after(() => {
    if (previous === undefined) delete process.env.ATI_WEBAPI_ENABLED
    else process.env.ATI_WEBAPI_ENABLED = previous
  })
  state.audit = []
  state.exchangeCalls = 0
  state.exchangeBlocked = true
  state.boards = []
  const params = {
    token: "synthetic",
    organizationId: "org-a",
    connectionGeneration: "gen-a",
    source: "both",
    cityIds: [151, 78, 88],
    filters: {},
  }
  const first = await scanAtiLoads(params)
  assert.equal(first.partial, true)
  assert.equal(first.sourceStats.exchange.errorCode, "http_429")
  assert.equal(state.exchangeCalls, 1)
  assert.ok(state.audit.some((row) => row.action === "ati_webapi_blocked" && row.organizationId === "org-a"))
  state.exchangeBlocked = false
  const second = await scanAtiLoads(params)
  assert.equal(second.partial, true)
  assert.equal(state.exchangeCalls, 1)
  state.audit
    .filter((row) => row.action === "ati_webapi_blocked")
    .forEach((row) => {
      row.createdAt = new Date(Date.now() - 16 * 60_000)
    })
  await scanAtiLoads(params)
  assert.equal(state.exchangeCalls, 4)
})

test("v33 source-level scan counters reconcile observed board rows before cache", async () => {
  process.env.ATI_BOARDS_OBSERVATIONS = "0"
  state.cache = []
  state.audit = []
  state.boards = [item("first"), item("first"), item(""), item("light", { Cargo: { Weight: 2 } })]
  const before = state.exchangeCalls
  const result = await scanAtiLoads({
    token: "synthetic",
    organizationId: "org-a",
    connectionGeneration: "gen-a",
    source: "boards",
    cityIds: [],
    filters: { minWeight: 5000 },
  })
  assert.equal(result.success, true)
  assert.equal(state.exchangeCalls, before)
  const b = result.sourceStats.boards
  assert.equal(b.received, 4)
  assert.equal(b.received, b.outsideRegion + b.missingIdentity + b.repeatedIdentity + b.filtered + b.selected)
  assert.deepEqual(
    [b.outsideRegion, b.missingIdentity, b.repeatedIdentity, b.filtered, b.selected, b.written],
    [0, 1, 1, 1, 1, 1]
  )
  assert.equal(result.sourceStats.exchange.received, null)
})

test("explicit boards never reaches webapi even with a configured region", async () => {
  process.env.ATI_BOARDS_OBSERVATIONS = "0"
  state.boards = []
  state.audit = []
  const before = state.exchangeCalls
  const result = await scanAtiLoads({
    token: "synthetic",
    organizationId: "org-a",
    source: "boards",
    cityIds: [151],
    filters: {},
  })
  assert.equal(result.success, true)
  assert.equal(state.exchangeCalls, before)
  assert.equal(result.sourceStats.exchange.calls, 0)
})
