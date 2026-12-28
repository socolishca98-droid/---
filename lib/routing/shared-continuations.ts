// Bounded, deterministic improvement of already-built sequential routes.
// Only identical pickup/delivery points are paired here; this is deliberately
// conservative, not an exhaustive shared-load search.
import { materialize, type BuildContext } from "./builder"
import { validatePlan } from "./validator"
import type { CapacityMove } from "./capacity"
import type { LoadOrder, Place, RoutePlan } from "./types"

export const SHARED_BASE_LIMIT = 8
export const SHARED_ATTEMPT_LIMIT = 96
function samePoint(a: Place, b: Place): boolean {
  return (
    a.id === b.id ||
    Boolean(
      a.point &&
      b.point &&
      a.point.lat.toFixed(6) === b.point.lat.toFixed(6) &&
      a.point.lng.toFixed(6) === b.point.lng.toFixed(6)
    )
  )
}

function pairable(a: LoadOrder, b: LoadOrder): boolean {
  return samePoint(a.pickup, b.pickup) && samePoint(a.delivery, b.delivery)
}

/** Produce at most one incrementally improved shared route per base route. */
export function sharedContinuations(context: BuildContext, bases: RoutePlan[]): RoutePlan[] {
  if (!context.settings.consolidationEnabled || context.settings.maxConcurrentOrders < 2) return []
  const byId = new Map(context.orders.map((order) => [order.id, order]))
  const ranked = [...bases].sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub)
  const results: RoutePlan[] = []
  const seenBases = new Set<string>()
  let attempts = 0
  let inspected = 0
  for (const base of ranked) {
    if (inspected >= SHARED_BASE_LIMIT || attempts >= SHARED_ATTEMPT_LIMIT) break
    const sequence = base.orderIds.map((id) => byId.get(id))
    if (sequence.some((order) => !order)) continue
    const baseKey = JSON.stringify([base.orderIds, base.returned.kind === "none"])
    if (seenBases.has(baseKey)) continue
    seenBases.add(baseKey)
    inspected += 1
    let moves: CapacityMove[] = (sequence as LoadOrder[]).flatMap((order) => [
      { kind: "load" as const, order },
      { kind: "unload" as const, order },
    ])
    let best: RoutePlan | null = null
    // Each successful join preserves all orders. Pair a solo trip with the
    // next compatible solo trip, which may be later in the baseline sequence.
    for (let i = 0; i + 1 < moves.length && attempts < SHARED_ATTEMPT_LIMIT; i++) {
      const first = moves[i]
      if (first.kind !== "load" || moves[i + 1]?.kind !== "unload" || moves[i + 1].order !== first.order) continue
      for (let j = i + 2; j + 1 < moves.length && attempts < SHARED_ATTEMPT_LIMIT; j++) {
        const second = moves[j]
        if (
          second.kind !== "load" ||
          moves[j + 1]?.kind !== "unload" ||
          moves[j + 1].order !== second.order ||
          !pairable(first.order, second.order)
        )
          continue
        attempts += 1
        const next = [
          ...moves.slice(0, i),
          moves[i],
          moves[j],
          moves[i + 1],
          moves[j + 1],
          ...moves.slice(i + 2, j),
          ...moves.slice(j + 2),
        ]
        const result = materialize(context, next, {
          model: "consolidated",
          includeReturn: base.returned.kind !== "none",
          exact: false,
        })
        if (!result.plan || !validatePlan(result.plan, context.orders, context.vehicle, context.settings).ok) continue
        moves = next
        best = result.plan
        break
      }
    }
    if (best) {
      results.push(best)
      // A shorter shared itinerary may make the return feasible even when the
      // original sequential base could only be materialized as an open route.
      if (
        best.returned.kind === "none" &&
        context.settings.returnMode === "preferred" &&
        attempts < SHARED_ATTEMPT_LIMIT
      ) {
        attempts += 1
        const closed = materialize(context, moves, { model: "consolidated", includeReturn: true, exact: false })
        if (closed.plan && validatePlan(closed.plan, context.orders, context.vehicle, context.settings).ok)
          results.push(closed.plan)
      }
    }
  }
  if (inspected > 0 && (attempts > 0 || attempts >= SHARED_ATTEMPT_LIMIT)) {
    context.stats.truncations.push(
      `совместные продолжения: основ ${inspected}/${SHARED_BASE_LIMIT}, попыток ${attempts}/${SHARED_ATTEMPT_LIMIT}, создано ${results.length}; перебор неполный`
    )
  }
  return results
}
