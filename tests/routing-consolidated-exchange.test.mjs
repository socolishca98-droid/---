import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { makeConsolidatedCase, REGIONS } from "./consolidated-fixtures.mjs"
const R = createRequire(import.meta.url)("../.test-build/lib/routing/index.js")

test("сборка: километраж объявления не применяется к чужому участку между остановками", () => {
  const tile = makeConsolidatedCase(2, "scattered")
  const orders = tile.orders
    .slice(0, 3)
    .map((order, index) => ({ ...order, exchangeKm: [20, 800, 60][(2 + index) % 3] }))
  const settings = {
    ...tile.settings,
    maxLegs: 3,
    startRadiusKm: 100000,
    pickupDetourKm: 100000,
    maxRouteHours: 300,
    returnMode: "required",
  }
  const context = {
    orders,
    settings,
    vehicle: tile.vehicle,
    distance: new R.DistanceEngine({ regions: REGIONS }),
    now: new Date("2026-11-02T05:00:00Z"),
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
  const found = R.searchConsolidated(context).sort(
    (a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub
  )[0]
  const reference = R.referenceConsolidated(context).best
  assert.ok(found && reference)
  assert.equal(
    found.economics.netCommittedRub,
    reference.economics.netCommittedRub,
    "полный перебор операций учитывает километраж конкретного груза только на его прямом плече"
  )
  assert.ok(R.validatePlan(found, orders, tile.vehicle, settings).ok)
})

test("сборные маршруты с индивидуальными километрами сверяются с полным перебором операций", () => {
  let checked = 0
  for (let seed = 1; seed <= 36; seed += 1) {
    const tile = makeConsolidatedCase(seed, ["corridor", "same-origin", "scattered"][seed % 3])
    const orders = tile.orders.slice(0, 3).map((order, index) => ({
      ...order,
      exchangeKm: [20, 800, 60][(seed + index) % 3],
    }))
    const settings = {
      ...tile.settings,
      maxLegs: 3,
      startRadiusKm: 100000,
      pickupDetourKm: 100000,
      maxRouteHours: 300,
      returnMode: "required",
    }
    const context = {
      orders,
      settings,
      vehicle: tile.vehicle,
      distance: new R.DistanceEngine({ regions: REGIONS }),
      now: new Date("2026-11-02T05:00:00Z"),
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
    const reference = R.referenceConsolidated(context).best
    if (!reference) continue
    const found = R.searchConsolidated(context).sort(
      (a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub
    )[0]
    assert.ok(found, `seed ${seed}: эталон нашёл сборный маршрут`)
    assert.ok(
      found.economics.netCommittedRub >= reference.economics.netCommittedRub - 1,
      `seed ${seed}: ${found.economics.netCommittedRub} против ${reference.economics.netCommittedRub}`
    )
    checked++
  }
  assert.ok(checked >= 25, `проверено слишком мало сценариев: ${checked}`)
})
