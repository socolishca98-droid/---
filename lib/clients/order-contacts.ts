import { prisma } from "@/lib/prisma"

/** Only phones from Client rows explicitly linked to these tenant orders. */
export async function linkedOrderClientPhones(
  organizationId: string,
  orders: ReadonlyArray<{ id: string; clientId?: string | null }>
) {
  const ids = [...new Set(orders.flatMap((order) => (order.clientId ? [order.clientId] : [])))]
  const result = new Map<string, string>()
  if (!ids.length) return result
  const clients = await prisma.client.findMany({
    where: { organizationId, id: { in: ids } },
    select: { id: true, organizationId: true, phone: true },
  })
  const byId = new Map(
    clients
      .filter((client) => client.organizationId === organizationId && ids.includes(client.id))
      .map((client) => [client.id, client.phone])
  )
  for (const order of orders) {
    const phone = order.clientId ? byId.get(order.clientId) : null
    if (phone) result.set(order.id, phone)
  }
  return result
}
