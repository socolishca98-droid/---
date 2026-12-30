import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { hideHistoricalContactText } from "@/lib/ati/contact-policy"
import { linkedOrderCaches } from "@/lib/ati/linked-order-caches"
import { requireStaff } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { dispatchHistory, DISPATCH_KIND, DISPATCH_CANCEL_KIND } from "@/lib/documents/dispatch"

export const dynamic = "force-dynamic"
const LIMIT = 20

/** Завершённые рейсы постранично; отсутствие записи означает неизвестный статус. */
export async function GET(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response
  const rawOffset = new URL(request.url).searchParams.get("offset") ?? "0"
  if (!/^\d{1,7}$/.test(rawOffset))
    return NextResponse.json({ success: false, error: "Некорректная страница" }, { status: 400 })
  const offset = Number(rawOffset)
  try {
    const routes: Array<{
      id: string
      name: string | null
      completedAt: Date | null
      orders: Array<{
        id: string
        organizationId: string | null
        atiCacheId: string | null
        clientName: string | null
        routeFrom: string
        routeTo: string
        status: string
      }>
    }> = await prisma.route.findMany({
      where: scopedWhere(org.organizationId, { status: "completed" }),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: offset,
      take: LIMIT + 1,
      select: {
        id: true,
        name: true,
        completedAt: true,
        orders: {
          where: scopedWhere(org.organizationId),
          select: {
            id: true,
            organizationId: true,
            atiCacheId: true,
            clientName: true,
            routeFrom: true,
            routeTo: true,
            status: true,
          },
          orderBy: { createdAt: "asc" },
        },
      },
    })
    const page = routes.slice(0, LIMIT)
    const orderIds = page.flatMap((route) => route.orders.map((order) => order.id))
    const rows = orderIds.length
      ? await prisma.orderNegotiation.findMany({
          where: scopedWhere(org.organizationId, {
            kind: { in: [DISPATCH_KIND, DISPATCH_CANCEL_KIND] },
            orderId: { in: orderIds },
          }),
          orderBy: { createdAt: "desc" },
        })
      : []
    const orders = page.flatMap((route) => route.orders)
    const caches = await linkedOrderCaches(org.organizationId, orders)
    const ordersById = new Map(orders.map((order) => [order.id, order]))
    const entries = dispatchHistory(rows).map((entry) => {
      const order = ordersById.get(entry.orderId)
      return {
        ...entry,
        recipient: order ? hideHistoricalContactText(entry.recipient, org.organizationId, [order], caches) : null,
      }
    })
    const publicRoutes = page.map((route) => ({
      ...route,
      orders: route.orders.map(({ organizationId: _organizationId, atiCacheId: _atiCacheId, ...order }) => order),
    }))
    return NextResponse.json({
      success: true,
      routes: publicRoutes,
      entries,
      hasMore: routes.length > LIMIT,
      limit: LIMIT,
      offset,
    })
  } catch (error) {
    console.error("[document-dispatch list]", error)
    return NextResponse.json({ success: false, error: "Не удалось загрузить отправки" }, { status: 500 })
  }
}
