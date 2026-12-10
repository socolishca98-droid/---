// app/api/m/sos/route.ts
// Водитель отправляет SOS-сигнал. Список сигналов и их обработка —
// штабная операция и живёт в /api/sos (доступ только для admin/logist).

import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { createHash } from "node:crypto"
import { createNotification, deliverNotificationPush, type NotificationInput } from "@/lib/notifications/create"

import { SOS_LABELS } from "@/lib/sos-labels"
import { requireDriver } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { logRouteEvent } from "@/lib/routes/service"
import { parseClientIssuedAt } from "@/lib/http/client-time"
// POST - отправить SOS сигнал
export async function POST(request: NextRequest) {
  const auth = await requireDriver(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  // Автор сигнала — водитель из проверенной сессии
  const driverId = auth.value.driver.id

  try {
    const body = await request.json()
    const { type, latitude, longitude, message, orderId, sosClientId, sentAt, locationUnavailable } = body
    // У клиента нет GPS: координаты 0,0 — техническая заглушка, GPS всё равно
    // не поможет, а логист не должен ехать к «нулевому градусу»
    const noGps = locationUnavailable === true || (latitude === 0 && longitude === 0)
    // Метка времени нажатия (офлайн-досылка) — только для таймлайна/журнала;
    // createdAt алерта остаётся серверным
    const issuedAt = parseClientIssuedAt(typeof sentAt === "string" ? sentAt : undefined)

    // Валидация
    if (!type) {
      return NextResponse.json({ success: false, error: "type is required" }, { status: 400 })
    }

    if (latitude === undefined || longitude === undefined) {
      return NextResponse.json({ success: false, error: "GPS coordinates required for SOS" }, { status: 400 })
    }

    // Мягкая дедупликация досланного офлайн-сигнала. Совпадение ТОЛЬКО по
    // sosClientId: разные «Поломка» подряд — два события, не одно.
    // Первична колонка SosAlert.sosClientId (миграция 20261203090000); если
    // код выкатился раньше миграции, запрос падает — откатываемся на отметку
    // в таймлайне (data.sosClientId, пишется ниже). Сигнал не теряется ни в
    // одном из сценариев.
    if (typeof sosClientId === "string" && /^[\w-]{8,128}$/.test(sosClientId)) {
      let duplicateId: string | null = null

      try {
        const existing = await prisma.sosAlert.findFirst({
          where: scopedWhere(org.organizationId, { sosClientId, driverId }),
          select: { id: true },
        })
        duplicateId = existing?.id ?? null
      } catch (dedupError) {
        console.warn(
          "[SOS API] колонка sosClientId недоступна (миграция не применена?) — дедупликация по таймлайну:",
          dedupError
        )
        try {
          const since = new Date(Date.now() - 10 * 60 * 1000)
          const marker = `"sosClientId":"${sosClientId}"`
          const existing = await prisma.routeEvent.findFirst({
            where: scopedWhere(org.organizationId, {
              driverId,
              type: "sos",
              createdAt: { gte: since },
              data: { contains: marker },
            }),
            select: { id: true },
          })
          duplicateId = existing?.id ?? null
        } catch (timelineError) {
          console.error("[SOS API] дедупликация недоступна, сигнал будет создан:", timelineError)
        }
      }

      if (duplicateId) {
        return NextResponse.json({
          success: true,
          duplicate: true,
          sosId: duplicateId,
          message: "Сигнал уже был получен — повторный не создаём",
        })
      }
    }

    // Данные водителя — из карточки, привязанной к сессии
    const driver = await prisma.driver.findFirst({
      where: scopedWhere(org.organizationId, { id: driverId }),
      select: {
        name: true,
        phone: true,
        vehiclePlate: true,
        vehicleType: true,
      },
    })

    if (!driver) {
      return NextResponse.json({ success: false, error: "Карточка водителя не найдена" }, { status: 404 })
    }

    // orderId приходит из тела запроса, поэтому проверяем его принадлежность
    // организации водителя: чужой заказ — 404 (как в /api/m/photos).
    // Иначе в записях организации А осталась бы ссылка на данные организации Б,
    // и она всплыла бы в списке сигналов (/api/sos отдаёт строку сигнала целиком).
    let linkedOrder: { id: string; routeId: string | null; assignedVehicleId: string | null } | null = null
    if (orderId) {
      linkedOrder = await prisma.order.findFirst({
        where: scopedWhere(org.organizationId, { id: orderId }),
        select: { id: true, routeId: true, assignedVehicleId: true },
      })
      if (!linkedOrder) {
        return NextResponse.json({ success: false, error: "Заказ не найден" }, { status: 404 })
      }
    }

    const sosLabel = SOS_LABELS[type] || SOS_LABELS.other
    const validClientId = typeof sosClientId === "string" && /^[\w-]{8,128}$/.test(sosClientId) ? sosClientId : null
    // Устойчивый первичный ключ обеспечивает дедупликацию одновременных повторов
    // без опасной миграции или изменения уже существующих записей.
    const stableId = validClientId
      ? `sos-${createHash("sha256")
          .update(JSON.stringify([org.organizationId, driverId, validClientId]))
          .digest("hex")}`
      : undefined
    const notificationFor = (sosId: string): NotificationInput => ({
      organizationId: org.organizationId,
      userId: "all_logists",
      userRole: "logist",
      type: "sos_alert",
      title: "🆘 SOS от водителя",
      message: `${driver.name} (${driver.vehiclePlate || "Нет ТС"}) отправил сигнал: ${sosLabel}${
        message ? `. ${message}` : ""
      }${noGps ? " (⚠️ GPS нет — координат нет)" : ""}`,
      driverId,
      orderId: linkedOrder?.id ?? null,
      sosId,
      priority: "critical",
    })

    // Алерт, уведомление и сообщение чата фиксируются вместе. Push отправляем
    // только после коммита, иначе сеть может удерживать транзакцию базы.
    const createSignal = (withClientId: boolean) =>
      prisma.$transaction(async (tx) => {
        const alert = await tx.sosAlert.create({
          data: {
            ...(stableId ? { id: stableId } : {}),
            organizationId: org.organizationId,
            driverId,
            type,
            latitude,
            longitude,
            message: message || null,
            orderId: linkedOrder?.id ?? null,
            status: "active",
            ...(withClientId && validClientId ? { sosClientId: validClientId } : {}),
          },
          select: { id: true },
        })
        await createNotification(tx, notificationFor(alert.id), { push: false })
        await tx.chatMessage.create({
          data: {
            organizationId: org.organizationId,
            senderId: driverId,
            senderRole: "driver",
            senderName: driver.name,
            recipientId: null,
            content: `🆘 SOS: ${sosLabel}${message ? ` - ${message}` : ""}${noGps ? " (координаты неизвестны)" : ""}`,
            type: "alert",
            isImportant: true,
            importantReason: "SOS сигнал",
          },
        })
        return alert
      })
    let sos: { id: string }
    try {
      try {
        sos = await createSignal(true)
      } catch (error) {
        const candidate = error as { code?: string; message?: string; meta?: unknown }
        const detail = `${candidate.message ?? ""} ${JSON.stringify(candidate.meta ?? {})}`
        // Только отсутствие конкретного столбца — не маскируем другие ошибки.
        if (validClientId && candidate.code === "P2022" && /sosClientId/i.test(detail)) {
          sos = await createSignal(false)
        } else {
          throw error
        }
      }
    } catch (error) {
      if (stableId && (error as { code?: string }).code === "P2002") {
        const existing = await prisma.sosAlert.findFirst({
          where: scopedWhere(org.organizationId, { id: stableId, driverId }),
          select: { id: true },
        })
        if (existing) {
          return NextResponse.json({
            success: true,
            duplicate: true,
            sosId: existing.id,
            message: "Сигнал уже был получен — повторный не создаём",
          })
        }
      }
      throw error
    }
    try {
      await deliverNotificationPush(notificationFor(sos.id))
    } catch (error) {
      // Записи сохранены: ошибка push не должна провоцировать новый SOS.
      console.error("[SOS API] ошибка доставки push:", error)
    }

    // Событие в таймлайне рейса (если SOS связан с заказом, у которого есть маршрут)
    try {
      // Заказ уже проверен на принадлежность организации — берём его рейс и машину
      const routeId = linkedOrder?.routeId ?? null
      const vehicleId = linkedOrder?.assignedVehicleId ?? null

      if (routeId) {
        await logRouteEvent(prisma, {
          organizationId: org.organizationId,
          routeId,
          driverId,
          vehicleId,
          orderId: linkedOrder?.id ?? null,
          type: "sos",
          status: type,
          latitude,
          longitude,
          // В таймлайне видно, когда сигнал был отдан и чем он дедуплицируется
          data: JSON.stringify({
            ...(message ? { message } : {}),
            ...(sosClientId ? { sosClientId } : {}),
            ...(issuedAt ? { at: issuedAt.toISOString() } : {}),
            ...(noGps ? { locationUnavailable: true } : {}),
          }),
        })
      }
    } catch (e) {
      console.error("[SOS API] routeEvent error:", e)
    }

    console.log(`🆘 SOS Alert created: ${sos.id} | Driver: ${driver.name} | Type: ${type}`)

    return NextResponse.json({
      success: true,
      sosId: sos.id,
      message: "SOS сигнал отправлен",
    })
  } catch (error: any) {
    console.error("[SOS API] Error:", error)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}
