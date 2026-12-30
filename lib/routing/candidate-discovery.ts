// Test-only integration: real database/provider behavior and client identity
// handling remain unverified. This path must not be enabled in production.
// Bounded discovery over server-authored board observations. It never treats a
// token, tenant id, or the client-provided list as a grant.
import { prisma } from "@/lib/prisma"
import { normalizeCityKey, isUsablePoint } from "../ati/search-geo"
import { preliminaryCache } from "./preliminary-availability"
import { straightKm } from "./distance"

export interface Observation {
  id: string
  organizationId: string
  cacheId: string
  externalId: string
  source: string
  connectionGeneration: string
  accessScope: string
  state: string
  observedAt: Date
  expiresAt: Date | null
  routeFrom: string | null
  routeFromKey: string | null
  routeTo: string | null
  routeToKey: string | null
  fromLat: number | null
  fromLng: number | null
  toLat: number | null
  toLng: number | null
  distance: number | null
  weight: number | null
  volume: number | null
  cargoType: string | null
  truckType: string | null
  price: number | null
  priceStatus: string | null
  loadingDate: Date | null
}
export class DiscoveryError extends Error {
  readonly code: string
  constructor(code: string) {
    super(`область доступа не подтверждена (${code})`)
    this.name = "DiscoveryError"
    this.code = code
  }
}
export interface DiscoveryScope {
  organizationId: string
  generation: string
  scopeId: string
  firmId: string
  contactId: string
}

export async function requireDiscoveryScope(organizationId: string, now: Date): Promise<DiscoveryScope> {
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY !== "1" ||
    process.env.ROUTE_ORG_CACHE_DISCOVERY !== "1" ||
    process.env.ATI_BOARDS_OBSERVATIONS !== "1" ||
    process.env.ROUTE_PRELIMINARY_MODE !== "1"
  )
    throw new DiscoveryError("candidate_scope_disabled")
  const connection = await prisma.atiConnection.findFirst({
    where: { organizationId, status: "active" },
    select: { id: true, firmId: true, contactId: true },
  })
  if (!connection?.firmId || !connection.contactId) throw new DiscoveryError("candidate_connection_unverified")
  const scope = await prisma.atiBoardsAccessScope.findFirst({
    where: {
      organizationId,
      connectionGeneration: connection.id,
      firmId: connection.firmId,
      contactId: connection.contactId,
      status: "APPROVED",
      validUntil: { gt: now },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true },
  })
  if (!scope) throw new DiscoveryError("candidate_scope_unverified")
  return {
    organizationId,
    generation: connection.id,
    scopeId: scope.id,
    firmId: connection.firmId,
    contactId: connection.contactId,
  }
}

const fields = {
  id: true,
  organizationId: true,
  cacheId: true,
  externalId: true,
  source: true,
  connectionGeneration: true,
  accessScope: true,
  state: true,
  observedAt: true,
  expiresAt: true,
  routeFrom: true,
  routeFromKey: true,
  routeTo: true,
  routeToKey: true,
  fromLat: true,
  fromLng: true,
  toLat: true,
  toLng: true,
  distance: true,
  weight: true,
  volume: true,
  cargoType: true,
  truckType: true,
  price: true,
  priceStatus: true,
  loadingDate: true,
} as const
const BATCH = 200
const MAX_TIES = 400
const orderBy = [{ observedAt: "desc" as const }, { id: "desc" as const }]

/** Latest is determined BEFORE TTL, state or geography filtering. If the tie
 * query reaches its safety cap, return nothing instead of reviving stale data. */
async function latest(scope: DiscoveryScope, ids: string[]) {
  if (!ids.length) return { rows: [] as Observation[], incomplete: false, read: 0 }
  const base = {
    organizationId: scope.organizationId,
    connectionGeneration: scope.generation,
    accessScope: scope.scopeId,
    source: "ATI_BOARDS",
  }
  const groups = await prisma.externalLoadObservation.groupBy({
    by: ["externalId"],
    where: { ...base, externalId: { in: ids } },
    _max: { observedAt: true },
  })
  const pairs = groups.flatMap((g) =>
    g._max.observedAt ? [{ externalId: g.externalId, observedAt: g._max.observedAt }] : []
  )
  if (!pairs.length) return { rows: [] as Observation[], incomplete: false, read: 0 }
  const all: Observation[] = await prisma.externalLoadObservation.findMany({
    where: { ...base, OR: pairs },
    orderBy,
    take: MAX_TIES + 1,
    select: fields,
  })
  if (all.length > MAX_TIES) return { rows: [] as Observation[], incomplete: true, read: all.length }
  const result = new Map<string, Observation>()
  for (const row of all) if (!result.has(row.externalId)) result.set(row.externalId, row)
  return { rows: [...result.values()], incomplete: false, read: all.length }
}

async function localEligible(scope: DiscoveryScope, rows: Observation[], excluded: ReadonlySet<string>, now: Date) {
  const valid = rows.filter(
    (row) =>
      row.state === "OBSERVED" &&
      row.expiresAt instanceof Date &&
      row.expiresAt.getTime() > now.getTime() &&
      row.routeFrom &&
      row.routeTo &&
      !excluded.has(row.externalId) &&
      !excluded.has(row.cacheId)
  )
  if (!valid.length) return []
  const caches: Array<{ id: string; atiLoadId: string; status: string }> = await prisma.atiCache.findMany({
    where: { organizationId: scope.organizationId, id: { in: valid.map((row) => row.cacheId) } },
    select: { id: true, atiLoadId: true, status: true },
  })
  const links: Array<{ id: string; atiCacheId: string | null }> = await prisma.order.findMany({
    where: {
      organizationId: scope.organizationId,
      OR: [{ atiCacheId: { in: valid.map((row) => row.cacheId) } }, { id: { in: valid.map((row) => row.externalId) } }],
    },
    select: { id: true, atiCacheId: true },
  })
  const cacheById = new Map(caches.map((row) => [row.id, row]))
  const linked = new Set(links.flatMap((row) => (row.atiCacheId ? [row.atiCacheId] : [])))
  const collisions = new Set(links.map((row) => row.id))
  return valid.filter((row) => {
    const cache = cacheById.get(row.cacheId)
    return (
      cache?.status === "new" &&
      cache.atiLoadId === row.externalId &&
      !linked.has(row.cacheId) &&
      !collisions.has(row.externalId)
    )
  })
}

export async function discoverCandidates(
  scope: DiscoveryScope | null | undefined,
  selectedIds: string[],
  excludedIds: string[],
  now: Date,
  detourKm: number,
  horizonEnd: Date
) {
  // A structural caller-supplied scope is not an access grant. Independently
  // fail closed before the first query and revalidate the current grant.
  const denied = (reason: string) => ({
    observations: [] as Observation[],
    incomplete: false,
    read: 0,
    initial: 0,
    continuation: 0,
    keys: [] as string[],
    beforeAccountingIds: [] as string[],
    reason,
  })
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY !== "1" ||
    process.env.ROUTE_ORG_CACHE_DISCOVERY !== "1" ||
    process.env.ATI_BOARDS_OBSERVATIONS !== "1" ||
    process.env.ROUTE_PRELIMINARY_MODE !== "1"
  )
    return denied("candidate_scope_disabled")
  if (
    !scope ||
    [scope.organizationId, scope.generation, scope.scopeId, scope.firmId, scope.contactId].some(
      (value) => typeof value !== "string" || value.trim().length === 0
    )
  )
    return denied("candidate_scope_unverified")
  let verified: DiscoveryScope
  try {
    verified = await requireDiscoveryScope(scope.organizationId, new Date())
  } catch (error) {
    if (error instanceof DiscoveryError) return denied(error.code)
    throw error
  }
  if (
    verified.generation !== scope.generation ||
    verified.scopeId !== scope.scopeId ||
    verified.firmId !== scope.firmId ||
    verified.contactId !== scope.contactId
  )
    return denied("candidate_scope_unverified")
  const base = {
    organizationId: scope.organizationId,
    connectionGeneration: scope.generation,
    accessScope: scope.scopeId,
    source: "ATI_BOARDS",
  }
  const selectedKeys = [...new Set(selectedIds)].slice(0, BATCH)
  const initialLatest = await latest(scope, selectedKeys)
  const excluded = new Set(excludedIds)
  const initial = (await localEligible(scope, initialLatest.rows, excluded, now)).filter((row) => {
    const decision = preliminaryCache(
      {
        id: row.cacheId,
        atiLoadId: row.externalId,
        status: "new",
        loadingDate: row.loadingDate,
        scannedAt: row.observedAt,
        expiresAt: row.expiresAt,
      },
      now,
      { sourceStatus: "unknown" }
    )
    return (
      decision.canCalculate &&
      decision.assessment.retention === "VALID" &&
      (!row.loadingDate || row.loadingDate <= horizonEnd)
    )
  })
  const needs = new Map<string, Array<{ lat: number; lng: number }>>()
  let missingNeeds = false
  for (const row of initial) {
    const key = row.routeToKey || normalizeCityKey(row.routeTo)
    if (!key) {
      missingNeeds = true
      continue
    }
    const list = needs.get(key) ?? []
    const point = { lat: row.toLat, lng: row.toLng }
    if (isUsablePoint(point)) {
      list.push(point)
      needs.set(key, list)
    } else missingNeeds = true
  }
  const keys = [...needs.keys()].slice(0, 12)
  // Allocate the existing budget fairly across unloading cities: a busy city
  // must not consume every slot before the other indexed needs are inspected.
  const perKey = Math.max(1, Math.floor(BATCH / Math.max(1, keys.length)))
  // Prefer known higher rates, then shorter reported loaded distance; this is
  // only a bounded candidate heuristic, not a profitability claim. The final
  // independent latest-version, scope, TTL and geography checks still apply.
  // Cursor is a unique id under a total deterministic ordering; a sentinel
  // beyond each key's budget keeps truncation visible to the caller.
  const candidateOrder = [
    { price: { sort: "desc" as const, nulls: "last" as const } },
    { distance: { sort: "asc" as const, nulls: "last" as const } },
    ...orderBy,
  ]
  const pages: Array<Array<{ id: string; externalId: string }>> = await Promise.all(
    keys.map(async (key) => {
      // Already selected loads do not consume scarce continuation slots.
      const where = {
        ...base,
        externalId: { notIn: initial.map((row) => row.externalId) },
        routeFromKey: { in: [key] },
      }
      const takeFirst = Math.max(1, Math.ceil(perKey / 2))
      const first: Array<{ id: string; externalId: string }> = await prisma.externalLoadObservation.findMany({
        where,
        orderBy: candidateOrder,
        take: takeFirst,
        select: { id: true, externalId: true },
      })
      if (first.length < takeFirst) return first
      const second: Array<{ id: string; externalId: string }> = await prisma.externalLoadObservation.findMany({
        where,
        orderBy: candidateOrder,
        cursor: { id: first[first.length - 1].id },
        skip: 1,
        take: perKey - takeFirst + 1,
        select: { id: true, externalId: true },
      })
      return [...first, ...second]
    })
  )
  const hits = pages.flatMap((page) => page.slice(0, perKey))
  const followLatest = await latest(scope, [...new Set(hits.map((row) => row.externalId))])
  const follow = (await localEligible(scope, followLatest.rows, excluded, now)).filter((row) => {
    const points = row.routeFromKey ? needs.get(row.routeFromKey) : undefined
    if (!points) return false // Reject an older geography hit after a route change.
    const point = { lat: row.fromLat, lng: row.fromLng }
    return isUsablePoint(point) && points.some((p) => straightKm(p, point) <= detourKm)
  })
  const combined = new Map<string, Observation>()
  for (const row of [...initial, ...follow]) if (!combined.has(row.externalId)) combined.set(row.externalId, row)
  const observations = [...combined.values()].slice(0, BATCH)
  // Count only identities actually returned by bounded latest queries. An
  // unseen SQL-filtered or unread row cannot be assigned a fabricated count.
  const accepted = new Set(observations.map((row) => row.externalId))
  const beforeAccountingIds = [
    ...new Set(
      [...initialLatest.rows, ...followLatest.rows]
        .filter((row) => !accepted.has(row.externalId) && !excluded.has(row.externalId) && !excluded.has(row.cacheId))
        .map((row) => row.externalId)
    ),
  ]
  return {
    observations,
    beforeAccountingIds,
    incomplete:
      missingNeeds ||
      new Set(selectedIds).size > BATCH ||
      pages.some((page) => page.length > perKey) ||
      initialLatest.incomplete ||
      followLatest.incomplete ||
      needs.size > keys.length ||
      combined.size > BATCH,
    read: initialLatest.read + pages.reduce((sum, page) => sum + page.length, 0) + followLatest.read,
    initial: initial.length,
    continuation: follow.length,
    keys,
  }
}
