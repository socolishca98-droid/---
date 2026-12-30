import { routeCrewConflict, routeCrewConflictMessage } from "@/lib/routes/crew-conflict"
// app/api/orders/[id]/route.ts

import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization, scopedWhere } from "@/lib/org"
import { ensureOrderClient } from "@/lib/clients/service"
import { NextRequest, NextResponse } from "next/server"
import {
  baselineOrderContact,
  hideHistoricalContactText,
  independentOrderContact,
  linkedClientPhone,
} from "@/lib/ati/contact-policy"
import { linkedOrderClientPhones } from "@/lib/clients/order-contacts"
import { linkedOrderCaches } from "@/lib/ati/linked-order-caches"
import { prisma } from "@/lib/prisma"
import { decideOrderDeletion } from "@/lib/orders/archive-policy"
import { canAssignToDriver, needsOwnRoute } from "@/lib/orders/route-link"
import { changeShiftStatus } from "@/lib/shift/service"
import { needsReturnToWaiting } from "@/lib/shift/timeline"
import { logAudit } from "@/lib/audit"
import { getClientIp } from "@/lib/rate-limiter"
import {
  CLOSED_ORDER_STATUSES,
  ORDER_STATUSES,
  allowedOrderStatuses,
  canChangeOrderStatus,
  isNegotiationStatus,
  isOrderClosed,
  normalizeAssignmentId,
  normalizeOrderStatus,
  orderStatusLabel,
  statusFromNegotiation,
  type OrderStatus,
} from "@/lib/orders/stages"

/**
 * Поля заказа, которые разрешено менять через PATCH /api/orders/[id].
 *
 * Список явный: раньше тело запроса раскладывалось как `...other` и целиком
 * попадало в `order.update({ data })`. Так вместе с нужными полями можно было
 * прислать `organizationId` и перенести свой заказ в чужую организацию
 * (массовое присваивание). Всё, чего нет в списке, — 400 с понятным текстом.
 */
const EDITABLE_ORDER_FIELDS = [
  "source",
  "sourceId",
  "routeFrom",
  "routeTo",
  "distance",
  "weight",
  "volume",
  "cargoType",
  "loadingType",
  "requirements",
  "price",
  "priceNegotiable",
  "clientName",
  "clientContact",
  "clientFirmId",
  "deadline",
  "priority",
  "aiScore",
  "aiReason",
  "routeId",
  "routeSequence",
  "isAdditionalLoad",
  "addedToRouteAt",
  "proposedToDriver",
  "proposedAt",
  "acceptedAt",
  "rejectedAt",
  "rejectionReason",
  // ── процесс заказа (Задача 2) ──
  "agreedPrice",
  "negotiationStatus",
  "nextFollowUpAt",
  // Архив (этап «сохранность данных»): установка — архивировать, null — вернуть
  "archivedAt",
] as const

/**
 * Поля, которые через этот эндпоинт не меняются никогда: служебные
 * (id, организация, метки времени) и платёжные — у них свой роут /api/payments.
 */
const FORBIDDEN_ORDER_FIELDS = [
  "id",
  "organizationId",
  "createdAt",
  "updatedAt",
  "isPaid",
  "paidAt",
  "dueDate",
  "paymentType",
  "vatType",
  "deferredDays",
] as const

type RouteParams = {
  params: Promise<{ id: string }>
}

// GET /api/orders/[id]
export async function GET(_request: NextRequest, { params }: RouteParams) {
  const __auth = await requireStaffAuth(_request)
  if (__auth.error) return __auth.error
  const __org = requireStaffOrganization(__auth.user)
  if (!__org.ok) return __org.response

  try {
    const { id } = await params

    if (!id) {
      return NextResponse.json({ success: false, error: "Order ID is required" }, { status: 400 })
    }

    // чужой заказ не отличим от несуществующего: ищем внутри своей организации
    const order = await prisma.order.findFirst({
      where: scopedWhere(__org.organizationId, { id }),
      include: { client: { select: { clientKind: true, organizationId: true, phone: true } } },
    })

    if (!order) {
      return NextResponse.json({ success: false, error: "Заказ не найден" }, { status: 404 })
    }

    const { client, ...rest } = order
    // A related cache row is consulted only inside the same organisation; it
    // is never added to the response. An inaccessible row fails closed.
    const linkedCache = order.atiCacheId
      ? await prisma.atiCache.findFirst({
          where: { id: order.atiCacheId, organizationId: __org.organizationId },
          select: { id: true, organizationId: true, contactPhone: true },
        })
      : null
    const ownClient = linkedClientPhone(__org.organizationId, client)
    const foreignClient = !!order.clientId && (!client || client.organizationId !== __org.organizationId)
    const contact = foreignClient
      ? null
      : baselineOrderContact(order, { organizationId: __org.organizationId, linkedCache }, ownClient)
    return NextResponse.json({
      success: true,
      order: {
        ...rest,
        clientContact: contact ?? "",
        requirements: hideHistoricalContactText(
          order.requirements,
          __org.organizationId,
          [order],
          new Map(linkedCache ? [[linkedCache.id, linkedCache]] : [])
        ),
        aiReason: hideHistoricalContactText(
          order.aiReason,
          __org.organizationId,
          [order],
          new Map(linkedCache ? [[linkedCache.id, linkedCache]] : [])
        ),
        clientKind: client?.organizationId === __org.organizationId ? client.clientKind : null,
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Order GET error"
    console.error("[Order API] GET Error:", message)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}

// PATCH /api/orders/[id]
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const __auth = await requireStaffAuth(request)
  if (__auth.error) return __auth.error
  const __org = requireStaffOrganization(__auth.user)
  if (!__org.ok) return __org.response

  try {
    const { id } = await params

    if (!id) {
      return NextResponse.json({ success: false, error: "Order ID is required" }, { status: 400 })
    }

    const body = await request.json()
    const { status, assignedDriverId, assignedVehicleId, assistantAgreement, ...other } = body as {
      assistantAgreement?: unknown
      status?: string
      assignedDriverId?: string | null
      assignedVehicleId?: string | null
      [key: string]: unknown
    }

    if (
      assistantAgreement !== undefined &&
      (assistantAgreement !== true ||
        status !== undefined ||
        assignedDriverId !== undefined ||
        assignedVehicleId !== undefined ||
        Object.keys(other).some((key) => !["negotiationStatus", "agreedPrice"].includes(key)) ||
        other.negotiationStatus !== "agreed" ||
        !Number.isSafeInteger(other.agreedPrice) ||
        (other.agreedPrice as number) <= 0 ||
        (other.agreedPrice as number) > 2147483647)
    ) {
      return NextResponse.json({ success: false, error: "Некорректное согласование помощника" }, { status: 400 })
    }

    const forbiddenFields = Object.keys(other).filter((key) =>
      (FORBIDDEN_ORDER_FIELDS as readonly string[]).includes(key)
    )
    if (forbiddenFields.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: `Эти поля нельзя менять через /api/orders: ${forbiddenFields.join(", ")}. Платёжные данные меняются в /api/payments`,
        },
        { status: 400 }
      )
    }

    const unknownFields = Object.keys(other).filter(
      (key) => !(EDITABLE_ORDER_FIELDS as readonly string[]).includes(key)
    )
    if (unknownFields.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: `Неизвестные поля заказа: ${unknownFields.join(", ")}`,
        },
        { status: 400 }
      )
    }

    const otherFields = other as Record<string, unknown>

    // Поля процесса приходят из JSON строками — приводим к типам схемы.
    // Делаем это до сравнения с прежними значениями, иначе автозапись в ленту
    // согласования не заметит изменение.
    if ("nextFollowUpAt" in otherFields) {
      const value = otherFields.nextFollowUpAt
      if (value === null || value === "") {
        otherFields.nextFollowUpAt = null
      } else if (typeof value === "string" || value instanceof Date) {
        const date = new Date(value)
        if (Number.isNaN(date.getTime())) {
          return NextResponse.json(
            { success: false, error: "Неверная дата напоминания (nextFollowUpAt)" },
            { status: 400 }
          )
        }
        otherFields.nextFollowUpAt = date
      } else {
        return NextResponse.json(
          { success: false, error: "Неверная дата напоминания (nextFollowUpAt)" },
          { status: 400 }
        )
      }
    }
    if ("agreedPrice" in otherFields) {
      const value = otherFields.agreedPrice
      if (value === null || value === "") {
        otherFields.agreedPrice = null
      } else {
        const parsed = Number(value)
        if (!Number.isFinite(parsed) || parsed < 0) {
          return NextResponse.json(
            { success: false, error: "Согласованная цена должна быть числом не меньше нуля" },
            { status: 400 }
          )
        }
        otherFields.agreedPrice = Math.round(parsed)
      }
    }

    // Рейс из тела запроса проверяем на принадлежность организации:
    // иначе заказ своей организации оказался бы привязан к чужому рейсу
    const nextRouteId = otherFields.routeId
    if (typeof nextRouteId === "string" && nextRouteId) {
      const ownRoute = await prisma.route.findFirst({
        where: scopedWhere(__org.organizationId, { id: nextRouteId }),
        select: { id: true },
      })
      if (!ownRoute) {
        return NextResponse.json({ success: false, error: "Рейс не найден" }, { status: 404 })
      }
    }

    // "" и null — это «снять назначение», отсутствие поля — «не трогать»:
    // без нормализации пустая строка уходила в Prisma и роняла запрос
    // нарушением внешнего ключа (Order_assignedVehicleId_fkey).
    const nextDriverId = normalizeAssignmentId(assignedDriverId)
    const nextVehicleId = normalizeAssignmentId(assignedVehicleId)

    const existing = await prisma.order.findFirst({
      where: scopedWhere(__org.organizationId, { id }),
      select: {
        id: true,
        status: true,
        price: true,
        agreedPrice: true,
        negotiationStatus: true,
        routeId: true,
        assignedDriverId: true,
        assignedVehicleId: true,
        isPaid: true,
        archivedAt: true,
        clientId: true,
        clientName: true,
      },
    })

    if (!existing) {
      return NextResponse.json({ success: false, error: "Заказ не найден" }, { status: 404 })
    }

    if (
      assistantAgreement === true &&
      (existing.routeId ||
        existing.assignedDriverId ||
        existing.assignedVehicleId ||
        existing.archivedAt ||
        !["search", "negotiation", "agreed"].includes(normalizeOrderStatus(existing.status) ?? ""))
    ) {
      return NextResponse.json(
        {
          success: false,
          code: "assistant_order_unavailable",
          error: "Заказ уже назначен, закрыт или недоступен. Обновите данные перед повтором.",
        },
        { status: 409 }
      )
    }

    if ("clientName" in otherFields && otherFields.clientName !== null && typeof otherFields.clientName !== "string") {
      return NextResponse.json({ success: false, error: "Имя клиента указано неверно" }, { status: 400 })
    }
    const clientNameChanged =
      "clientName" in otherFields &&
      String(otherFields.clientName ?? "")
        .trim()
        .toLocaleLowerCase("ru-RU") !==
        String(existing.clientName ?? "")
          .trim()
          .toLocaleLowerCase("ru-RU")

    // Архив: строка/Date → Date, null/"" → снять архив. Значение проверяем
    // здесь, чтобы в базу не ушло «Invalid date».
    let archivedAtChanged = false
    let archivedAtValue: Date | null = null
    if ("archivedAt" in otherFields) {
      const value = otherFields.archivedAt
      if (value === null || value === "" || value === false) {
        otherFields.archivedAt = null
      } else if (typeof value === "string" || value instanceof Date) {
        const date = new Date(value as string | Date)
        if (Number.isNaN(date.getTime())) {
          return NextResponse.json({ success: false, error: "Неверная дата архива (archivedAt)" }, { status: 400 })
        }
        otherFields.archivedAt = date
      } else if (value === true) {
        otherFields.archivedAt = new Date()
      } else {
        return NextResponse.json({ success: false, error: "Неверная дата архива (archivedAt)" }, { status: 400 })
      }
      const before = existing.archivedAt ? new Date(existing.archivedAt).getTime() : null
      const after = otherFields.archivedAt ? (otherFields.archivedAt as Date).getTime() : null
      archivedAtChanged = before !== after
      archivedAtValue = (otherFields.archivedAt as Date | null) ?? null
    }

    // Назначить заказу можно только своего водителя и свою машину
    if (nextDriverId) {
      const driver = await prisma.driver.findFirst({
        where: scopedWhere(__org.organizationId, { id: nextDriverId }),
        select: { id: true },
      })
      if (!driver) {
        return NextResponse.json({ success: false, error: "Водитель не найден" }, { status: 404 })
      }
    }
    if (nextVehicleId) {
      const vehicle = await prisma.vehicle.findFirst({
        where: scopedWhere(__org.organizationId, { id: nextVehicleId }),
        select: { id: true },
      })
      if (!vehicle) {
        return NextResponse.json({ success: false, error: "Машина не найдена" }, { status: 404 })
      }
    }

    // ── Статус: только канонические значения и только разрешённые переходы ──
    // Единый источник правды — lib/orders/stages.ts. Прежние значения («new»,
    // «confirmed», «in_transit», «loading», …) принимаются и приводятся к канону,
    // поэтому старые клиенты и старые строки в базе не ломаются.
    let nextStatus: OrderStatus | undefined
    if (status !== undefined && status !== null && status !== "") {
      const normalized = normalizeOrderStatus(status)
      if (!normalized) {
        return NextResponse.json(
          {
            success: false,
            error: `Неизвестный статус заказа: ${status}. Допустимо: ${ORDER_STATUSES.join(", ")}`,
          },
          { status: 400 }
        )
      }
      if (!canChangeOrderStatus(existing.status, normalized)) {
        return NextResponse.json(
          {
            success: false,
            error: `Переход «${orderStatusLabel(existing.status)}» → «${orderStatusLabel(normalized)}» невозможен. Допустимо: ${
              allowedOrderStatuses(existing.status).map(orderStatusLabel).join(", ") || "никаких"
            }`,
            code: "invalid_status_transition",
            allowed: allowedOrderStatuses(existing.status),
          },
          { status: 400 }
        )
      }
      nextStatus = normalized
    }

    // Итог переговоров переводит заказ сам, если статус не меняли вручную:
    // «договорились» → согласован, «не договорились» → отклонён.
    const negotiationStatus =
      typeof otherFields.negotiationStatus === "string" ? otherFields.negotiationStatus : undefined
    if (negotiationStatus !== undefined && !isNegotiationStatus(negotiationStatus)) {
      return NextResponse.json(
        { success: false, error: "Неизвестное состояние переговоров (negotiationStatus)" },
        { status: 400 }
      )
    }
    if (!nextStatus && negotiationStatus) {
      const derived = statusFromNegotiation(negotiationStatus)
      if (derived && canChangeOrderStatus(existing.status, derived)) nextStatus = derived
    }

    // Заказ занимает водителя и машину, пока он не закрыт
    // «Назначен» = работа передана водителю. Без водителя заказ повиснет в
    // статусе, где «машина в пути», а ехать некому и в приложении водителя
    // ничего не появится.
    const effectiveDriverId = nextDriverId !== undefined ? nextDriverId : existing.assignedDriverId
    const effectiveVehicleId = nextVehicleId !== undefined ? nextVehicleId : existing.assignedVehicleId
    if (
      !canAssignToDriver({
        nextStatus,
        driverId: effectiveDriverId,
        vehicleId: effectiveVehicleId,
      })
    ) {
      const missing = !effectiveDriverId ? "водителя и машину" : "машину"
      return NextResponse.json(
        {
          success: false,
          error: `Сначала назначьте ${missing}: шаг называется «Назначить машину», и без них заказ не поедет`,
        },
        { status: 400 }
      )
    }

    const wasActive = !isOrderClosed(existing.status)
    const willBeActive = nextStatus ? !isOrderClosed(nextStatus) : wasActive
    const isCompleting = Boolean(nextStatus && isOrderClosed(nextStatus))

    const updatedOrder = await prisma.$transaction(async (tx: any) => {
      const updateData = {
        ...(nextStatus && { status: nextStatus }),
        ...(nextStatus === "delivered" && { deliveredAt: new Date() }),
        ...(nextDriverId !== undefined && { assignedDriverId: nextDriverId }),
        ...(nextVehicleId !== undefined && { assignedVehicleId: nextVehicleId }),
        ...otherFields,
        ...(clientNameChanged ? { clientId: null } : {}),
      }
      let order
      if (assistantAgreement === true) {
        // Сравнение и запись одним запросом: помощник не меняет заказ,
        // который назначили или отредактировали после первоначальной проверки.
        const claimed = await tx.order.updateMany({
          where: scopedWhere(__org.organizationId, {
            id,
            routeId: null,
            assignedDriverId: null,
            assignedVehicleId: null,
            archivedAt: null,
            status: existing.status,
            agreedPrice: existing.agreedPrice ?? null,
            negotiationStatus: existing.negotiationStatus,
          }),
          data: updateData,
        })
        if (claimed.count !== 1) throw new Error("assistant_order_changed")
        order = await tx.order.findFirst({ where: scopedWhere(__org.organizationId, { id }) })
        if (!order) throw new Error("assistant_order_changed")
      } else {
        // org-audit: ok — id заказа проверен на принадлежность организации выше
        order = await tx.order.update({ where: { id }, data: updateData })
      }

      // Заказ уже едет (или передан водителю), но ни в одном рейсе — значит,
      // в приложении водителя он не появится: точки рейса берутся из Route.
      // Создаём рейс здесь же, одной транзакцией со сменой статуса.
      if (
        needsOwnRoute({
          status: order.status,
          assignedDriverId: (order as { assignedDriverId?: string | null }).assignedDriverId,
          routeId: (order as { routeId?: string | null }).routeId,
        })
      ) {
        const withTrip = order as {
          id: string
          routeFrom?: string | null
          routeTo?: string | null
          distance?: number | null
          cargoWeight?: number | null
          cargoVolume?: number | null
          assignedDriverId?: string | null
          assignedVehicleId?: string | null
        }
        const trip = await tx.route.create({
          data: {
            organizationId: __org.organizationId,
            name: `Рейс: ${withTrip.routeFrom ?? "—"} — ${withTrip.routeTo ?? "—"}`,
            status: "planned",
            driverId: withTrip.assignedDriverId ?? null,
            vehicleId: withTrip.assignedVehicleId ?? null,
            totalDistance: withTrip.distance ?? null,
          },
          select: { id: true },
        })
        await tx.order.update({
          // org-audit: ok — заказ обновляется в той же орг-транзакции
          where: { id: withTrip.id, organizationId: __org.organizationId },
          data: { routeId: trip.id, routeSequence: 1 },
        })
      }

      // История согласования пишется автоматически: смена цены и смена статуса
      // всегда попадают в ленту, даже если логист не добавил заметку руками.
      const actorName = __auth.user?.name ?? __auth.user?.email ?? null
      const feed: { kind: string; text: string; priceOffer: number | null }[] = []

      if (typeof otherFields.price === "number" && otherFields.price !== existing.price) {
        feed.push({
          kind: "price_change",
          text: `Цена: ${existing.price ?? 0} → ${otherFields.price}`,
          priceOffer: otherFields.price,
        })
      }
      if (typeof otherFields.agreedPrice === "number" && otherFields.agreedPrice !== existing.agreedPrice) {
        feed.push({
          kind: "price_change",
          text: `Согласованная цена: ${existing.agreedPrice ?? "не задана"} → ${otherFields.agreedPrice}`,
          priceOffer: otherFields.agreedPrice,
        })
      }
      if (nextStatus && normalizeOrderStatus(existing.status) !== nextStatus) {
        feed.push({
          kind: "status_change",
          text: `Статус: ${orderStatusLabel(existing.status)} → ${orderStatusLabel(nextStatus)}`,
          priceOffer: null,
        })
      }
      for (const entry of feed) {
        await tx.orderNegotiation.create({
          data: {
            organizationId: __org.organizationId,
            orderId: order.id,
            kind: entry.kind,
            text: entry.text,
            priceOffer: entry.priceOffer,
            authorId: __org.userId,
            authorName: actorName,
          },
        })
      }

      const driverId = order.assignedDriverId
      const vehicleId = order.assignedVehicleId

      // Если заказ переходит из активного в неактивный – освобождаем ресурсы
      if (wasActive && isCompleting) {
        if (driverId) {
          const otherActive = await tx.order.count({
            where: scopedWhere(__org.organizationId, {
              assignedDriverId: driverId,
              status: { notIn: [...CLOSED_ORDER_STATUSES] },
              id: { not: order.id },
            }),
          })
          if (otherActive === 0) {
            await tx.driver.updateMany({
              where: scopedWhere(__org.organizationId, { id: driverId }),
              data: { status: "available" },
            })
          }
        }

        if (vehicleId) {
          const otherActive = await tx.order.count({
            where: scopedWhere(__org.organizationId, {
              assignedVehicleId: vehicleId,
              status: { notIn: [...CLOSED_ORDER_STATUSES] },
              id: { not: order.id },
            }),
          })
          if (otherActive === 0) {
            await tx.vehicle.updateMany({
              where: scopedWhere(__org.organizationId, { id: vehicleId }),
              data: { status: "available" },
            })
          }
        }
      }

      // Если заказ стал активным – проставляем busy/in_use
      if (!wasActive && willBeActive) {
        if (driverId) {
          await tx.driver.updateMany({
            where: scopedWhere(__org.organizationId, { id: driverId }),
            data: { status: "busy" },
          })
        }
        if (vehicleId) {
          await tx.vehicle.updateMany({
            where: scopedWhere(__org.organizationId, { id: vehicleId }),
            data: { status: "in_use" },
          })
        }
      }

      return order
    })

    // Клиентская база: контакт, который логист только что вписал в заказ,
    // дозаполняет карточку клиента, если её там нет. Платёжные условия через
    // этот роут не меняются (они принадлежат /api/payments) — там та же
    // синхронизация. Существующие значения не трогаем. Сбой не роняет заказ.
    const linkedCaches = await linkedOrderCaches(__org.organizationId, [updatedOrder])
    const contactContext = {
      organizationId: __org.organizationId,
      linkedCache: updatedOrder.atiCacheId ? linkedCaches.get(updatedOrder.atiCacheId) : null,
    }
    let clientWarning: string | undefined
    if (["clientName", "clientContact"].some((key) => Object.prototype.hasOwnProperty.call(otherFields, key))) {
      try {
        const row = updatedOrder as {
          clientId?: string | null
          clientName?: string | null
          clientContact?: string | null
        }
        const linked = await ensureOrderClient({
          organizationId: __org.organizationId,
          orderId: id,
          clientId: row.clientId ?? null,
          clientName: row.clientName ?? null,
          // Only a newly entered contact may be propagated from an ATI-linked order.
          clientContact: Object.prototype.hasOwnProperty.call(otherFields, "clientContact")
            ? (row.clientContact ?? null)
            : independentOrderContact(updatedOrder, contactContext),
        })
        if (!linked && row.clientName)
          clientWarning = "Заказ сохранён, но клиент не привязан. Проверьте карточку клиента."
      } catch (clientSyncError) {
        console.error("[orders/[id]] не удалось дополнить карточку клиента:", clientSyncError)
        clientWarning = "Заказ сохранён, но клиент не привязан. Проверьте карточку клиента."
      }
    }

    // В рейсе не осталось открытых заказов — рейс закрываем.
    //
    // На приёмке было иначе: заказ доставлен, водитель вернулся в «ожидаю
    // рейс», а сам рейс висел в «Активных маршрутах» со статусом «Ожидает»
    // и прогрессом 100% — и логист, и водитель видели одновременно
    // «завершено» и «ещё едет».
    if (isCompleting && (updatedOrder as { routeId?: string | null }).routeId) {
      const routeId = (updatedOrder as { routeId?: string | null }).routeId as string
      try {
        const openLeft = await prisma.order.count({
          where: scopedWhere(__org.organizationId, {
            routeId,
            status: { notIn: [...CLOSED_ORDER_STATUSES] },
          }),
        })
        if (openLeft === 0) {
          await prisma.route.updateMany({
            where: scopedWhere(__org.organizationId, {
              id: routeId,
              status: { notIn: ["completed", "cancelled"] },
            }),
            data: { status: "completed", completedAt: new Date() },
          })
        }
      } catch (error) {
        // Рейс — не повод не закрыть заказ: пишем в лог и продолжаем
        console.error("[Order API] не удалось закрыть рейс:", error)
      }
    }

    // Архив и восстановление — в журнал аудита (этап «сохранность данных»)
    if (archivedAtChanged) {
      await logAudit({
        organizationId: __org.organizationId,
        actorId: __org.userId,
        actorEmail: __auth.user?.email ?? null,
        action: archivedAtValue ? "order_archived" : "order_restored",
        targetId: id,
        targetType: "order",
        metadata: {
          orderNumber: (updatedOrder as { sourceId?: string | null }).sourceId ?? null,
          route: `${(updatedOrder as { routeFrom?: string }).routeFrom ?? ""} → ${(updatedOrder as { routeTo?: string }).routeTo ?? ""}`,
          isPaid: Boolean((updatedOrder as { isPaid?: boolean }).isPaid),
        },
        ip: getClientIp(request),
      })
    }

    // Заказ закрыли, а смена водителя осталась «в пути» — так и было на
    // приёмке: машина стоит, а отчёт пишет километры и часы. Возвращаем смену
    // в «ожидаю рейс» тем же механизмом, что и приложение водителя.
    if (isCompleting && effectiveDriverId) {
      try {
        const openShift = await prisma.driverShift.findFirst({
          where: {
            organizationId: __org.organizationId,
            driverId: effectiveDriverId,
            endedAt: null,
          } as any,
          select: { status: true },
        })
        if (openShift && needsReturnToWaiting(openShift.status)) {
          await changeShiftStatus({
            driverId: effectiveDriverId,
            organizationId: __org.organizationId,
            status: "waiting",
          })
        }
      } catch (error) {
        // Смена — не повод не закрыть заказ: пишем в лог и продолжаем
        console.error("[Order API] не удалось вернуть смену в ожидание:", error)
      }
    }

    const linkedPhones = await linkedOrderClientPhones(__org.organizationId, [updatedOrder])
    return NextResponse.json({
      success: true,
      order: {
        ...updatedOrder,
        clientContact: baselineOrderContact(updatedOrder, contactContext, linkedPhones.get(updatedOrder.id)) ?? "",
        requirements: hideHistoricalContactText(
          updatedOrder.requirements,
          __org.organizationId,
          [updatedOrder],
          linkedCaches
        ),
        aiReason: hideHistoricalContactText(updatedOrder.aiReason, __org.organizationId, [updatedOrder], linkedCaches),
      },
      ...(clientWarning ? { warning: clientWarning } : {}),
    })
  } catch (error) {
    if (error instanceof Error && error.message === "assistant_order_changed")
      return NextResponse.json(
        {
          success: false,
          code: "assistant_order_unavailable",
          error: "Заказ изменился или был назначен. Обновите данные перед повтором.",
        },
        { status: 409 }
      )
    const crewConflict = routeCrewConflict(error)
    if (crewConflict)
      return NextResponse.json(
        { success: false, code: `${crewConflict}_busy`, error: routeCrewConflictMessage(crewConflict) },
        { status: 409 }
      )
    const message = error instanceof Error ? error.message : "Order PATCH error"
    console.error("[Order API] PATCH Error:", message)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}

// DELETE /api/orders/[id]
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  const __auth = await requireStaffAuth(_request)
  if (__auth.error) return __auth.error
  const __org = requireStaffOrganization(__auth.user)
  if (!__org.ok) return __org.response

  try {
    const { id } = await params

    if (!id) {
      return NextResponse.json({ success: false, error: "Order ID is required" }, { status: 400 })
    }

    const existing = await prisma.order.findFirst({
      where: scopedWhere(__org.organizationId, { id }),
      select: {
        id: true,
        status: true,
        isPaid: true,
        sourceId: true,
        routeFrom: true,
        routeTo: true,
        assignedDriverId: true,
        assignedVehicleId: true,
        _count: {
          select: {
            negotiations: true,
            expenses: true,
            photos: true,
          },
        },
      },
    })

    if (!existing) {
      return NextResponse.json({ success: false, error: "Заказ не найден" }, { status: 404 })
    }

    // Этап «сохранность данных»: оплаченный или доставленный заказ не удаляем
    // (409 с текстом), заказ с историей — архивируем, чистый — удаляем.
    const decision = decideOrderDeletion({
      status: existing.status,
      isPaid: existing.isPaid,
      history: {
        negotiations: existing._count?.negotiations ?? 0,
        expenses: existing._count?.expenses ?? 0,
        photos: existing._count?.photos ?? 0,
      },
    })

    const orderMeta = {
      orderNumber: existing.sourceId ?? null,
      route: `${existing.routeFrom ?? ""} → ${existing.routeTo ?? ""}`,
      isPaid: Boolean(existing.isPaid),
      status: existing.status,
    }

    if (decision.action === "reject") {
      // Попытка удаления защищённых данных — в журнал аудита
      await logAudit({
        organizationId: __org.organizationId,
        actorId: __org.userId,
        actorEmail: __auth.user?.email ?? null,
        action: "order_delete_rejected",
        targetId: id,
        targetType: "order",
        metadata: { ...orderMeta, reason: decision.reason },
        ip: getClientIp(_request),
      })
      return NextResponse.json(
        {
          success: false,
          error: decision.reason,
          code: "delete_not_allowed",
          canArchive: true,
        },
        { status: 409 }
      )
    }

    if (decision.action === "archive") {
      await prisma.order.updateMany({
        where: scopedWhere(__org.organizationId, { id }),
        data: { archivedAt: new Date() },
      })
      await logAudit({
        organizationId: __org.organizationId,
        actorId: __org.userId,
        actorEmail: __auth.user?.email ?? null,
        action: "order_archived",
        targetId: id,
        targetType: "order",
        metadata: { ...orderMeta, via: "delete" },
        ip: getClientIp(_request),
      })
      return NextResponse.json({
        success: true,
        archived: true,
        message: "Заказ архивирован: он скрыт из рабочих списков и карты, но остаётся в отчётах и платежах.",
      })
    }

    // Заказ занимал водителя/машину, пока не был закрыт (канон — lib/orders/stages.ts)
    const wasActive = !isOrderClosed(existing.status)

    await prisma.$transaction(async (tx: any) => {
      // deleteMany с фильтром организации: чужой заказ удалить нельзя
      await tx.order.deleteMany({ where: scopedWhere(__org.organizationId, { id }) })

      if (wasActive) {
        if (existing.assignedDriverId) {
          const otherActive = await tx.order.count({
            where: scopedWhere(__org.organizationId, {
              assignedDriverId: existing.assignedDriverId,
              status: { notIn: [...CLOSED_ORDER_STATUSES] },
            }),
          })
          if (otherActive === 0) {
            await tx.driver.updateMany({
              where: scopedWhere(__org.organizationId, { id: existing.assignedDriverId }),
              data: { status: "available" },
            })
          }
        }

        if (existing.assignedVehicleId) {
          const otherActive = await tx.order.count({
            where: scopedWhere(__org.organizationId, {
              assignedVehicleId: existing.assignedVehicleId,
              status: { notIn: [...CLOSED_ORDER_STATUSES] },
            }),
          })
          if (otherActive === 0) {
            await tx.vehicle.updateMany({
              where: scopedWhere(__org.organizationId, { id: existing.assignedVehicleId }),
              data: { status: "available" },
            })
          }
        }
      }
    })

    await logAudit({
      organizationId: __org.organizationId,
      actorId: __org.userId,
      actorEmail: __auth.user?.email ?? null,
      action: "order_deleted",
      targetId: id,
      targetType: "order",
      metadata: orderMeta,
      ip: getClientIp(_request),
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Order DELETE error"
    console.error("[Order API] DELETE Error:", message)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}
