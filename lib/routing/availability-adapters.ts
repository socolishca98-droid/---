/** Experimental projections only; not connected to the route builder.
 * These do not establish access, publication, operational feasibility, or
 * original date precision. Explicit evidence must be independently verified.
 */
import type { BuilderLoad } from "../logist-mobile/route-builder"
import type { LoadOrder } from "./types"
import {
  instantMs,
  type AvailabilityInput,
  type Boundary,
  type Instant,
  type LocalStatus,
  type Origin,
  type Source,
  type SourceStatus,
} from "./load-availability"

type Pickup = NonNullable<AvailabilityInput["pickup"]>
export interface AvailabilityEvidence {
  source?: Source
  /** Proven independently from presentation fallbacks or ID prefixes. */
  provenSource?: Source
  displaySource?: Source
  origin?: Origin
  linkedOrder?: "present" | "absent" | "unknown"
  sidecar?: {
    origin?: Origin
    localStatus?: LocalStatus
    observation?: AvailabilityInput["observation"]
    retention?: AvailabilityInput["retention"]
    identity?: { cacheId?: string; externalId?: string; orderId?: string }
  }
  sourceStatus?: SourceStatus
  localStatus?: LocalStatus
  /** Only use boundaries whose original semantics were independently verified. */
  pickup?: Pickup
  observationReliability?: "verified" | "limited" | "unknown"
}
export interface CacheAvailabilityProjection {
  id: string
  atiLoadId: string
  status: string
  loadingDate: Instant | null
  scannedAt: Instant | null
  expiresAt: Instant | null
}
export interface OwnOrderAvailabilityProjection {
  id: string
  status: string
  archivedAt?: Instant | null
  routeId?: string | null
  atiCacheId?: string | null
}
const stored = (value: Instant | null | undefined): Boundary =>
  value == null ? { kind: "unknown" } : { kind: "stored", value }
const cacheStatus = (status: string): LocalStatus => {
  switch (status) {
    case "new":
      return "allowed"
    case "rejected":
      return "rejected"
    case "taken":
      return "used"
    case "imported":
      return "imported"
    case "archived":
      return "excluded"
    case "expired":
      return "expired"
    default:
      return "unknown"
  }
}
const orderStatus = (row: OwnOrderAvailabilityProjection): LocalStatus => {
  if (row.archivedAt != null || row.status === "cancelled" || row.status === "delivered") return "excluded"
  if (row.routeId != null) return "used"
  if (row.status === "rejected") return "rejected"
  if (row.status === "expired") return "expired"
  // Both fields must have actually been projected, not just absent.
  if (
    row.archivedAt === null &&
    row.routeId === null &&
    ["search", "negotiation", "agreed", "new", "processing", "needs_clarification", "proposed", "confirmed"].includes(
      row.status
    )
  )
    return "allowed"
  return "unknown"
}

// Partial evidence augments each boundary independently. Explicit null is invalid,
// unlike an omitted property; unknown is an explicit downgrade, not permission.
const mergePickup = (base: Pickup, evidence?: Pickup): Pickup => {
  if (evidence === undefined) return base
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence))
    return { start: { kind: "invalid" }, end: { kind: "invalid" } }
  const boundary = (key: "start" | "end") => {
    if (!Object.prototype.hasOwnProperty.call(evidence, key) || evidence[key] === undefined) return base[key]
    return evidence[key] === null ? { kind: "invalid" as const } : evidence[key]
  }
  return { start: boundary("start") as Boundary | undefined, end: boundary("end") }
}

const localWithEvidence = (actual: LocalStatus, ...hints: Array<LocalStatus | undefined>): LocalStatus => {
  // Negative evidence outranks both positive evidence and uncertainty.
  const states = [actual, ...hints].filter((x): x is LocalStatus => x !== undefined)
  for (const state of ["rejected", "excluded", "used", "expired", "imported", "unknown"] as const) {
    if (states.includes(state)) return state
  }
  return states.every((state) => state === "allowed") ? "allowed" : "unknown"
}

const independentRestrictions = (...states: Array<LocalStatus | undefined>): LocalStatus[] =>
  states.filter(
    (state): state is LocalStatus =>
      state !== undefined && ["rejected", "excluded", "used", "expired", "imported"].includes(state)
  )

function conflictFacts(
  structuralOrigin: Origin,
  e: AvailabilityEvidence
): { conflicts: NonNullable<AvailabilityInput["conflicts"]>; source: Source } {
  const conflicts: NonNullable<AvailabilityInput["conflicts"]> = []
  if (structuralOrigin !== "unknown" && e.origin && e.origin !== "unknown" && e.origin !== structuralOrigin)
    conflicts.push("ORIGIN_CONFLICT")
  const sideOrigin = e.sidecar?.origin
  if (
    sideOrigin &&
    sideOrigin !== "unknown" &&
    ((structuralOrigin !== "unknown" && sideOrigin !== structuralOrigin) ||
      (e.origin && e.origin !== "unknown" && sideOrigin !== e.origin)) &&
    !conflicts.includes("ORIGIN_CONFLICT")
  )
    conflicts.push("ORIGIN_CONFLICT")
  if (
    e.provenSource &&
    e.provenSource !== "unknown" &&
    e.source &&
    e.source !== "unknown" &&
    e.provenSource !== e.source
  )
    conflicts.push("SOURCE_CONFLICT")
  return { conflicts, source: e.provenSource ?? e.source ?? "unknown" }
}

export function fromBuilderLoad(
  load: BuilderLoad,
  evidence: AvailabilityEvidence & { origin?: Origin } = {}
): AvailabilityInput {
  const structuralOrigin = load.isOwnOrder === true ? "own" : "unknown"
  // A caller hint alone cannot establish that an untyped BuilderLoad is an own order.
  const origin =
    evidence.origin === "external" || evidence.sidecar?.origin === "external" ? "external" : structuralOrigin
  const facts = conflictFacts(structuralOrigin, evidence)
  const id = evidence.sidecar?.identity
  if (
    (structuralOrigin === "own" && id?.orderId && id.orderId !== load.id) ||
    (origin === "external" &&
      ((id?.cacheId && id.cacheId !== load.id) || (id?.externalId && id.externalId !== load.loadId)))
  )
    facts.conflicts.push("IDENTITY_CONFLICT")
  if (facts.conflicts.includes("IDENTITY_CONFLICT")) {
    const safe = fromBuilderLoad(load)
    return { ...safe, conflicts: facts.conflicts, identity: evidence.sidecar?.identity }
  }
  return {
    origin,
    ...facts,
    identity: evidence.sidecar?.identity,
    uncertainties:
      evidence.sidecar &&
      (evidence.sidecar.observation || evidence.sidecar.retention) &&
      !(
        id?.cacheId === load.id ||
        (load.loadId && id?.externalId === load.loadId) ||
        (structuralOrigin === "own" && id?.orderId === load.id)
      )
        ? ["EVIDENCE_RELATION_UNKNOWN"]
        : [],
    pickup: mergePickup({ start: stored(load.loadingDate), end: { kind: "unknown" } }, evidence.pickup),
    observation: evidence.sidecar?.observation ?? {
      at: load.scannedAt ?? null,
      reliability: evidence.observationReliability ?? "limited",
    },
    retention: origin === "own" ? { kind: "not_applicable" } : (evidence.sidecar?.retention ?? { kind: "unknown" }),
    sourceStatus: evidence.sourceStatus ?? "unknown",
    // The UI fabricates "new" for own orders; do not treat it as proof.
    localStatus:
      evidence.linkedOrder === "present" && origin !== "own"
        ? "used"
        : localWithEvidence(
            load.status === "new" && origin !== "external" ? "unknown" : cacheStatus(load.status),
            evidence.localStatus,
            evidence.sidecar?.localStatus
          ),
    additionalLocalStatuses: independentRestrictions(
      cacheStatus(load.status),
      evidence.localStatus,
      evidence.sidecar?.localStatus,
      evidence.linkedOrder === "present" && origin !== "own" ? "used" : undefined
    ),
  }
}

export function fromAtiCache(row: CacheAvailabilityProjection, evidence: AvailabilityEvidence = {}): AvailabilityInput {
  const facts = conflictFacts("external", evidence)
  const id = evidence.sidecar?.identity
  if ((id?.cacheId && id.cacheId !== row.id) || (id?.externalId && id.externalId !== row.atiLoadId))
    facts.conflicts.push("IDENTITY_CONFLICT")
  if (facts.conflicts.includes("IDENTITY_CONFLICT")) return { ...fromAtiCache(row), conflicts: facts.conflicts }
  // Sidecar retention is applicable only when its identity explicitly identifies
  // this cache row. Observation times are not publication or retention versions.
  let retention: AvailabilityInput["retention"] =
    row.expiresAt == null ? { kind: "unknown" } : { kind: "deadline", expiresAt: row.expiresAt }
  const other = evidence.sidecar?.retention
  const uncertainties: NonNullable<AvailabilityInput["uncertainties"]> = []
  const sameCache = !!id && (id.cacheId === row.id || id.externalId === row.atiLoadId)
  if (sameCache && other?.kind === "deadline") {
    const primary = row.expiresAt == null ? null : instantMs(row.expiresAt)
    const secondary = instantMs(other.expiresAt)
    if (secondary === null || (row.expiresAt != null && primary === null))
      facts.conflicts.push("RETENTION_EVIDENCE_INVALID")
    if (primary !== null && secondary !== null && primary !== secondary) facts.conflicts.push("RETENTION_CONFLICT")
    if (row.expiresAt == null && secondary !== null) uncertainties.push("RETENTION_EVIDENCE_UNVERIFIED")
    // Keep a known earlier deadline as a conservative blocker, not as proof of
    // the publication version. A conflict always also requires rechecking.
    if (secondary !== null && (primary === null || secondary < primary)) retention = other
  }
  return {
    origin: "external",
    ...facts,
    uncertainties,
    identity: { cacheId: row.id, externalId: row.atiLoadId },
    pickup: mergePickup({ start: stored(row.loadingDate), end: { kind: "unknown" } }, evidence.pickup),
    observation: { at: row.scannedAt, reliability: evidence.observationReliability ?? "limited" },
    retention,
    sourceStatus: evidence.sourceStatus ?? "unknown",
    localStatus:
      evidence.linkedOrder === "present"
        ? "used"
        : localWithEvidence(cacheStatus(row.status), evidence.localStatus, evidence.sidecar?.localStatus),
    additionalLocalStatuses: independentRestrictions(
      cacheStatus(row.status),
      evidence.localStatus,
      evidence.sidecar?.localStatus,
      evidence.linkedOrder === "present" ? "used" : undefined
    ),
  }
}

export function fromOwnOrder(
  row: OwnOrderAvailabilityProjection,
  evidence: AvailabilityEvidence = {}
): AvailabilityInput {
  // A sidecar explicitly identifying only a historical cache is not evidence
  // about this standalone Order, including its origin, status or retention.
  const sideId = evidence.sidecar?.identity
  if (sideId && !sideId.orderId && (sideId.cacheId || sideId.externalId)) {
    const { sidecar: _historicalCache, ...orderEvidence } = evidence
    return fromOwnOrder(row, orderEvidence)
  }
  // A contradictory claim concerns this record, not merely its linked historical cache.
  const origin = evidence.origin === "external" || evidence.sidecar?.origin === "external" ? "external" : "own"
  const facts = conflictFacts("own", evidence)
  if (evidence.sidecar?.identity?.orderId && evidence.sidecar.identity.orderId !== row.id)
    facts.conflicts.push("IDENTITY_CONFLICT")
  if (facts.conflicts.includes("IDENTITY_CONFLICT")) return { ...fromOwnOrder(row), conflicts: facts.conflicts }
  return {
    origin,
    ...facts,
    identity: { orderId: row.id, ...(row.atiCacheId ? { cacheId: row.atiCacheId } : {}) },
    pickup: mergePickup({ start: { kind: "unknown" }, end: { kind: "unknown" } }, evidence.pickup),
    observation: origin === "external" ? evidence.sidecar?.observation : undefined,
    retention: origin === "own" ? { kind: "not_applicable" } : (evidence.sidecar?.retention ?? { kind: "unknown" }),
    sourceStatus: evidence.sourceStatus ?? (origin === "own" ? "not_applicable" : "unknown"),
    localStatus: localWithEvidence(orderStatus(row), evidence.localStatus, evidence.sidecar?.localStatus),
    additionalLocalStatuses: independentRestrictions(
      orderStatus(row),
      evidence.localStatus,
      evidence.sidecar?.localStatus
    ),
  }
}

/** Origin is mandatory because LoadOrder alone has already lost it. */
export function fromLoadOrder(load: LoadOrder, evidence: AvailabilityEvidence & { origin: Origin }): AvailabilityInput {
  const sidecarOrigin = evidence.sidecar?.origin ?? "unknown"
  const origin = sidecarOrigin === "external" || evidence.origin === "external" ? "external" : evidence.origin
  const facts = conflictFacts(sidecarOrigin, evidence)
  const id = evidence.sidecar?.identity
  if (
    (origin === "external" && id?.externalId && id.externalId !== load.id) ||
    (origin === "own" && id?.orderId && id.orderId !== load.id)
  )
    facts.conflicts.push("IDENTITY_CONFLICT")
  if (facts.conflicts.includes("IDENTITY_CONFLICT"))
    return {
      ...fromLoadOrder(load, { origin: evidence.origin }),
      conflicts: facts.conflicts,
      identity: evidence.sidecar?.identity,
    }
  return {
    origin,
    ...facts,
    identity: evidence.sidecar?.identity,
    uncertainties:
      evidence.sidecar &&
      (evidence.sidecar.observation || evidence.sidecar.retention) &&
      !((origin === "external" && id?.externalId === load.id) || (origin === "own" && id?.orderId === load.id))
        ? ["EVIDENCE_RELATION_UNKNOWN"]
        : [],
    pickup: mergePickup(
      { start: stored(load.window.pickup.from), end: stored(load.window.pickup.to) },
      evidence.pickup
    ),
    observation: evidence.sidecar?.observation,
    retention: origin === "own" ? { kind: "not_applicable" } : (evidence.sidecar?.retention ?? { kind: "unknown" }),
    sourceStatus: evidence.sourceStatus ?? "unknown",
    localStatus:
      evidence.linkedOrder === "present" && origin !== "own"
        ? "used"
        : localWithEvidence(evidence.sidecar?.localStatus ?? "unknown", evidence.localStatus),
    additionalLocalStatuses: independentRestrictions(
      evidence.sidecar?.localStatus,
      evidence.localStatus,
      evidence.linkedOrder === "present" && origin !== "own" ? "used" : undefined
    ),
  }
}
