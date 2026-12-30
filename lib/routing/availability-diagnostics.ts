/** Aggregate-only shadow analysis. Never changes the supplied loads or builds a route. */
import type { BuilderLoad } from "../logist-mobile/route-builder"
import { isFresh } from "../logist-mobile/route-builder"
import {
  fromAtiCache,
  fromBuilderLoad,
  fromOwnOrder,
  type AvailabilityEvidence,
  type CacheAvailabilityProjection,
  type OwnOrderAvailabilityProjection,
} from "./availability-adapters"
import { assessLoadAvailability, instantMs, type Origin, type AvailabilityResult } from "./load-availability"
import { classifyCandidate, type CandidateGuards, type ClassificationReason } from "./candidate-classifier"

/** The caller must supply structural provenance, not infer it from an ID prefix. */
export type DiagnosticRecord =
  | {
      kind: "cache"
      row: CacheAvailabilityProjection
      evidence?: AvailabilityEvidence
      guards?: Partial<CandidateGuards>
    }
  | {
      kind: "order"
      row: OwnOrderAvailabilityProjection
      evidence?: AvailabilityEvidence
      guards?: Partial<CandidateGuards>
    }
  | { kind: "unknown"; evidence?: AvailabilityEvidence; guards?: Partial<CandidateGuards> }
export type DiagnosticCounts = {
  total: number
  legacyFresh: number
  legacyRejected: number
  standard: number
  conditional: number
  recheck: number
  excluded: number
  invalid: number
  legacyAcceptedNewBlocked: number
  legacyRejectedNewStandard: number
  legacyRejectedNewConditional: number
  missingObservation: number
  unknownObservationReliability: number
  missingRetention: number
  expiredRetention: number
  unknownSource: number
  originConflict: number
  unknownLocalStatus: number
  imported: number
  unknownPickupStart: number
  unknownPickupEnd: number
  unknownSourceStatus: number
  reasonCounts: Partial<Record<ClassificationReason, number>>
  recordsWithMetadata: number
  recordsWithoutMetadata: number
  unknownOrigin: number
  metadataLostAfterMapping: number
  assessmentCategories: Partial<Record<AvailabilityResult["category"], number>>
  windows: Partial<Record<AvailabilityResult["window"], number>>
  freshnessStates: Partial<Record<AvailabilityResult["freshness"], number>>
  retentionStates: Partial<Record<AvailabilityResult["retention"], number>>
  localStatuses: Partial<Record<AvailabilityResult["localStatus"], number>>
  guardsUnknown: number
  assessmentRecheck: number
  assessmentReviewButFinalRecheck: number
  provenBlocks: number
  classifiedExclusions: number
  guardStates: {
    access: Partial<Record<CandidateGuards["access"], number>>
    demo: Partial<Record<CandidateGuards["demo"], number>>
    excludedLocally: Partial<Record<"true" | "false" | "unknown", number>>
    logistRejected: Partial<Record<"true" | "false" | "unknown", number>>
  }
}
export interface DiagnosticSummary extends DiagnosticCounts {
  byOrigin: Record<Origin, DiagnosticCounts>
}
const counts = (): DiagnosticCounts => ({
  total: 0,
  legacyFresh: 0,
  legacyRejected: 0,
  standard: 0,
  conditional: 0,
  recheck: 0,
  excluded: 0,
  invalid: 0,
  legacyAcceptedNewBlocked: 0,
  legacyRejectedNewStandard: 0,
  legacyRejectedNewConditional: 0,
  missingObservation: 0,
  unknownObservationReliability: 0,
  missingRetention: 0,
  expiredRetention: 0,
  unknownSource: 0,
  originConflict: 0,
  unknownLocalStatus: 0,
  imported: 0,
  unknownPickupStart: 0,
  unknownPickupEnd: 0,
  unknownSourceStatus: 0,
  reasonCounts: {},
  recordsWithMetadata: 0,
  recordsWithoutMetadata: 0,
  unknownOrigin: 0,
  metadataLostAfterMapping: 0,
  assessmentCategories: {},
  windows: {},
  freshnessStates: {},
  retentionStates: {},
  localStatuses: {},
  guardsUnknown: 0,
  assessmentRecheck: 0,
  assessmentReviewButFinalRecheck: 0,
  provenBlocks: 0,
  classifiedExclusions: 0,
  guardStates: { access: {}, demo: {}, excludedLocally: {}, logistRejected: {} },
})

/** Fixed now for both comparisons; `maxObservationAgeMs` is only an explicitly provided research policy. */
export function diagnoseAvailability(
  loads: readonly BuilderLoad[],
  now: Date,
  recordFor: (load: BuilderLoad) => DiagnosticRecord | undefined,
  maxObservationAgeMs?: number | null
): DiagnosticSummary {
  const total = counts()
  const byOrigin: Record<Origin, DiagnosticCounts> = { own: counts(), external: counts(), unknown: counts() }
  for (const load of loads) {
    const record = recordFor(load)
    const evidence = record?.evidence ?? {}
    const input =
      record?.kind === "cache"
        ? fromAtiCache(record.row, evidence)
        : record?.kind === "order"
          ? fromOwnOrder(record.row, evidence)
          : fromBuilderLoad(load, evidence)
    const assessed = assessLoadAvailability(input, { now, maxObservationAgeMs })
    const guards: CandidateGuards = {
      access: record?.guards?.access ?? "unknown",
      demo: record?.guards?.demo ?? "unknown",
      excludedLocally: record?.guards?.excludedLocally ?? "unknown",
      logistRejected: record?.guards?.logistRejected ?? "unknown",
    }
    const category = classifyCandidate(assessed, guards)
    const legacy = isFresh(load, now)
    const reasons = new Set<ClassificationReason>(category.reasons)
    for (const out of [total, byOrigin[input.origin]]) {
      out.total++
      if (record && record.kind !== "unknown") out.recordsWithMetadata++
      else out.recordsWithoutMetadata++
      if (input.origin === "unknown") out.unknownOrigin++
      if (metadataLost.has(load)) out.metadataLostAfterMapping++
      out.assessmentCategories[assessed.category] = (out.assessmentCategories[assessed.category] ?? 0) + 1
      out.windows[assessed.window] = (out.windows[assessed.window] ?? 0) + 1
      out.freshnessStates[assessed.freshness] = (out.freshnessStates[assessed.freshness] ?? 0) + 1
      out.retentionStates[assessed.retention] = (out.retentionStates[assessed.retention] ?? 0) + 1
      out.localStatuses[assessed.localStatus] = (out.localStatuses[assessed.localStatus] ?? 0) + 1
      out.guardStates.access[guards.access] = (out.guardStates.access[guards.access] ?? 0) + 1
      out.guardStates.demo[guards.demo] = (out.guardStates.demo[guards.demo] ?? 0) + 1
      const excludedKey = String(guards.excludedLocally) as "true" | "false" | "unknown"
      const rejectedKey = String(guards.logistRejected) as "true" | "false" | "unknown"
      out.guardStates.excludedLocally[excludedKey] = (out.guardStates.excludedLocally[excludedKey] ?? 0) + 1
      out.guardStates.logistRejected[rejectedKey] = (out.guardStates.logistRejected[rejectedKey] ?? 0) + 1
      if (
        guards.access === "unknown" ||
        guards.demo === "unknown" ||
        guards.excludedLocally === "unknown" ||
        guards.logistRejected === "unknown"
      )
        out.guardsUnknown++
      if (assessed.category === "RECHECK_REQUIRED") out.assessmentRecheck++
      if (
        (assessed.category === "ELIGIBLE" || assessed.category === "REVIEW_REQUIRED") &&
        category.kind === "RECHECK_REQUIRED"
      )
        out.assessmentReviewButFinalRecheck++
      if (category.kind === "EXCLUDED") out.classifiedExclusions++
      // Count only direct guards and structural local/cache facts. In particular,
      // a classifier's withdrawn-source result for an own Order is not proof.
      const cacheExpiry = record?.kind === "cache" ? instantMs(record.row.expiresAt) : null
      const directCacheBlock =
        record?.kind === "cache" &&
        (["rejected", "taken", "expired", "archived"].includes(record.row.status) ||
          (cacheExpiry !== null && cacheExpiry < now.getTime()))
      const directOrderBlock =
        record?.kind === "order" &&
        (record.row.archivedAt != null ||
          record.row.routeId != null ||
          ["cancelled", "delivered", "rejected", "expired"].includes(record.row.status))
      if (
        directCacheBlock ||
        directOrderBlock ||
        guards.access === "denied" ||
        guards.demo === "yes" ||
        guards.excludedLocally === true ||
        guards.logistRejected === true
      )
        out.provenBlocks++
      if (legacy) out.legacyFresh++
      else out.legacyRejected++
      const key = (
        {
          STANDARD_CANDIDATE: "standard",
          CONDITIONAL_CANDIDATE: "conditional",
          RECHECK_REQUIRED: "recheck",
          EXCLUDED: "excluded",
          INVALID: "invalid",
        } as const
      )[category.kind]
      out[key]++
      if (legacy && !["STANDARD_CANDIDATE", "CONDITIONAL_CANDIDATE"].includes(category.kind))
        out.legacyAcceptedNewBlocked++
      if (!legacy && category.kind === "STANDARD_CANDIDATE") out.legacyRejectedNewStandard++
      if (!legacy && category.kind === "CONDITIONAL_CANDIDATE") out.legacyRejectedNewConditional++
      if (input.origin !== "own") {
        if (input.observation?.at == null) out.missingObservation++
        if (input.observation?.reliability !== "verified") out.unknownObservationReliability++
        if (!input.retention || input.retention.kind === "unknown") out.missingRetention++
        if (assessed.retention === "EXPIRED") out.expiredRetention++
        if (!input.source || input.source === "unknown") out.unknownSource++
        if (input.sourceStatus !== "active" && input.sourceStatus !== "withdrawn") out.unknownSourceStatus++
      }
      if (reasons.has("ORIGIN_CONFLICT")) out.originConflict++
      if (assessed.localStatus === "unknown") out.unknownLocalStatus++
      if (assessed.localStatus === "imported") out.imported++
      if (reasons.has("PICKUP_START_UNKNOWN")) out.unknownPickupStart++
      if (reasons.has("PICKUP_END_UNKNOWN")) out.unknownPickupEnd++
      for (const reason of reasons) out.reasonCounts[reason] = (out.reasonCounts[reason] ?? 0) + 1
    }
  }
  return { ...total, byOrigin }
}

/** Ephemeral metadata keyed by the exact mapped object, never by a string ID.
 * It is neither enumerable nor serialized, and a newer row never inherits an older row's facts.
 */
const metadata = new WeakMap<BuilderLoad, DiagnosticRecord>()
const metadataLost = new WeakSet<BuilderLoad>()
// No diagnostic records are projected at all unless local development opted in.
export function isAvailabilityShadowEnabled(): boolean {
  if (process.env.NODE_ENV !== "development") return false
  try {
    return typeof window !== "undefined" && window.sessionStorage.getItem("route-availability-shadow") === "1"
  } catch {
    return false
  }
}
type CacheRowMetadata = {
  id?: unknown
  atiLoadId?: unknown
  status?: unknown
  loadingDate?: unknown
  scannedAt?: unknown
  expiresAt?: unknown
}
type OrderRowMetadata = {
  id?: unknown
  status?: unknown
  archivedAt?: unknown
  routeId?: unknown
  atiCacheId?: unknown
}
const dateValue = (x: unknown): string | Date | null => (typeof x === "string" || x instanceof Date ? x : null)
export function rememberCache<T extends BuilderLoad>(load: T, row: CacheRowMetadata): T {
  try {
    if (!isAvailabilityShadowEnabled()) return load
    if (typeof row.id === "string" && typeof row.atiLoadId === "string")
      metadata.set(load, {
        kind: "cache",
        row: {
          id: row.id,
          atiLoadId: row.atiLoadId,
          status: typeof row.status === "string" ? row.status : "unknown",
          loadingDate: dateValue(row.loadingDate),
          scannedAt: dateValue(row.scannedAt),
          expiresAt: dateValue(row.expiresAt),
        },
      })
  } catch {
    /* Diagnostic metadata cannot interrupt the working path. */
  }
  return load
}
export function rememberOrder<T extends BuilderLoad>(load: T, row: OrderRowMetadata): T {
  try {
    if (!isAvailabilityShadowEnabled()) return load
    if (typeof row.id === "string") {
      const projected: OwnOrderAvailabilityProjection = {
        id: row.id,
        status: typeof row.status === "string" ? row.status : "unknown",
      }
      if (row.archivedAt === null || typeof row.archivedAt === "string" || row.archivedAt instanceof Date)
        projected.archivedAt = row.archivedAt
      if (row.routeId === null || typeof row.routeId === "string") projected.routeId = row.routeId
      if (row.atiCacheId === null || typeof row.atiCacheId === "string") projected.atiCacheId = row.atiCacheId
      metadata.set(load, { kind: "order", row: projected })
    }
  } catch {
    /* Diagnostic metadata cannot interrupt the working path. */
  }
  return load
}
export function inheritDiagnosticMetadata<T extends BuilderLoad>(original: BuilderLoad, copy: T): T {
  try {
    if (!isAvailabilityShadowEnabled()) return copy
    const record = metadata.get(original)
    if (record) {
      try {
        metadata.set(copy, record)
      } catch {
        metadataLost.add(copy)
      }
    } else if (metadataLost.has(original)) metadataLost.add(copy)
  } catch {
    /* diagnostic only */
  }
  return copy
}
export function diagnosticRecord(load: BuilderLoad): DiagnosticRecord | undefined {
  return metadata.get(load)
}
/** Isolation wraps only the diagnostic calculation and its aggregate sink. */
export function runAvailabilityShadow(
  enabled: boolean,
  loads: readonly BuilderLoad[],
  now: Date,
  recordFor: (load: BuilderLoad) => DiagnosticRecord | undefined,
  sink: (summary: DiagnosticSummary) => void,
  calculate: typeof diagnoseAvailability = diagnoseAvailability
): void {
  if (!enabled) return
  try {
    sink(calculate(loads, now, recordFor))
  } catch {
    /* no operational effects */
  }
}
