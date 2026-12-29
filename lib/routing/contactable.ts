// Only independently identified, tenant-scoped contacts may be returned.
// Historical ATI and ambiguous order phone fields are never used.
import { clientPhones } from "@/lib/clients/phones"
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
type Order = {
  id: string
  organizationId?: string | null
  source?: string | null
  clientId: string | null
  clientName: string | null
  clientContact: string
  atiCacheId: string | null
}
type LinkedCache = { id: string; organizationId: string | null; firmId: string | null; contactPhone: string | null }

export class ManualContactsUnavailable extends Error {
  constructor() {
    super("Хранилище ручных контактов недоступно; функция требует отдельного обновления базы.")
    this.name = "ManualContactsUnavailable"
  }
}

export async function resolveRoutePhones(organizationId: string, _ati: Ati[], orders: Order[], linked: LinkedCache[]) {
  const result = new Map<string, string>()
  // The production caller passes rows already tenant-scoped. Rows with an
  // explicit, nonmatching tenant are never eligible for any contact lookup.
  orders = orders.filter((row) => row.organizationId === undefined || row.organizationId === organizationId)
  const caches = new Map(linked.filter((row) => row.organizationId === organizationId).map((row) => [row.id, row]))
  for (const row of orders) {
    const phone = availablePhone(
      independentOrderContact(row, {
        organizationId,
        linkedCache: row.atiCacheId ? caches.get(row.atiCacheId) : null,
      })
    )
    if (phone) result.set(row.id, phone)
  }
  // A linked Client is independent of the ambiguous Order.clientContact field.
  // Scope the client query itself to the active organisation: a forged or stale
  // clientId must not expose another tenant's phone.
  const clientIds = [...new Set(orders.flatMap((row) => (row.clientId ? [row.clientId] : [])))]
  if (clientIds.length > 0) {
    const clients = await prisma.client.findMany({
      where: { organizationId, id: { in: clientIds } },
      select: { id: true, organizationId: true, phone: true, phones: true },
    })
    const byId = new Map(
      clients
        .filter((client) => client.organizationId === organizationId && clientIds.includes(client.id))
        .map((client) => [client.id, availablePhone(...clientPhones(client), client.phone)])
    )
    for (const row of orders) {
      // Baseline chose an Order phone first, then the linked cache phone,
      // and only then the linked Client. Do not replace a hidden or already
      // selected baseline value with a different Client phone.
      const cache = row.atiCacheId ? caches.get(row.atiCacheId) : null
      if (availablePhone(row.clientContact, cache?.contactPhone)) continue
      const phone = row.clientId ? byId.get(row.clientId) : null
      if (phone) result.set(row.id, phone)
    }
  }
  // Separate table contains only explicit staff entry. Never infer an origin
  // from Order.clientContact or AtiCache.contactPhone. The order IDs already
  // came from the tenant-scoped, availability-filtered pool.
  if (process.env.ROUTE_MANUAL_ORDER_CONTACTS === "1" && orders.length > 0) {
    const ids = orders.map((row) => row.id)
    let contacts: Array<{ orderId: string; phone: string }>
    try {
      contacts = await prisma.manualOrderContact.findMany({
        where: { organizationId, orderId: { in: ids } },
        select: { orderId: true, phone: true },
      })
    } catch (error) {
      // A missing optional table is not permission to expose legacy contacts.
      if (error && typeof error === "object" && "code" in error && error.code === "P2021")
        throw new ManualContactsUnavailable()
      throw error
    }
    const allowed = new Set(ids)
    for (const contact of contacts) {
      const phone = allowed.has(contact.orderId) ? availablePhone(contact.phone) : null
      if (phone) result.set(contact.orderId, phone)
    }
  }
  return result
}
