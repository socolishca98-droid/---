// No persistent provenance exists for AtiCache.contactPhone. Never infer
// current access or a manual origin from that historical column.
export function historicalAtiContact(): null {
  return null
}

/** Order.source is editable and clientContact has no provenance. Fail closed.
 * Explicit manual input can be used in the request that received it, but cannot
 * be distinguished from a copied historical phone after persistence. */
export function independentOrderContact(order: {
  source?: string | null
  atiCacheId?: string | null
  clientContact?: string | null
}): string | null {
  void order
  return null
}

/** A Client phone is trusted only through an explicit tenant-owned relation. */
export function linkedClientPhone(organizationId: string, client: {
  organizationId: string | null
  phone: string | null
} | null | undefined): string | null {
  return client?.organizationId === organizationId ? client.phone : null
}
