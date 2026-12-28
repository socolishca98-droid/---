import "./helpers/ts-resolver.mjs"
// Actual client -> plan handler/parser -> planForOrganisation/loadPool -> real
// adapters/planner/validator/serializer -> client. Prisma, auth and geo are
// controlled doubles; this is not React, SQL, network HTTP or live ATI.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const { mergePreliminaryInputs } = await import("../lib/routing/preliminary-pool.ts")
const { requestServerPlan } = await import("../lib/routing/client.ts")
const { cityKey } = await import("../lib/routing/geo/address.ts")
const { m, r, n, spec, vehicle, fleet, nowIso } = await import("./support/economics-abc-fixture.mjs")
const { orderFromAtiRow, vehicleFromRow, settingsFromOrg, regionsFromRows, costFromSettings } =
  await import("../lib/routing/adapter.ts")
const { computeEconomics } = await import("../lib/routing/economics.ts")
const { planVehicle, materialize, DistanceEngine } = await import("../lib/routing/index.ts")
const { FUEL_PRICE_BY_DISTRICT } = await import("../lib/fleet/fuel-price.ts")
const RealDate = Date,
  fixed = RealDate.parse(nowIso)
globalThis.Date = class extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [fixed]))
  }
  static now() {
    return fixed
  }
}
process.env.OSRM_PUBLIC = "off"
delete process.env.OSRM_URL
delete process.env.OSRM_FALLBACK_URLS
process.env.ROUTE_PRELIMINARY_MODE = "1"
globalThis.fetch = async () => {
  throw Error("external network forbidden")
}
globalThis.__chainPlaces = { Москва: m, Рязань: r, "Нижний Новгород": n }
globalThis.__chainKey = cityKey
const db = spec.map(([id, from, to, distance, loadingDate]) => ({
  id: "cache-" + id,
  atiLoadId: id,
  organizationId: "synthetic",
  status: "new",
  routeFrom: from.city,
  routeTo: to.city,
  distance,
  weight: 8000,
  volume: 20,
  truckType: "Тент",
  price: 100000,
  priceRaw: null,
  priceStatus: "CONFIRMED",
  priceType: null,
  firmId: null,
  firmName: null,
  contactPhone: null,
  rawJson: null,
  loadingDate: loadingDate ? new Date(loadingDate) : null,
  unloadingDate: null,
  scannedAt: new Date("2026-10-22T12:54:00Z"),
  expiresAt: new Date(id === "C" ? "2026-10-30T13:55:00Z" : "2026-10-23T12:55:00Z"),
}))
const ui = db.map((row) => ({
  id: row.id,
  loadId: row.atiLoadId,
  organizationId: row.organizationId,
  availabilityOrigin: "external",
  fromCity: row.routeFrom,
  toCity: row.routeTo,
  fromPoint: globalThis.__chainPlaces[row.routeFrom].point,
  toPoint: globalThis.__chainPlaces[row.routeTo].point,
  weightKg: row.weight,
  volumeM3: row.volume,
  cargoType: "synthetic",
  truckType: row.truckType,
  priceRub: row.price,
  priceStatus: row.priceStatus,
  priceWithNds: null,
  distanceKm: row.distance,
  firmName: null,
  firmUrl: null,
  contactPhone: null,
  loadingDate: row.loadingDate?.toISOString() ?? null,
  scannedAt: row.scannedAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
  status: row.status,
}))
const [A, B, C] = ui
let queries = []
const project = (row, select) =>
  Object.fromEntries(
    Object.entries(select ?? {})
      .filter(([, v]) => v === true)
      .map(([k]) => [k, row[k]])
  )
globalThis.__chainPrisma = {
  fleetSettings: { findFirst: async () => ({ ...fleet }) },
  vehicle: { findMany: async () => [{ ...vehicle, organizationId: "synthetic" }] },
  atiCache: {
    findMany: async (args) => {
      queries.push(["cache", args])
      const w = args.where
      const cursor = w.AND?.[0]?.OR
      return db
        .filter(
          (x) =>
            x.organizationId === w.organizationId &&
            (!w.id || w.id.in.includes(x.id)) &&
            (!w.atiLoadId ||
              ((!w.atiLoadId.in || w.atiLoadId.in.includes(x.atiLoadId)) &&
                (!w.atiLoadId.notIn || !w.atiLoadId.notIn.includes(x.atiLoadId)))) &&
            (!w.status || w.status.in.includes(x.status)) &&
            (!w.expiresAt || x.expiresAt > w.expiresAt.gt) &&
            (!cursor ||
              x.scannedAt < cursor[0].scannedAt.lt ||
              (x.scannedAt.getTime() === cursor[1].scannedAt.getTime() && x.id < cursor[1].id.lt))
        )
        .sort((a, b) => b.scannedAt - a.scannedAt || b.id.localeCompare(a.id))
        .slice(0, args.take ?? db.length)
        .map((x) => project(x, args.select))
    },
  },
  order: {
    findMany: async (args) => {
      queries.push(["order", args])
      return []
    },
  },
  client: { findMany: async () => [] },
}
const stubs = {
  "next/server": `export class NextRequest{};export class NextResponse {static json(body,o={}){return {body,status:o.status??200}}}`,
  "@/lib/api-auth": `export async function requireStaffAuth(){return {user:{id:'u',role:'logist',organizationId:'synthetic'}}}`,
  "@/lib/prisma": `export const prisma=globalThis.__chainPrisma`,
  "@/lib/sentry": `export function captureRouteError(label,error){console.error(label,error)}`,
  "./geo/route-geocoder": `export async function geocodeRoutePlaces(){throw Error('network prohibited')}`,
  "./geo/ati-points": `export function atiOrderPlaces(row){return {pickup:globalThis.__chainPlaces[row.routeFrom]??null,delivery:globalThis.__chainPlaces[row.routeTo]??null}}`,
  "./geo/places": `export async function loadPlaces(cities){return {places:new Map(cities.map(c=>[globalThis.__chainKey(c),globalThis.__chainPlaces[c]]).filter(x=>x[1])),unresolved:[],statuses:new Map(),geocoded:[],stats:{}}};export async function regionOfCity(){return 'Москва'}`,
}
registerHooks({
  resolve(specifier, ctx, next) {
    if (stubs[specifier] && (!specifier.startsWith("./") || ctx.parentURL?.endsWith("/lib/routing/service.ts")))
      return next("data:text/javascript," + encodeURIComponent(stubs[specifier]), ctx)
    if (specifier.startsWith("@/")) specifier = pathToFileURL(path.join(process.cwd(), specifier.slice(2))).href
    return next(specifier, ctx)
  },
})
const { POST } = await import("../app/api/logist/routing/plan/route.ts")
const session = {}
const opts = (loads) => ({
  preliminaryMode: true,
  preliminarySession: session,
  preliminaryUserId: "u",
  preliminaryOrganizationId: "synthetic",
  startCity: m.city,
  startPoint: m.point,
  returnCity: m.city,
  returnPoint: m.point,
  loads,
  vehicles: [vehicle],
  vehicleId: "truck",
  fuelPriceRubPerL: 70,
  operatingCostPerKmRub: 15,
  now: new Date(),
  maxHours: 168,
  startRadiusKm: 300,
  detourKm: 400,
  minProfitPerKm: 0,
  allowOneWay: false,
  keepIds: [],
  excludeIds: [],
})
for (const [name, initial, found, extra] of [
  ["initial", [A, B, C], [], []],
  ["found", [A, C], [B], []],
  ["extra", [A, C], [], [B]],
  ["repeat", [A, B, C], [B], [B]],
])
  test("API → service → planner ABC " + name, async () => {
    queries = []
    const pool = mergePreliminaryInputs(initial, found, extra, new Date(), new Set(), "synthetic")
    let body, response
    const result = await requestServerPlan(opts(pool), async (_url, init) => {
      body = JSON.parse(init.body)
      response = await POST({ json: async () => body })
      return {
        ok: response.status >= 200 && response.status < 300,
        status: response.status,
        json: async () => response.body,
      }
    })
    assert.equal(response.status, 200)
    assert.equal(response.body.ok, true, JSON.stringify(response.body))
    assert.equal(response.body.summary.ordersUsable, 3)
    assert.ok(queries.some(([kind, q]) => kind === "cache" && q.where.organizationId === "synthetic"))
    assert.ok(response.body.validations.every((v) => v.ok))
    assert.ok(result.variants.length)
    const legs = result.variants[0].route.legs.map((l) => l.load.loadId)
    assert.deepEqual(legs, ["A", "B", "C"])
    assert.equal(result.variants[0].route.preliminary, true)
    assert.equal(new Set(body.selectedIds).size, 3)
    assert.equal(body.selectedIds.filter((x) => x === "B").length, 1)
    console.log(
      "SERVICE-ABC",
      JSON.stringify({
        name,
        pool: pool.map((x) => x.loadId),
        selected: body.selectedIds,
        legs,
        plan: response.body.perVehicle[0].recommended,
      })
    )
  })
test("service excludes C when its TTL ends before the planned pickup", async () => {
  const original = db[2].expiresAt
  try {
    db[2].expiresAt = new Date("2026-10-23T12:55:00Z")
    let response
    const result = await requestServerPlan(opts(ui), async (_url, init) => {
      response = await POST({ json: async () => JSON.parse(init.body) })
      return { ok: response.status === 200, status: response.status, json: async () => response.body }
    })
    assert.equal(response.status, 200)
    assert.equal(response.body.summary.ordersUsable, 3)
    assert.ok(response.body.validations.every((v) => v.ok))
    assert.ok(result.variants.length)
    for (const variant of response.body.perVehicle[0].variants) {
      for (const stop of variant.stops.filter((s) => s.kind === "load" && s.orderId === "C"))
        assert.ok(new Date(stop.startAt) < db[2].expiresAt)
    }
    assert.ok(!result.variants[0].route.legs.some((l) => l.load.loadId === "C"))
  } finally {
    db[2].expiresAt = original
  }
})
test.after(() => {
  globalThis.Date = RealDate
})

test("decline persists through rediscovery and is sent to the real handler", async () => {
  const excluded = new Set([B.id])
  const pool = mergePreliminaryInputs(
    [A, B, C],
    [{ ...B, scannedAt: new Date().toISOString() }],
    [B],
    new Date(),
    excluded,
    "synthetic"
  )
  let body, response
  await requestServerPlan({ ...opts(pool), excludeIds: [B.id] }, async (_url, init) => {
    body = JSON.parse(init.body)
    response = await POST({ json: async () => body })
    return { ok: response.status === 200, status: response.status, json: async () => response.body }
  })
  assert.ok(!body.selectedIds.includes("B"))
  assert.ok(!pool.some((x) => x.id === B.id))
  assert.equal(response.status, 200)
  assert.equal(response.body.summary.ordersUsable, 2)
})

test("shared ABC fixture: production adapter/direct planner and actual service agree on their legal inputs", async () => {
  const point = { ...m, id: `point:${m.point.lat.toFixed(6)},${m.point.lng.toFixed(6)}` }
  const v = vehicleFromRow({ ...vehicle, organisationId: "synthetic" }, point, fleet, "Москва")
  v.returnBase = point
  const orders = db.map(
    (row) =>
      orderFromAtiRow({ ...row, organisationId: "synthetic" }, new Map(), undefined, {
        pickup: globalThis.__chainPlaces[row.routeFrom],
        delivery: globalThis.__chainPlaces[row.routeTo],
      }).order
  )
  assert.ok(orders.every(Boolean))
  const settings = {
    ...settingsFromOrg(fleet),
    maxRouteHours: 168,
    startRadiusKm: 300,
    pickupDetourKm: 400,
    minContributionPerKm: 12,
  }
  const direct = await planVehicle(
    {
      orders,
      vehicles: [v],
      settings,
      regions: regionsFromRows(["Москва", "Рязанская", "Нижегородская"]),
      now: new Date(),
      osrmUrl: null,
      fallbackEndpoints: [],
      requestBudget: 0,
      fetchImpl: async () => {
        throw Error("network forbidden")
      },
    },
    v
  )
  let response
  const mapped = await requestServerPlan(opts(ui), async (_url, init) => {
    response = await POST({ json: async () => JSON.parse(init.body) })
    return { ok: response.status === 200, status: response.status, json: async () => response.body }
  })
  assert.ok(direct.recommended)
  const server = response.body.perVehicle[0].recommended
  const d = direct.recommended
  assert.deepEqual(d.economics, server.economics)
  assert.deepEqual(
    d.segments.map((s) => [s.km, s.source, s.weightKg]),
    server.segments.map((s) => [s.km, s.source, s.weightKg])
  )
  assert.equal(server.economics.netRub, 257964)
  assert.equal(server.economics.fuelPricePerL, 81.17)
  assert.equal(server.economics.fuelLiters, 327.54)
  assert.equal(mapped.variants[0].route.economicsDetails.economics.netRub, server.economics.netRub)
  assert.deepEqual(
    mapped.variants[0].route.economicsDetails.orderRevenues.map((x) => [x.amount, x.basis, x.source]),
    [
      [100000, "perTrip", "advertisement"],
      [100000, "perTrip", "advertisement"],
      [100000, "perTrip", "advertisement"],
    ]
  )
})

// Vary the in-memory published regional price table only inside this test. The
// real price lookup, adapter and economics are used; no client override of an
// organisation value and no change to the persisted fuel price table is made.
test("ABC/AC and sensitivity with a controlled 70/80 regional price source", async () => {
  const originalPrice = FUEL_PRICE_BY_DISTRICT["ЦФО"],
    originalConsumption = vehicle.fuelConsumptionPer100,
    originalB = db[1].price
  const point = { ...m, id: `point:${m.point.lat.toFixed(6)},${m.point.lng.toFixed(6)}` }
  const settings = {
    ...settingsFromOrg(fleet),
    maxRouteHours: 168,
    startRadiusKm: 300,
    pickupDetourKm: 400,
    minContributionPerKm: 12,
  }
  const direct = async (rows) => {
    const v = vehicleFromRow({ ...vehicle, organisationId: "synthetic" }, point, fleet, "Москва")
    v.returnBase = point
    const orders = rows.map(
      (row) =>
        orderFromAtiRow({ ...row, organisationId: "synthetic" }, new Map(), undefined, {
          pickup: globalThis.__chainPlaces[row.routeFrom],
          delivery: globalThis.__chainPlaces[row.routeTo],
        }).order
    )
    const result = await planVehicle(
      {
        orders,
        vehicles: [v],
        settings,
        regions: regionsFromRows(["Москва", "Рязанская", "Нижегородская"]),
        now: new Date(),
        osrmUrl: null,
        fallbackEndpoints: [],
        requestBudget: 0,
        fetchImpl: async () => {
          throw Error("network forbidden")
        },
      },
      v
    )
    return { plan: result.recommended, orders, v }
  }
  const server = async (loads) => {
    let response
    const result = await requestServerPlan(opts(loads), async (_url, init) => {
      response = await POST({ json: async () => JSON.parse(init.body) })
      return { ok: response.status === 200, status: response.status, json: async () => response.body }
    })
    assert.equal(response.status, 200)
    return { plan: response.body.perVehicle[0].recommended, result }
  }
  const both = async (rows) => {
    const ids = new Set(rows.map((x) => x.atiLoadId))
    const a = await direct(rows),
      b = await server(ui.filter((x) => ids.has(x.loadId)))
    assert.ok(a.plan)
    assert.ok(b.plan)
    assert.deepEqual(a.plan.economics, b.plan.economics)
    return { a, b }
  }
  try {
    FUEL_PRICE_BY_DISTRICT["ЦФО"] = 70
    const abc = await both(db)
    assert.equal(abc.b.plan.economics.netRub, 261622)
    assert.equal(abc.b.plan.economics.totalKm, 1030)
    // The database adapter only has a single 15 ₽/km rate in this fixture; the
    // kernel can represent 5+8+1+1 separately. Compare totals, never pretend the
    // database contained this breakdown.
    const split = {
      ...abc.a.v,
      cost: {
        ...abc.a.v.cost,
        driverPay: { kind: "perKm", perKm: 5 },
        maintenancePerKm: 8,
        combinedPerKm: false,
        tiresPerKm: 1,
        otherPerKm: 1,
      },
    }
    const splitPlan = await planVehicle(
      {
        orders: abc.a.orders,
        vehicles: [split],
        settings,
        regions: regionsFromRows(["Москва", "Рязанская", "Нижегородская"]),
        now: new Date(),
        osrmUrl: null,
        fallbackEndpoints: [],
        requestBudget: 0,
        fetchImpl: async () => {
          throw Error("network forbidden")
        },
      },
      split
    )
    assert.ok(splitPlan.recommended)
    assert.equal(splitPlan.recommended.economics.netRub, abc.b.plan.economics.netRub)
    assert.deepEqual(
      [
        splitPlan.recommended.economics.driverRub,
        splitPlan.recommended.economics.maintenanceRub,
        splitPlan.recommended.economics.tiresRub,
        splitPlan.recommended.economics.otherRub,
      ],
      [5150, 8240, 1030, 1030]
    )
    const ac = await both([db[0], db[2]])
    assert.equal(ac.b.plan.economics.emptyKm, 391)
    FUEL_PRICE_BY_DISTRICT["ЦФО"] = 80
    const price = await both(db)
    assert.equal(price.b.plan.economics.fuelRub - abc.b.plan.economics.fuelRub, 3275)
    FUEL_PRICE_BY_DISTRICT["ЦФО"] = 70
    vehicle.fuelConsumptionPer100 = 35
    const consumption = await both(db)
    assert.equal(consumption.b.plan.economics.fuelRub - abc.b.plan.economics.fuelRub, 3821)
    vehicle.fuelConsumptionPer100 = 30
    db[1].price = 80000
    const rate = await both(db)
    assert.equal(rate.b.plan.economics.revenue, 280000)
    assert.equal(rate.b.plan.economics.netRub, abc.b.plan.economics.netRub - 20000)
    assert.equal(rate.b.result.variants[0].route.legs.find((leg) => leg.load.loadId === "B").revenue, 80000)
    assert.deepEqual(
      rate.b.plan.segments.map((s) => [s.from.city, s.to.city, s.km]),
      abc.b.plan.segments.map((s) => [s.from.city, s.to.city, s.km])
    )
    console.log(
      "ECONOMICS-SCENARIOS",
      JSON.stringify(
        Object.fromEntries(
          Object.entries({ abc, ac, price, consumption, rate }).map(([key, value]) => [
            key,
            {
              economics: value.b.plan.economics,
              schedule: value.b.plan.schedule,
              segments: value.b.plan.segments.map((s) => ({
                from: s.from.city,
                to: s.to.city,
                km: s.km,
                kind: s.kind,
                source: s.source,
              })),
              returned: value.b.plan.returned,
            },
          ])
        )
      )
    )
  } finally {
    FUEL_PRICE_BY_DISTRICT["ЦФО"] = originalPrice
    vehicle.fuelConsumptionPer100 = originalConsumption
    db[1].price = originalB
  }
})

test("next load at delivery cannot replace the carried order exchange distance", () => {
  const point = { ...m, id: `point:${m.point.lat.toFixed(6)},${m.point.lng.toFixed(6)}` },
    v = vehicleFromRow({ ...vehicle, organisationId: "synthetic" }, point, fleet, "Москва")
  v.returnBase = point
  const orders = db.map(
    (row) =>
      orderFromAtiRow({ ...row, organisationId: "synthetic" }, new Map(), undefined, {
        pickup: globalThis.__chainPlaces[row.routeFrom],
        delivery: globalThis.__chainPlaces[row.routeTo],
      }).order
  )
  const [a, b, c] = orders,
    settings = { ...settingsFromOrg(fleet), maxRouteHours: 168, startRadiusKm: 300, pickupDetourKm: 400 }
  const context = {
    orders,
    vehicle: v,
    settings,
    now: new Date(),
    distance: new DistanceEngine({ regions: regionsFromRows(["Москва", "Рязанская", "Нижегородская"]) }),
    stats: {
      consideredStates: 0,
      prunedStates: 0,
      distanceCalls: 0,
      distanceCacheHits: 0,
      elapsedMs: 0,
      exact: true,
      exactSequential: true,
      exactConsolidated: true,
      exactLimit: 12,
      truncations: [],
    },
  }
  const moves = [
    { kind: "load", order: a },
    { kind: "unload", order: a },
    { kind: "load", order: b },
    { kind: "load", order: c },
    { kind: "unload", order: b },
    { kind: "unload", order: c },
  ]
  const result = materialize(context, moves, { model: "consolidated", includeReturn: true, exact: false })
  assert.ok(result.plan, result.infeasible)
  assert.deepEqual(
    result.plan.segments.map((s) => [s.km, s.source, s.weightKg]),
    [
      [200, "exchange", 8000],
      [400, "exchange", 8000],
      [430, "exchange", 8000],
    ]
  )
})

test("client fuel and operating hints cannot override server organisation policy", async () => {
  let response
  await requestServerPlan({ ...opts(ui), fuelPriceRubPerL: 1, operatingCostPerKmRub: 1 }, async (_url, init) => {
    const body = JSON.parse(init.body)
    assert.equal(Object.hasOwn(body, "fuelPriceRubPerL"), false)
    assert.equal(Object.hasOwn(body, "operatingCostPerKmRub"), false)
    response = await POST({ json: async () => body })
    return { ok: response.status === 200, status: response.status, json: async () => response.body }
  })
  assert.equal(response.body.perVehicle[0].recommended.economics.fuelPricePerL, 81.17)
  assert.equal(response.body.perVehicle[0].recommended.economics.maintenancePerKm, 15)
})

test("actual return and open return obligation are not charged twice", () => {
  const point = { ...m, id: `point:${m.point.lat.toFixed(6)},${m.point.lng.toFixed(6)}` },
    v = vehicleFromRow({ ...vehicle, organisationId: "synthetic" }, point, fleet, "Москва")
  v.returnBase = point
  const a = orderFromAtiRow({ ...db[0], organisationId: "synthetic" }, new Map(), undefined, {
    pickup: m,
    delivery: r,
  }).order
  const settings = { ...settingsFromOrg(fleet), maxRouteHours: 168, startRadiusKm: 300, pickupDetourKm: 400 }
  const context = {
    orders: [a],
    vehicle: v,
    settings,
    now: new Date(),
    distance: new DistanceEngine({ regions: regionsFromRows(["Москва", "Рязанская"]) }),
    stats: {
      consideredStates: 0,
      prunedStates: 0,
      distanceCalls: 0,
      distanceCacheHits: 0,
      elapsedMs: 0,
      exact: true,
      exactSequential: true,
      exactConsolidated: true,
      exactLimit: 12,
      truncations: [],
    },
  }
  const moves = [
    { kind: "load", order: a },
    { kind: "unload", order: a },
  ]
  const returned = materialize(context, moves, { model: "sequential", includeReturn: true, exact: false }).plan
  const open = materialize(context, moves, { model: "sequential", includeReturn: false, exact: false }).plan
  assert.ok(returned)
  assert.ok(open)
  assert.equal(returned.returned.kind, "empty")
  assert.equal(returned.economics.netRub, returned.economics.netCommittedRub)
  assert.equal(open.returned.kind, "none")
  assert.ok(open.economics.netRub > open.economics.netCommittedRub)
  assert.ok(Math.abs(open.economics.netCommittedRub - returned.economics.netRub) <= 1)
  console.log(
    "ECONOMICS-RETURN",
    JSON.stringify({
      returned: returned.economics,
      open: open.economics,
      returnedKm: returned.returned.deadheadKm,
      obligationKm: open.returned.deadheadKm,
    })
  )
})

test("missing price and cost remain unknown, zero denominators produce null ratios", () => {
  const row = { ...db[0], price: null, priceRaw: null, priceStatus: null, organisationId: "synthetic" }
  const a = orderFromAtiRow(row, new Map(), undefined, { pickup: m, delivery: r })
  assert.notEqual(a.order.rate.status, "CONFIRMED")
  const { cost } = costFromSettings(null, null, "Москва")
  assert.ok(cost.gaps.some((g) => !g.inNet))
  const instant = new Date()
  const e = computeEconomics({
    revenue: 0,
    revenueConfirmed: 0,
    totalKm: 0,
    loadedKm: 0,
    fuelLiters: 0,
    tollsRub: null,
    schedule: { drivingHours: 0, waitingHours: 0, handlingHours: 0, shifts: 1, startAt: instant, endAt: instant },
    cost,
  })
  assert.equal(e.revenueStatus, "unconfirmed")
  assert.equal(e.status, "insufficient")
  assert.equal(e.netPerKm, null)
  assert.equal(e.netPerHour, null)
  assert.ok(!JSON.stringify(e).includes("NaN"))
})

test("invalid economy denominators fail closed instead of emitting non-finite numbers", () => {
  const { cost } = costFromSettings(fleet, vehicle, "Москва")
  const start = new Date()
  const input = {
    revenue: 0,
    totalKm: 0,
    loadedKm: 0,
    fuelLiters: 0,
    tollsRub: null,
    schedule: { drivingHours: 0, waitingHours: 0, handlingHours: 0, shifts: 1, startAt: start, endAt: start },
    cost,
  }
  for (const km of [NaN, Infinity, -1]) assert.throws(() => computeEconomics({ ...input, totalKm: km }), RangeError)
  assert.throws(
    () => computeEconomics({ ...input, schedule: { ...input.schedule, endAt: new Date("invalid") } }),
    RangeError
  )
  assert.throws(
    () => computeEconomics({ ...input, totalKm: 1e308, cost: { ...cost, maintenancePerKm: 1e308 } }),
    RangeError
  )
  const tiny = computeEconomics({ ...input, revenue: 100, totalKm: 1e-320 })
  assert.equal(tiny.netPerKm, null)
})

test("commercial API: unpriced B compared to real AC base after server opt-in", async () => {
  const prev = process.env.ROUTE_COMMERCIAL_MODE,
    price = FUEL_PRICE_BY_DISTRICT["ЦФО"],
    old = { ...db[1] }
  try {
    process.env.ROUTE_COMMERCIAL_MODE = "1"
    FUEL_PRICE_BY_DISTRICT["ЦФО"] = 70
    Object.assign(db[1], { price: null, priceRaw: null, priceStatus: null })
    const loads = [A, { ...B, priceRub: null, priceStatus: "UNKNOWN" }, C]
    let response, requestBody
    const result = await requestServerPlan({ ...opts(loads), commercialMode: true }, async (_url, init) => {
      requestBody = JSON.parse(init.body)
      response = await POST({ json: async () => requestBody })
      return { ok: response.status === 200, status: response.status, json: async () => response.body }
    })
    assert.equal(requestBody.commercialMode, true)
    assert.equal(response.status, 200)
    assert.ok(response.body.commercial, JSON.stringify(response.body))
    console.log(
      "COMMERCIAL-ABC",
      JSON.stringify({
        report: response.body.commercial,
        base: response.body.perVehicle?.[0]?.recommended?.economics,
        legs: result.variants[0]?.route.legs.map((l) => l.load.loadId),
      })
    )
    const offer = response.body.commercial.opportunities.find((x) => x.loadId === "B")
    assert.ok(offer, JSON.stringify(response.body.commercial))
    assert.equal(offer.base.netCommitted, 162450)
    assert.equal(offer.potential.netCommitted, 161622)
    assert.deepEqual(offer.thresholds, { trip: 828, perKm: 2260, perHour: 99324 })
    assert.equal(result.variants[0].route.commercial.opportunities[0].loadId, "B")
  } finally {
    if (prev === undefined) delete process.env.ROUTE_COMMERCIAL_MODE
    else process.env.ROUTE_COMMERCIAL_MODE = prev
    FUEL_PRICE_BY_DISTRICT["ЦФО"] = price
    Object.assign(db[1], old)
  }
})

test("commercial mode OFF leaves ordinary route unchanged; unpriced/declined/expired remain separate", async () => {
  const previous = process.env.ROUTE_COMMERCIAL_MODE,
    old = { ...db[1] }
  const loads = [A, { ...B, priceRub: null, priceStatus: "UNKNOWN" }, C]
  const call = async (optsExtra) => {
    let response
    const outcome = await requestServerPlan(
      { ...opts(loads), commercialMode: true, ...optsExtra },
      async (_url, init) => {
        response = await POST({ json: async () => JSON.parse(init.body) })
        return { ok: response.status === 200, status: response.status, json: async () => response.body }
      }
    )
    return { response, outcome }
  }
  try {
    Object.assign(db[1], { price: null, priceRaw: null, priceStatus: null })
    delete process.env.ROUTE_COMMERCIAL_MODE
    const off = await call({})
    assert.equal(off.response.body.commercial, undefined)
    assert.ok(off.outcome.variants.length)
    process.env.ROUTE_COMMERCIAL_MODE = "1"
    const on = await call({})
    assert.ok(on.response.body.commercial)
    assert.deepEqual(
      on.response.body.perVehicle[0].recommended.economics,
      off.response.body.perVehicle[0].recommended.economics
    )
    assert.equal(on.response.body.commercial.opportunities[0].loadId, "B") // no phone required
    const declined = await call({ excludeIds: [B.id] })
    assert.equal(declined.response.body.commercial.opportunities.length, 0)
    db[1].expiresAt = new Date()
    const expired = await call({})
    assert.equal(expired.response.body.commercial.opportunities.length, 0)
  } finally {
    Object.assign(db[1], old)
    if (previous === undefined) delete process.env.ROUTE_COMMERCIAL_MODE
    else process.env.ROUTE_COMMERCIAL_MODE = previous
  }
})

test("linked own order and cross-kind collision suppress an unpriced cache proposal", async () => {
  const previous = process.env.ROUTE_COMMERCIAL_MODE,
    old = { ...db[1] },
    find = globalThis.__chainPrisma.order.findMany
  try {
    process.env.ROUTE_COMMERCIAL_MODE = "1"
    Object.assign(db[1], { price: null, priceRaw: null, priceStatus: null })
    const loads = [A, { ...B, priceRub: null, priceStatus: "UNKNOWN" }, C]
    const call = async () => {
      let response
      await requestServerPlan({ ...opts(loads), commercialMode: true }, async (_url, init) => {
        response = await POST({ json: async () => JSON.parse(init.body) })
        return { ok: response.status === 200, status: response.status, json: async () => response.body }
      })
      return response.body
    }
    globalThis.__chainPrisma.order.findMany = async (args) =>
      args.where.atiCacheId?.in?.includes("cache-B") ? [{ atiCacheId: "cache-B" }] : []
    assert.equal((await call()).commercial.opportunities.length, 0)
    globalThis.__chainPrisma.order.findMany = async (args) => (args.where.id?.in?.includes("B") ? [{ id: "B" }] : [])
    assert.equal((await call()).commercial.opportunities.length, 0)
  } finally {
    Object.assign(db[1], old)
    globalThis.__chainPrisma.order.findMany = find
    if (previous === undefined) delete process.env.ROUTE_COMMERCIAL_MODE
    else process.env.ROUTE_COMMERCIAL_MODE = previous
  }
})

test("without a priced baseline, candidates are listed for inquiry without invented results", async () => {
  const previous = process.env.ROUTE_COMMERCIAL_MODE,
    old = db.map((x) => ({ ...x }))
  try {
    process.env.ROUTE_COMMERCIAL_MODE = "1"
    for (const row of db) Object.assign(row, { price: null, priceRaw: null, priceStatus: null })
    const loads = ui.map((x) => ({ ...x, priceRub: null, priceStatus: "UNKNOWN" }))
    let response
    const result = await requestServerPlan({ ...opts(loads), commercialMode: true }, async (_url, init) => {
      response = await POST({ json: async () => JSON.parse(init.body) })
      return { ok: response.status === 200, status: response.status, json: async () => response.body }
    })
    assert.equal(result.variants.length, 0)
    assert.ok(response.body.commercial)
    assert.equal(response.body.commercial.opportunities.length, 0)
    assert.ok(response.body.commercial.available.length > 0)
    assert.match(response.body.commercial.reason, /базового/)
  } finally {
    db.forEach((row, i) => Object.assign(row, old[i]))
    if (previous === undefined) delete process.env.ROUTE_COMMERCIAL_MODE
    else process.env.ROUTE_COMMERCIAL_MODE = previous
  }
})

test("commercial opt-in cannot bypass preliminary flag and malformed offer does not erase base route", async () => {
  const previous = process.env.ROUTE_COMMERCIAL_MODE,
    old = { ...db[1] }
  try {
    process.env.ROUTE_COMMERCIAL_MODE = "1"
    Object.assign(db[1], { price: null, priceRaw: null, priceStatus: null })
    const loads = [A, { ...B, priceRub: null, priceStatus: "UNKNOWN" }, C]
    let body
    const result = await requestServerPlan({ ...opts(loads), commercialMode: true }, async (_url, init) => {
      body = JSON.parse(init.body)
      const response = await POST({ json: async () => body })
      assert.ok(response.body.commercial)
      response.body.commercial.opportunities.push(null, { bad: true })
      return { ok: response.status === 200, status: response.status, json: async () => response.body }
    })
    assert.ok(result.variants.length)
    assert.ok(result.commercial.incomplete)
    assert.equal(result.commercial.opportunities.length, 1)
    const withoutPreliminary = await POST({
      json: async () => ({ ...body, preliminaryMode: false, commercialMode: true }),
    })
    assert.equal(withoutPreliminary.status, 200)
    assert.equal(withoutPreliminary.body.commercial, undefined)
  } finally {
    Object.assign(db[1], old)
    if (previous === undefined) delete process.env.ROUTE_COMMERCIAL_MODE
    else process.env.ROUTE_COMMERCIAL_MODE = previous
  }
})

test("commercial API keeps estimated rate out of committed revenue", async () => {
  const previous = process.env.ROUTE_COMMERCIAL_MODE,
    old = { ...db[1] }
  try {
    process.env.ROUTE_COMMERCIAL_MODE = "1"
    Object.assign(db[1], { price: 80000, priceRaw: null, priceStatus: "ESTIMATED" })
    let response
    const result = await requestServerPlan(
      { ...opts([A, { ...B, priceRub: 80000, priceStatus: "ESTIMATED" }, C]), commercialMode: true },
      async (_url, init) => {
        response = await POST({ json: async () => JSON.parse(init.body) })
        return { ok: response.status === 200, status: response.status, json: async () => response.body }
      }
    )
    assert.ok(result.variants.length)
    assert.ok(!result.variants[0].route.legs.some((x) => x.load.loadId === "B"))
    const offer = response.body.commercial.opportunities.find((x) => x.loadId === "B")
    assert.ok(offer, JSON.stringify(response.body.commercial))
    assert.match(offer.reason, /оценочная/)
    assert.equal(offer.potential.revenue, 200000)
  } finally {
    Object.assign(db[1], old)
    if (previous === undefined) delete process.env.ROUTE_COMMERCIAL_MODE
    else process.env.ROUTE_COMMERCIAL_MODE = previous
  }
})

test("rediscovered rejected unpriced load stays excluded from commercial API", async () => {
  const previous = process.env.ROUTE_COMMERCIAL_MODE,
    old = { ...db[1] }
  try {
    process.env.ROUTE_COMMERCIAL_MODE = "1"
    Object.assign(db[1], { price: null, priceRaw: null, priceStatus: null })
    const unknown = { ...B, priceRub: null, priceStatus: "UNKNOWN" },
      excluded = new Set([B.id])
    const pool = mergePreliminaryInputs(
      [A, unknown, C],
      [{ ...unknown, scannedAt: new Date().toISOString() }],
      [unknown],
      new Date(),
      excluded,
      "synthetic"
    )
    let response
    await requestServerPlan({ ...opts(pool), commercialMode: true, excludeIds: [B.id] }, async (_url, init) => {
      response = await POST({ json: async () => JSON.parse(init.body) })
      return { ok: response.status === 200, status: response.status, json: async () => response.body }
    })
    assert.equal(response.status, 200)
    assert.ok(response.body.commercial)
    assert.ok(!response.body.commercial.opportunities.some((x) => x.loadId === "B"))
    assert.ok(!response.body.commercial.available.some((x) => x.loadId === "B"))
  } finally {
    Object.assign(db[1], old)
    if (previous === undefined) delete process.env.ROUTE_COMMERCIAL_MODE
    else process.env.ROUTE_COMMERCIAL_MODE = previous
  }
})

test("commercial mixed pools reserve bounded unpriced slots without displacing kept loads", async () => {
  const previous = process.env.ROUTE_COMMERCIAL_MODE
  try {
    process.env.ROUTE_COMMERCIAL_MODE = "1"
    for (const [size, unknown] of [
      [200, 50],
      [300, 90],
      [600, 180],
    ]) {
      db.splice(3)
      const rows = []
      for (let i = 0; i < size - 2; i++) {
        const unpriced = i >= size - 2 - unknown,
          source = db[1]
        const row = {
          ...source,
          id: `cache-synthetic-${i}`,
          atiLoadId: `synthetic-${i}`,
          price: unpriced ? null : 100000,
          priceStatus: unpriced ? null : "CONFIRMED",
          weight: unpriced ? 8000 : 30000,
          contactPhone: i % 3 === 0 ? "+70000000001" : null,
        }
        db.push(row)
        rows.push({
          ...B,
          id: row.id,
          loadId: row.atiLoadId,
          priceRub: row.price,
          priceStatus: unpriced ? "UNKNOWN" : "CONFIRMED",
          weightKg: row.weight,
          contactPhone: row.contactPhone,
        })
      }
      // Hide original B: only the generated entries belong to this screen.
      const visible = [A, C, ...rows]
      let response, body
      const result = await requestServerPlan(
        { ...opts(visible), commercialMode: true, keepIds: [A.id] },
        async (_url, init) => {
          body = JSON.parse(init.body)
          response = await POST({ json: async () => body })
          return { ok: response.status === 200, status: response.status, json: async () => response.body }
        }
      )
      assert.equal(response.status, 200)
      assert.ok(result.commercial, JSON.stringify(response.body))
      assert.ok(body.selectedIds.includes("A"))
      assert.ok(body.selectedIds.length <= 200)
      assert.ok(result.commercial.clientSelection.selectedUnpriced >= Math.min(24, unknown))
      assert.ok(result.commercial.checked <= 24)
      if (size > 200) assert.ok(result.commercial.incomplete)
      if (size === 300) {
        let offBody
        await requestServerPlan({ ...opts(visible), commercialMode: false, keepIds: [A.id] }, async (_url, init) => {
          offBody = JSON.parse(init.body)
          const off = await POST({ json: async () => offBody })
          return { ok: off.status === 200, status: off.status, json: async () => off.body }
        })
        assert.equal(offBody.commercialMode, undefined)
        assert.ok(offBody.selectedIds.includes("A"))
        assert.equal(
          offBody.selectedIds.filter((id) => rows.some((row) => row.loadId === id && row.priceRub === null)).length,
          0
        )
      }
      console.log(
        "WORKPLACE-FUNNEL",
        JSON.stringify({
          size,
          unknown,
          client: result.commercial.clientSelection,
          serverUsable: response.body.summary.ordersUsable,
          candidates: result.commercial.candidates,
          shortlisted: result.commercial.shortlisted,
          checked: result.commercial.checked,
          offers: result.commercial.opportunities.length,
          incomplete: result.commercial.incomplete,
        })
      )
    }
  } finally {
    db.splice(3)
    if (previous === undefined) delete process.env.ROUTE_COMMERCIAL_MODE
    else process.env.ROUTE_COMMERCIAL_MODE = previous
  }
})

test("commercial no-phone candidate is considered only when contactableOnly is false", async () => {
  const previous = process.env.ROUTE_COMMERCIAL_MODE,
    old = { ...db[1] }
  try {
    process.env.ROUTE_COMMERCIAL_MODE = "1"
    Object.assign(db[1], { price: null, priceRaw: null, priceStatus: null })
    const loads = [A, { ...B, priceRub: null, priceStatus: "UNKNOWN" }, C]
    for (const only of [false, true]) {
      let response
      await requestServerPlan({ ...opts(loads), commercialMode: true, contactableOnly: only }, async (_url, init) => {
        response = await POST({ json: async () => JSON.parse(init.body) })
        return { ok: response.status === 200, status: response.status, json: async () => response.body }
      })
      assert.equal(response.status, 200)
      assert.ok(response.body.commercial)
      assert.equal(
        response.body.commercial.opportunities.some((o) => o.loadId === "B"),
        !only
      )
    }
  } finally {
    Object.assign(db[1], old)
    if (previous === undefined) delete process.env.ROUTE_COMMERCIAL_MODE
    else process.env.ROUTE_COMMERCIAL_MODE = previous
  }
})

test("direct service call cannot bypass the disabled discovery scope", async () => {
  const { planForOrganisation } = await import("../lib/routing/service.ts")
  const old = globalThis.__chainPrisma.fleetSettings.findFirst
  let reads = 0
  globalThis.__chainPrisma.fleetSettings.findFirst = async () => {
    reads++
    throw Error("unexpected database read")
  }
  try {
    await assert.rejects(
      () =>
        planForOrganisation({ organisationId: "synthetic", candidateScope: "ORG_CACHE_DISCOVERY", selectedIds: ["A"] }),
      /область доступа не подтверждена/
    )
    await assert.rejects(
      () => planForOrganisation({ organisationId: "synthetic", candidateScope: "SELECTED_ONLY" }),
      /необходим список грузов/
    )
    assert.equal(reads, 0)
  } finally {
    globalThis.__chainPrisma.fleetSettings.findFirst = old
  }
})

test("explicit selected-only empty selection stays empty through actual handler and service", async () => {
  queries = []
  const response = await POST({
    json: async () => ({ candidateScope: "SELECTED_ONLY", selectedIds: [], preliminaryMode: true }),
  })
  assert.equal(response.status, 200)
  assert.equal(response.body.summary.ordersInPool, 0)
  const cache = queries.find(([kind]) => kind === "cache")?.[1]
  const order = queries.find(([kind, q]) => kind === "order" && q.where?.id)?.[1]
  assert.deepEqual(cache.where.atiLoadId.in, [])
  assert.deepEqual(order.where.id.in, [])
})

test("economic strategy is the actual per-vehicle server and UI projection", async () => {
  let response
  const mapped = await requestServerPlan(opts(ui), async (_url, init) => {
    response = await POST({ json: async () => JSON.parse(init.body) })
    return { ok: response.status === 200, status: response.status, json: async () => response.body }
  })
  const strategy = response.body.perVehicle[0].economicStrategy
  assert.ok(strategy)
  assert.equal(strategy.name, "server")
  assert.equal(strategy.threshold.rubPerKm, 12)
  assert.equal(strategy.fuel.rubPerL, 81.17)
  assert.match(strategy.fuel.source, /ЦФО/)
  assert.equal(strategy.operating.rubPerKm, 15)
  assert.equal(strategy.operating.articles, null)
  assert.equal(strategy.operating.source, "настройка машины")
  assert.deepEqual(mapped.variants[0].route.economicStrategy, strategy)
})

test("rate estimate flag is informational, absent by default and never alters economics", async () => {
  const oldMode = process.env.ROUTE_COMMERCIAL_MODE,
    oldFlag = process.env.ROUTE_RATE_ESTIMATE,
    old = { ...db[1] }
  try {
    process.env.ROUTE_COMMERCIAL_MODE = "1"
    Object.assign(db[1], { price: null, priceRaw: null, priceStatus: null })
    const loads = [A, { ...B, priceRub: null, priceStatus: "UNKNOWN" }, C]
    const call = async () => {
      let response
      await requestServerPlan({ ...opts(loads), commercialMode: true }, async (_url, init) => {
        response = await POST({ json: async () => JSON.parse(init.body) })
        return { ok: response.status === 200, status: response.status, json: async () => response.body }
      })
      return response.body
    }
    delete process.env.ROUTE_RATE_ESTIMATE
    const off = await call()
    const before = off.commercial.opportunities.find((x) => x.loadId === "B")
    assert.ok(before)
    assert.equal("rateEstimate" in before, false)
    process.env.ROUTE_RATE_ESTIMATE = "1"
    const on = await call()
    const after = on.commercial.opportunities.find((x) => x.loadId === "B")
    assert.ok(after)
    assert.equal(after.rateEstimate.status, "insufficient")
    const { rateEstimate, ...otherwise } = after
    assert.deepEqual(otherwise, before)
    assert.deepEqual(on.perVehicle[0].recommended.economics, off.perVehicle[0].recommended.economics)
    assert.deepEqual(on.perVehicle[0].recommended.orderIds, off.perVehicle[0].recommended.orderIds)
    assert.deepEqual(
      on.perVehicle.map((v) => v.variants.map((p) => p.orderIds)),
      off.perVehicle.map((v) => v.variants.map((p) => p.orderIds))
    )
  } finally {
    Object.assign(db[1], old)
    if (oldMode === undefined) delete process.env.ROUTE_COMMERCIAL_MODE
    else process.env.ROUTE_COMMERCIAL_MODE = oldMode
    if (oldFlag === undefined) delete process.env.ROUTE_RATE_ESTIMATE
    else process.env.ROUTE_RATE_ESTIMATE = oldFlag
  }
})

test("malformed optional estimate cannot break or replace a valid commercial result", async () => {
  const old = process.env.ROUTE_COMMERCIAL_MODE,
    dbOld = { ...db[1] }
  try {
    process.env.ROUTE_COMMERCIAL_MODE = "1"
    Object.assign(db[1], { price: null, priceRaw: null, priceStatus: null })
    const loads = [A, { ...B, priceRub: null, priceStatus: "UNKNOWN" }, C]
    const result = await requestServerPlan({ ...opts(loads), commercialMode: true }, async (_url, init) => {
      const response = await POST({ json: async () => JSON.parse(init.body) })
      response.body.commercial.opportunities[0].rateEstimate = {
        status: "estimated",
        count: 5,
        lowPerKm: { bad: true },
        highPerKm: 20,
        message: { bad: true },
      }
      return { ok: response.status === 200, status: response.status, json: async () => response.body }
    })
    assert.ok(result.variants.length)
    assert.equal(result.commercial.opportunities.length, 1)
    assert.equal(result.commercial.opportunities[0].rateEstimate, undefined)
  } finally {
    Object.assign(db[1], dbOld)
    if (old === undefined) delete process.env.ROUTE_COMMERCIAL_MODE
    else process.env.ROUTE_COMMERCIAL_MODE = old
  }
})

test("commercial-off API response equals saved synthetic pre-shortlist bytes", async () => {
  const { readFileSync } = await import("node:fs")
  const keys = ["ROUTE_COMMERCIAL_MODE", "ROUTE_RATE_ESTIMATE", "ROUTE_LOGIST_ACTIONS"],
    old = Object.fromEntries(keys.map((k) => [k, process.env[k]]))
  try {
    keys.forEach((k) => delete process.env[k])
    let response
    await requestServerPlan({ ...opts(ui), commercialMode: false }, async (_url, init) => {
      response = await POST({ json: async () => JSON.parse(init.body) })
      return { ok: response.status === 200, status: response.status, json: async () => response.body }
    })
    assert.equal(response.status, 200)
    const expected = readFileSync(
      new URL("./fixtures/commercial-off-before-shortlist.json", import.meta.url),
      "utf8"
    ).trim()
    assert.equal(JSON.stringify(response.body), JSON.stringify(JSON.parse(expected)))
    const saved = JSON.parse(expected),
      actualVehicle = response.body.perVehicle[0],
      savedVehicle = saved.perVehicle[0]
    assert.equal(JSON.stringify(actualVehicle.recommended), JSON.stringify(savedVehicle.recommended))
    assert.equal(
      JSON.stringify(actualVehicle.recommended.economics.netCommittedRub),
      JSON.stringify(savedVehicle.recommended.economics.netCommittedRub)
    )
    assert.equal(JSON.stringify(actualVehicle.variants), JSON.stringify(savedVehicle.variants))
    assert.equal(Object.hasOwn(response.body, "commercial"), false)
    let optedIn
    await requestServerPlan({ ...opts(ui), commercialMode: true }, async (_url, init) => {
      optedIn = await POST({ json: async () => JSON.parse(init.body) })
      return { ok: optedIn.status === 200, status: optedIn.status, json: async () => optedIn.body }
    })
    assert.equal(JSON.stringify(optedIn.body), JSON.stringify(JSON.parse(expected)))
  } finally {
    for (const k of keys)
      if (old[k] === undefined) delete process.env[k]
      else process.env[k] = old[k]
  }
})

test("v4 synthetic plan response to recalc at later server time", async () => {
  const { runRecalculateOperation } = await import("../lib/routing/recalculate-operation.ts")
  const { loadRecalculationSnapshot } = await import("../lib/routing/service.ts")
  const old = process.env.ROUTE_LEG_RECALC,
    old2 = process.env.ROUTE_LOGIST_ACTIONS
  try {
    process.env.ROUTE_LEG_RECALC = "1"
    process.env.ROUTE_LOGIST_ACTIONS = "1"
    let response, body
    const outcome = await requestServerPlan(opts(ui), async (_url, init) => {
      body = JSON.parse(init.body)
      response = await POST({ json: async () => body })
      return { ok: response.status === 200, status: response.status, json: async () => response.body }
    })
    assert.equal(response.body.planStartAt, nowIso)
    assert.equal(outcome.variants[0].route.recalculation.planStartAt, nowIso)
    const plan = response.body.perVehicle[0].recommended
    assert.ok(plan)
    const moves = plan.stops.filter((s) => s.kind === "load" || s.kind === "unload")
    const firstUnload = moves.findIndex((s) => s.kind === "unload")
    const claims = moves
      .slice(0, firstUnload + 1)
      .map((s) => ({ kind: s.kind, orderId: s.orderId, startAt: s.startAt, endAt: s.endAt }))
    const payload = {
      vehicleId: plan.vehicleId,
      selectedIds: body.selectedIds,
      planStartAt: response.body.planStartAt,
      planOptions: outcome.variants[0].route.recalculation.planOptions,
      operations: moves.map(({ kind, orderId }) => ({ kind, orderId })),
      confirmed: claims,
      rejectedIds: [],
      includeReturn: plan.returned.kind !== "none",
    }
    const result = await runRecalculateOperation(
      payload,
      { organizationId: "synthetic", userId: "u" },
      { now: () => new Date(fixed + 60000), load: loadRecalculationSnapshot }
    )
    assert.equal(result.status, 200, JSON.stringify(result))
    const { routeFromRecalculatedPlan } = await import("../lib/routing/view.ts")
    const previous = outcome.variants[0].route,
      changed = routeFromRecalculatedPlan(JSON.parse(JSON.stringify(result.body.plan)), previous, ui)
    assert.ok(changed)
    assert.equal(changed.totalProfitRub, result.body.after.net)
    assert.deepEqual(
      changed.legs.map((l) => l.load.loadId),
      result.body.plan.orderIds
    )
    assert.equal(routeFromRecalculatedPlan(JSON.parse(JSON.stringify(result.body.plan)), previous, [ui[0]]), null)
    console.log(
      "V4-PLAN-RECALC",
      JSON.stringify({
        before: result.body.before,
        after: result.body.after,
        confirmed: result.body.preserved,
        rebuilt: result.body.rebuilt,
      })
    )
  } finally {
    old === undefined ? delete process.env.ROUTE_LEG_RECALC : (process.env.ROUTE_LEG_RECALC = old)
    old2 === undefined ? delete process.env.ROUTE_LOGIST_ACTIONS : (process.env.ROUTE_LOGIST_ACTIONS = old2)
  }
})

test("commercial seed dependency failure is visible and logged without losing the ordinary plan", async () => {
  const oldMode = process.env.ROUTE_COMMERCIAL_MODE,
    oldRow = { ...db[1] },
    oldNow = Date.now,
    oldWarn = console.warn,
    logged = []
  try {
    Object.assign(db[1], { price: null, priceRaw: null, priceStatus: null })
    const loads = [A, { ...B, priceRub: null, priceStatus: "UNKNOWN" }, C]
    const call = async (enabled) => {
      let response
      const result = await requestServerPlan({ ...opts(loads), commercialMode: enabled }, async (_url, init) => {
        response = await POST({ json: async () => JSON.parse(init.body) })
        return { ok: response.status === 200, status: response.status, json: async () => response.body }
      })
      return { response, result }
    }
    delete process.env.ROUTE_COMMERCIAL_MODE
    const off = await call(false)
    process.env.ROUTE_COMMERCIAL_MODE = "1"
    console.warn = (...v) => logged.push(v)
    Date.now = () => {
      if (new Error().stack?.includes("commercial-sequential-seeds")) throw Error("PRIVATE_VALUE")
      return oldNow()
    }
    const on = await call(true)
    assert.equal(on.response.status, 200)
    assert.deepEqual(
      on.response.body.perVehicle[0].variants.map((p) => p.orderIds),
      off.response.body.perVehicle[0].variants.map((p) => p.orderIds)
    )
    assert.deepEqual(
      on.response.body.perVehicle[0].recommended.economics,
      off.response.body.perVehicle[0].recommended.economics
    )
    assert.equal(on.response.body.commercial.commercialSeedError.code, "commercial_seed_failed")
    assert.equal(on.result.commercial.commercialSeedError.code, "commercial_seed_failed")
    assert.match(JSON.stringify(logged), /commercial_seed_failed/)
    assert.doesNotMatch(JSON.stringify([logged, on.response.body.commercial.commercialSeedError]), /PRIVATE_VALUE/)
  } finally {
    Date.now = oldNow
    console.warn = oldWarn
    Object.assign(db[1], oldRow)
    oldMode === undefined ? delete process.env.ROUTE_COMMERCIAL_MODE : (process.env.ROUTE_COMMERCIAL_MODE = oldMode)
  }
})

test("recalc controls handshake follows its own flag without logist actions", async () => {
  const recalc = process.env.ROUTE_LEG_RECALC,
    actions = process.env.ROUTE_LOGIST_ACTIONS
  try {
    delete process.env.ROUTE_LOGIST_ACTIONS
    const call = async () =>
      requestServerPlan(opts(ui), async (_url, init) => {
        const response = await POST({ json: async () => JSON.parse(init.body) })
        return { ok: response.status === 200, status: response.status, json: async () => response.body }
      })
    delete process.env.ROUTE_LEG_RECALC
    const off = await call()
    assert.ok(off.variants.length)
    assert.equal(off.variants[0].route.recalculation, undefined)
    process.env.ROUTE_LEG_RECALC = "1"
    const on = await call()
    assert.ok(on.variants.length)
    assert.equal(on.variants[0].route.recalculation.planStartAt, nowIso)
    assert.equal(on.actions, undefined)
  } finally {
    recalc === undefined ? delete process.env.ROUTE_LEG_RECALC : (process.env.ROUTE_LEG_RECALC = recalc)
    actions === undefined ? delete process.env.ROUTE_LOGIST_ACTIONS : (process.env.ROUTE_LOGIST_ACTIONS = actions)
  }
})

test("v5 agreed client price is reproduced by real synthetic service snapshot", async () => {
  const { runRecalculateOperation } = await import("../lib/routing/recalculate-operation.ts")
  const { loadRecalculationSnapshot } = await import("../lib/routing/service.ts")
  const old = process.env.ROUTE_LEG_RECALC
  try {
    process.env.ROUTE_LEG_RECALC = "1"
    let response, body
    const outcome = await requestServerPlan(
      { ...opts(ui), keepIds: [B.id], agreedPrices: { [B.id]: 80000 } },
      async (_url, init) => {
        body = JSON.parse(init.body)
        response = await POST({ json: async () => body })
        return { ok: response.status === 200, status: response.status, json: async () => response.body }
      }
    )
    const original = response.body.perVehicle[0].recommended
    assert.ok(original)
    assert.deepEqual(body.agreedPrices, [{ id: "B", amount: 80000 }])
    const meta = outcome.variants[0].route.recalculation
    assert.deepEqual(meta.agreedPrices, body.agreedPrices)
    assert.deepEqual(meta.keepIds, body.keepIds)
    const moves = original.stops.filter((s) => s.kind === "load" || s.kind === "unload"),
      idx = moves.findIndex((s) => s.kind === "unload")
    const raw = {
      vehicleId: original.vehicleId,
      selectedIds: body.selectedIds,
      planStartAt: response.body.planStartAt,
      planOptions: meta.planOptions,
      operations: moves.map(({ kind, orderId }) => ({ kind, orderId })),
      confirmed: moves
        .slice(0, idx + 1)
        .map(({ kind, orderId, startAt, endAt }) => ({ kind, orderId, startAt, endAt })),
      rejectedIds: [],
      includeReturn: true,
    }
    const deps = { now: () => new Date(fixed + 60000), load: loadRecalculationSnapshot },
      scope = { organizationId: "synthetic", userId: "u" }
    const withRate = await runRecalculateOperation(
      { ...raw, keepIds: meta.keepIds, agreedPrices: meta.agreedPrices },
      scope,
      deps
    )
    assert.equal(withRate.status, 200, JSON.stringify(withRate))
    assert.equal(withRate.body.before.net, original.economics.netCommittedRub)
    assert.equal(withRate.body.after.net, original.economics.netCommittedRub)
    assert.deepEqual(withRate.body.clientRateSources, [
      { id: "B", amount: 80000, source: "указано логистом в запросе" },
    ])
    assert.equal(withRate.body.plan.orderRevenues.find((x) => x.orderId === "B").source, "user_entered")
    const noRate = await runRecalculateOperation(raw, scope, deps)
    assert.equal(noRate.status, 200, JSON.stringify(noRate))
    assert.equal(noRate.body.before.net, withRate.body.before.net + 20000)
    for (const amount of ["80000", 0, -1, null, NaN, Infinity, 2147483648]) {
      const invalid = await runRecalculateOperation(
        { ...raw, keepIds: ["B"], agreedPrices: [{ id: "B", amount }] },
        scope,
        deps
      )
      assert.equal(invalid.body.code, "prefix_infeasible")
    }
    const missing = await runRecalculateOperation(
      {
        ...raw,
        selectedIds: [...raw.selectedIds, "foreign"],
        keepIds: ["foreign"],
        agreedPrices: [{ id: "foreign", amount: 1 }],
      },
      scope,
      deps
    )
    assert.equal(missing.body.code, "prefix_infeasible")
    const foreign = await runRecalculateOperation(
      { ...raw, keepIds: ["B"], agreedPrices: [{ id: "B", amount: 80000 }] },
      { ...scope, organizationId: "foreign" },
      deps
    )
    assert.equal(foreign.body.code, "prefix_infeasible")
    console.log(
      "V5-RATES",
      JSON.stringify({
        main: original.economics.netCommittedRub,
        withRate: withRate.body.after.net,
        withoutRate: noRate.body.before.net,
        source: withRate.body.clientRateSources,
      })
    )
  } finally {
    old === undefined ? delete process.env.ROUTE_LEG_RECALC : (process.env.ROUTE_LEG_RECALC = old)
  }
})

test("v7 real service response includes skipped seed budget only at saturation", async () => {
  const { planForOrganisation } = await import("../lib/routing/service.ts")
  const { parsePlanRequest } = await import("../lib/routing/api.ts")
  const old = { ...db[1] },
    flag = process.env.ROUTE_COMMERCIAL_MODE
  try {
    Object.assign(db[1], { price: null, priceRaw: null, priceStatus: null })
    process.env.ROUTE_COMMERCIAL_MODE = "1"
    const params = parsePlanRequest(
      {
        source: "both",
        selectedIds: ["A", "B", "C"],
        vehicleId: "truck",
        poolLimit: 3,
        horizonHours: 168,
        start: { city: m.city, point: m.point },
        destination: { city: m.city, point: m.point },
        startRadiusKm: 300,
        detourKm: 400,
      },
      new Date()
    )
    const run = (cap) =>
      planForOrganisation({
        ...params,
        organisationId: "synthetic",
        geocodeMissing: false,
        commercialMode: true,
        onPreparedPlanInput: (input) => {
          input.testStateCaps = { sequential: cap, consolidated: cap }
        },
      })
    const saturated = await run(1),
      unlimited = await run(1000)
    const budget = saturated.commercial?.seedBudget
    assert.ok(budget, JSON.stringify(saturated.commercial))
    assert.equal(budget.seedCap, 0)
    assert.equal(budget.seedUsed, 0)
    assert.ok(
      budget.commercialSeedsSkipped.some(
        (x) =>
          x.generator === "sequential" &&
          x.budget === 1 &&
          x.used >= 1 &&
          x.returnMode &&
          x.reason === "бюджет исчерпан обычным поиском"
      )
    )
    assert.ok(unlimited.commercial?.seedBudget.seedCap > 0)
    assert.equal("commercialSeedsSkipped" in unlimited.commercial.seedBudget, false)
    console.log(
      "V7-SERVICE-RESPONSE",
      JSON.stringify({ commercial: { seedBudget: { commercialSeedsSkipped: budget.commercialSeedsSkipped } } })
    )
  } finally {
    Object.assign(db[1], old)
    flag === undefined ? delete process.env.ROUTE_COMMERCIAL_MODE : (process.env.ROUTE_COMMERCIAL_MODE = flag)
  }
})
