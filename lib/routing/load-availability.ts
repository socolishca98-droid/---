/**
 * Pure temporal assessment, not an authorisation check or a route feasibility
 * calculation. The caller must independently enforce access, retention rules,
 * operation duration, capacity, commercial terms and all other constraints.
 * Nothing here reads a clock, guesses a time zone or mutates its input.
 */
export type Instant = string | Date
export type Boundary =
  | { kind: "instant"; value: Instant }
  | { kind: "calendar"; value: string }
  | { kind: "local"; value: string }
  | { kind: "stored"; value: Instant }
  | { kind: "unknown" }
  | { kind: "invalid" }
export type EndBoundary = Boundary | { kind: "unbounded" }
export type Origin = "external" | "own" | "unknown"
export type Source = "ati_boards" | "ati_exchange" | "cargomart" | "other" | "unknown"
export type SourceStatus = "active" | "withdrawn" | "unknown" | "not_applicable"
export type LocalStatus = "allowed" | "rejected" | "excluded" | "used" | "imported" | "expired" | "unknown"
export type Retention = { kind: "deadline"; expiresAt: Instant } | { kind: "unknown" } | { kind: "not_applicable" }
export interface AvailabilityInput {
  origin: Origin
  /** Untrusted identity metadata only: never proof of tenant access. */
  identity?: { cacheId?: string; externalId?: string; orderId?: string }
  /** Independently established contradictory evidence; never use a more permissive interpretation. */
  conflicts?: Array<
    "ORIGIN_CONFLICT" | "SOURCE_CONFLICT" | "IDENTITY_CONFLICT" | "RETENTION_CONFLICT" | "RETENTION_EVIDENCE_INVALID"
  >
  /** Missing relation is uncertainty, not proof of a conflicting version. */
  uncertainties?: Array<"EVIDENCE_RELATION_UNKNOWN" | "RETENTION_EVIDENCE_UNVERIFIED">
  source?: Source
  pickup?: { start?: Boundary; end?: EndBoundary }
  observation?: { at?: Instant | null; reliability: "verified" | "limited" | "unknown" }
  retention?: Retention
  sourceStatus?: SourceStatus
  localStatus?: LocalStatus
  /** Independent non-permissive facts; never used to grant access. */
  additionalLocalStatuses?: LocalStatus[]
}
export interface AvailabilityContext {
  now: Instant
  arrivalAt?: Instant | null
  horizonAt?: Instant | null
  sourceTimeZone?: string | null
  /** Explicit age policy, milliseconds. Equality is fresh. No implicit default. */
  maxObservationAgeMs?: number | null
}
export type WindowState = "NOT_STARTED" | "ACTIVE" | "EXPIRED" | "OPEN_ENDED" | "UNKNOWN" | "INVALID"
export type Freshness = "FRESH" | "STALE" | "UNKNOWN" | "FUTURE" | "INVALID" | "NOT_APPLICABLE"
export type RetentionState = "VALID" | "AT_BOUNDARY" | "EXPIRED" | "UNKNOWN" | "INVALID" | "NOT_APPLICABLE"
export type AttachmentState =
  "NOT_EVALUATED" | "BEFORE_START" | "WITHIN" | "AT_END" | "LATE" | "AFTER_HORIZON" | "UNKNOWN" | "INVALID"
export type Category = "ELIGIBLE" | "REVIEW_REQUIRED" | "RECHECK_REQUIRED" | "INVALID" | "EXCLUDED"
export type Reason =
  | "CONTEXT_INVALID"
  | "INPUT_INVALID"
  | "ORIGIN_UNKNOWN"
  | "SOURCE_UNKNOWN"
  | "ORIGIN_CONFLICT"
  | "SOURCE_CONFLICT"
  | "IDENTITY_CONFLICT"
  | "RETENTION_CONFLICT"
  | "RETENTION_EVIDENCE_UNVERIFIED"
  | "RETENTION_EVIDENCE_INVALID"
  | "EVIDENCE_RELATION_UNKNOWN"
  | "PICKUP_START_UNKNOWN"
  | "PICKUP_END_UNKNOWN"
  | "PICKUP_START_PASSED"
  | "PICKUP_WINDOW_NOT_STARTED"
  | "PICKUP_WINDOW_ACTIVE"
  | "PICKUP_WINDOW_EXPIRED"
  | "PICKUP_WINDOW_INVALID"
  | "PICKUP_DATE_INVALID"
  | "PICKUP_AFTER_HORIZON"
  | "DATE_PRECISION_UNKNOWN"
  | "CALENDAR_DATE_UNRESOLVED"
  | "LOCAL_TIME_UNRESOLVED"
  | "SOURCE_TIMEZONE_UNKNOWN"
  | "SOURCE_TIMEZONE_INVALID"
  | "ARRIVAL_BEFORE_PICKUP_START"
  | "ARRIVAL_AT_PICKUP_END"
  | "ARRIVAL_AFTER_PICKUP_END"
  | "ARRIVAL_BEFORE_NOW"
  | "ARRIVAL_AFTER_HORIZON"
  | "ARRIVAL_INVALID"
  | "OBSERVATION_TIME_UNKNOWN"
  | "OBSERVATION_TIME_INVALID"
  | "OBSERVATION_IN_FUTURE"
  | "OBSERVATION_POLICY_UNKNOWN"
  | "OBSERVATION_POLICY_INVALID"
  | "OBSERVATION_RELIABILITY_UNKNOWN"
  | "OBSERVATION_STALE"
  | "RETENTION_UNKNOWN"
  | "RETENTION_INVALID"
  | "RETENTION_AT_BOUNDARY"
  | "RETENTION_EXPIRED"
  | "RETENTION_OBSERVATION_CONFLICT"
  | "SOURCE_STATUS_UNKNOWN"
  | "SOURCE_WITHDRAWN"
  | "LOCAL_REJECTED"
  | "LOCAL_EXCLUDED"
  | "LOCAL_ALREADY_USED"
  | "LOCAL_IMPORTED"
  | "LOCAL_EXPIRED"
  | "LOCAL_STATUS_UNKNOWN"
export type Clarification =
  | "PICKUP_WINDOW"
  | "TIME_PRECISION"
  | "TIMEZONE"
  | "OBSERVATION"
  | "RETENTION"
  | "SOURCE_STATUS"
  | "LOCAL_STATUS"
  | "INPUT"
export interface AvailabilityResult {
  window: WindowState
  freshness: Freshness
  observationAgeMs: number | null
  retention: RetentionState
  sourceStatus: SourceStatus
  localStatus: LocalStatus
  attachment: AttachmentState
  category: Category
  /** Potential candidate only; never implies permission to access/use data. */
  candidateForReview: boolean
  /** Temporal result only; other access and feasibility guards remain mandatory. */
  automaticTemporalCandidate: boolean
  /** This arrival may be examined further; never proves operational feasibility. */
  attachmentTemporalCandidate: boolean
  /** Uncertainty in load assessment (not the absence of an ETA calculation). */
  uncertain: boolean
  /** ETA was requested but its value is unknown, rather than not evaluated. */
  attachmentUncertain: boolean
  reasons: Reason[]
  clarifications: Clarification[]
}

function validCalendar(year: number, month: number, day: number): boolean {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1]
}

/** ISO timestamp with an explicit offset, or an explicitly supplied Date. */
export function instantMs(value: unknown): number | null {
  if (value instanceof Date) {
    const ms = value.getTime()
    return Number.isFinite(ms) ? ms : null
  }
  if (typeof value !== "string") return null
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.exec(value)
  if (!m || !validCalendar(Number(m[1]), Number(m[2]), Number(m[3]))) return null
  if (Number(m[4]) > 23 || Number(m[5]) > 59 || Number(m[6]) > 59) return null
  if (m[7] !== "Z" && (Number(m[7].slice(1, 3)) > 23 || Number(m[7].slice(4, 6)) > 59)) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function validCivil(value: unknown, local: boolean): boolean {
  if (typeof value !== "string") return false
  const m = local
    ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/.exec(value)
    : /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  return (
    !!m &&
    validCalendar(Number(m[1]), Number(m[2]), Number(m[3])) &&
    (!local || (Number(m[4]) <= 23 && Number(m[5]) <= 59 && Number(m[6] ?? 0) <= 59))
  )
}

/** Evaluate one load in O(1); a late arrival is scoped to this attachment.
 * `unbounded` requires independent contractual evidence; it is not a missing end.
 */
export function assessLoadAvailability(input: AvailabilityInput, context: AvailabilityContext): AvailabilityResult {
  const reasons = new Set<Reason>()
  const clarifications = new Set<Clarification>()
  let invalid = false,
    excluded = false,
    recheck = false,
    review = false
  const markInvalid = (reason: Reason) => {
    invalid = true
    reasons.add(reason)
    clarifications.add("INPUT")
  }
  const markReview = (reason: Reason, clarification: Clarification) => {
    review = true
    reasons.add(reason)
    clarifications.add(clarification)
  }
  const markRecheck = (reason: Reason, clarification: Clarification) => {
    recheck = true
    reasons.add(reason)
    clarifications.add(clarification)
  }
  const block = (reason: Reason) => {
    excluded = true
    reasons.add(reason)
  }
  const record = (value: unknown): boolean =>
    value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date)
  const data = record(input) ? input : ({} as AvailabilityInput)
  const ctx = record(context) ? context : ({} as AvailabilityContext)
  if (!record(input)) markInvalid("INPUT_INVALID")
  if (!record(context)) markInvalid("CONTEXT_INVALID")
  if (data.pickup !== undefined && !record(data.pickup)) markInvalid("INPUT_INVALID")
  if (data.observation !== undefined && !record(data.observation)) markInvalid("INPUT_INVALID")
  if (data.retention !== undefined && !record(data.retention)) markInvalid("RETENTION_INVALID")
  const now = instantMs(ctx.now)
  const arrival = ctx.arrivalAt == null ? null : instantMs(ctx.arrivalAt)
  const horizon = ctx.horizonAt == null ? null : instantMs(ctx.horizonAt)
  if (
    now === null ||
    (ctx.horizonAt != null && horizon === null) ||
    (now !== null && horizon !== null && horizon < now)
  )
    markInvalid("CONTEXT_INVALID")
  if (ctx.sourceTimeZone != null && typeof ctx.sourceTimeZone !== "string") markInvalid("CONTEXT_INVALID")
  const origin =
    data.origin === "external" || data.origin === "own" || data.origin === "unknown" ? data.origin : "unknown"
  if (origin === "unknown") markReview("ORIGIN_UNKNOWN", "INPUT")
  if (data.conflicts !== undefined) {
    if (!Array.isArray(data.conflicts)) markInvalid("INPUT_INVALID")
    else
      for (const conflict of data.conflicts) {
        if (
          conflict === "ORIGIN_CONFLICT" ||
          conflict === "SOURCE_CONFLICT" ||
          conflict === "IDENTITY_CONFLICT" ||
          conflict === "RETENTION_CONFLICT"
        )
          markRecheck(conflict, "INPUT")
        else if (conflict === "RETENTION_EVIDENCE_INVALID") markInvalid(conflict)
        else markInvalid("INPUT_INVALID")
      }
  }
  if (data.uncertainties !== undefined) {
    if (!Array.isArray(data.uncertainties)) markInvalid("INPUT_INVALID")
    else
      for (const uncertainty of data.uncertainties) {
        if (uncertainty === "EVIDENCE_RELATION_UNKNOWN" || uncertainty === "RETENTION_EVIDENCE_UNVERIFIED")
          markRecheck(uncertainty, "INPUT")
        else markInvalid("INPUT_INVALID")
      }
  }
  if (data.origin !== "external" && data.origin !== "own" && data.origin !== "unknown") markInvalid("INPUT_INVALID")
  const sources: readonly Source[] = ["ati_boards", "ati_exchange", "cargomart", "other", "unknown"]
  if (data.source !== undefined && !sources.includes(data.source)) markInvalid("INPUT_INVALID")
  if (origin === "external" && (!data.source || data.source === "unknown")) markReview("SOURCE_UNKNOWN", "INPUT")

  type Parsed = { kind: "instant"; ms: number } | { kind: "unknown" | "unbounded" | "invalid" }
  const parseBoundary = (boundary: EndBoundary | undefined, isEnd: boolean): Parsed => {
    if (boundary == null || boundary.kind === "unknown") {
      markReview(isEnd ? "PICKUP_END_UNKNOWN" : "PICKUP_START_UNKNOWN", "PICKUP_WINDOW")
      return { kind: "unknown" }
    }
    if (boundary.kind === "unbounded") {
      if (isEnd) return { kind: "unbounded" }
      markInvalid("PICKUP_DATE_INVALID")
      return { kind: "invalid" }
    }
    if (boundary.kind === "instant") {
      const ms = instantMs(boundary.value)
      if (ms !== null) return { kind: "instant", ms }
      markInvalid("PICKUP_DATE_INVALID")
      return { kind: "invalid" }
    }
    if (boundary.kind === "stored") {
      if (instantMs(boundary.value) === null) {
        markInvalid("PICKUP_DATE_INVALID")
        return { kind: "invalid" }
      }
      markReview(isEnd ? "PICKUP_END_UNKNOWN" : "PICKUP_START_UNKNOWN", "PICKUP_WINDOW")
      markReview("DATE_PRECISION_UNKNOWN", "TIME_PRECISION")
      return { kind: "unknown" }
    }
    if (boundary.kind === "calendar" || boundary.kind === "local") {
      if (!validCivil(boundary.value, boundary.kind === "local")) {
        markInvalid("PICKUP_DATE_INVALID")
        return { kind: "invalid" }
      }
      markReview(isEnd ? "PICKUP_END_UNKNOWN" : "PICKUP_START_UNKNOWN", "PICKUP_WINDOW")
      if (boundary.kind === "calendar") markReview("CALENDAR_DATE_UNRESOLVED", "TIME_PRECISION")
      else {
        markReview("LOCAL_TIME_UNRESOLVED", "TIMEZONE")
        if (!ctx.sourceTimeZone) reasons.add("SOURCE_TIMEZONE_UNKNOWN")
        else if (typeof ctx.sourceTimeZone === "string") {
          try {
            new Intl.DateTimeFormat("en", { timeZone: ctx.sourceTimeZone })
          } catch {
            reasons.add("SOURCE_TIMEZONE_INVALID")
          }
        }
      }
      return { kind: "unknown" }
    }
    markInvalid("PICKUP_DATE_INVALID")
    return { kind: "invalid" }
  }
  const start = parseBoundary(data.pickup?.start, false)
  const end = parseBoundary(data.pickup?.end, true)
  let window: WindowState = "UNKNOWN"
  if (start.kind === "invalid" || end.kind === "invalid") window = "INVALID"
  if (start.kind === "instant" && end.kind === "instant" && start.ms > end.ms) {
    window = "INVALID"
    markInvalid("PICKUP_WINDOW_INVALID")
  }
  if (now !== null && window !== "INVALID") {
    if (start.kind === "instant" && start.ms < now) reasons.add("PICKUP_START_PASSED")
    if (end.kind === "instant" && end.ms < now) {
      window = "EXPIRED"
      block("PICKUP_WINDOW_EXPIRED")
    } else if (start.kind === "instant" && start.ms > now) {
      window = "NOT_STARTED"
      reasons.add("PICKUP_WINDOW_NOT_STARTED")
    } else if (start.kind === "instant" && end.kind === "instant") {
      window = "ACTIVE"
      reasons.add("PICKUP_WINDOW_ACTIVE")
    } else if (start.kind === "instant" && end.kind === "unbounded") window = "OPEN_ENDED"
    if (start.kind === "instant" && horizon !== null && start.ms > horizon) block("PICKUP_AFTER_HORIZON")
  }
  // Preserve independently established facts even when multiple bounds fail.
  // Priority of the single state: invalid -> horizon -> late -> endpoint -> early.
  let attachment: AttachmentState = ctx.arrivalAt === undefined ? "NOT_EVALUATED" : "UNKNOWN"
  if (ctx.arrivalAt != null && arrival === null) {
    attachment = "INVALID"
    reasons.add("ARRIVAL_INVALID")
  } else if (arrival !== null) {
    const beforeNow = now !== null && arrival < now
    const afterHorizon = horizon !== null && arrival > horizon
    const late = end.kind === "instant" && arrival > end.ms
    const atEnd = end.kind === "instant" && arrival === end.ms
    const beforeStart = start.kind === "instant" && arrival < start.ms
    if (beforeNow) reasons.add("ARRIVAL_BEFORE_NOW")
    if (afterHorizon) reasons.add("ARRIVAL_AFTER_HORIZON")
    if (late) reasons.add("ARRIVAL_AFTER_PICKUP_END")
    if (atEnd) reasons.add("ARRIVAL_AT_PICKUP_END")
    if (beforeStart) reasons.add("ARRIVAL_BEFORE_PICKUP_START")
    if (beforeNow || window === "INVALID") attachment = "INVALID"
    else if (afterHorizon) attachment = "AFTER_HORIZON"
    else if (late) attachment = "LATE"
    else if (atEnd) attachment = "AT_END"
    else if (beforeStart) attachment = "BEFORE_START"
    else if (start.kind === "instant" && (end.kind === "instant" || end.kind === "unbounded")) attachment = "WITHIN"
  } else if (window === "INVALID" && ctx.arrivalAt !== undefined) attachment = "INVALID"

  const maxAge = ctx.maxObservationAgeMs
  const policyValid = maxAge == null || (typeof maxAge === "number" && Number.isSafeInteger(maxAge) && maxAge >= 0)
  if (!policyValid) markInvalid("OBSERVATION_POLICY_INVALID")
  let freshness: Freshness = origin === "own" ? "NOT_APPLICABLE" : "UNKNOWN"
  let observationAgeMs: number | null = null
  if (origin !== "own") {
    if (maxAge == null) markRecheck("OBSERVATION_POLICY_UNKNOWN", "OBSERVATION")
    if (data.observation && data.observation.reliability !== "verified")
      markRecheck("OBSERVATION_RELIABILITY_UNKNOWN", "OBSERVATION")
    const observed = data.observation?.at == null ? null : instantMs(data.observation.at)
    if (data.observation?.at != null && observed === null) {
      freshness = "INVALID"
      markInvalid("OBSERVATION_TIME_INVALID")
    } else if (observed === null) markRecheck("OBSERVATION_TIME_UNKNOWN", "OBSERVATION")
    else if (now !== null) {
      const age = now - observed
      if (!Number.isSafeInteger(age)) {
        freshness = "INVALID"
        markInvalid("OBSERVATION_TIME_INVALID")
      } else if (age < 0) {
        freshness = "FUTURE"
        markRecheck("OBSERVATION_IN_FUTURE", "OBSERVATION")
      } else {
        observationAgeMs = age
        if (!data.observation || data.observation.reliability !== "verified")
          markRecheck("OBSERVATION_RELIABILITY_UNKNOWN", "OBSERVATION")
        if (policyValid && maxAge != null && data.observation?.reliability === "verified") {
          freshness = age <= maxAge ? "FRESH" : "STALE"
          if (freshness === "STALE") markRecheck("OBSERVATION_STALE", "OBSERVATION")
        }
      }
    }
  }
  if (data.observation && !["verified", "limited", "unknown"].includes(data.observation.reliability))
    markInvalid("INPUT_INVALID")

  let retention: RetentionState = "UNKNOWN"
  // This retention describes external cache storage, not an independent own order.
  // With unknown origin applicability must be resolved before an expiry can block.
  if (origin === "own") {
    retention = "NOT_APPLICABLE"
  } else if (origin === "unknown") {
    markRecheck("RETENTION_UNKNOWN", "RETENTION")
  } else if (!data.retention || data.retention.kind === "unknown") {
    markRecheck("RETENTION_UNKNOWN", "RETENTION")
  } else if (data.retention.kind === "not_applicable") {
    retention = "NOT_APPLICABLE"
    markRecheck("RETENTION_UNKNOWN", "RETENTION")
  } else if (data.retention.kind === "deadline") {
    const expires = instantMs(data.retention.expiresAt)
    if (expires === null) {
      retention = "INVALID"
      markInvalid("RETENTION_INVALID")
    } else if (now !== null) {
      if (expires < now) {
        retention = "EXPIRED"
        block("RETENTION_EXPIRED")
      } else if (expires === now) {
        retention = "AT_BOUNDARY"
        markRecheck("RETENTION_AT_BOUNDARY", "RETENTION")
      } else retention = "VALID"
    }
  } else {
    retention = "INVALID"
    markInvalid("RETENTION_INVALID")
  }
  if (retention === "EXPIRED" && freshness === "FRESH") reasons.add("RETENTION_OBSERVATION_CONFLICT")

  const sourceStatuses: readonly SourceStatus[] = ["active", "withdrawn", "unknown", "not_applicable"]
  const sourceStatus = sourceStatuses.includes(data.sourceStatus as SourceStatus)
    ? (data.sourceStatus as SourceStatus)
    : "unknown"
  if (data.sourceStatus !== undefined && !sourceStatuses.includes(data.sourceStatus)) markInvalid("INPUT_INVALID")
  if (origin !== "own") {
    if (sourceStatus === "withdrawn") block("SOURCE_WITHDRAWN")
    else if (sourceStatus !== "active") markReview("SOURCE_STATUS_UNKNOWN", "SOURCE_STATUS")
  } else if (sourceStatus === "withdrawn") reasons.add("SOURCE_WITHDRAWN")
  const localStatuses: readonly LocalStatus[] = [
    "allowed",
    "rejected",
    "excluded",
    "used",
    "imported",
    "expired",
    "unknown",
  ]
  const localStatus = localStatuses.includes(data.localStatus as LocalStatus)
    ? (data.localStatus as LocalStatus)
    : "unknown"
  if (data.localStatus !== undefined && !localStatuses.includes(data.localStatus)) markInvalid("INPUT_INVALID")
  if (localStatus === "rejected") block("LOCAL_REJECTED")
  else if (localStatus === "excluded") block("LOCAL_EXCLUDED")
  else if (localStatus === "used") block("LOCAL_ALREADY_USED")
  else if (localStatus === "expired") block("LOCAL_EXPIRED")
  else if (localStatus === "imported") markReview("LOCAL_IMPORTED", "LOCAL_STATUS")
  else if (localStatus === "unknown") markReview("LOCAL_STATUS_UNKNOWN", "LOCAL_STATUS")
  if (data.additionalLocalStatuses !== undefined) {
    if (!Array.isArray(data.additionalLocalStatuses)) markInvalid("INPUT_INVALID")
    else
      for (const status of data.additionalLocalStatuses) {
        if (!localStatuses.includes(status)) markInvalid("INPUT_INVALID")
        else if (status === "rejected") block("LOCAL_REJECTED")
        else if (status === "excluded") block("LOCAL_EXCLUDED")
        else if (status === "used") block("LOCAL_ALREADY_USED")
        else if (status === "expired") block("LOCAL_EXPIRED")
        else if (status === "imported") markReview("LOCAL_IMPORTED", "LOCAL_STATUS")
      }
  }

  const category: Category = excluded
    ? "EXCLUDED"
    : invalid
      ? "INVALID"
      : recheck
        ? "RECHECK_REQUIRED"
        : review
          ? "REVIEW_REQUIRED"
          : "ELIGIBLE"
  return {
    window,
    freshness,
    observationAgeMs,
    retention,
    sourceStatus,
    localStatus,
    attachment,
    category,
    candidateForReview: category !== "EXCLUDED" && category !== "INVALID",
    automaticTemporalCandidate: category === "ELIGIBLE",
    attachmentTemporalCandidate:
      category === "ELIGIBLE" && (attachment === "WITHIN" || attachment === "BEFORE_START" || attachment === "AT_END"),
    uncertain: invalid || review || recheck,
    attachmentUncertain: attachment === "UNKNOWN",
    reasons: [...reasons],
    clarifications: [...clarifications],
  }
}
