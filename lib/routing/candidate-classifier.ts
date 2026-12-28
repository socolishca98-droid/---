/** Experimental preselection classification; not permission or feasibility. */
import type { AttachmentState, AvailabilityResult, Reason } from "./load-availability"
export type CandidateKind = "STANDARD_CANDIDATE" | "CONDITIONAL_CANDIDATE" | "RECHECK_REQUIRED" | "EXCLUDED" | "INVALID"
export type ClassificationReason =
  | Reason
  | "ACCESS_DENIED"
  | "DEMO_DATA"
  | "LOCALLY_EXCLUDED"
  | "LOGIST_REJECTED"
  | "GUARDS_UNKNOWN"
  | "CLASSIFICATION_INPUT_INVALID"
  | "CLASSIFICATION_CONTRADICTION"
export interface CandidateGuards {
  access: "allowed" | "denied" | "unknown"
  demo: "yes" | "no" | "unknown"
  excludedLocally: boolean | "unknown"
  logistRejected: boolean | "unknown"
}
export interface CandidateClassification {
  kind: CandidateKind
  reasons: ClassificationReason[]
}
const guardValues = (g: CandidateGuards | null | undefined): boolean =>
  !!g &&
  ["allowed", "denied", "unknown"].includes(g.access) &&
  ["yes", "no", "unknown"].includes(g.demo) &&
  [true, false, "unknown"].includes(g.excludedLocally) &&
  [true, false, "unknown"].includes(g.logistRejected)
const blockedLocal = (s: unknown): boolean => ["rejected", "excluded", "used", "expired"].includes(String(s))
const localStates = ["allowed", "rejected", "excluded", "used", "imported", "expired", "unknown"]
const recheckReasons: readonly Reason[] = [
  "ORIGIN_UNKNOWN",
  "ORIGIN_CONFLICT",
  "SOURCE_CONFLICT",
  "IDENTITY_CONFLICT",
  "RETENTION_CONFLICT",
  "RETENTION_EVIDENCE_UNVERIFIED",
  "RETENTION_EVIDENCE_INVALID",
  "EVIDENCE_RELATION_UNKNOWN",
  "LOCAL_IMPORTED",
  "LOCAL_STATUS_UNKNOWN",
  "OBSERVATION_TIME_UNKNOWN",
  "OBSERVATION_TIME_INVALID",
  "OBSERVATION_IN_FUTURE",
  "OBSERVATION_POLICY_UNKNOWN",
  "OBSERVATION_POLICY_INVALID",
  "OBSERVATION_RELIABILITY_UNKNOWN",
  "OBSERVATION_STALE",
  "RETENTION_UNKNOWN",
  "RETENTION_INVALID",
  "RETENTION_AT_BOUNDARY",
]
const excludedReasons: readonly Reason[] = [
  "PICKUP_WINDOW_EXPIRED",
  "PICKUP_AFTER_HORIZON",
  "RETENTION_EXPIRED",
  "SOURCE_WITHDRAWN",
  "LOCAL_REJECTED",
  "LOCAL_EXCLUDED",
  "LOCAL_ALREADY_USED",
  "LOCAL_EXPIRED",
]
const informational: readonly Reason[] = [
  "PICKUP_START_PASSED",
  "PICKUP_WINDOW_NOT_STARTED",
  "PICKUP_WINDOW_ACTIVE",
  "ARRIVAL_BEFORE_PICKUP_START",
  "ARRIVAL_AT_PICKUP_END",
  "ARRIVAL_AFTER_PICKUP_END",
  "ARRIVAL_BEFORE_NOW",
  "ARRIVAL_AFTER_HORIZON",
  "ARRIVAL_INVALID",
]
const blockingEvidence = (a: AvailabilityResult): boolean =>
  a.window === "EXPIRED" || a.retention === "EXPIRED" || a.sourceStatus === "withdrawn" || blockedLocal(a.localStatus)
const unresolvedEvidence = (a: AvailabilityResult): boolean =>
  ["STALE", "FUTURE", "INVALID"].includes(a.freshness) ||
  ["INVALID", "AT_BOUNDARY"].includes(a.retention) ||
  a.window === "INVALID"

const reviewReasons: readonly Reason[] = [
  "SOURCE_UNKNOWN",
  "PICKUP_START_UNKNOWN",
  "PICKUP_END_UNKNOWN",
  "DATE_PRECISION_UNKNOWN",
  "CALENDAR_DATE_UNRESOLVED",
  "LOCAL_TIME_UNRESOLVED",
  "SOURCE_TIMEZONE_UNKNOWN",
  "SOURCE_STATUS_UNKNOWN",
]
export function classifyCandidate(availability: AvailabilityResult, guards: CandidateGuards): CandidateClassification {
  const valid = !!availability && typeof availability === "object" && Array.isArray(availability.reasons)
  const reasons: ClassificationReason[] = valid ? [...availability.reasons] : []
  if (!valid || !guardValues(guards)) return { kind: "INVALID", reasons: [...reasons, "CLASSIFICATION_INPUT_INVALID"] }
  if (guards.access === "denied") reasons.push("ACCESS_DENIED")
  if (guards.demo === "yes") reasons.push("DEMO_DATA")
  if (guards.excludedLocally === true) reasons.push("LOCALLY_EXCLUDED")
  if (guards.logistRejected === true) reasons.push("LOGIST_REJECTED")
  if (
    guards.access === "denied" ||
    guards.demo === "yes" ||
    guards.excludedLocally === true ||
    guards.logistRejected === true ||
    availability.category === "EXCLUDED" ||
    blockingEvidence(availability) ||
    reasons.some((r) => excludedReasons.includes(r as Reason))
  )
    return { kind: "EXCLUDED", reasons }
  if (!localStates.includes(availability.localStatus))
    return { kind: "INVALID", reasons: [...reasons, "CLASSIFICATION_INPUT_INVALID"] }
  if (availability.category === "INVALID") return { kind: "INVALID", reasons }
  if (
    guards.access !== "allowed" ||
    guards.demo !== "no" ||
    guards.excludedLocally !== false ||
    guards.logistRejected !== false
  )
    return { kind: "RECHECK_REQUIRED", reasons: [...reasons, "GUARDS_UNKNOWN"] }
  if (
    availability.localStatus !== "allowed" ||
    unresolvedEvidence(availability) ||
    reasons.some((r) => recheckReasons.includes(r as Reason))
  )
    return { kind: "RECHECK_REQUIRED", reasons }
  switch (availability.category) {
    case "RECHECK_REQUIRED":
      return { kind: "RECHECK_REQUIRED", reasons }
    case "REVIEW_REQUIRED":
      if (reasons.some((r) => !informational.includes(r as Reason) && !reviewReasons.includes(r as Reason)))
        return { kind: "RECHECK_REQUIRED", reasons: [...reasons, "CLASSIFICATION_CONTRADICTION"] }
      return { kind: "CONDITIONAL_CANDIDATE", reasons }
    case "ELIGIBLE":
      if (reasons.some((r) => !informational.includes(r as Reason)))
        return { kind: "RECHECK_REQUIRED", reasons: [...reasons, "CLASSIFICATION_CONTRADICTION"] }
      return { kind: "STANDARD_CANDIDATE", reasons }
    default:
      return { kind: "INVALID", reasons: [...reasons, "CLASSIFICATION_INPUT_INVALID"] }
  }
}

export type AttachmentClassification =
  "NOT_EVALUATED" | "UNKNOWN" | "INVALID" | "BLOCKED" | "RECHECK_REQUIRED" | "PRELIMINARY" | "CONDITIONAL"
export function classifyAttachment(
  availability: AvailabilityResult,
  candidate: CandidateClassification
): {
  kind: AttachmentClassification
  temporalState: AttachmentState
  attachmentUncertain: boolean
  readyForTransport: false
} {
  const state = availability?.attachment
  const validStates: readonly AttachmentState[] = [
    "NOT_EVALUATED",
    "UNKNOWN",
    "INVALID",
    "LATE",
    "AFTER_HORIZON",
    "BEFORE_START",
    "WITHIN",
    "AT_END",
  ]
  const validKinds: readonly CandidateKind[] = [
    "STANDARD_CANDIDATE",
    "CONDITIONAL_CANDIDATE",
    "RECHECK_REQUIRED",
    "EXCLUDED",
    "INVALID",
  ]
  const result = (kind: AttachmentClassification) => ({
    kind,
    temporalState: validStates.includes(state) ? state : ("INVALID" as AttachmentState),
    attachmentUncertain: availability?.attachmentUncertain === true,
    readyForTransport: false as const,
  })
  if (!availability || !candidate || !validStates.includes(state) || !validKinds.includes(candidate.kind))
    return result("INVALID")
  if (
    candidate.kind === "EXCLUDED" ||
    candidate.kind === "INVALID" ||
    availability.category === "EXCLUDED" ||
    availability.category === "INVALID" ||
    blockingEvidence(availability)
  )
    return result("BLOCKED")
  if (state === "INVALID") return result("INVALID")
  if (state === "LATE" || state === "AFTER_HORIZON") return result("BLOCKED")
  if (
    !["ELIGIBLE", "REVIEW_REQUIRED", "RECHECK_REQUIRED"].includes(availability.category) ||
    !localStates.includes(availability.localStatus)
  )
    return result("INVALID")
  if (
    candidate.kind === "RECHECK_REQUIRED" ||
    availability.category === "RECHECK_REQUIRED" ||
    unresolvedEvidence(availability) ||
    availability.localStatus !== "allowed" ||
    !Array.isArray(availability.reasons) ||
    availability.reasons.some((r) => recheckReasons.includes(r))
  )
    return result("RECHECK_REQUIRED")
  if (availability.reasons.some((r) => excludedReasons.includes(r))) return result("BLOCKED")
  if (availability.category === "ELIGIBLE" && availability.reasons.some((r) => !informational.includes(r)))
    return result("RECHECK_REQUIRED")
  if (
    availability.category === "REVIEW_REQUIRED" &&
    availability.reasons.some((r) => !informational.includes(r) && !reviewReasons.includes(r))
  )
    return result("RECHECK_REQUIRED")
  switch (state) {
    case "NOT_EVALUATED":
      return result("NOT_EVALUATED")
    case "UNKNOWN":
      return result("UNKNOWN")
    case "BEFORE_START":
    case "WITHIN":
    case "AT_END":
      return result(
        candidate.kind === "CONDITIONAL_CANDIDATE" || availability.category === "REVIEW_REQUIRED"
          ? "CONDITIONAL"
          : "PRELIMINARY"
      )
    default:
      return result("INVALID")
  }
}
