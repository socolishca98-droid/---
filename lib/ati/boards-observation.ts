// Isolated board snapshots. A successful response is NOT permission to retain
// or reuse it: an independently provisioned, unexpired scope is also required.
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import { cityWithRegion } from "./boards-mapping"
import { normalizeCityKey, isUsablePoint } from "./search-geo"
import { parseAtiRate } from "../pricing/status"
import { parseCacheDate } from "../cache-date"

type ObjectValue = Record<string, unknown>
const object = (v: unknown): ObjectValue => (v && typeof v === "object" && !Array.isArray(v) ? (v as ObjectValue) : {})
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null)
const positive = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : NaN
  return Number.isFinite(n) && n > 0 ? n : null
}
const integer = (v: number | null): number | null => (v !== null && v <= 2147483647 ? Math.round(v) : null)

/** Only mapped fields from this response: no legacy rawJson or contacts. */
export function boardSnapshot(value: unknown, observedAt: Date) {
  const item = object(value),
    load = object(item.load),
    truck = object(item.truck)
  const pickup = object(item.loading),
    delivery = object(item.unloading)
  const from = object(pickup.location),
    to = object(delivery.location)
  const id = text(item.id),
    fromName = text(from.city),
    toName = text(to.city)
  if (!id || !fromName || !toName) return null
  const routeFrom = cityWithRegion(fromName, text(from.region) ?? "")
  const routeTo = cityWithRegion(toName, text(to.region) ?? "")
  const fromPoint = isUsablePoint(pickup.point) ? pickup.point : null
  const toPoint = isUsablePoint(delivery.point) ? delivery.point : null
  const loadingDate = parseCacheDate(pickup.firstDate)
  const expiresAt = new Date((loadingDate ?? observedAt).getTime() + 2 * 86400000)
  const rate = object(item.rate)
  const parsed = parseAtiRate({ priceNds: rate.priceNds, priceNoNds: rate.priceNoNds, price: rate.price })
  const weightTons = positive(load.weight)
  const boardId =
    typeof item.boardId === "number" && Number.isSafeInteger(item.boardId) ? String(item.boardId) : text(item.boardId)
  return {
    externalId: id,
    boardId,
    routeFrom,
    routeFromKey: normalizeCityKey(routeFrom),
    routeTo,
    routeToKey: normalizeCityKey(routeTo),
    fromLat: fromPoint?.lat ?? null,
    fromLng: fromPoint?.lng ?? null,
    toLat: toPoint?.lat ?? null,
    toLng: toPoint?.lng ?? null,
    distance: integer(positive(object(item.route).distance)),
    weight: integer(weightTons === null ? null : weightTons * 1000),
    volume: positive(load.volume),
    cargoType: text(load.cargoType),
    truckType: Array.isArray(truck.carTypes)
      ? truck.carTypes.filter((x): x is string => typeof x === "string").join(", ") || null
      : null,
    price: parsed.status === "CONFIRMED" ? integer(parsed.amountRub) : null,
    priceStatus: parsed.status,
    loadingDate,
    expiresAt,
  }
}

/**
 * The caller captures generation and time before the HTTP request. Both locks
 * are conditional writes in one Prisma transaction; replacement/revocation
 * must use the same database rows. No claims about real DB isolation are made
 * until concurrency tests are run on both supported providers.
 */
export async function saveBoardObservations(input: {
  organizationId: string
  connectionGeneration: string
  startedAt: Date
  loads: readonly unknown[]
}): Promise<{ rows: Array<{ id: string; atiLoadId: string }>; created: number; updated: number }> {
  if (process.env.ATI_BOARDS_OBSERVATIONS !== "1") throw new Error("boards_observations_disabled")
  if (!input.organizationId || !input.connectionGeneration || !Number.isFinite(input.startedAt.getTime()))
    throw new Error("invalid_boards_context")
  const snapshots = input.loads
    .map((row) => boardSnapshot(row, input.startedAt))
    .filter((row): row is NonNullable<typeof row> => row !== null)
  const unique = [...new Map(snapshots.map((row) => [row.externalId, row])).values()]
  if (unique.length === 0) return { rows: [], created: 0, updated: 0 }
  if (unique.length > 2000) throw new Error("boards_batch_limit")
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // Transaction-scoped PostgreSQL advisory lock survives transaction pooling:
    // it is released on COMMIT/ROLLBACK, never stored on the pooled session.
    const lockKey = JSON.stringify([input.organizationId, input.connectionGeneration])
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))::text AS locked`
    const connection = await tx.atiConnection.updateMany({
      where: { organizationId: input.organizationId, id: input.connectionGeneration, status: "active" },
      data: { status: "active" },
    })
    if (connection.count !== 1) throw new Error("boards_connection_changed")
    const now = new Date()
    const scope = await tx.atiBoardsAccessScope.findFirst({
      where: {
        organizationId: input.organizationId,
        connectionGeneration: input.connectionGeneration,
        status: "APPROVED",
        validUntil: { gt: now },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, firmId: true, contactId: true },
    })
    if (!scope || !scope.firmId || !scope.contactId) throw new Error("boards_scope_unverified")
    const identity = await tx.atiConnection.findFirst({
      where: { organizationId: input.organizationId, id: input.connectionGeneration, status: "active" },
      select: { firmId: true, contactId: true },
    })
    if (!identity || identity.firmId !== scope.firmId || identity.contactId !== scope.contactId)
      throw new Error("boards_identity_unverified")
    const lockedScope = await tx.atiBoardsAccessScope.updateMany({
      where: {
        id: scope.id,
        organizationId: input.organizationId,
        connectionGeneration: input.connectionGeneration,
        firmId: scope.firmId,
        contactId: scope.contactId,
        status: "APPROVED",
        validUntil: { gt: now },
      },
      data: { status: "APPROVED" },
    })
    if (lockedScope.count !== 1) throw new Error("boards_scope_changed")
    const ids = unique.map((row) => row.externalId)
    const before: Array<{ id: string; atiLoadId: string; status: string }> = await tx.atiCache.findMany({
      where: { organizationId: input.organizationId, atiLoadId: { in: ids } },
      select: { id: true, atiLoadId: true, status: true },
    })
    const present = new Set(before.map((row) => row.atiLoadId))
    const missing = unique.filter((row) => !present.has(row.externalId))
    for (let i = 0; i < missing.length; i += 40)
      await tx.atiCache.createMany({
        data: missing.slice(i, i + 40).map((row) => ({
          organizationId: input.organizationId,
          atiLoadId: row.externalId,
          routeFrom: row.routeFrom,
          routeTo: row.routeTo,
          routeFromId: row.routeFromKey,
          routeToId: row.routeToKey,
          distance: row.distance,
          weight: row.weight,
          volume: row.volume,
          cargoType: row.cargoType,
          truckType: row.truckType,
          price: row.price,
          priceStatus: row.priceStatus,
          loadingDate: row.loadingDate,
          scannedAt: input.startedAt,
          expiresAt: row.expiresAt,
          status: "new",
          contactPhone: null,
          contactName: null,
          rawJson: JSON.stringify({
            fromPoint: row.fromLat === null ? null : { lat: row.fromLat, lng: row.fromLng },
            toPoint: row.toLat === null ? null : { lat: row.toLat, lng: row.toLng },
            source: "boards",
          }),
        })),
      })
    const cached: Array<{ id: string; atiLoadId: string; status: string }> = await tx.atiCache.findMany({
      where: { organizationId: input.organizationId, atiLoadId: { in: ids } },
      select: { id: true, atiLoadId: true, status: true },
    })
    const byExternal = new Map(cached.map((row) => [row.atiLoadId, row]))
    const records = unique.flatMap((row) => {
      const cache = byExternal.get(row.externalId)
      if (!cache || cache.status !== "new") return []
      return [
        {
          ...row,
          organizationId: input.organizationId,
          cacheId: cache.id,
          source: "ATI_BOARDS",
          connectionGeneration: input.connectionGeneration,
          accessScope: scope.id,
          state: "OBSERVED",
          observedAt: input.startedAt,
        },
      ]
    })
    // A retry of the same captured observation must not create another row.
    // The transaction-scoped advisory lock serializes this generation, so two
    // cooperating writers cannot both pass the check before committing.
    const previous = await tx.externalLoadObservation.findMany({
      where: {
        organizationId: input.organizationId,
        connectionGeneration: input.connectionGeneration,
        accessScope: scope.id,
        source: "ATI_BOARDS",
        observedAt: input.startedAt,
        externalId: { in: records.map((row) => row.externalId) },
      },
    })
    const byId = new Map<string, (typeof previous)[number]>()
    for (const row of previous) {
      if (byId.has(row.externalId)) throw new Error("boards_observation_duplicate")
      byId.set(row.externalId, row)
    }
    const equal = (a: unknown, b: unknown) =>
      a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : Object.is(a, b)
    const pending = records.filter((row) => {
      const existing = byId.get(row.externalId)
      if (!existing) return true
      if (Object.entries(row).some(([key, value]) => !equal(value, existing[key as keyof typeof existing])))
        throw new Error("boards_observation_conflict")
      return false
    })
    for (let i = 0; i < pending.length; i += 40)
      await tx.externalLoadObservation.createMany({ data: pending.slice(i, i + 40) })
    // A scope can expire while this batch is being written. Roll back rather
    // than report successful persistence after that boundary.
    const stillValid = await tx.atiBoardsAccessScope.findFirst({
      where: {
        id: scope.id,
        organizationId: input.organizationId,
        connectionGeneration: input.connectionGeneration,
        firmId: scope.firmId,
        contactId: scope.contactId,
        status: "APPROVED",
        validUntil: { gt: new Date() },
      },
      select: { id: true },
    })
    if (!stillValid) throw new Error("boards_scope_expired")
    const rows = unique.flatMap((row) => {
      const cache = byExternal.get(row.externalId)
      if (!cache || cache.status !== "new") return []
      return [
        {
          ...row,
          id: cache.id,
          atiLoadId: row.externalId,
          organizationId: input.organizationId,
          status: "new",
          scannedAt: input.startedAt,
          fromPoint: row.fromLat === null ? null : { lat: row.fromLat, lng: row.fromLng },
          toPoint: row.toLat === null ? null : { lat: row.toLat, lng: row.toLng },
          source: "boards" as const,
          firmId: null,
          firmName: null,
          contactPhone: null,
          contactName: null,
        },
      ]
    })
    return { rows, created: missing.length, updated: records.length - missing.length }
  })
}
