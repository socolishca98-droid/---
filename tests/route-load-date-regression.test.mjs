import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

// The fallback planner uses local calendar operations; pin the process zone.
process.env.TZ = "UTC"

const require = createRequire(import.meta.url)
const { isFresh } = require("../.test-build/lib/logist-mobile/route-builder.js")
const { orderFromAtiRow, placeFromCity, cityKey } = require("../.test-build/lib/routing/adapter.js")
const { preliminaryEligible, preliminaryPool } = require("../.test-build/lib/routing/preliminary-pool.js")

const now = new Date("2026-10-22T13:00:00.000Z")
const from = "2026-10-22T00:00:00.000Z"
const preliminaryRow = (patch = {}) => ({
  id: "cache-B",
  loadId: "B",
  organizationId: "test",
  availabilityOrigin: "external",
  status: "new",
  scannedAt: "2026-10-22T12:55:00Z",
  expiresAt: "2026-10-24T00:00:00Z",
  ...patch,
})
const places = new Map(
  [
    ["Москва", 55.7558, 37.6173],
    ["Рязань", 54.6269, 39.6916],
  ].map(([city, lat, lng]) => [cityKey(city), placeFromCity({ city, lat, lng })])
)

test("a known pickup start 13 hours ago is not proof that pickup ended", () => {
  const { order } = orderFromAtiRow(
    {
      atiLoadId: "B",
      organisationId: "test",
      routeFrom: "Москва",
      routeTo: "Рязань",
      loadingDate: from,
      distance: 200,
      weight: 1000,
      price: 40000,
    },
    places
  )
  assert.ok(order)
  assert.deepEqual(order.window.pickup, { from })
  assert.equal(isFresh({ loadingDate: from }, now), false) // legacy mode only
  assert.equal(preliminaryEligible(preliminaryRow({ loadingDate: from }), now), true)
})

test("a pickup start exactly 12 hours ago is not an expiry boundary", () => {
  const loadingDate = "2026-10-22T01:00:00.000Z"
  assert.equal(isFresh({ loadingDate }, now), false) // legacy mode only
  assert.equal(preliminaryEligible(preliminaryRow({ loadingDate }), now), true)
})

test("a pickup start 23 hours 59 minutes ago is not an expiry boundary", () => {
  const at = new Date("2026-10-22T23:59:00.000Z")
  assert.equal(isFresh({ loadingDate: from }, at), false) // legacy mode only
  assert.equal(preliminaryEligible(preliminaryRow({ loadingDate: from }), at), true)
})

const { requestServerPlan } = require("../.test-build/lib/routing/client.js")
const R = require("../.test-build/lib/routing/index.js")
const cityRows = [
  { city: "Москва", region: "Москва", lat: 55.7558, lng: 37.6173 },
  { city: "Рязань", region: "Рязанская область", lat: 54.6269, lng: 39.6916 },
  { city: "Нижний Новгород", region: "Нижегородская область", lat: 56.3269, lng: 44.0059 },
]
const chainPlaces = new Map(cityRows.map((row) => [cityKey(row.city), placeFromCity(row)]))
const point = (city) => chainPlaces.get(cityKey(city)).point
const chain = [
  ["A", "Москва", "Рязань", 200],
  ["B", "Рязань", "Нижний Новгород", 400],
  ["C", "Нижний Новгород", "Москва", 430],
].map(([id, fromCity, toCity, distanceKm]) => ({
  id,
  loadId: id,
  organizationId: "test",
  availabilityOrigin: "external",
  fromCity,
  toCity,
  distanceKm,
  fromPoint: point(fromCity),
  toPoint: point(toCity),
  weightKg: 5000,
  volumeM3: 20,
  cargoType: "Палеты",
  truckType: "Тент",
  priceRub: 100000,
  priceWithNds: null,
  firmName: "test",
  firmUrl: null,
  contactPhone: null,
  status: "new",
  scannedAt: "2026-10-22T12:55:00.000Z",
  expiresAt: "2026-10-23T00:00:00.000Z",
  loadingDate: id === "B" ? "2026-10-21T20:00:00.000Z" : null,
}))
const options = {
  startCity: "Москва",
  startPoint: point("Москва"),
  loads: chain,
  now,
  maxHours: 120,
  vehicles: [
    {
      id: "truck",
      plate: "test",
      type: "Тент",
      capacity: 20000,
      volume: 90,
      status: "available",
      fuelConsumptionPer100: 30,
    },
  ],
  fuelPriceRubPerL: 62,
  startRadiusKm: 10,
  detourKm: 10,
  minProfitPerKm: 0,
}

test("server adapter and offline search can build the complete three-load chain", async () => {
  const orders = chain.map(
    (load) =>
      orderFromAtiRow(
        {
          atiLoadId: load.loadId,
          organisationId: "test",
          routeFrom: load.fromCity,
          routeTo: load.toCity,
          loadingDate: load.loadingDate,
          distance: load.distanceKm,
          weight: load.weightKg,
          volume: load.volumeM3,
          truckType: load.truckType,
          price: load.priceRub,
        },
        chainPlaces
      ).order
  )
  assert.deepEqual(orders[1].window.pickup, { from: "2026-10-21T20:00:00.000Z" })
  const base = chainPlaces.get(cityKey("Москва"))
  const vehicle = {
    id: "truck",
    organisationId: "test",
    plate: "test",
    homeBase: base,
    capacityKg: 20000,
    capacityM3: 90,
    body: ["tent"],
    consumptionLPer100: 30,
    status: "available",
    cost: {
      fuelPricePerL: 62,
      driverPay: { kind: "perShift", perShift: 0 },
      maintenancePerKm: 0,
      tiresPerKm: 0,
      tollsPerKm: 0,
      otherPerKm: 0,
      fixedPerDay: 0,
    },
  }
  const settings = {
    ...R.DEFAULT_SETTINGS,
    maxRouteHours: 120,
    startRadiusKm: 10,
    detourBaseKm: 10,
    minContributionPerKm: 0,
  }
  const result = await R.planVehicle(
    {
      orders,
      vehicles: [vehicle],
      settings,
      regions: [],
      now,
      fetchImpl: () => {
        throw new Error("unexpected network request")
      },
    },
    vehicle
  )
  const complete = result.variants.find(
    (plan) =>
      plan.stops
        .filter((stop) => stop.kind === "load")
        .map((stop) => stop.orderId)
        .join(",") === "A,B,C"
  )
  assert.ok(complete, JSON.stringify(result.variants.map((plan) => plan.orderIds)))
  assert.equal(complete.returned.kind, "loaded")
  assert.equal(R.validatePlan(complete, orders, vehicle, settings).ok, true)
})

test("client filter forwards recently observed B to server", async () => {
  const filtered = preliminaryPool(chain, now)
  let sent
  await requestServerPlan(
    {
      ...options,
      preliminaryMode: true,
      preliminaryOrganizationId: "test",
      preliminaryUserId: "u",
      preliminarySession: {},
      loads: filtered,
    },
    async (_url, init) => {
      sent = JSON.parse(init.body)
      return { ok: false, status: 400, json: async () => ({ message: "test" }) }
    }
  )
  assert.ok(sent.selectedIds.includes("B"), JSON.stringify(sent.selectedIds))
})

test("offline fallback can use recently observed B", async () => {
  const filtered = preliminaryPool(chain, now)
  const scoped = {
    ...options,
    startCity: "Рязань",
    startPoint: point("Рязань"),
    allowOneWay: true,
    preliminaryMode: true,
    preliminaryOrganizationId: "test",
    preliminaryUserId: "u",
    preliminarySession: {},
    loads: filtered.filter((load) => load.loadId === "B"),
  }
  await requestServerPlan(scoped, async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: false, preliminaryMode: true, preliminaryOrganizationId: "test", preliminaryUserId: "u" }),
  }))
  const result = await requestServerPlan(scoped, async () => {
    throw new Error("offline")
  })
  assert.equal(result.origin, "local")
  assert.ok(
    result.variants.some((variant) => variant.route.legs.some((leg) => leg.load.id === "B")),
    JSON.stringify(result.variants.map((variant) => variant.route.legs.map((leg) => leg.load.id)))
  )
})

test("technical cache expiry is separate and inclusive at the boundary", () => {
  const row = { loadingDate: null, expiresAt: now.toISOString() }
  assert.equal(isFresh(row, now), true) // legacy isFresh does not inspect retention
  assert.equal(
    preliminaryEligible(preliminaryRow({ ...row, expiresAt: new Date(now.getTime() + 1).toISOString() }), now),
    true
  )
  assert.equal(preliminaryEligible(preliminaryRow(row), now), false) // equality is expired
  assert.equal(preliminaryEligible(preliminaryRow({ ...row, expiresAt: "invalid" }), now), false)
})

test("missing and invalid dates do not become a confirmed start in the adapter", () => {
  for (const loadingDate of [null, "bad date"]) {
    const { order } = orderFromAtiRow(
      {
        atiLoadId: "U",
        organisationId: "test",
        routeFrom: "Москва",
        routeTo: "Рязань",
        loadingDate,
        distance: 200,
        weight: 1000,
        price: 40000,
      },
      places
    )
    assert.deepEqual(order.window.pickup, {})
    assert.equal(isFresh({ loadingDate, expiresAt: "2026-10-23T00:00:00Z" }, now), true)
  }
})

test("a future start is retained and absolute offsets preserve the instant", () => {
  const { order } = orderFromAtiRow(
    {
      atiLoadId: "F",
      organisationId: "test",
      routeFrom: "Москва",
      routeTo: "Рязань",
      loadingDate: "2026-10-23T03:00:00+03:00",
      distance: 200,
      weight: 1000,
      price: 40000,
    },
    places
  )
  assert.equal(order.window.pickup.from, "2026-10-23T00:00:00.000Z")
  assert.equal(isFresh({ loadingDate: order.window.pickup.from, expiresAt: "2026-10-24T00:00:00Z" }, now), true)
})

test("a confirmed expired pickup end is excluded by the server at planning time", () => {
  const order = {
    id: "expired",
    organisationId: "test",
    window: { pickup: { from: "2026-10-21T00:00:00Z", to: "2026-10-22T12:00:00Z" }, delivery: {} },
  }
  assert.equal(R.filterOrders([order], "test", now).length, 0)
  assert.equal(
    R.filterOrders([{ ...order, window: { ...order.window, pickup: { to: now.toISOString() } } }], "test", now).length,
    1
  )
})

test("fallback respects rejected status and explicit exclusions", async () => {
  const one = chain[0]
  const run = (load, excludeIds = []) =>
    requestServerPlan({ ...options, loads: [load], excludeIds }, async () => {
      throw new Error("offline")
    })
  assert.ok((await run(one)).variants.some((v) => v.route.legs.some((leg) => leg.load.id === "A")))
  assert.equal((await run({ ...one, status: "rejected" })).variants.length, 0)
  assert.equal((await run(one, ["A"])).variants.length, 0)
})

test("fallback does not plan a cache record past its technical expiry", async () => {
  const expired = { ...chain[0], expiresAt: "2026-10-22T12:59:00Z" }
  const scoped = {
    ...options,
    preliminaryMode: true,
    preliminaryOrganizationId: "test",
    preliminaryUserId: "u",
    preliminarySession: {},
    loads: [expired],
  }
  await requestServerPlan(scoped, async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: false, preliminaryMode: true, preliminaryOrganizationId: "test", preliminaryUserId: "u" }),
  }))
  const result = await requestServerPlan(scoped, async () => {
    throw new Error("offline")
  })
  assert.equal(result.variants.length, 0)
})

test("server includes a confirmed upper bound at equality", () => {
  const order = { id: "equal", organisationId: "test", window: { pickup: { to: now.toISOString() }, delivery: {} } }
  assert.equal(R.filterOrders([order], "test", now).length, 1)
})

test("server rejects an inverted confirmed pickup interval", () => {
  const order = {
    id: "inverted",
    organisationId: "test",
    window: { pickup: { from: "2026-10-24T00:00:00Z", to: "2026-10-23T00:00:00Z" }, delivery: {} },
  }
  assert.equal(R.filterOrders([order], "test", now).length, 0)
})

test("Moscow's local clock is on the next calendar day while UTC is still on the previous day", () => {
  const at = new Date("2026-10-22T21:30:00.000Z")
  assert.match(R.formatLocal(at, { timeZone: "Europe/Moscow" }), /^23\.10, 00:30/)
  assert.match(R.formatLocal(at, { timeZone: "Asia/Yekaterinburg" }), /^23\.10, 02:30/)
})

test("a synthetic multi-day pickup interval remains eligible until its end", () => {
  const order = {
    id: "interval",
    organisationId: "test",
    window: { pickup: { from: "2026-10-21T00:00:00Z", to: "2026-10-23T00:00:00Z" }, delivery: {} },
  }
  assert.equal(R.filterOrders([order], "test", now).length, 1)
})

test("a fresh observation does not reopen a confirmed expired interval", () => {
  const order = {
    id: "expired-reobserved",
    organisationId: "test",
    scannedAt: "2026-10-22T12:55:00Z",
    window: { pickup: { from: "2026-10-21T00:00:00Z", to: "2026-10-22T12:00:00Z" }, delivery: {} },
  }
  assert.equal(R.filterOrders([order], "test", now).length, 0)
})
