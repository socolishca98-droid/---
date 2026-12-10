import { prisma } from "@/lib/prisma"
import { scopedWhere } from "@/lib/org"
import { REVENUE_ORDER_STATUSES } from "./revenue"

/** Согласованная цена, даже нулевая, имеет приоритет над первоначальной. */
export async function orderRevenueForOrganization(organizationId: string): Promise<number> {
  const status = { in: [...REVENUE_ORDER_STATUSES] }
  const [agreed, quoted] = await Promise.all([
    prisma.order.aggregate({
      where: scopedWhere(organizationId, { status, agreedPrice: { not: null } }),
      _sum: { agreedPrice: true },
    }),
    prisma.order.aggregate({
      where: scopedWhere(organizationId, { status, agreedPrice: null }),
      _sum: { price: true },
    }),
  ])
  return (agreed._sum.agreedPrice ?? 0) + (quoted._sum.price ?? 0)
}
