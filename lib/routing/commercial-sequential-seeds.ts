import { searchSequential, searchConsolidated, type BuildContext } from "./builder"
import { compatible } from "./compatibility"
import { validatePlan } from "./validator"
import { orderWindowProblem } from "./time"
import { rankCommercialCandidates } from "./commercial-shortlist"
import { rateStatus } from "../pricing/status"
import type { CommercialCandidate } from "./commercial"
import type { RoutePlan, PlanStats } from "./types"

const stats = (): PlanStats => ({
  consideredStates: 0,
  prunedStates: 0,
  distanceCalls: 0,
  distanceCacheHits: 0,
  elapsedMs: 0,
  exact: false,
  exactSequential: false,
  exactConsolidated: false,
  exactLimit: 0,
  truncations: [],
})
/** Separate commercial-only search. The caller supplies a quota already
 * left after the ordinary sequential search; these plans never enter it. */
export function sequentialCommercialSeeds(
  context: BuildContext,
  base: RoutePlan,
  candidates: CommercialCandidate[],
  budget: { left: number },
  now: () => number,
  requiredIds: readonly string[] = []
) {
  const eligible = candidates.filter(
    ({ order, identity, expiresAt }) =>
      order.organisationId === context.vehicle.organisationId &&
      !context.orders.some((o) => o.id === order.id) &&
      order.rate.amount === 0 &&
      ["UNKNOWN", "NEGOTIATION_REQUIRED"].includes(rateStatus(order.rate)) &&
      compatible(order, context.vehicle).fits &&
      !orderWindowProblem(order, context.now) &&
      (identity.kind === "order" ||
        (expiresAt !== null && Number.isFinite(expiresAt.getTime()) && expiresAt.getTime() > now()))
  )
  const selected = rankCommercialCandidates(eligible, base, context.vehicle, context.settings, context.distance).slice(
    0,
    24
  )
  const plans = new Map<string, RoutePlan>()
  let checked = 0
  for (const candidate of selected) {
    if (budget.left <= 0) break
    if (candidate.identity.kind !== "order" && (!candidate.expiresAt || candidate.expiresAt.getTime() <= now()))
      continue
    const order = { ...candidate.order, rate: { amount: 0, basis: "perTrip" as const, status: "UNKNOWN" as const } }
    const ctx = { ...context, orders: [...context.orders, order], stats: stats() }
    const results = searchSequential(ctx, {
      requiredIds: [...new Set([...requiredIds, order.id])],
      firstId: order.id,
      stateBudget: budget,
      maxResults: 40,
    })
    checked++
    const valid = results.filter(
      (plan) => plan.orderIds[0] === order.id && validatePlan(plan, ctx.orders, ctx.vehicle, ctx.settings).ok
    )
    valid.sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub)
    if (valid[0]) plans.set(order.id, valid[0])
  }
  return { plans, selected: selected.length, checked }
}

/** The two return modes have separate remaining quotas, mirroring the normal
 * preferred-return search. Output remains outside ordinary ranking. */
export function consolidatedCommercialSeeds(
  context: BuildContext,
  base: RoutePlan,
  candidates: CommercialCandidate[],
  budgets: { required: { left: number }; free: { left: number } },
  now: () => number,
  requiredIds: readonly string[] = []
) {
  const eligible = candidates.filter(
    ({ order, identity, expiresAt }) =>
      order.organisationId === context.vehicle.organisationId &&
      !context.orders.some((o) => o.id === order.id) &&
      order.rate.amount === 0 &&
      ["UNKNOWN", "NEGOTIATION_REQUIRED"].includes(rateStatus(order.rate)) &&
      compatible(order, context.vehicle).fits &&
      !orderWindowProblem(order, context.now) &&
      (identity.kind === "order" ||
        (expiresAt !== null && Number.isFinite(expiresAt.getTime()) && expiresAt.getTime() > now()))
  )
  const selected = rankCommercialCandidates(eligible, base, context.vehicle, context.settings, context.distance).slice(
    0,
    24
  )
  const plans = new Map<string, RoutePlan>()
  let checked = 0
  for (const candidate of selected) {
    const mode = context.settings.returnMode
    if (
      (mode === "free" && budgets.free.left <= 0) ||
      (mode === "required" && budgets.required.left <= 0) ||
      (mode === "preferred" && budgets.free.left <= 0 && budgets.required.left <= 0)
    )
      break
    if (candidate.identity.kind !== "order" && (!candidate.expiresAt || candidate.expiresAt.getTime() <= now()))
      continue
    const order = { ...candidate.order, rate: { amount: 0, basis: "perTrip" as const, status: "UNKNOWN" as const } }
    const ctx = { ...context, orders: [...context.orders, order], stats: stats() }
    const results = searchConsolidated(ctx, {
      requiredIds: [...new Set([...requiredIds, order.id])],
      firstId: order.id,
      consolidatedBudgets: budgets,
      strictSeedBudget: true,
    })
    checked++
    const valid = results.filter(
      (plan) => plan.orderIds[0] === order.id && validatePlan(plan, ctx.orders, ctx.vehicle, ctx.settings).ok
    )
    valid.sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub)
    if (valid[0]) plans.set(order.id, valid[0])
  }
  return { plans, selected: selected.length, checked }
}
