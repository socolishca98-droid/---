/** Internal orchestration, not an API/auth boundary. Resolve all inputs on the
 * server and bind the original plan to the authenticated organisation first. */
import { confirmedPrefix } from "./confirmed-prefix"
import { stitchPlan } from "./fixed-prefix"
import { reconstructDriveState } from "./prefix-chronology"
import { planVehicle, type PlanInput } from "./index"
import { DistanceEngine } from "./distance"
import type { PlanStats, RoutePlan, Vehicle } from "./types"

const emptyStats = (): PlanStats => ({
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
export async function recalculatePrefix(
  original: RoutePlan,
  confirmed: readonly number[],
  rejected: readonly string[],
  input: PlanInput,
  vehicle: Vehicle
) {
  const pre = confirmedPrefix(original, confirmed, rejected)
  if (!pre.ok) return { ok: false as const, code: pre.code, issues: pre.ids }
  if (
    original.organisationId !== vehicle.organisationId ||
    original.vehicleId !== vehicle.id ||
    input.orders.some((o) => o.organisationId !== vehicle.organisationId)
  )
    return { ok: false as const, code: "prefix_infeasible" as const, issues: ["Несовпадение организации или машины"] }
  const remainingHours =
    input.settings.maxRouteHours - (pre.boundary.endAt.getTime() - original.schedule.startAt.getTime()) / 3600000
  if (!(remainingHours > 0))
    return { ok: false as const, code: "prefix_infeasible" as const, issues: ["Горизонт после префикса исчерпан"] }
  const excluded = new Set([...rejected, ...pre.completedIds])
  const pool = input.orders.filter((order) => !excluded.has(order.id))
  if (!pool.length)
    return {
      ok: false as const,
      code: "no_valid_remainder" as const,
      issues: [],
      preservedStops: pre.stops,
      preserved: pre.completedIds,
    }
  let segmentCount = 0
  for (const stop of pre.stops) {
    const seg = original.segments[segmentCount]
    if (
      seg &&
      seg.orderId === stop.orderId &&
      seg.to.point.lat === stop.place.point.lat &&
      seg.to.point.lng === stop.place.point.lng
    )
      segmentCount++
  }
  const state = reconstructDriveState(
    {
      startAt: original.schedule.startAt,
      startPlace: vehicle.homeBase,
      stops: pre.stops,
      segments: original.segments.slice(0, segmentCount),
    },
    input.settings
  )
  if (!state.ok) return { ok: false as const, code: "prefix_infeasible" as const, issues: [state.issue] }
  const searchDiagnostics: Array<{
    sequential: { states: number; candidates: number }
    consolidated: { states: number; candidates: number; groups: number }
  }> = []
  const result = await planVehicle(
    {
      ...input,
      onSearchDiagnostics: (diagnostics) => searchDiagnostics.push(diagnostics),
      orders: pool,
      requiredIds: (input.requiredIds ?? []).filter((id) => !excluded.has(id)),
      settings: { ...input.settings, maxRouteHours: remainingHours },
      startState: { place: pre.boundary.place, availableAt: pre.boundary.endAt, driveState: state.state },
    },
    vehicle
  )
  if (!result.variants.length)
    return {
      ok: false as const,
      code: "no_valid_remainder" as const,
      issues: result.rejected.map((x) => x.reason),
      preservedStops: pre.stops,
      preserved: pre.completedIds,
    }
  const distance = new DistanceEngine({ regions: input.regions, requestBudget: 0 })
  const context = {
    orders: input.orders,
    vehicle,
    settings: input.settings,
    now: input.now,
    distance,
    stats: emptyStats(),
  }
  let issues: string[] = []
  for (const remainder of result.variants) {
    const stitched = stitchPlan(original, confirmed, rejected, remainder, context)
    if (!stitched.ok) {
      issues.push(...stitched.issues)
      continue
    }
    return {
      ok: true as const,
      plan: stitched.plan,
      preserved: stitched.preserved,
      rebuilt: stitched.rebuilt,
      before: { net: original.economics.netCommittedRub, emptyKm: original.economics.emptyKm },
      after: { net: stitched.plan.economics.netCommittedRub, emptyKm: stitched.plan.economics.emptyKm },
      assumptions: stitched.plan.assumptions,
      driveState: state.state,
      consideredStates: result.stats.consideredStates,
      candidates: result.variants.length,
      searchDiagnostics,
    }
  }
  return { ok: false as const, code: "prefix_infeasible" as const, issues: [...new Set(issues)] }
}
