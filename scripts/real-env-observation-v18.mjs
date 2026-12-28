// Direct PostgreSQL probe for disposable Actions databases only. No external ATI.
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { validateOldSchemaTarget } from "./real-env-oldschema.mjs"
const url = process.env.DATABASE_URL ?? "",
  mode = process.env.V18_PROBE_MODE
if (
  !validateOldSchemaTarget(url, { NODE_ENV: process.env.NODE_ENV, VERCEL_ENV: process.env.VERCEL_ENV }) ||
  process.env.DIRECT_URL !== url ||
  process.env.NODE_ENV !== "test" ||
  !["old", "new"].includes(mode)
)
  throw Error("disposable probe rejected")
if (new URL(url).pathname !== (mode === "old" ? "/scratch_old_branch" : "/scratch_new_tables"))
  throw Error("disposable probe rejected")
// Synthetic boards transport only; no network call is permitted by the probe.
globalThis.__v19Board = {
  Id: "v19-off-board",
  BoardId: "board",
  Loading: { CityId: 1, Latitude: 57.626, Longitude: 39.884 },
  Unloading: { CityId: 2, Latitude: 56.3269, Longitude: 44.0059 },
  Distance: 360,
  Cargo: { Weight: 4, Volume: 15 },
  Payment: { SumWithNDS: 75000 },
  Transport: { CarType: 1 },
}
const mocks = {
  "./ati/http": `export const ATI_API_BASE='https://example.invalid';export const atiHeaders=()=>({});export const atiHttpError=()=> 'synthetic';export async function atiFetch(url){return {ok:true,json:async()=>url.includes('canView')?[{id:'board'}]:[globalThis.__v19Board]}}`,
  "./ati/ati-city-resolver": `export const resolveAtiCities=async()=>new Map([[1,{name:'Ярославль',region:''}],[2,{name:'Нижний Новгород',region:''}]])`,
}
registerHooks({
  resolve(spec, context, next) {
    if (mocks[spec] && context.parentURL?.endsWith("/lib/ati-client.ts"))
      return next("data:text/javascript," + encodeURIComponent(mocks[spec]), context)
    return next(spec, context)
  },
})
process.env.ATI_BOARDS_OBSERVATIONS = "1"
process.env.ROUTE_ORG_CACHE_DISCOVERY = "1"
process.env.ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY = "1"
process.env.ROUTE_PRELIMINARY_MODE = "1"
const { PrismaClient } = await import("@prisma/client")
const queries = []
const queryClient = new PrismaClient({ log: [{ emit: "event", level: "query" }] })
queryClient.$on("query", (event) => queries.push(event.query))
globalThis.prisma = queryClient
const { prisma } = await import("../lib/prisma.ts")
const { saveBoardsWithUnavailableFallback, scanAtiLoads } = await import("../lib/ati-client.ts")
const { saveBoardObservations } = await import("../lib/ati/boards-observation.ts")
const { requireDiscoveryScope, discoverCandidates } = await import("../lib/routing/candidate-discovery.ts")
const org = mode === "old" ? "v16probe-org" : "v16-org",
  connection = `v18-${mode}-connection`,
  now = new Date()
const load = {
  id: `v18-${mode}-observation`,
  loading: { location: { city: "Ярославль" }, point: { lat: 57.626, lng: 39.884 } },
  unloading: { location: { city: "Нижний Новгород" }, point: { lat: 56.3269, lng: 44.0059 } },
  rate: { price: 75000 },
  load: { weight: 4, volume: 15 },
  route: { distance: 360 },
}
const warnings = [],
  oldWarn = console.warn
try {
  await prisma.atiConnection.create({
    data: {
      id: connection,
      organizationId: org,
      tokenEncrypted: "synthetic-unused",
      status: "active",
      firmId: "fixture-firm",
      contactId: "fixture-contact",
    },
  })
  if (mode === "new")
    await prisma.atiBoardsAccessScope.create({
      data: {
        id: "v18-scope",
        organizationId: org,
        connectionGeneration: connection,
        firmId: "fixture-firm",
        contactId: "fixture-contact",
        status: "APPROVED",
        validUntil: new Date(now.getTime() + 86400000),
      },
    })
  console.warn = (...parts) => warnings.push(parts.join(" "))
  const first = await saveBoardsWithUnavailableFallback({
    organizationId: org,
    connectionGeneration: connection,
    startedAt: now,
    loads: [load],
  })
  console.warn = oldWarn
  const cache = await prisma.atiCache.findUnique({
    where: { organizationId_atiLoadId: { organizationId: org, atiLoadId: load.id } },
    select: { id: true, contactPhone: true, status: true },
  })
  assert.ok(cache)
  assert.equal(cache.contactPhone, null)
  assert.equal(cache.status, "new")
  // Compare the actual current scanner with the flag absent versus explicitly 0,
  // on the same seeded cache row. This is not a baseline-version comparison.
  await prisma.atiCache.create({
    data: {
      id: "v19-off-cache",
      organizationId: org,
      atiLoadId: "v19-off-board",
      routeFrom: "Ярославль",
      routeTo: "Нижний Новгород",
      status: "new",
      scannedAt: now,
      expiresAt: new Date(now.getTime() + 86400000),
    },
  })
  const scanOptions = {
    token: "synthetic-unused",
    organizationId: org,
    connectionGeneration: connection,
    source: "boards",
    cityIds: [],
    filters: {},
  }
  delete process.env.ATI_BOARDS_OBSERVATIONS
  const offStart = queries.length,
    offAbsent = await scanAtiLoads(scanOptions)
  process.env.ATI_BOARDS_OBSERVATIONS = "0"
  const offZero = await scanAtiLoads(scanOptions)
  const scannerOffQueries = queries
    .slice(offStart)
    .filter((q) => /ExternalLoadObservation|AtiBoardsAccessScope/i.test(q)).length
  const scannerOffSame = JSON.stringify(offAbsent) === JSON.stringify(offZero)
  assert.equal(offAbsent.success, true)
  assert.equal(offZero.success, true)
  assert.equal(offAbsent.found, 1)
  assert.equal(offZero.found, 1)
  assert.equal(scannerOffQueries, 0)
  assert.equal(scannerOffSame, true)
  process.env.ATI_BOARDS_OBSERVATIONS = "1"

  if (mode === "old") {
    const noTable = await prisma.$queryRaw`SELECT to_regclass('"ExternalLoadObservation"')::text AS name`
    const generic =
      warnings.length === 1 &&
      warnings[0].includes("сбор продолжен без наблюдений") &&
      !warnings[0].includes("synthetic-unused")
    console.log(
      JSON.stringify({
        mode,
        cacheSaved: !!cache,
        returned: first.rows.length,
        observationTableAbsent: noTable[0]?.name === null,
        genericWarning: generic,
        scannerOffQueries,
        scannerOffSame,
      })
    )
  } else {
    const before = await prisma.externalLoadObservation.count({ where: { organizationId: org, externalId: load.id } })
    await saveBoardsWithUnavailableFallback({
      organizationId: org,
      connectionGeneration: connection,
      startedAt: now,
      loads: [load],
    })
    const after = await prisma.externalLoadObservation.count({ where: { organizationId: org, externalId: load.id } })
    await Promise.all(
      Array.from({ length: 10 }, () =>
        saveBoardsWithUnavailableFallback({
          organizationId: org,
          connectionGeneration: connection,
          startedAt: now,
          loads: [load],
        })
      )
    )
    const afterConcurrent = await prisma.externalLoadObservation.count({
      where: { organizationId: org, externalId: load.id },
    })
    assert.equal(afterConcurrent, 1, "same observation must stay unique under concurrency")
    const distinct = Array.from({ length: 10 }, (_, i) => ({ ...load, id: `v19-distinct-${i}` }))
    await Promise.all(
      distinct.map((item) =>
        saveBoardsWithUnavailableFallback({
          organizationId: org,
          connectionGeneration: connection,
          startedAt: now,
          loads: [item],
        })
      )
    )
    const distinctCount = await prisma.externalLoadObservation.count({
      where: { organizationId: org, externalId: { in: distinct.map((item) => item.id) } },
    })
    assert.equal(distinctCount, 10, "distinct observations must all be saved")
    process.env.ATI_BOARDS_OBSERVATIONS = "0"
    const queryStart = queries.length
    await assert.rejects(
      () =>
        saveBoardObservations({ organizationId: org, connectionGeneration: connection, startedAt: now, loads: [load] }),
      /boards_observations_disabled/
    )
    const offQueries = queries
      .slice(queryStart)
      .filter((q) => /ExternalLoadObservation|AtiBoardsAccessScope/i.test(q)).length
    assert.equal(offQueries, 0, "disabled direct observation must issue no protected-table queries")
    process.env.ATI_BOARDS_OBSERVATIONS = "1"
    const scope = await requireDiscoveryScope(org, new Date())
    const result = await discoverCandidates(scope, [load.id], [], new Date(), 150, new Date(now.getTime() + 86400000))
    console.log(
      JSON.stringify({
        mode,
        cacheSaved: !!cache,
        returned: first.rows.length,
        observationsBeforeRepeat: before,
        observationsAfterRepeat: after,
        idempotent: before === after,
        concurrentSame: afterConcurrent,
        concurrentDistinct: distinctCount,
        offDirectQueries: offQueries,
        scannerOffQueries,
        scannerOffSame,
        discoveryVisible: result.observations.some((x) => x.externalId === load.id),
        warnings: warnings.length,
      })
    )
  }
} catch (error) {
  console.warn = oldWarn
  console.error("observation probe failed", error?.name ?? "Error", error?.code ?? "")
  process.exitCode = 1
} finally {
  console.warn = oldWarn
  await prisma.$disconnect()
}
