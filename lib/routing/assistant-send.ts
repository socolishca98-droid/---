import type { BuiltRoute } from "../logist-mobile/route-builder"
import { sequentialOperations, validateManualOperations, type ManualOperation } from "./manual-operations"
import type { ExpectedOperationPoint } from "./expected-points"

/** Translate the displayed load ids to the newly linked order ids without losing stop order. */
export function assistantOperations(route: BuiltRoute, orderIds: readonly string[]): ManualOperation[] | null {
  if (route.legs.length !== orderIds.length || new Set(orderIds).size !== orderIds.length) return null
  const loadIds = route.legs.map((leg) => leg.load.id)
  if (new Set(loadIds).size !== loadIds.length) return null
  const byLoad = new Map(loadIds.map((id, index) => [id, orderIds[index]]))
  const operations = route.operations
    ? route.operations.map((op) => ({ kind: op.kind, orderId: byLoad.get(op.loadId) ?? "" }))
    : sequentialOperations(orderIds)
  return validateManualOperations(operations, orderIds)
}

/** Показанные точки для сверки при повторном серверном расчёте. */
export function assistantExpectedPoints(
  route: BuiltRoute,
  orderIds: readonly string[]
): ExpectedOperationPoint[] | null {
  const operations = assistantOperations(route, orderIds)
  if (!operations) return null
  const result: ExpectedOperationPoint[] = []
  for (let i = 0; i < operations.length; i++) {
    const operation = operations[i]
    const leg = route.legs[orderIds.indexOf(operation.orderId)]
    const point = route.operations
      ? route.operations[i]?.point
      : operation.kind === "load"
        ? leg?.load.fromPoint
        : leg?.load.toPoint
    if (
      !point ||
      !Number.isFinite(point.lat) ||
      !Number.isFinite(point.lng) ||
      Math.abs(point.lat) > 90 ||
      Math.abs(point.lng) > 180 ||
      (!point.lat && !point.lng)
    )
      return null
    result.push({ ...operation, point })
  }
  return result
}
