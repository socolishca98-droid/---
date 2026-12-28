import "./helpers/ts-resolver.mjs"
// Real scanner + project memory-Prisma double, synthetic responses only.
// No ATI / OSRM / real database. Never treat this as provider documentation.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const root = process.cwd(),
  memory = pathToFileURL(path.join(root, "__tests__/__mocks__/prisma-memory.ts")).href
const mocks = {
  "./ati/http": `export const ATI_API_BASE='https://example.invalid';export const atiHeaders=()=>({});export const atiHttpError=()=> 'stub error';export async function atiFetch(url,init,org){globalThis.__coverage.requests.push({kind:url.includes('canView')?'boards':'loads',org});const data=url.includes('canView')?[{id:'board'}]:(globalThis.__coverage.rows[org]??[]);return {ok:true,json:async()=>data}}`,
  "./ati/ati-city-resolver": `export const resolveAtiCities=async()=>new Map([[1,{name:'Альфа',region:''}],[2,{name:'Бета',region:''}],[3,{name:'Гамма',region:''}]])`,
  "./geo/geocode": `export const geocodeAddresses=async()=>new Map()`,
  "./ati/exchange-client": `export async function searchExchange(){throw Error('internal interface forbidden in this test')}`,
  "./ati/base-region": `export const regionFromText=()=>null`,
}
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "@/lib/prisma") return next(memory, ctx)
    if (ctx.parentURL?.endsWith("/lib/ati-client.ts") && mocks[spec])
      return next("data:text/javascript," + encodeURIComponent(mocks[spec]), ctx)
    if (spec.startsWith("@/")) spec = pathToFileURL(path.join(root, spec.slice(2))).href
    return next(spec, ctx)
  },
})
globalThis.fetch = async () => {
  throw Error("network forbidden")
}
globalThis.__coverage = { rows: {}, requests: [] }
const { memoryDb } = await import(memory)
const { scanAtiLoads, getAtiCache } = await import("../lib/ati-client.ts")
const { planCoverageTasks } = await import("../lib/ati/coverage-planner.ts")
const { preliminaryPool } = await import("../lib/routing/preliminary-pool.ts")
const { requestServerPlan } = await import("../lib/routing/client.ts")
const item = (id, distance = 100, extra = {}) => ({
  Id: id,
  Loading: { CityId: 1 },
  Unloading: { CityId: 2 },
  Distance: distance,
  Cargo: { Weight: 4 },
  Payment: { SumWithNDS: 12000 },
  ...extra,
})
const scan = async (org = "A", extra = {}) =>
  scanAtiLoads({ token: "synthetic", organizationId: org, source: "boards", ...extra })
const rows = (org) => memoryDb.rows("atiCache").filter((r) => r.organizationId === org)

test("D: implicit minimum retains unknown distance; explicit criteria remain fail-closed", async () => {
  memoryDb.reset()
  globalThis.__coverage.requests = []
  globalThis.__coverage.rows = {
    A: [
      item("unknown", undefined, { Distance: null, Cargo: {}, Payment: {} }),
      item("short", 20),
      item("known", 100),
      item("", 100),
    ],
  }
  const res = await scan()
  assert.equal(res.success, true)
  assert.equal(res.found, 2)
  assert.equal(res.funnel.missingIdentity, 1)
  assert.equal(res.funnel.filtered, 1)
  assert.equal(rows("A").find((r) => r.atiLoadId === "unknown").distance, null)
  assert.equal(rows("A").find((r) => r.atiLoadId === "unknown").weight, null)
  memoryDb.reset()
  const explicit = await scan("A", { filters: { minDistance: 50 } })
  assert.equal(explicit.found, 1)
  assert.equal(rows("A")[0].atiLoadId, "known")
  assert.equal(globalThis.__coverage.requests.length, 4)
})

test("E/F: refresh preserves distance if missing, clears on changed route; statuses and organizations stay separate", async () => {
  const pointFields = {
    Loading: { CityId: 1, Latitude: 55, Longitude: 40 },
    Unloading: { CityId: 2, Latitude: 56, Longitude: 41 },
  }
  memoryDb.reset()
  globalThis.__coverage.rows = {
    A: [item("shared", 400, pointFields), item("rejected", 300), item("vanished", 200)],
    B: [item("shared", 900)],
  }
  await scan("A")
  await scan("B")
  const rejected = rows("A").find((r) => r.atiLoadId === "rejected")
  await (
    await import(memory)
  ).prisma.atiCache.updateMany({ where: { id: rejected.id, organizationId: "A" }, data: { status: "rejected" } })
  globalThis.__coverage.rows.A = [
    item("shared", null, { ...pointFields, Cargo: {} }),
    item("rejected", 100),
    item("new", 200),
  ]
  const second = await scan("A", { filters: {} })
  assert.equal(rows("A").find((r) => r.atiLoadId === "shared").distance, 400)
  assert.equal(rows("A").find((r) => r.atiLoadId === "shared").weight, null)
  assert.equal(rows("A").find((r) => r.atiLoadId === "rejected").status, "rejected")
  assert.ok(rows("A").find((r) => r.atiLoadId === "vanished"))
  assert.equal(rows("B")[0].distance, 900)
  assert.equal(second.count, 1)
  globalThis.__coverage.rows.A = [
    item("shared", null, { ...pointFields, Loading: { CityId: 1, Latitude: 55.1, Longitude: 40 } }),
  ]
  await scan("A", { filters: {} })
  assert.equal(rows("A").find((r) => r.atiLoadId === "shared").distance, null)
  globalThis.__coverage.rows.A = [item("shared", 400, pointFields)]
  await scan("A", { filters: {} })
  globalThis.__coverage.rows.A = [item("shared", null, { Unloading: { CityId: 3 } })]
  await scan("A", { filters: {} })
  assert.equal(rows("A").find((r) => r.atiLoadId === "shared").distance, null)
})

test("B/C/F: disabled planner fairly rotates ten tasks and deduplicates exact same scope only", () => {
  const tasks = Array.from({ length: 10 }, (_, i) => ({
    organizationId: "A",
    accessScope: "gen-A",
    source: "permitted",
    region: `R${i + 1}`,
    filterKey: "same",
    profileId: "P1",
  }))
  const regions = [],
    before = tasks.slice(0, 3).map((x) => x.region)
  let cursor = 0
  for (let i = 0; i < 4; i++) {
    const result = planCoverageTasks({ organizationId: "A", tasks, budget: 3, cursor })
    regions.push(...result.tasks.map((t) => t.region))
    cursor = result.nextCursor
  }
  assert.equal(new Set(regions).size, 10)
  assert.equal(new Set(before).size, 3)
  assert.equal(regions.length, 12)
  const candidates = [
    tasks[0],
    { ...tasks[0], profileId: "P2" },
    { ...tasks[0], accessScope: "gen-B" },
    { ...tasks[0], organizationId: "B" },
  ]
  const planned = planCoverageTasks({ organizationId: "A", tasks: candidates, budget: 3, cursor: 0 })
  assert.equal(planned.tasks.length, 2)
  assert.equal(planned.duplicates, 1)
  assert.equal(planned.foreignRejected, 1)
  assert.deepEqual(planned.tasks[0].profileIds, ["P1", "P2"])
})

test("A/G: synthetic one-page contract exposes baseline and full-market funnel, no pagination invented", async () => {
  memoryDb.reset()
  globalThis.__coverage.requests = []
  const market = Array.from({ length: 1000 }, (_, i) =>
    item(`id-${i}`, i % 4 === 0 ? null : i % 4 === 1 ? 20 : 100, {
      Unloading: { CityId: i % 2 === 0 ? 2 : 3 },
      Payment: i % 5 === 0 ? {} : { SumWithNDS: 12000 + i },
    })
  )
  globalThis.__coverage.rows = { A: [...market, ...market.slice(0, 100), item("", 100)] }
  // The old implicit test behaved like an explicit minimum on this fixture.
  const baseline = await scan("A", { filters: { minDistance: 50 } })
  const oldIds = new Set(rows("A").map((row) => row.atiLoadId))
  assert.equal(baseline.found, 500)
  const baselineCache = await getAtiCache({ organizationId: "A", status: "new", limit: 300 })
  assert.equal(baselineCache.items.length, 300)
  const toUi = (cache) =>
    cache.items.map((r) => ({
      id: r.id,
      loadId: r.atiLoadId,
      organizationId: "A",
      availabilityOrigin: "external",
      status: r.status,
      fromCity: r.routeFrom,
      toCity: r.routeTo,
      weightKg: r.weight,
      priceRub: r.price,
      priceStatus: r.priceStatus,
      distanceKm: r.distance,
      scannedAt: r.scannedAt,
      expiresAt: r.expiresAt,
      loadingDate: r.loadingDate,
      fromPoint: r.fromPoint,
      toPoint: r.toPoint,
    }))
  const select = async (ui) => {
    let body
    await requestServerPlan(
      {
        preliminaryMode: true,
        preliminarySession: {},
        preliminaryOrganizationId: "A",
        preliminaryUserId: "u",
        startCity: "Альфа",
        startPoint: { lat: 55, lng: 40 },
        loads: ui,
        vehicles: [],
        keepIds: [],
        excludeIds: [],
      },
      async (_url, init) => {
        body = JSON.parse(init.body)
        return { ok: false, status: 422, json: async () => ({ error: "synthetic stop" }) }
      }
    )
    return body.selectedIds
  }
  const beforeUi = toUi(baselineCache),
    beforePool = preliminaryPool(beforeUi, new Date()),
    beforeSelected = await select(beforeUi)
  assert.equal(beforePool.length, 300)
  assert.equal(beforeSelected.length, 200)
  memoryDb.reset()
  globalThis.__coverage.requests = []
  const result = await scan()
  assert.equal(result.funnel.boardsReceived, 1101)
  assert.equal(result.funnel.missingIdentity, 1)
  assert.equal(result.found, 750)
  assert.equal(result.count, 750)
  assert.equal(result.funnel.repeatedIdentity, 75)
  assert.equal(result.funnel.filtered, 275)
  const expectedBefore = market.filter((row) => Number(row.Distance) >= 50).length
  assert.equal(expectedBefore, 500)
  const cache = await getAtiCache({ organizationId: "A", status: "new", limit: 300 })
  assert.equal(cache.items.length, 300)
  assert.equal(rows("A").length, 750)
  const ui = toUi(cache)
  const pool = preliminaryPool(ui, new Date())
  assert.equal(pool.length, 300)
  const selected = await select(ui)
  assert.equal(selected.length, 200)
  assert.equal(new Set(selected).size, 200)
  const currentIds = new Set(rows("A").map((row) => row.atiLoadId))
  const overlap = [...oldIds].filter((id) => currentIds.has(id)).length
  const visibleIntersection = ui.filter((x) => beforeUi.some((b) => b.loadId === x.loadId)).length
  const selectedIntersection = selected.filter((id) => beforeSelected.includes(id)).length
  assert.equal(overlap, 500)
  console.log(
    "SYNTHETIC-FUNNEL",
    JSON.stringify({
      received: result.funnel.boardsReceived,
      missingIdentity: result.funnel.missingIdentity,
      repeatsAccepted: result.funnel.repeatedIdentity,
      filtered: result.funnel.filtered,
      before: oldIds.size,
      after: currentIds.size,
      intersection: overlap,
      newUnknown: currentIds.size - overlap,
      beforeVisible: baselineCache.items.length,
      cacheVisible: cache.items.length,
      visibleIntersection,
      beforePreliminary: beforePool.length,
      preliminary: pool.length,
      beforeSent: beforeSelected.length,
      sentToServer: selected.length,
      selectedIntersection,
      mainAlgorithm: "not tested",
      commercial: "not tested",
    })
  )
  assert.equal(globalThis.__coverage.requests.filter((x) => x.kind === "loads").length, 1)
  // Simulated different provider contract: 2000 records available, server returns
  // only first 50 to a request without pagination; scanner cannot infer a next page.
  memoryDb.reset()
  globalThis.__coverage.requests = []
  const paginated = Array.from({ length: 2000 }, (_, i) => item(`p-${i}`, 100))
  globalThis.__coverage.rows = { A: paginated.slice(0, 50) }
  const limited = await scan()
  assert.equal(limited.found, 50)
  assert.equal(limited.completeness.boards, "unknown")
  assert.equal(globalThis.__coverage.requests.filter((x) => x.kind === "loads").length, 1)
})
