import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { makeCase, placeOf } from "./routing-fixtures.mjs"

const R = createRequire(import.meta.url)("../.test-build/lib/routing/index.js")
const NOW = new Date("2026-11-02T05:00:00.000Z")

// The exchange's distances belong to individual loads; the mocked road home
// is longer. This can also occur with directional routes and mixed data sources.
function fixture(mode) {
  const tile = makeCase(1),
    start = placeOf("Ярославль"),
    distant = placeOf("Москва")
  const vehicle = { ...tile.vehicle, homeBase: start, returnBase: start }
  const mk = (id, pickup, delivery, exchangeKm) => ({
    ...tile.orders[0],
    id,
    pickup,
    delivery,
    exchangeKm,
    weightKg: 5000,
    volumeM3: 20,
    window: { pickup: {}, delivery: {} },
    rate: { amount: 200000, status: "CONFIRMED" },
  })
  const outbound = mk("outbound", start, distant, 400)
  const backhaul = mk("backhaul", distant, start, 450)
  const settings = {
    ...tile.settings,
    returnMode: mode,
    consolidationEnabled: false,
    maxLegs: 2,
    maxRouteHours: 24,
    preparationHours: 0,
    minHandlingHours: 1,
    handlingHoursPerTon: 0,
    startRadiusKm: 20,
    pickupDetourKm: 20,
    drivingLimitHours: 100,
    restHours: 0,
    openingHour: 0,
  }
  const store = {
    load: async (pairs) =>
      pairs
        .filter((p) => p.from === distant.id && p.to === start.id && p.mode === "deadhead")
        .map((p) => ({ ...p, km: 1200, source: "osrm", provider: "fixture", measuredAt: NOW })),
    save: async () => {},
  }
  return { vehicle, settings, orders: [outbound, backhaul], store }
}

test("префикс не отбрасывается лишь потому, что порожний возврат не влезает: обратный груз успевает", async () => {
  const { vehicle, settings, orders, store } = fixture("required")
  const result = await R.planVehicle({ orders, vehicles: [vehicle], settings, regions: [], now: NOW, store }, vehicle)
  assert.ok(result.recommended, "полный круг с обраткой возможен")
  assert.deepEqual(result.recommended.orderIds, ["outbound", "backhaul"])
  assert.equal(result.recommended.returned.kind, "loaded")
  assert.ok((result.recommended.schedule.endAt - result.recommended.schedule.startAt) / 3600000 <= 24)
  assert.ok(R.validatePlan(result.recommended, orders, vehicle, settings).ok)
})

test("предпочтительный возврат не скрывает допустимый открытый рейс, если полный не успевает", async () => {
  const { vehicle, settings, orders, store } = fixture("preferred")
  const result = await R.planVehicle(
    { orders: [orders[0]], vehicles: [vehicle], settings, regions: [], now: NOW, store },
    vehicle
  )
  assert.ok(result.variants.some((plan) => plan.returned.kind === "none" && plan.orderIds.includes("outbound")))
  assert.ok(result.variants.every((plan) => plan.returned.kind === "none"))
})

test("открытые цепочки не вытесняют подходящий круг перед детальным расчётом", async () => {
  const { vehicle, settings, orders, store } = fixture("preferred")
  const far = orders[0].delivery
  const extra = [0, 1, 2, 3].map((index) => ({
    ...orders[0],
    id: `local-${index}`,
    pickup: far,
    delivery: far,
    exchangeKm: null,
    rate: { amount: 1000000, status: "CONFIRMED" },
  }))
  const all = [...orders, ...extra]
  const distance = new R.DistanceEngine({ regions: [], store })
  await distance.prefetch([{ a: far, b: vehicle.homeBase, mode: "deadhead" }])
  const context = {
    orders: all,
    vehicle,
    settings: { ...settings, maxLegs: 6 },
    now: NOW,
    distance,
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
  const plans = R.searchSequential(context, { maxResults: 1, requiredIds: ["outbound"] })
  assert.ok(
    plans.some((plan) => plan.returned.kind === "loaded" && plan.orderIds.includes("backhaul")),
    "даже если самый денежный открытый вариант не успевает вернуться, круг сохраняется"
  )
  assert.ok(
    plans.some((plan) => plan.returned.kind === "none"),
    "открытый вариант остаётся отдельной альтернативой"
  )
  assert.ok(
    plans.every((plan) => plan.exact === false),
    "при урезании вариантов оптимум не доказан"
  )
})

test("при отборе готовых кругов учитывается отдых на обратном плече", async () => {
  const { vehicle, settings, orders } = fixture("required")
  const base = vehicle.homeBase,
    far = orders[0].delivery,
    near = placeOf("Кострома")
  const long = { ...orders[0], id: "long", exchangeKm: 450, rate: { amount: 1000000, status: "CONFIRMED" } }
  const short = { ...long, id: "short", delivery: near, exchangeKm: 100, rate: { amount: 100000, status: "CONFIRMED" } }
  const store = {
    load: async (pairs) =>
      pairs
        .filter((p) => p.mode === "deadhead" && p.to === base.id && (p.from === far.id || p.from === near.id))
        .map((p) => ({ ...p, km: 120, source: "osrm", provider: "fixture", measuredAt: NOW })),
    save: async () => {},
  }
  const distance = new R.DistanceEngine({ regions: [], store })
  await distance.prefetch([
    { a: far, b: base, mode: "deadhead" },
    { a: near, b: base, mode: "deadhead" },
  ])
  const context = {
    orders: [long, short],
    vehicle,
    settings: { ...settings, maxLegs: 1, maxRouteHours: 23, drivingLimitHours: 9, restHours: 11 },
    now: NOW,
    distance,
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
  const plans = R.searchSequential(context, { maxResults: 1 })
  assert.equal(plans.length, 1)
  assert.deepEqual(plans[0].orderIds, ["short"])
  assert.ok((plans[0].schedule.endAt - plans[0].schedule.startAt) / 3600000 <= 23)
})
