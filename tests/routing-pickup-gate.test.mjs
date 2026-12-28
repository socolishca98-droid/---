import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const { REGIONS, makeConsolidatedCase } = await import("./consolidated-fixtures.mjs")
const { planVehicle, DistanceEngine, validatePlan } = await import("../lib/routing/index.ts")
const { pickupFeasibility } = await import("../lib/routing/builder.ts")
const { insertionBeam } = await import("../lib/routing/insertion-beam.ts")
const now = new Date("2026-11-02T05:00:00.000Z")
function check(plan, tile) {
  const context = {
    orders: tile.orders,
    vehicle: tile.vehicle,
    settings: tile.settings,
    now,
    distance: new DistanceEngine({ regions: REGIONS, requestBudget: 0 }),
    stats: { truncations: [] },
  }
  assert.ok(validatePlan(plan, tile.orders, tile.vehicle, tile.settings).ok)
  let place = tile.vehicle.homeBase,
    first = true
  const onboard = new Map()
  for (const stop of plan.stops) {
    if (stop.kind === "return") break
    const order = tile.orders.find((o) => o.id === stop.orderId)
    assert.ok(order)
    if (stop.kind === "load") {
      const km =
        place.id === order.pickup.id
          ? 0
          : context.distance.segment(place, order.pickup, onboard.size ? "loaded" : "deadhead").km
      const radius = first ? tile.settings.startRadiusKm : tile.settings.pickupDetourKm
      if (radius !== undefined) assert.ok(km <= radius + 1e-6, `${order.id}: ${km} > ${radius}`)
      if (order.availabilityExpiresAt) assert.ok(new Date(stop.startAt) < new Date(order.availabilityExpiresAt))
      if (order.window.pickup.to) assert.ok(new Date(stop.startAt) <= new Date(order.window.pickup.to))
      assert.ok(
        (new Date(stop.startAt) - new Date(plan.schedule.startAt)) / 3600000 <= tile.settings.maxRouteHours + 1e-6
      )
      assert.equal(
        pickupFeasibility(context, { order, first, legKm: km, startAt: stop.startAt, onboard: [...onboard.values()] }),
        null,
        `${order.id} ${km} km`
      )
      onboard.set(order.id, order)
      first = false
    } else onboard.delete(order.id)
    place = stop.place
  }
  assert.equal(onboard.size, 0)
}
test("pickup gate: 30 synthetic routing cases; every returned plan obeys pickup and validator constraints", async () => {
  let checked = 0
  for (const kind of ["same-origin", "corridor", "scattered"])
    for (let seed = 1; seed <= 10; seed++) {
      const tile = makeConsolidatedCase(seed, kind)
      const result = await planVehicle(
        {
          orders: tile.orders,
          vehicles: [tile.vehicle],
          settings: tile.settings,
          regions: REGIONS,
          now,
          requestBudget: 0,
        },
        tile.vehicle
      )
      for (const plan of result.variants) {
        check(plan, tile)
        checked++
      }
    }
  assert.ok(checked > 0)
  console.log("PICKUP-PROPERTY", JSON.stringify({ fixtures: 30, checked }))
})
test("beam and materialization cannot admit pickup outside zero radius", async () => {
  const tile = makeConsolidatedCase(3, "same-origin")
  tile.settings = { ...tile.settings, startRadiusKm: 0, pickupDetourKm: 0 }
  const result = await planVehicle(
    { orders: tile.orders, vehicles: [tile.vehicle], settings: tile.settings, regions: REGIONS, now, requestBudget: 0 },
    tile.vehicle
  )
  const context = {
    orders: tile.orders,
    vehicle: tile.vehicle,
    settings: tile.settings,
    now,
    distance: new DistanceEngine({ regions: REGIONS, requestBudget: 0 }),
    stats: { truncations: [] },
  }
  const beams = insertionBeam(context, [result.variants], tile.orders)
  for (const plan of [...result.variants, ...beams]) check(plan, tile)
  const away = tile.orders.find((o) => o.pickup.id !== tile.vehicle.homeBase.id)
  assert.ok(away)
  assert.match(pickupFeasibility(context, { order: away, first: true, legKm: 1, startAt: now, onboard: [] }), /радиус/)
  console.log("BEAM-ZERO-RADIUS", JSON.stringify({ variants: result.variants.length, beam: beams.length }))
})
