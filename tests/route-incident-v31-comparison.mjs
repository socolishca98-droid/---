// Run in either checked-out commit with the offline TypeScript resolver. All data are synthetic.
import { pathToFileURL } from "node:url"
import path from "node:path"
import assert from "node:assert/strict"
const m = (s) => import(pathToFileURL(path.resolve(s)).href)
const R = await m("lib/routing/index.ts")
const L = await m("lib/logist-mobile/route-builder.ts")
const V = await m("lib/routing/view.ts")
const now = new Date("2026-12-30T07:27:00.000Z")
const place = (id, lat, lng) => ({ id, city: id, region: null, point: { lat, lng }, timeZone: "Europe/Moscow" })
const start = place("База", 55.9, 38),
  pickup = place("Ногинск", 55.86, 38.44),
  delivery = place("Корюково", 56.1, 38.9)
const vehicle = {
  id: "v",
  organisationId: "org",
  plate: "TEST",
  homeBase: start,
  capacityKg: 5000,
  capacityM3: 40,
  body: ["tent"],
  consumptionLPer100: 20,
  status: "available",
  cost: {
    fuelPricePerL: 60,
    driverPay: { kind: "includedInPerKm" },
    maintenancePerKm: 5,
    tiresPerKm: 0,
    tollsPerKm: 0,
    otherPerKm: 0,
    fixedPerDay: 0,
  },
}
const fixture = [
  { id: "jan4", date: "2027-01-04T00:00:00+03:00", body: "tent", price: 32300 },
  { id: "jan6", date: "2027-01-06T00:00:00+03:00", body: "tent", price: 32300 },
  { id: "reefer", date: "2027-01-04T00:00:00+03:00", body: "reefer", price: 32300 },
  { id: "no-price", date: "2027-01-04T00:00:00+03:00", body: "tent", price: 0 },
  {
    id: "expired-window",
    date: "2026-12-30T00:00:00+03:00",
    to: "2026-12-30T09:00:00+03:00",
    body: "tent",
    price: 32300,
  },
]
for (const f of fixture) {
  const o = {
    id: f.id,
    organisationId: "org",
    pickup,
    delivery,
    weightKg: 3200,
    volumeM3: 15,
    bodyRequired: [f.body],
    window: { pickup: { from: f.date, ...(f.to ? { to: f.to } : {}) }, delivery: {} },
    rate: { amount: f.price, status: f.price ? "CONFIRMED" : "UNKNOWN", basis: "perTrip" },
    exchangeKm: 120,
  }
  const input = {
    orders: [o],
    vehicles: [vehicle],
    settings: { ...R.DEFAULT_SETTINGS, maxRouteHours: 168, returnMode: "free" },
    regions: [],
    now,
    osrmUrl: null,
    fallbackEndpoints: [],
    fetchImpl: async () => {
      throw Error("network forbidden")
    },
  }
  const result = await R.planVehicle(input, vehicle)
  assert.equal(
    result.variants.length,
    f.id === "jan4" ? 1 : f.id === "expired-window" ? (process.env.V31_BASELINE === "1" ? 1 : 0) : 0
  )
  console.log(
    JSON.stringify({
      id: f.id,
      uiFresh: L.isFresh({ loadingDate: f.date }, now),
      uiPrice: L.loadPrice({ priceRub: f.price }),
      filter: R.filterOrders([o], "org", now).length,
      compatible: R.compatible(o, vehicle),
      plans: result.variants.length,
      rejected: result.rejected,
      unpriced: result.unpriced,
      reason: V.serverFailureReason([result]),
    })
  )
}

// Same options; intercept the request rather than contacting a server. A hidden
// phone is not a reason to discard an ID when contactableOnly is disabled.
const { requestServerPlan } = await m("lib/routing/client.ts")
for (const contactableOnly of [false, true]) {
  let request
  await requestServerPlan(
    {
      startCity: "База",
      startPoint: start.point,
      vehicles: [vehicle],
      vehicleId: "v",
      loads: [{ id: "no-contact", loadId: "no-contact", status: "new", contactPhone: null, priceRub: 32300 }],
      contactableOnly,
      maxHours: 168,
    },
    async (_url, init) => {
      request = JSON.parse(init.body)
      return new Response(JSON.stringify({ readiness: { ok: false, blockers: ["synthetic"] } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }
  )
  assert.deepEqual(request.selectedIds, ["no-contact"])
  assert.equal(request.contactableOnly, contactableOnly)
  assert.equal(request.horizonHours, 168)
  console.log(
    JSON.stringify({
      id: "no-contact",
      contactableOnly,
      selected: request.selectedIds.length,
      horizonHours: request.horizonHours,
    })
  )
}
