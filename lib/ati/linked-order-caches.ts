import { prisma } from "@/lib/prisma"

/** Load historical cache phones solely for tenant-scoped comparison, once per batch. */
export async function linkedOrderCaches(organizationId: string, orders: ReadonlyArray<{ atiCacheId?: string | null }>) {
  const ids = [...new Set(orders.flatMap((order) => (order.atiCacheId ? [order.atiCacheId] : [])))]
  if (!ids.length) return new Map<string, { id: string; organizationId: string | null; contactPhone: string | null }>()
  const rows = await prisma.atiCache.findMany({
    where: { organizationId, id: { in: ids } },
    select: { id: true, organizationId: true, contactPhone: true },
  })
  return new Map(
    rows.filter((row) => row.organizationId === organizationId && ids.includes(row.id)).map((row) => [row.id, row])
  )
}
