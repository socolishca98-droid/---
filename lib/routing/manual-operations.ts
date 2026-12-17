import type { TripStageInput } from "../eta/trip"
import { parseRouteDeadline } from "./deadline"

/** The same ordered pickup/dropoff operations are used by estimate and execution. */
export type ManualOperation = { kind: "load" | "unload"; orderId: string }

export function sequentialOperations(ids: readonly string[]): ManualOperation[] {
  return ids.flatMap((orderId) => [
    { kind: "load" as const, orderId },
    { kind: "unload" as const, orderId },
  ])
}

export function validateManualOperations(value: unknown, ids: readonly string[]): ManualOperation[] | null {
  if (!Array.isArray(value) || value.length !== ids.length * 2) return null
  const known = new Set(ids),
    loaded = new Set<string>(),
    done = new Set<string>()
  const result: ManualOperation[] = []
  for (const item of value) {
    if (
      !item ||
      typeof item !== "object" ||
      !known.has(item.orderId) ||
      (item.kind !== "load" && item.kind !== "unload")
    )
      return null
    if (item.kind === "load") {
      if (loaded.has(item.orderId) || done.has(item.orderId)) return null
      loaded.add(item.orderId)
    } else {
      if (!loaded.delete(item.orderId)) return null
      done.add(item.orderId)
    }
    result.push({ kind: item.kind, orderId: item.orderId })
  }
  return loaded.size === 0 && done.size === ids.length ? result : null
}

export interface ManualRouteSnapshot {
  version: 1
  /** Last synchronized stage geometry. Facts are tied to this version, not to a new address. */
  executionStages?: TripStageInput[]
  operations: ManualOperation[]
  driverId: string | null
  vehicleId: string
  start: { lat: number; lng: number; label: string; kind: "driver" | "pickup" | "selected" }
  returnBase: { lat: number; lng: number; label: string } | null
  returnBy?: string
  legs: Array<{ from: { lat: number; lng: number }; to: { lat: number; lng: number }; km: number; source: string }>
  economics: { revenue: number; knownCostRub: number; netRub: number; totalKm: number; status: string }
  orders: Array<{
    id: string
    from: string
    to: string
    fromPoint: { lat: number; lng: number }
    toPoint: { lat: number; lng: number }
    fromSource?: "user-selected"
    toSource?: "user-selected"
    economicsInputs?: {
      price: number | null
      agreedPrice: number | null
      priceStatus: string | null
      weight: number | null
      volume: number | null
    }
  }>
}

export function parseManualRouteSnapshot(raw: string | null | undefined): ManualRouteSnapshot | null {
  try {
    const value = JSON.parse(raw ?? "null") as ManualRouteSnapshot | null
    const point = (p: { lat: number; lng: number } | null | undefined) =>
      p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180
    if (
      !value ||
      value.version !== 1 ||
      typeof value.vehicleId !== "string" ||
      (value.driverId !== null && typeof value.driverId !== "string") ||
      (value.start?.kind !== "driver" && value.start?.kind !== "pickup" && value.start?.kind !== "selected") ||
      !Array.isArray(value.orders) ||
      !Array.isArray(value.legs) ||
      !value.economics ||
      (value.returnBy !== undefined && !parseRouteDeadline(value.returnBy)) ||
      ![value.economics.revenue, value.economics.knownCostRub, value.economics.netRub, value.economics.totalKm].every(
        Number.isFinite
      ) ||
      !point(value.start) ||
      typeof value.start.label !== "string" ||
      (value.returnBase && (!point(value.returnBase) || typeof value.returnBase.label !== "string"))
    )
      return null
    if (
      !value.legs.every(
        (leg) =>
          point(leg.from) && point(leg.to) && Number.isFinite(leg.km) && leg.km >= 0 && typeof leg.source === "string"
      )
    )
      return null
    if (
      !value.orders.every(
        (o) =>
          typeof o.id === "string" &&
          typeof o.from === "string" &&
          typeof o.to === "string" &&
          point(o.fromPoint) &&
          point(o.toPoint)
      )
    )
      return null
    if (
      value.executionStages !== undefined &&
      (!Array.isArray(value.executionStages) ||
        !value.executionStages.every(
          (stage, index) =>
            stage &&
            stage.sequence === index &&
            ["driving", "return_to_base", "loading", "unloading"].includes(stage.kind) &&
            (stage.orderId == null || typeof stage.orderId === "string") &&
            (stage.address === undefined || typeof stage.address === "string") &&
            (stage.kind === "driving" || stage.kind === "return_to_base"
              ? point(stage.from) && point(stage.to)
              : point(stage.point) && stage.stop?.kind === stage.kind)
        ))
    )
      return null
    if (
      new Set(value.orders.map((o) => o.id)).size !== value.orders.length ||
      !validateManualOperations(
        value.operations,
        value.orders.map((o) => o.id)
      )
    )
      return null
    return value
  } catch {
    return null
  }
}

/** Merge changes made after creation without losing existing pickup/dropoff pairs. */
export function reconcileManualOperations(
  snapshot: ManualRouteSnapshot,
  orderedIds: readonly string[]
): ManualOperation[] {
  const present = new Set(orderedIds)
  const oldIds = new Set(snapshot.orders.map((order) => order.id))
  const initialOrder = snapshot.orders.map((order) => order.id).filter((id) => present.has(id))
  const currentOrder = orderedIds.filter((id) => oldIds.has(id))
  // The existing order-reorder API speaks in whole orders, not stop operations.
  // Respect an explicit reorder by making those orders sequential again.
  if (initialOrder.join("\0") !== currentOrder.join("\0")) return sequentialOperations(orderedIds)
  const result = snapshot.operations.filter((operation) => present.has(operation.orderId))
  for (const [index, id] of orderedIds.entries()) {
    if (oldIds.has(id)) continue
    const previous = orderedIds[index - 1]
    let insertAt = result.length
    if (previous) {
      const prior = result.map((operation) => operation.orderId).lastIndexOf(previous)
      if (prior >= 0) insertAt = prior + 1
    } else insertAt = 0
    result.splice(insertAt, 0, ...sequentialOperations([id]))
  }
  return validateManualOperations(result, orderedIds) ?? sequentialOperations(orderedIds)
}

export function snapshotMatches(
  snapshot: ManualRouteSnapshot,
  orders: readonly { id: string; routeFrom: string; routeTo: string }[],
  driverId: string | null,
  vehicleId: string | null
): boolean {
  if (snapshot.driverId !== driverId || snapshot.vehicleId !== vehicleId || orders.length !== snapshot.orders.length)
    return false
  return orders.every((order, index) => {
    const saved = snapshot.orders[index]
    return saved && saved.id === order.id && saved.from === order.routeFrom && saved.to === order.routeTo
  })
}

/** The saved estimate must not outlive changes to the underlying cargo/price. */
export function snapshotEconomicsMatches(
  snapshot: ManualRouteSnapshot,
  orders: readonly {
    id: string
    price: number | null
    agreedPrice: number | null
    priceStatus: string | null
    weight: number | null
    volume: number | null
  }[]
): boolean {
  return (
    orders.length === snapshot.orders.length &&
    orders.every((order, index) => {
      const saved = snapshot.orders[index]
      const inputs = saved?.economicsInputs
      return (
        saved?.id === order.id &&
        !!inputs &&
        inputs.price === order.price &&
        inputs.agreedPrice === order.agreedPrice &&
        inputs.priceStatus === order.priceStatus &&
        inputs.weight === order.weight &&
        inputs.volume === order.volume
      )
    })
  )
}
