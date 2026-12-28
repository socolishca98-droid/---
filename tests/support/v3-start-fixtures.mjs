import { m, spec, vehicle as row, fleet, nowIso } from "./economics-abc-fixture.mjs"
import { orderFromAtiRow, vehicleFromRow, settingsFromOrg, regionsFromRows } from "../../lib/routing/adapter.ts"
import { planVehicle } from "../../lib/routing/index.ts"
const now = new Date(nowIso),
  point = { ...m, id: `point:${m.point.lat.toFixed(6)},${m.point.lng.toFixed(6)}` }
export const vehicle = vehicleFromRow({ ...row, organisationId: "synthetic" }, point, fleet, "Москва")
vehicle.returnBase = point
vehicle.cost.fuelPricePerL = 70
export const settings = {
  ...settingsFromOrg(fleet),
  maxRouteHours: 168,
  startRadiusKm: 300,
  pickupDetourKm: 400,
  minContributionPerKm: 0,
}
export const regions = regionsFromRows(["Москва", "Рязанская", "Нижегородская"])
export const orders = spec.map(
  ([id, from, to, distance, loadingDate]) =>
    orderFromAtiRow(
      {
        id: "cache-" + id,
        atiLoadId: id,
        organisationId: "synthetic",
        routeFrom: from.city,
        routeTo: to.city,
        distance,
        weight: 8000,
        volume: 20,
        truckType: "Тент",
        price: 100000,
        priceStatus: "CONFIRMED",
        loadingDate,
        unloadingDate: null,
      },
      new Map(),
      undefined,
      { pickup: from, delivery: to }
    ).order
)
export const input = {
  orders,
  vehicles: [vehicle],
  settings,
  regions,
  now,
  requestBudget: 0,
  fetchImpl: async () => {
    throw Error("network forbidden")
  },
}
export async function fixtureResults() {
  const old = Date.now
  Date.now = () => new Date(nowIso).getTime()
  try {
    return await Promise.all([
      planVehicle({ ...input, orders: [orders[0], orders[2]] }, vehicle),
      planVehicle({ ...input, settings: { ...settings, returnMode: "free", consolidationEnabled: false } }, vehicle),
      planVehicle({ ...input, settings: { ...settings, returnMode: "required" } }, vehicle),
    ])
  } finally {
    Date.now = old
  }
}
