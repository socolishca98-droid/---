// app/api/routes/[routeId]/events/route.ts
// События рейса для таймлайна логиста
//
// GET /api/routes/:routeId/events

import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { hideHistoricalContactText } from "@/lib/ati/contact-policy"
import { linkedOrderCaches } from "@/lib/ati/linked-order-caches"

import { canDriverAccessRoute, forbidden, requireAnySession } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
type RouteParams = {
  params: Promise<{ routeId: string }>
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = await requireAnySession(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  try {
    const { routeId } = await params

    if (!routeId) {
      return NextResponse.json({ success: false, error: "routeId is required" }, { status: 400 })
    }

    // Водитель видит события только своего рейса
    if (!(await canDriverAccessRoute(auth.value, routeId))) {
      return forbidden("Рейс назначен другому водителю")
    }

    const events = await prisma.routeEvent.findMany({
      where: scopedWhere(org.organizationId, { routeId }),
      orderBy: { createdAt: "asc" },
      take: 200,
    })

    const eventOrderIds = [...new Set(events.flatMap((event) => (event.orderId ? [event.orderId] : [])))]
    const orders = await prisma.order.findMany({
      where: scopedWhere(org.organizationId, { OR: [{ routeId }, { id: { in: eventOrderIds } }] }),
      select: { id: true, routeId: true, organizationId: true, atiCacheId: true },
    })
    const caches = await linkedOrderCaches(org.organizationId, orders)
    return NextResponse.json({
      success: true,
      events: events.map((event) => {
        const related = event.orderId
          ? orders.filter((order) => order.id === event.orderId)
          : orders.filter((order) => order.routeId === routeId)
        const context =
          event.orderId && related.length === 0
            ? [{ organizationId: org.organizationId, atiCacheId: event.orderId }]
            : related
        const contextCaches = event.orderId && related.length === 0 ? new Map() : caches
        return {
          ...event,
          data: hideHistoricalContactText(event.data, org.organizationId, context, contextCaches),
          address: hideHistoricalContactText(event.address, org.organizationId, context, contextCaches),
        }
      }),
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error"
    console.error("[RouteEvents API] GET error:", message, error)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера", events: [] }, { status: 500 })
  }
}
