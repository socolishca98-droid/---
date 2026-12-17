// Resolve only contacts already available to this organization. This never
// requests or collects contacts from ATI; an absent contact is unknown, not
// proof that the firm has no phone on ATI.
import { prisma } from "@/lib/prisma"
import { extractPhones } from "@/lib/clients/normalize"
import { clientPhones } from "@/lib/clients/phones"
import { scopedWhere } from "@/lib/org"

export function availablePhone(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    const phone = extractPhones(value)[0]
    if (phone) return phone
  }
  return null
}

type Ati = { atiLoadId: string; firmId: string | null; firmName: string | null; contactPhone: string | null }
type Order = {
  id: string
  clientId: string | null
  clientName: string | null
  clientContact: string
  atiCacheId: string | null
}
type LinkedCache = { id: string; firmId: string | null; contactPhone: string | null }

export async function resolveRoutePhones(organizationId: string, ati: Ati[], orders: Order[], linked: LinkedCache[]) {
  const firmIds = [
    ...new Set(
      [...ati.map((row) => row.firmId), ...linked.map((row) => row.firmId)].filter((id): id is string => Boolean(id))
    ),
  ]
  const clientIds = [...new Set(orders.map((row) => row.clientId).filter((id): id is string => Boolean(id)))]
  const [firmContacts, clients] = await Promise.all([
    firmIds.length
      ? prisma.atiCache.findMany({
          where: scopedWhere(organizationId, { firmId: { in: firmIds }, contactPhone: { not: null } }),
          select: { firmId: true, contactPhone: true },
          orderBy: { scannedAt: "desc" },
        })
      : [],
    clientIds.length
      ? prisma.client.findMany({
          where: scopedWhere(organizationId, { id: { in: clientIds } }),
          select: { id: true, phone: true, phones: true },
        })
      : [],
  ])
  const byFirm = new Map<string, string>()
  for (const row of firmContacts) {
    const phone = availablePhone(row.contactPhone)
    if (row.firmId && phone && !byFirm.has(row.firmId)) byFirm.set(row.firmId, phone)
  }
  const byId = new Map<string, string>()
  for (const client of clients) {
    const phone = availablePhone(...clientPhones(client), client.phone)
    if (phone) byId.set(client.id, phone)
  }
  const linkedById = new Map(linked.map((row) => [row.id, row]))
  const result = new Map<string, string>()
  for (const row of ati) {
    const phone = availablePhone(row.contactPhone) ?? (row.firmId ? byFirm.get(row.firmId) : null)
    if (phone) result.set(row.atiLoadId, phone)
  }
  for (const row of orders) {
    const cache = row.atiCacheId ? linkedById.get(row.atiCacheId) : null
    const phone =
      availablePhone(row.clientContact, cache?.contactPhone) ??
      (row.clientId ? byId.get(row.clientId) : null) ??
      (cache?.firmId ? byFirm.get(cache.firmId) : null)
    if (phone) result.set(row.id, phone)
  }
  return result
}
