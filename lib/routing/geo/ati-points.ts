import { cityKey, parseAddress } from "./address"
import { CITY_TIMEZONES, timeZoneForRegion } from "../timezones"
import type { Place } from "../types"

type Point = { lat: number; lng: number }

function parsePoint(value: unknown): Point | null {
  if (!value || typeof value !== "object") return null
  const point = value as Record<string, unknown>
  if (
    typeof point.lat !== "number" ||
    typeof point.lng !== "number" ||
    !Number.isFinite(point.lat) ||
    !Number.isFinite(point.lng) ||
    Math.abs(point.lat) > 90 ||
    Math.abs(point.lng) > 180 ||
    (point.lat === 0 && point.lng === 0)
  )
    return null
  return { lat: point.lat, lng: point.lng }
}

/** Данные принадлежат конкретному грузу, а не всем грузам с тем же городом. */
export function parseAtiPoints(raw: string | null | undefined): { from: Point | null; to: Point | null } {
  try {
    const parsed = JSON.parse(raw ?? "null") as { fromPoint?: unknown; toPoint?: unknown } | null
    return { from: parsePoint(parsed?.fromPoint), to: parsePoint(parsed?.toPoint) }
  } catch {
    return { from: null, to: null }
  }
}

export function atiPlace(address: string, point: Point | null, fallback?: Place): Place | undefined {
  if (!point) return undefined
  const parsed = parseAddress(address)
  const city = parsed.city ?? fallback?.city ?? address
  const region = parsed.region ?? fallback?.region ?? null
  return {
    id: `point:${point.lat.toFixed(6)},${point.lng.toFixed(6)}`,
    city,
    region,
    point,
    timeZone: timeZoneForRegion(region) ?? CITY_TIMEZONES[cityKey(city)] ?? fallback?.timeZone ?? null,
  }
}

/** После изменения адреса заказа координаты старого объявления не применяются. */
export function atiOrderPlaces(
  order: { routeFrom: string; routeTo: string },
  cache: { routeFrom: string; routeTo: string; rawJson: string | null } | null | undefined,
  places: Map<string, Place>
): { pickup?: Place; delivery?: Place } {
  if (!cache) return {}
  const points = parseAtiPoints(cache.rawJson)
  return {
    pickup:
      order.routeFrom === cache.routeFrom
        ? atiPlace(order.routeFrom, points.from, places.get(cityKey(order.routeFrom)))
        : undefined,
    delivery:
      order.routeTo === cache.routeTo
        ? atiPlace(order.routeTo, points.to, places.get(cityKey(order.routeTo)))
        : undefined,
  }
}
