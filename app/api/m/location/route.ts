// app/api/m/location/route.ts

import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"

import { requireDriver } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { logRouteEvent } from "@/lib/routes/service"
import { OCCUPYING_ORDER_STATUSES } from "@/lib/orders/stages"
import { parseClientIssuedAt } from "@/lib/http/client-time"

// Заказ занимает водителя/машину, пока он в рейсе, на документах, назначен или на контроле
// (канон жизненного цикла заказа — lib/orders/stages.ts)
const ACTIVE_ORDER_STATUSES = OCCUPYING_ORDER_STATUSES

async function getActiveOrderForDriver(driverId: string, organizationId: string) {
  return prisma.order.findFirst({
    where: scopedWhere(organizationId, {
      assignedDriverId: driverId,
      status: { in: ACTIVE_ORDER_STATUSES as any },
    }),
    orderBy: { createdAt: "asc" },
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireDriver(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  // Водитель отправляет только свою позицию: driverId из тела запроса больше не принимается
  const driverId = auth.value.driver.id

  try {
    const body = await request.json().catch(() => ({}))

    // Два режима:
    //  1) живой тап — одна точка {lat,lng} или {latitude,longitude};
    //  2) офлайн-буфер телефона — { points: [...] } до 500 точек; они
    //     помечаются capturedAt (время съёмки, а не время доставки).
    // В обоих режимах применяется правило «последняя точка побеждает»:
    // для карты и поиска водителя важен момент поломки связи, а не
    // маршрутный поезд координат.
    const rawPoints: unknown[] = Array.isArray(body?.points) ? body.points.slice(0, 500) : [body]

    const parsed: { lat: number; lng: number; at: Date }[] = []
    for (const raw of rawPoints) {
      if (!raw || typeof raw !== "object") continue
      const point = raw as {
        lat?: unknown
        lng?: unknown
        latitude?: unknown
        longitude?: unknown
        capturedAt?: unknown
      }
      // Поддержка обоих вариантов именования координат
      const lat = typeof point.lat === "number" ? point.lat : point.latitude
      const lng = typeof point.lng === "number" ? point.lng : point.longitude
      if (typeof lat !== "number" || typeof lng !== "number") continue
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue
      if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue
      const at = parseClientIssuedAt(typeof point.capturedAt === "string" ? point.capturedAt : undefined) ?? new Date()
      parsed.push({ lat, lng, at })
    }

    if (parsed.length === 0) {
      return NextResponse.json({ success: false, error: "lat и lng обязательны" }, { status: 400 })
    }

    // Точки из буфера могут прийти не по порядку — берём самую свежую
    parsed.sort((a, b) => a.at.getTime() - b.at.getTime())
    const latest = parsed[parsed.length - 1]

    // Карточка водителя гарантированно существует — её проверила сессия

    // updateMany с фильтром организации: чужую карточку водителя не изменить
    const positionUpdate = await prisma.driver.updateMany({
      where: scopedWhere(org.organizationId, {
        id: driverId,
        OR: [{ lastGpsUpdate: null }, { lastGpsUpdate: { lt: latest.at } }],
      }),
      data: {
        latitude: latest.lat,
        longitude: latest.lng,
        // «Свежесть» позиции — время съёмки, а не время доставки: иначе
        // водитель, пропавший с радаров на час, выглядел бы «только что на связи»
        lastGpsUpdate: latest.at,
      },
    })

    const updated = await prisma.driver.findFirstOrThrow({
      where: scopedWhere(org.organizationId, { id: driverId }),
    })

    // Пишем событие локации в таймлайн (если есть активный маршрут)
    // Опционально можно писать не каждую точку, а раз в N минут/метров
    try {
      const activeOrder = await getActiveOrderForDriver(driverId, org.organizationId)
      if (positionUpdate.count > 0 && activeOrder?.routeId) {
        await logRouteEvent(prisma, {
          organizationId: org.organizationId,
          routeId: activeOrder.routeId,
          driverId,
          vehicleId: updated.vehicleId || null,
          orderId: activeOrder.id,
          type: "location",
          latitude: latest.lat,
          longitude: latest.lng,
          // Таймлайн не засоряется пачкой: одна запись — последняя точка;
          // момент съёмки лежит в карточке водителя (lastGpsUpdate)
          ...(parsed.length > 1 ? { data: JSON.stringify({ buffered: parsed.length }) } : {}),
        })
      }
    } catch (e) {
      console.error("[m/location] routeEvent error:", e)
    }

    return NextResponse.json({
      success: true,
      // Клиенту (буферу GPS) нужно понять, что принято — для очистки
      accepted: parsed.length,
      driver: updated,
    })
  } catch (error: any) {
    console.error("[m/location] POST Error:", error)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}
