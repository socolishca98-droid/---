// Synthetic deterministic inputs for the before/after request contract.
import { input, orders, vehicle, settings, regions } from "./v3-start-fixtures.mjs"
import { DistanceEngine } from "../../lib/routing/distance.ts"
import { materialize } from "../../lib/routing/builder.ts"
export async function noRateResult(run) {
  const context = {
    orders,
    vehicle,
    settings,
    now: input.now,
    distance: new DistanceEngine({ regions, requestBudget: 0 }),
    stats: { truncations: [] },
  }
  const operations = [orders[0], orders[2]].flatMap((order) => [
    { kind: "load", orderId: order.id },
    { kind: "unload", orderId: order.id },
  ])
  const plan = materialize(
    context,
    operations.map((op) => ({ kind: op.kind, order: orders.find((order) => order.id === op.orderId) })),
    { model: "consolidated", includeReturn: true, exact: false }
  ).plan
  const confirmed = plan.stops
    .slice(0, 2)
    .map((s) => ({ kind: s.kind, orderId: s.orderId, startAt: s.startAt.toISOString(), endAt: s.endAt.toISOString() }))
  const raw = {
    vehicleId: vehicle.id,
    selectedIds: orders.map((o) => o.id),
    planStartAt: input.now.toISOString(),
    operations,
    confirmed,
    rejectedIds: ["C"],
    includeReturn: true,
  }
  return run(
    raw,
    { organizationId: "synthetic", userId: "u" },
    {
      now: () => new Date(input.now),
      load: async () => ({
        input,
        distances: new Map([[vehicle.id, new DistanceEngine({ regions, requestBudget: 0 })]]),
      }),
    }
  )
}
