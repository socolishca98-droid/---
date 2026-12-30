/** Pure orchestration: caller must authenticate and resolve the complete tenant
 * pool, vehicle, settings, clock and distance engine on the server. */
import { materialize, type BuildContext } from "./builder"
import { materializeTrustedPrefix, type ClaimedPrefixStop } from "./trusted-prefix"
import { recalculatePrefix } from "./recalculate-prefix"
import { validatePlan } from "./validator"
import type { PlanInput } from "./index"
import type { Vehicle } from "./types"
import type { CapacityMove } from "./capacity"

export type RequestedMove = { kind: "load" | "unload"; orderId: string }
export interface RecalculationRequest {
  operations: RequestedMove[]
  confirmed: ClaimedPrefixStop[]
  rejectedIds: string[]
  includeReturn: boolean
}
export async function recalculateTrustedRequest(
  request: RecalculationRequest,
  input: PlanInput,
  vehicle: Vehicle,
  context: BuildContext
) {
  const fail = (code: "confirmed_legs_not_prefix" | "prefix_infeasible", issues: string[] = []) => ({
    ok: false as const,
    code,
    issues,
  })
  if (
    !request ||
    !Array.isArray(request.operations) ||
    !Array.isArray(request.confirmed) ||
    !Array.isArray(request.rejectedIds) ||
    typeof request.includeReturn !== "boolean" ||
    !request.operations.length ||
    request.operations.length > input.settings.maxLegs * 2 ||
    !request.confirmed.length ||
    request.confirmed.length > request.operations.length ||
    request.rejectedIds.length > 200 ||
    request.rejectedIds.some((id) => typeof id !== "string" || !id.trim())
  )
    return fail("confirmed_legs_not_prefix")
  if (
    input.orders.some((o) => o.organisationId !== vehicle.organisationId) ||
    context.vehicle.id !== vehicle.id ||
    context.vehicle.organisationId !== vehicle.organisationId
  )
    return fail("prefix_infeasible", ["Несовпадение организации или машины"])
  const byId = new Map(input.orders.map((o) => [o.id, o]))
  if (byId.size !== input.orders.length || request.rejectedIds.some((id) => !byId.has(id)))
    return fail("prefix_infeasible", ["Груз отсутствует в пуле"])
  if (
    request.operations.some(
      (op) => !op || !["load", "unload"].includes(op.kind) || typeof op.orderId !== "string" || !byId.has(op.orderId)
    )
  )
    return fail("prefix_infeasible", ["Груз отсутствует в пуле"])
  if (
    request.confirmed.some(
      (claim, i) =>
        !claim ||
        claim.kind !== request.operations[i]?.kind ||
        claim.orderId !== request.operations[i]?.orderId ||
        typeof claim.startAt !== "string" ||
        typeof claim.endAt !== "string"
    )
  )
    return fail("confirmed_legs_not_prefix")
  const trusted = materializeTrustedPrefix(request.confirmed, request.rejectedIds, context)
  if (!trusted.ok) return trusted
  const moves: CapacityMove[] = request.operations.map((op) => ({ kind: op.kind, order: byId.get(op.orderId)! }))
  const base = materialize(context, moves, {
    model: "consolidated",
    includeReturn: request.includeReturn,
    exact: false,
  })
  if (!base.plan) return fail("prefix_infeasible", [base.infeasible ?? "Исходный план не материализован"])
  const validation = validatePlan(base.plan, input.orders, vehicle, input.settings)
  if (!validation.ok)
    return fail(
      "prefix_infeasible",
      validation.issues.map((x) => `${x.rule}: ${x.message}`)
    )
  const count = request.confirmed.filter((stop) => stop.kind === "unload").length
  const confirmed = Array.from({ length: count }, (_, i) => i + 1)
  const result = await recalculatePrefix(base.plan, confirmed, request.rejectedIds, input, vehicle)
  return result.ok ? { ...result, advisory: result.plan.advisory, reason: null } : result
}
