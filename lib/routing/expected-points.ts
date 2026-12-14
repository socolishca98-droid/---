import type { ManualOperation } from "./manual-operations"

type Point = { lat: number; lng: number }
export type ExpectedOperationPoint = ManualOperation & { point: Point }

function validPoint(value: unknown): value is Point {
  if (!value || typeof value !== "object") return false
  const point = value as Point
  return (
    typeof point.lat === "number" &&
    Number.isFinite(point.lat) &&
    Math.abs(point.lat) <= 90 &&
    typeof point.lng === "number" &&
    Number.isFinite(point.lng) &&
    Math.abs(point.lng) <= 180 &&
    (point.lat !== 0 || point.lng !== 0)
  )
}

function distanceM(a: Point, b: Point): number {
  const rad = Math.PI / 180
  const lat1 = a.lat * rad,
    lat2 = b.lat * rad
  const dlat = (b.lat - a.lat) * rad,
    dlng = (b.lng - a.lng) * rad
  const h = Math.sin(dlat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dlng / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, h)))
}

/** Сверка с повторным серверным расчётом: клиентские точки не подставляются в рейс. */
export function matchesExpectedPoints(
  expected: unknown,
  operations: ManualOperation[],
  places: Record<string, { fromPoint: Point; toPoint: Point }>,
  toleranceM = 100
): boolean {
  if (!Array.isArray(expected) || expected.length !== operations.length) return false
  return operations.every((operation, index) => {
    const item = expected[index] as ExpectedOperationPoint | undefined
    const order = places[operation.orderId]
    if (
      !order ||
      !item ||
      item.kind !== operation.kind ||
      item.orderId !== operation.orderId ||
      !validPoint(item.point)
    )
      return false
    const actual = operation.kind === "load" ? order.fromPoint : order.toPoint
    return validPoint(actual) && distanceM(item.point, actual) <= toleranceM
  })
}
