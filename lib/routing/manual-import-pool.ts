/** Validate transient request-scoped manual import before it joins the shared pool. */
import type { ManualImportLoad } from "../import/orders-csv"
import { MANUAL_IMPORT_TTL_MS } from "../import/orders-csv"
import type { LoadOrder, Place } from "./types"
import { bodyClass } from "./compatibility"

export const MANUAL_IMPORT_MAX_SELECTED = 200
const validPlace = (p: Place | undefined): p is Place =>
  !!p &&
  typeof p.id === "string" &&
  p.id.length > 0 &&
  p.id.length <= 200 &&
  typeof p.city === "string" &&
  p.city.length > 0 &&
  p.city.length <= 200 &&
  p.point !== null &&
  typeof p.point === "object" &&
  Number.isFinite(p.point.lat) &&
  Math.abs(p.point.lat) <= 90 &&
  Number.isFinite(p.point.lng) &&
  Math.abs(p.point.lng) <= 180 &&
  (p.point.lat !== 0 || p.point.lng !== 0) &&
  (p.region === null || (typeof p.region === "string" && p.region.length <= 200)) &&
  (p.timeZone === null ||
    (typeof p.timeZone === "string" &&
      (() => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: p.timeZone }).format()
          return true
        } catch {
          return false
        }
      })()))
const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 2147483647
/** No DB, no network, no caller-supplied tenant authority. */
export function manualImportPool(
  value: unknown,
  organizationId: string,
  selectedIds: readonly string[] | undefined,
  excludedIds: ReadonlySet<string>,
  now: Date,
  contactableOnly: boolean,
  existingIds: ReadonlySet<string>
): LoadOrder[] {
  if (
    process.env.ROUTE_MANUAL_IMPORT !== "1" ||
    contactableOnly ||
    !Array.isArray(selectedIds) ||
    !Array.isArray(value) ||
    value.length > MANUAL_IMPORT_MAX_SELECTED
  )
    return []
  const selected = new Set(selectedIds),
    counts = new Map<string, number>()
  for (const x of value) if (x && typeof x.id === "string") counts.set(x.id, (counts.get(x.id) ?? 0) + 1)
  const orders: LoadOrder[] = []
  for (const raw of value) {
    const x = raw as ManualImportLoad | null
    if (
      !x ||
      typeof x !== "object" ||
      x.source !== "manual_import" ||
      x.organizationId !== organizationId ||
      typeof x.id !== "string" ||
      !/^manual:[a-f0-9]{64}(?::(?:[2-9]|[1-9][0-9]+))?$/.test(x.id) ||
      !selected.has(x.id) ||
      excludedIds.has(x.id) ||
      existingIds.has(x.id) ||
      counts.get(x.id) !== 1 ||
      !validPlace(x.pickup) ||
      !validPlace(x.delivery) ||
      typeof x.routeFrom !== "string" ||
      x.routeFrom.length === 0 ||
      x.routeFrom.length > 200 ||
      typeof x.routeTo !== "string" ||
      x.routeTo.length === 0 ||
      x.routeTo.length > 200 ||
      (x.weight !== null && !positive(x.weight)) ||
      (x.volume !== null && !positive(x.volume)) ||
      (x.weight === null && x.volume === null) ||
      (x.truckType !== null && (typeof x.truckType !== "string" || x.truckType.length > 200)) ||
      (x.price !== null && (!positive(x.price) || !Number.isSafeInteger(x.price))) ||
      x.priceStatus !== (x.price === null ? "UNKNOWN" : "CONFIRMED")
    )
      continue
    const start = typeof x.loadingDate === "string" ? Date.parse(x.loadingDate) : NaN,
      end = x.loadingEnd === null ? null : typeof x.loadingEnd === "string" ? Date.parse(x.loadingEnd) : NaN
    const scanned = typeof x.scannedAt === "string" ? Date.parse(x.scannedAt) : NaN,
      expiry = typeof x.expiresAt === "string" ? Date.parse(x.expiresAt) : NaN
    if (
      !Number.isFinite(start) ||
      new Date(start).toISOString() !== x.loadingDate ||
      (end !== null && (!Number.isFinite(end) || end < start || new Date(end).toISOString() !== x.loadingEnd)) ||
      !Number.isFinite(scanned) ||
      new Date(scanned).toISOString() !== x.scannedAt ||
      !Number.isFinite(expiry) ||
      new Date(expiry).toISOString() !== x.expiresAt ||
      scanned > now.getTime() ||
      expiry !== scanned + MANUAL_IMPORT_TTL_MS ||
      expiry <= now.getTime()
    )
      continue
    orders.push({
      id: x.id,
      organisationId: organizationId,
      pickup: x.pickup,
      delivery: x.delivery,
      weightKg: x.weight,
      volumeM3: x.volume,
      bodyRequired: x.truckType ? [bodyClass(x.truckType)] : null,
      window: {
        pickup: { from: new Date(start).toISOString(), ...(end !== null ? { to: new Date(end).toISOString() } : {}) },
        delivery: {},
      },
      availabilityExpiresAt: new Date(expiry),
      rate: { amount: x.price ?? 0, basis: "perTrip", status: x.priceStatus, source: "order", raw: x.price },
      exchangeKm: null,
    })
  }
  return orders
}
