/** Operational preselection for the opt-in preliminary route mode.
 * Client evidence is never an authorization or confirmation of availability.
 */
import type { BuilderLoad } from "../logist-mobile/route-builder"
import { preliminaryBuilderLoad } from "./preliminary-availability"

export function preliminaryEligible(load: BuilderLoad, now: Date, excluded: ReadonlySet<string> = new Set()): boolean {
  if (!load.organizationId || !load.id || !load.loadId) return false
  if (excluded.has(load.id) || (load.loadId && excluded.has(load.loadId))) return false
  if (load.availabilityOrigin !== "own" && load.availabilityOrigin !== "external") return false
  if (load.availabilityOrigin === "external" && load.status !== "new") return false
  if (
    load.availabilityOrigin === "own" &&
    (load.isOwnOrder !== true ||
      load.ownRouteId !== null ||
      load.ownArchivedAt !== null ||
      load.ownAssignedDriverId !== null ||
      load.ownAssignedVehicleId !== null ||
      ![
        "search",
        "negotiation",
        "agreed",
        "new",
        "processing",
        "needs_clarification",
        "proposed",
        "confirmed",
      ].includes(load.ownOrderStatus ?? ""))
  )
    return false
  const decision = preliminaryBuilderLoad(load, now)
  if (!decision.canCalculate) return false
  // Cache expiry at the boundary is rejected by the server. Missing TTL is
  // unknown, not permission for an automatic request.
  if (load.availabilityOrigin === "external" && decision.assessment.retention !== "VALID") return false
  return true
}

/** Reconcile before filtering: forbidden evidence cannot be erased by an older
 * positive snapshot. Cross-kind string collisions are rejected, not merged.
 */
export function preliminaryPool(
  loads: readonly BuilderLoad[],
  now: Date,
  excluded: ReadonlySet<string> = new Set()
): BuilderLoad[] {
  // A local fallback cannot authenticate or safely join mixed tenants.
  const tenants = new Set(loads.flatMap((load) => (load.organizationId ? [load.organizationId] : [])))
  if (tenants.size > 1) return []
  const groups = new Map<string, BuilderLoad[]>()
  for (const load of loads) {
    const origin = load.availabilityOrigin
    if (origin !== "own" && origin !== "external") continue
    const key = `${origin}:${origin === "external" ? load.loadId || load.id : load.id}`
    const group = groups.get(key) ?? []
    group.push(load)
    groups.set(key, group)
  }
  const linked = new Set(
    loads.filter((load) => load.availabilityOrigin === "own" && load.ownAtiCacheId).map((load) => load.ownAtiCacheId)
  )
  const ownIds = new Set(loads.filter((load) => load.availabilityOrigin === "own").map((load) => load.id))
  const externalIds = new Set(
    loads.filter((load) => load.availabilityOrigin === "external").map((load) => load.loadId || load.id)
  )
  const collisions = new Set([...ownIds].filter((id) => externalIds.has(id)))
  const result: BuilderLoad[] = []
  for (const group of groups.values()) {
    const first = group[0]
    if (collisions.has(first.loadId || first.id)) continue
    if (first.availabilityOrigin === "external" && group.some((row) => linked.has(row.id))) continue
    // Negative or uncertain evidence dominates; it is unsafe to assume the
    // scannedAt field is a version of a refusal or of the retention deadline.
    if (group.some((row) => !preliminaryEligible(row, now, excluded))) continue
    const time = (value: BuilderLoad["scannedAt"]) => {
      const t = value == null ? NaN : new Date(value).getTime()
      return Number.isFinite(t) ? t : -Infinity
    }
    const best = group.reduce((current, row) => (time(row.scannedAt) > time(current.scannedAt) ? row : current))
    const sameSnapshot = group.find(
      (row) => row.id === best.id && time(row.scannedAt) === time(best.scannedAt) && (row.fromPoint || row.toPoint)
    )
    result.push(
      sameSnapshot
        ? {
            ...best,
            fromPoint: best.fromPoint ?? sameSnapshot.fromPoint,
            toPoint: best.toPoint ?? sameSnapshot.toPoint,
          }
        : best
    )
  }
  return result
}

/** Combine all page inputs before applying any eligibility or deduplication. */
export function mergePreliminaryInputs(
  initial: readonly BuilderLoad[],
  found: readonly BuilderLoad[],
  extra: readonly BuilderLoad[],
  now: Date,
  excluded: ReadonlySet<string>,
  organizationId: string | null | undefined
): BuilderLoad[] {
  if (!organizationId) return []
  return preliminaryPool(
    [...initial, ...found, ...extra].filter((row) => row.organizationId === organizationId),
    now,
    excluded
  )
}
