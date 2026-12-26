// Only independently identified, tenant-scoped contacts may be returned.
// Historical ATI and ambiguous order phone fields are never used.
import { extractPhones } from "@/lib/clients/normalize"
import { independentOrderContact } from "../ati/contact-policy"
import { prisma } from "@/lib/prisma"

export function availablePhone(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    const phone = extractPhones(value)[0]
    if (phone) return phone
  }
  return null
}

type Ati = { atiLoadId: string; firmId: string | null; firmName: string | null; contactPhone: string | null }
type Order = { id: string; source?: string | null; clientId: string | null; clientName: string | null; clientContact: string; atiCacheId: string | null }
type LinkedCache = { id: string; firmId: string | null; contactPhone: string | null }

export async function resolveRoutePhones(organizationId: string, _ati: Ati[], orders: Order[], _linked: LinkedCache[]) {
  const result = new Map<string, string>()
  for (const row of orders) {
    const phone = availablePhone(independentOrderContact(row))
    if (phone) result.set(row.id, phone)
  }
  // A linked Client is independent of the ambiguous Order.clientContact field.
  // Scope the client query itself to the active organisation: a forged or stale
  // clientId must not expose another tenant's phone.
  const clientIds = [...new Set(orders.flatMap(row => row.clientId ? [row.clientId] : []))]
  if (clientIds.length > 0) {
    const clients = await prisma.client.findMany({
      where: { organizationId, id: { in: clientIds } },
      select: { id: true, organizationId: true, phone: true },
    })
    const byId = new Map(clients.filter(client => client.organizationId === organizationId && clientIds.includes(client.id))
      .map(client => [client.id, availablePhone(client.phone)]))
    for (const row of orders) {
      const phone = row.clientId ? byId.get(row.clientId) : null
      if (phone) result.set(row.id, phone)
    }
  }
  // Separate table contains only explicit staff entry. Never infer an origin
  // from Order.clientContact or AtiCache.contactPhone. The order IDs already
  // came from the tenant-scoped, availability-filtered pool.
  if (process.env.ROUTE_MANUAL_ORDER_CONTACTS === "1" && orders.length > 0) {
    const ids = orders.map(row => row.id)
    const contacts = await prisma.manualOrderContact.findMany({
      where: { organizationId, orderId: { in: ids } },
      select: { orderId: true, phone: true },
    })
    const allowed = new Set(ids)
    for (const contact of contacts) {
      const phone = allowed.has(contact.orderId) ? availablePhone(contact.phone) : null
      if (phone) result.set(contact.orderId, phone)
    }
  }
  return result
}
