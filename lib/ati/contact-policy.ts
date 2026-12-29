import { extractPhones } from "../clients/normalize"

// No persistent provenance exists for AtiCache.contactPhone. Never infer
// current access or a manual origin from that historical column.
export function historicalAtiContact(): null {
  return null
}

/** The context must be produced by tenant-scoped reads, never by the caller's
 * HTTP body. Linked but inaccessible cache rows fail closed. The cache number
 * is used only for comparison and is never returned by this function. */
export function independentOrderContact(
  order: {
    source?: string | null
    organizationId?: string | null
    atiCacheId?: string | null
    clientContact?: string | null
  },
  context?: {
    organizationId: string
    linkedCache?: { id: string; organizationId: string | null; contactPhone: string | null } | null
  }
): string | null {
  if (!context?.organizationId || order.organizationId !== context.organizationId || !order.clientContact?.trim())
    return null
  if (!order.atiCacheId) return order.clientContact
  const cache = context.linkedCache
  if (!cache || cache.organizationId !== context.organizationId || cache.id !== order.atiCacheId) return null
  if (!cache.contactPhone?.trim()) return order.clientContact
  const orderPhones = extractPhones(order.clientContact)
  const cachePhones = extractPhones(cache.contactPhone)
  if (orderPhones.some((phone) => cachePhones.includes(phone))) return null
  return order.clientContact
}

/** A Client phone is trusted only through an explicit tenant-owned relation. */
export function linkedClientPhone(
  organizationId: string,
  client:
    | {
        organizationId: string | null
        phone: string | null
      }
    | null
    | undefined
): string | null {
  return client?.organizationId === organizationId ? client.phone : null
}

/** Retain only the original order value; a tenant-linked Client may establish
 * that its single phone is already present, but is never a replacement value. */
export function baselineOrderContact(
  order: Parameters<typeof independentOrderContact>[0],
  context: NonNullable<Parameters<typeof independentOrderContact>[1]>,
  clientPhone?: string | null
): string | null {
  if (!context.organizationId || order.organizationId !== context.organizationId) return null
  const raw = order.clientContact
  if (typeof raw === "string" && !raw.trim()) return raw
  if (raw && clientPhone) {
    const orderPhones = extractPhones(raw)
    const ownPhones = extractPhones(clientPhone)
    if (orderPhones.length === 1 && ownPhones.length === 1 && orderPhones[0] === ownPhones[0]) return raw
  }
  return independentOrderContact(order, context)
}
