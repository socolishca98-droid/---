import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { makeConsolidatedCase, placeOf } from "./consolidated-fixtures.mjs"

const R = createRequire(import.meta.url)("../.test-build/lib/routing/index.js")
const NOW = new Date("2026-11-02T05:00:00Z")

function fixture() {
  const tile = makeConsolidatedCase(1, "same-origin")
  const base = placeOf("Ярославль"),
    far = placeOf("Москва")
  const vehicle = { ...tile.vehicle, homeBase: base, returnBase: base }
  const orders = [0, 1].map((i) => ({
    ...tile.orders[i],
    id: `open-${i}`,
    pickup: base,
    delivery: far,
    weightKg: 1000,
    volumeM3: 5,
    exchangeKm: null,
    rate: { amount: 300000, status: "CONFIRMED" },
    window: { pickup: {}, delivery: {} },
  }))
  const settings = {
    ...tile.settings,
    returnMode: "preferred",
    maxLegs: 2,
    maxConcurrentOrders: 2,
    maxRouteHours: 16,
    preparationHours: 0,
    minHandlingHours: 1,
    handlingHoursPerTon: 0,
    openingHour: 0,
    drivingLimitHours: 100,
    restHours: 0,
    startRadiusKm: 100000,
    pickupDetourKm: 100000,
  }
  const distance = {
    segment(a, b, mode) {
      const km = a.id === b.id ? 0 : a.id === base.id ? 300 : 1000
      return {
        km,
        hours: km / (mode === "loaded" ? 55 : 60),
        osrmHours: null,
        source: "osrm",
        confidence: "measured",
        tollsRub: null,
      }
    },
  }
  const stats = {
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
  }
  return { orders, vehicle, settings, distance, stats, now: NOW }
}

test("эталон проверяет открытый рейс, даже если круг не укладывается в срок", () => {
  const context = fixture()
  const sequential = R.referenceSequential(context).best
  const consolidated = R.referenceConsolidated(context).best
  assert.ok(sequential && consolidated)
  assert.equal(sequential.returned.kind, "none")
  assert.equal(consolidated.returned.kind, "none")
})

test("предпочтительный возврат: сборка доступна без возврата, если круг не успевает", () => {
  const context = fixture()
  const found = R.searchConsolidated(context, { requiredIds: context.orders.map((o) => o.id) })
  assert.ok(found.some((plan) => plan.returned.kind === "none" && plan.orderIds.length === 2))
})

test("эталон ограничивает количество грузов одновременно, а не за весь рейс", () => {
  const context = fixture()
  const base = context.vehicle.homeBase
  context.orders = [0, 1, 2].map((i) => ({
    ...context.orders[0],
    id: `sequential-${i}`,
    pickup: base,
    delivery: base,
    rate: { amount: 100000, status: "CONFIRMED" },
  }))
  context.settings = { ...context.settings, returnMode: "required", maxLegs: 3, maxConcurrentOrders: 1 }
  const reference = R.referenceConsolidated(context).best
  assert.ok(reference)
  assert.equal(reference.orderIds.length, 3, "три груза можно везти по очереди")
})

test("открытая сборка может стать рекомендацией, если возвращающихся планов нет", () => {
  const context = fixture()
  const plans = [...R.searchSequential(context), ...R.searchConsolidated(context)]
  const result = R.rankVariants(plans, context.settings)
  assert.equal(result.recommended?.model, "consolidated")
  assert.equal(result.recommended?.returned.kind, "none")
  assert.equal(result.recommended?.orderIds.length, 2)
})

test("предпочтительный возврат сохраняет и закрытую, и открытую сборку", () => {
  const context = fixture()
  context.settings = { ...context.settings, maxRouteHours: 100 }
  const plans = R.searchConsolidated(context, { requiredIds: context.orders.map((o) => o.id) })
  assert.ok(plans.some((plan) => plan.returned.kind === "none"))
  assert.ok(plans.some((plan) => plan.returned.kind === "empty"))
})
