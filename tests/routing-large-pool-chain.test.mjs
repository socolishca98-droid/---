import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { makeCase, placeOf, REGIONS } from "./routing-fixtures.mjs"

const R = createRequire(import.meta.url)("../.test-build/lib/routing/index.js")
const NOW = new Date("2026-11-02T05:00:00.000Z")

function caseFor() {
  const tile = makeCase(1)
  const start = placeOf("Ярославль"),
    intermediate = placeOf("Москва"),
    far = placeOf("Воронеж")
  const vehicle = { ...tile.vehicle, homeBase: start, returnBase: start }
  const mk = (id, pickup, delivery, price, exchangeKm) => ({
    ...tile.orders[0],
    id,
    pickup,
    delivery,
    weightKg: 5000,
    volumeM3: 20,
    window: { pickup: {}, delivery: {} },
    rate: { amount: price, status: "CONFIRMED" },
    exchangeKm,
  })
  const outbound = mk("outbound", start, intermediate, 100000, null)
  const backhaul = mk("backhaul", intermediate, start, 80000, null)
  const distant = Array.from({ length: 14 }, (_, i) =>
    mk(`distant-${i}`, far, placeOf("Тула"), 1000000 + i * 100, null)
  )
  const settings = {
    ...tile.settings,
    consolidationEnabled: false,
    returnMode: "required",
    startRadiusKm: 30,
    pickupDetourKm: 50,
    maxRouteHours: 120,
    drivingLimitHours: 9,
    restHours: 11,
    maxLegs: 4,
  }
  return { vehicle, settings, orders: [...distant, outbound, backhaul] }
}

test("на большом пуле дорогие удалённые грузы не вытесняют первый груз и обратку", async () => {
  const { vehicle, settings, orders } = caseFor()
  const result = await R.planVehicle({ orders, vehicles: [vehicle], settings, regions: REGIONS, now: NOW }, vehicle)
  assert.ok(result.recommended, "нужно найти маршрут, а не показать пустой результат")
  assert.deepEqual(result.recommended.orderIds, ["outbound", "backhaul"])
  assert.equal(result.recommended.returned.kind, "loaded")
  assert.equal(R.validatePlan(result.recommended, orders, vehicle, settings).ok, true)
  assert.equal(result.recommended.exact, false, "на большом пуле не обещаем полный перебор")
})

test("последовательный поиск с почасовой оплатой не считает отдых рабочими часами", () => {
  const tile = makeCase(242)
  const vehicle = {
    ...tile.vehicle,
    cost: { ...tile.vehicle.cost, driverPay: { kind: "perHour", perHour: 2500 }, tollsPerKm: 0 },
  }
  const settings = {
    ...tile.settings,
    maxRouteHours: 180,
    drivingLimitHours: 9,
    restHours: 11,
    consolidationEnabled: false,
    startRadiusKm: 100000,
    returnMode: "required",
    openingHour: 0,
  }
  const context = {
    orders: tile.orders,
    vehicle,
    settings,
    now: NOW,
    distance: new R.DistanceEngine({ regions: REGIONS }),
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
  const found = R.searchSequential(context).sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub)[0]
  const reference = R.referenceSequential(context).best
  assert.ok(reference && found)
  assert.equal(
    found.economics.netCommittedRub,
    reference.economics.netCommittedRub,
    "сравнение с полным перебором последовательностей, без отсечения по меткам"
  )
})

test("на большом пуле согласованная обратка не теряется среди дорогих далёких грузов", async () => {
  const { vehicle, settings, orders } = caseFor()
  const result = await R.planVehicle(
    { orders, vehicles: [vehicle], settings, regions: REGIONS, now: NOW, requiredIds: ["backhaul"] },
    vehicle
  )
  assert.ok(result.recommended)
  assert.deepEqual(result.recommended.orderIds, ["outbound", "backhaul"])
})

test("отбор кандидатов сравнивает ставку за километр с полной суммой рейса", async () => {
  const { vehicle, settings, orders } = caseFor()
  const base = orders.find((o) => o.id === "outbound")
  const hourly = { ...base, id: "per-km", rate: { amount: 500, basis: "perKm", status: "CONFIRMED" } }
  const fixed = { ...base, id: "fixed", rate: { amount: 30000, status: "CONFIRMED" } }
  const result = await R.planVehicle(
    {
      orders: [...orders.filter((o) => o.id.startsWith("distant-")), fixed, hourly],
      vehicles: [vehicle],
      settings: { ...settings, maxLegs: 1 },
      regions: REGIONS,
      now: NOW,
      exactLimit: 3,
    },
    vehicle
  )
  assert.ok(result.recommended)
  assert.deepEqual(result.recommended.orderIds, ["per-km"])
  assert.ok(result.recommended.economics.revenue > 30000)
})

test("одинаковое направление с разным километражом объявлений не смешивает доход и пробег", async () => {
  const { vehicle, settings, orders } = caseFor()
  const original = orders.find((order) => order.id === "outbound")
  const fixed = {
    ...original,
    id: "short",
    exchangeKm: 100,
    rate: { amount: 500, basis: "perKm", status: "CONFIRMED" },
  }
  const long = { ...original, id: "long", exchangeKm: 600, rate: { amount: 500, basis: "perKm", status: "CONFIRMED" } }
  const result = await R.planVehicle(
    { orders: [fixed, long], vehicles: [vehicle], settings: { ...settings, maxLegs: 1 }, regions: REGIONS, now: NOW },
    vehicle
  )
  assert.ok(result.recommended)
  assert.deepEqual(result.recommended.orderIds, ["long"])
  assert.equal(result.recommended.economics.revenue, 300000)
  assert.equal(result.recommended.segments.find((segment) => segment.kind === "loaded").km, 600)
  assert.equal(result.recommended.segments.find((segment) => segment.kind === "loaded").source, "exchange")
})
