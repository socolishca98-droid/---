import type { BuiltRoute } from "../logist-mobile/route-builder"
import { sequentialOperations, validateManualOperations, type ManualOperation } from "./manual-operations"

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
