import type { RoutePlan, PlannedStop } from "./types"

/** Pure preflight only. This does not authenticate a plan or rebuild a route. */
export type PrefixPreflight =
  | {
      ok: false
      code: "confirmed_legs_not_prefix" | "prefix_ends_loaded" | "confirmed_and_rejected_conflict" | "prefix_infeasible"
      ids: string[]
    }
  | { ok: true; stops: PlannedStop[]; completedIds: string[]; boundary: PlannedStop }

/** One-based chronological indices refer to unload operations, not segment numbers. */
export function confirmedPrefix(
  plan: Pick<RoutePlan, "stops">,
  confirmed: readonly number[],
  rejected: readonly string[]
): PrefixPreflight {
  const unloads = plan.stops.flatMap((stop, index) => (stop.kind === "unload" ? [index] : []))
  if (
    confirmed.length === 0 ||
    confirmed.length > unloads.length ||
    confirmed.some((index, i) => !Number.isSafeInteger(index) || index !== i + 1)
  )
    return { ok: false, code: "confirmed_legs_not_prefix", ids: [] }
  const boundaryIndex = unloads[confirmed.length - 1],
    stops = plan.stops.slice(0, boundaryIndex + 1)
  const aboard = new Set<string>(),
    completed = new Set<string>(),
    seenLoads = new Set<string>()
  let lastTime = -Infinity
  for (const stop of stops) {
    const times = [stop.arriveAt, stop.startAt, stop.endAt].map((value) =>
      value instanceof Date ? value.getTime() : NaN
    )
    if (
      !stop.orderId ||
      !times.every(Number.isFinite) ||
      times[0] < lastTime ||
      times[1] < times[0] ||
      times[2] < times[1]
    )
      return { ok: false, code: "prefix_infeasible", ids: stop.orderId ? [stop.orderId] : [] }
    lastTime = times[2]
    if (stop.kind === "load") {
      if (seenLoads.has(stop.orderId)) return { ok: false, code: "prefix_infeasible", ids: [stop.orderId] }
      seenLoads.add(stop.orderId)
      aboard.add(stop.orderId)
    } else if (stop.kind === "unload") {
      if (!aboard.delete(stop.orderId)) return { ok: false, code: "prefix_infeasible", ids: [stop.orderId] }
      completed.add(stop.orderId)
    } else return { ok: false, code: "prefix_infeasible", ids: [] }
  }
  const conflicts = [...completed].filter((id) => rejected.includes(id))
  if (conflicts.length) return { ok: false, code: "confirmed_and_rejected_conflict", ids: conflicts }
  if (aboard.size) return { ok: false, code: "prefix_ends_loaded", ids: [...aboard] }
  return { ok: true, stops, completedIds: [...completed], boundary: stops[stops.length - 1] }
}
