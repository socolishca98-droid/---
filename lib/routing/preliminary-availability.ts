/**
 * Working preselection decision. This is not authorization, confirmation of
 * publication, or a physical route check. Callers must still enforce those.
 */
import { assessLoadAvailability, type AvailabilityInput, type AvailabilityResult } from "./load-availability"
import {
  fromAtiCache,
  fromBuilderLoad,
  fromOwnOrder,
  type AvailabilityEvidence,
  type CacheAvailabilityProjection,
  type OwnOrderAvailabilityProjection,
} from "./availability-adapters"
import type { BuilderLoad } from "../logist-mobile/route-builder"

export type PreliminaryState =
  "AVAILABLE_FOR_PRELIMINARY_SEARCH" | "REQUIRES_CONFIRMATION" | "REQUIRES_REFRESH" | "EXCLUDED" | "INVALID"
export interface PreliminaryDecision {
  state: PreliminaryState
  canCalculate: boolean
  requiresConfirmation: boolean
  assessment: AvailabilityResult
}

/** Unknown guards never become positive evidence. Negative local evidence wins. */
export function preliminaryDecision(
  input: AvailabilityInput,
  now: Date,
  guards?: { excluded?: boolean; declined?: boolean }
): PreliminaryDecision {
  const assessment = assessLoadAvailability(input, { now })
  const reasons = new Set(assessment.reasons)
  const blocked =
    guards?.excluded === true ||
    guards?.declined === true ||
    [
      "LOCAL_REJECTED",
      "LOCAL_EXCLUDED",
      "LOCAL_ALREADY_USED",
      "LOCAL_EXPIRED",
      "SOURCE_WITHDRAWN",
      "PICKUP_WINDOW_EXPIRED",
    ].some((reason) => reasons.has(reason as (typeof assessment.reasons)[number])) ||
    (input.origin === "external" && reasons.has("LOCAL_IMPORTED"))
  const state: PreliminaryState = blocked
    ? "EXCLUDED"
    : assessment.retention === "EXPIRED"
      ? "REQUIRES_REFRESH"
      : assessment.category === "INVALID"
        ? "INVALID"
        : assessment.category === "EXCLUDED"
          ? "EXCLUDED"
          : assessment.category === "ELIGIBLE" && assessment.retention !== "AT_BOUNDARY"
            ? "AVAILABLE_FOR_PRELIMINARY_SEARCH"
            : "REQUIRES_CONFIRMATION"
  return {
    state,
    canCalculate: state === "AVAILABLE_FOR_PRELIMINARY_SEARCH" || state === "REQUIRES_CONFIRMATION",
    requiresConfirmation: state !== "AVAILABLE_FOR_PRELIMINARY_SEARCH",
    assessment,
  }
}

export function preliminaryCache(
  row: CacheAvailabilityProjection,
  now: Date,
  evidence: AvailabilityEvidence = {},
  guards?: { excluded?: boolean; declined?: boolean }
): PreliminaryDecision {
  return preliminaryDecision(fromAtiCache(row, evidence), now, guards)
}

export function preliminaryOwnOrder(
  row: OwnOrderAvailabilityProjection,
  now: Date,
  evidence: AvailabilityEvidence = {},
  guards?: { excluded?: boolean; declined?: boolean }
): PreliminaryDecision {
  return preliminaryDecision(fromOwnOrder(row, evidence), now, guards)
}

/** The working projection carries these facts itself, not just WeakMap data. */
export function preliminaryBuilderLoad(
  load: BuilderLoad,
  now: Date,
  guards?: { excluded?: boolean; declined?: boolean }
): PreliminaryDecision {
  const pickup: AvailabilityEvidence["pickup"] = {
    ...(load.pickupWindow?.from != null ? { start: { kind: "instant", value: load.pickupWindow.from } } : {}),
    ...(load.pickupWindow?.to != null ? { end: { kind: "instant", value: load.pickupWindow.to } } : {}),
  }
  if (load.availabilityOrigin === "own" && load.isOwnOrder === true) {
    return preliminaryOwnOrder(
      {
        id: load.id,
        status: load.ownOrderStatus ?? "unknown",
        routeId: load.ownRouteId,
        archivedAt: load.ownArchivedAt,
        atiCacheId: load.ownAtiCacheId,
      },
      now,
      { pickup },
      guards
    )
  }
  if (load.availabilityOrigin === "external" && load.isOwnOrder !== true) {
    return preliminaryCache(
      {
        id: load.id,
        atiLoadId: load.loadId,
        status: load.status,
        loadingDate: load.loadingDate ?? null,
        scannedAt: load.scannedAt ?? null,
        expiresAt: load.expiresAt ?? null,
      },
      now,
      { pickup, sourceStatus: load.status === "withdrawn" ? "withdrawn" : "unknown" },
      guards
    )
  }
  return preliminaryDecision(fromBuilderLoad(load, { pickup }), now, guards)
}
