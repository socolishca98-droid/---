// Deterministic bounded candidate generation; this does not rank recommendations.
import { materialize, type BuildContext } from "./builder"
import { validatePlan } from "./validator"
import type { CapacityMove } from "./capacity"
import type { LoadOrder, RoutePlan } from "./types"

export const INSERTION_BEAM_WIDTH = 8
export const INSERTION_BEAM_DEPTH = 2
export const INSERTION_SEED_LIMIT = 8
export const INSERTION_ORDER_LIMIT = 16
export const INSERTION_ATTEMPT_LIMIT = 2048

type State = { plan: RoutePlan; moves: CapacityMove[] }

/** Insert a load and its unload at every ordered event position, including overlap. */
export function insertionBeam(context: BuildContext, seedGroups: RoutePlan[][], ordered: LoadOrder[]): RoutePlan[] {
  if (!context.settings.consolidationEnabled) return []
  const byId = new Map(context.orders.map((order) => [order.id, order]))
  const groups = seedGroups.map((group) =>
    [...group].sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub)
  )
  const sorted: RoutePlan[] = []
  for (let i = 0; i < Math.max(0, ...groups.map((group) => group.length)); i++)
    for (const group of groups) if (group[i]) sorted.push(group[i])
  const initial: State[] = []
  const signatures = new Set<string>()
  for (const plan of sorted) {
    const moves: CapacityMove[] = []
    let missing = false
    for (const stop of plan.stops) {
      if (stop.kind === "return") continue
      const order = stop.orderId ? byId.get(stop.orderId) : undefined
      if (!order) {
        missing = true
        break
      }
      moves.push({ kind: stop.kind, order })
    }
    if (missing || !moves.length) continue
    const key = moves.map((m) => `${m.kind}:${m.order.id}`).join("|")
    if (signatures.has(key)) continue
    signatures.add(key)
    initial.push({ plan, moves })
    if (initial.length >= INSERTION_SEED_LIMIT) break
  }
  const candidates = ordered.slice(0, INSERTION_ORDER_LIMIT)
  let beam = initial
  const output: RoutePlan[] = []
  let attempts = 0
  for (let depth = 0; depth < INSERTION_BEAM_DEPTH && beam.length && attempts < INSERTION_ATTEMPT_LIMIT; depth++) {
    const next: State[] = []
    // Reserve 256 attempts for the second level.
    const depthLimit = depth === 0 ? 1792 : INSERTION_ATTEMPT_LIMIT
    for (const state of beam) {
      const stateLimit = Math.min(depthLimit, attempts + Math.floor((depth === 0 ? 1792 : 256) / beam.length))
      const used = new Set(state.plan.orderIds)
      if (used.size >= context.settings.maxLegs) continue
      for (const order of candidates) {
        if (used.has(order.id)) continue
        for (let load = 0; load <= state.moves.length; load++) {
          for (let unload = load + 1; unload <= state.moves.length + 1; unload++) {
            if (attempts >= stateLimit) break
            const moves = [...state.moves]
            moves.splice(load, 0, { kind: "load", order })
            moves.splice(unload, 0, { kind: "unload", order })
            const signature = moves.map((m) => `${m.kind}:${m.order.id}`).join("|")
            if (signatures.has(signature)) continue
            signatures.add(signature)
            attempts++
            const result = materialize(context, moves, {
              model: "consolidated",
              includeReturn: context.settings.returnMode !== "free",
              exact: false,
            })
            if (!result.plan || !validatePlan(result.plan, context.orders, context.vehicle, context.settings).ok)
              continue
            next.push({ plan: result.plan, moves })
          }
          if (attempts >= stateLimit) break
        }
        if (attempts >= stateLimit) break
      }
      if (attempts >= depthLimit) break
    }
    next.sort((a, b) => b.plan.economics.netCommittedRub - a.plan.economics.netCommittedRub)
    beam = next.slice(0, INSERTION_BEAM_WIDTH)
    output.push(...beam.map((item) => item.plan))
  }
  if (initial.length)
    context.stats.truncations.push(
      `вставки beam: основ ${initial.length}/${INSERTION_SEED_LIMIT}, попыток ${attempts}/${INSERTION_ATTEMPT_LIMIT}, планов ${output.length}, глубина ${INSERTION_BEAM_DEPTH}; перебор неполный`
    )
  return output
}
