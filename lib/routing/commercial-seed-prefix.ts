import { materialize, type BuildContext } from "./builder"
import { compatible } from "./compatibility"
import { validatePlan } from "./validator"
import { rateStatus } from "../pricing/status"
import type { LoadOrder } from "./types"

/** Experimental first-load prefix, NOT connected to the optimizer or API.
 * Any subsequent search must account for this materialization in its own
 * shared budget and use the normal validators on the complete route. */
export function materializeCommercialSeedPrefix(context: BuildContext, order: LoadOrder) {
  const status = rateStatus(order.rate)
  if (
    order.organisationId !== context.vehicle.organisationId ||
    order.rate.amount !== 0 ||
    (status !== "UNKNOWN" && status !== "NEGOTIATION_REQUIRED") ||
    context.orders.some((item) => item.id === order.id) ||
    !compatible(order, context.vehicle).fits
  )
    return null
  const seed: LoadOrder = { ...order, rate: { amount: 0, basis: "perTrip", status: "UNKNOWN" } }
  const settings = { ...context.settings, returnMode: "free" as const }
  const seedContext = { ...context, settings, orders: [...context.orders, seed] }
  const result = materialize(
    seedContext,
    [
      { kind: "load", order: seed },
      { kind: "unload", order: seed },
    ],
    { model: "sequential", includeReturn: false, exact: false, openRouteNoReturnCommitment: true }
  )
  if (
    !result.plan ||
    result.plan.economics.revenue !== 0 ||
    !validatePlan(result.plan, seedContext.orders, context.vehicle, settings).ok
  )
    return null
  return result.plan
}
