/** Internal, pure re-materialization. The caller resolves the tenant-scoped
 * orders/vehicle, and authenticates the request before calling this module. */
import { materialize, type BuildContext } from "./builder"
import { validatePlan } from "./validator"
import { reconstructDriveState } from "./prefix-chronology"
import type { CapacityMove } from "./capacity"

export interface ClaimedPrefixStop {
  kind: "load" | "unload"
  orderId: string
  startAt: string
  endAt: string
}
export function materializeTrustedPrefix(
  claims: readonly ClaimedPrefixStop[],
  rejected: readonly string[],
  context: BuildContext
) {
  const byId = new Map(context.orders.map((o) => [o.id, o]))
  if (!claims.length || byId.size !== context.orders.length)
    return { ok: false as const, code: "confirmed_legs_not_prefix" as const, issues: [] }
  const aboard = new Set<string>(),
    completed = new Set<string>(),
    seen = new Set<string>(),
    moves: CapacityMove[] = []
  for (const claim of claims) {
    const order = byId.get(claim.orderId)
    if (!order || order.organisationId !== context.vehicle.organisationId)
      return { ok: false as const, code: "prefix_infeasible" as const, issues: ["Груз недоступен организации"] }
    if (claim.kind === "load") {
      if (seen.has(order.id))
        return { ok: false as const, code: "confirmed_legs_not_prefix" as const, issues: [order.id] }
      seen.add(order.id)
      aboard.add(order.id)
    } else if (claim.kind === "unload") {
      if (!aboard.delete(order.id))
        return { ok: false as const, code: "confirmed_legs_not_prefix" as const, issues: [order.id] }
      completed.add(order.id)
    } else return { ok: false as const, code: "confirmed_legs_not_prefix" as const, issues: [] }
    moves.push({ kind: claim.kind, order })
  }
  const conflicts = [...seen].filter((id) => rejected.includes(id))
  if (conflicts.length)
    return { ok: false as const, code: "confirmed_and_rejected_conflict" as const, issues: conflicts }
  if (aboard.size) return { ok: false as const, code: "prefix_ends_loaded" as const, issues: [...aboard] }
  const settings = { ...context.settings, returnMode: "free" as const }
  const rebuilt = materialize({ ...context, settings }, moves, {
    model: "consolidated",
    includeReturn: false,
    exact: false,
    openRouteNoReturnCommitment: true,
  })
  if (!rebuilt.plan)
    return {
      ok: false as const,
      code: "prefix_infeasible" as const,
      issues: [rebuilt.infeasible ?? "Префикс невозможно материализовать"],
    }
  const validation = validatePlan(rebuilt.plan, context.orders, context.vehicle, settings)
  if (!validation.ok)
    return {
      ok: false as const,
      code: "prefix_infeasible" as const,
      issues: validation.issues.map((x) => `${x.rule}: ${x.message}`),
    }
  const shifts = rebuilt.plan.stops.flatMap((stop, i) => {
    const original = claims[i]
    return (["startAt", "endAt"] as const).flatMap((field) => {
      const claimed = Date.parse(original[field]),
        actual = stop[field].getTime()
      return !Number.isFinite(claimed) || claimed !== actual
        ? [
            {
              orderId: stop.orderId,
              kind: stop.kind,
              field,
              claimed: original[field],
              actual: stop[field].toISOString(),
              deltaMs: Number.isFinite(claimed) ? actual - claimed : null,
            },
          ]
        : []
    })
  })
  if (shifts.length) return { ok: false as const, code: "confirmed_leg_time_shifted" as const, shifts }
  const recovered = reconstructDriveState(
    {
      startAt: rebuilt.plan.schedule.startAt,
      startPlace: context.vehicle.homeBase,
      stops: rebuilt.plan.stops,
      segments: rebuilt.plan.segments,
    },
    settings
  )
  if (!recovered.ok) return { ok: false as const, code: "prefix_infeasible" as const, issues: [recovered.issue] }
  return { ok: true as const, plan: rebuilt.plan, driveState: recovered.state, completedIds: [...completed] }
}
