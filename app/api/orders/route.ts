import { routeCrewConflict, routeCrewConflictMessage } from "@/lib/routes/crew-conflict"
// app/api/orders/route.ts - P0 secured + P1-6 zod
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization, scopedWhere } from "@/lib/org"
import { NOT_ARCHIVED } from "@/lib/archive/filters"
import { createOrderSchema, zodErrorResponse } from "@/lib/validators"
import { ensureOrderClient } from "@/lib/clients/service"
import { clientNameKey } from "@/lib/clients/normalize"
import { baselineOrderContact, hideHistoricalContactText, linkedClientPhone } from "@/lib/ati/contact-policy"

import { captureRouteError } from "@/lib/sentry"
export async function GET(request: NextRequest) {
  try {
    const auth = await requireStaffAuth(request)
    if (auth.error) return auth.error
    const org = requireStaffOrganization(auth.user)
    if (!org.ok) return org.response

    const { searchParams } = new URL(request.url)
    const status = searchParams.get("status")
    const driverId = searchParams.get("driverId")
    const routeId = searchParams.get("routeId")
    const limit = Math.min(parseInt(searchParams.get("limit") || "100", 10), 200)
    const offset = parseInt(searchParams.get("offset") || "0", 10)

    // Фильтры из query; организация добавляется отдельно в каждом запросе —
    // её нельзя ни снять, ни подменить параметром.
    const where: any = {}
    if (status) {
      if (status.includes(",")) {
        where.status = { in: status.split(",") }
      } else {
        where.status = status
      }
    }
    if (driverId) where.assignedDriverId = driverId
    if (routeId) where.routeId = routeId

    // Архивные заказы не показываем в рабочем списке (этап «сохранность
    // данных»): они остаются в деньгах и отчётах, но не в работе.
    where.archivedAt = null

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where: scopedWhere(org.organizationId, where),
        orderBy: [{ routeSequence: "asc" }, { createdAt: "desc" }],
        take: limit,
        skip: offset,
        // Телефон клиента нужен кнопке «позвонить и согласовать груз»: без него
        // логист ищет контакт в другом экране. Это один join, данных мало.
        include: { client: { select: { id: true, name: true, phone: true, organizationId: true } } },
      }),
      prisma.order.count({ where: scopedWhere(org.organizationId, where) }),
    ])

    // Compare linked cache contacts only inside the tenant; do not expose the cache row.
    const cacheIds = [...new Set(orders.flatMap((order) => (order.atiCacheId ? [order.atiCacheId] : [])))]
    const cacheRows = cacheIds.length
      ? await prisma.atiCache.findMany({
          where: { organizationId: org.organizationId, id: { in: cacheIds } },
          select: { id: true, organizationId: true, contactPhone: true },
        })
      : []
    const caches = new Map(
      cacheRows
        .filter((row) => row.organizationId === org.organizationId && cacheIds.includes(row.id))
        .map((row) => [row.id, row])
    )

    // The order and Client are tenant-scoped independently, including forged relations.
    const flatOrders = orders.map((order) => {
      const { client, ...rest } = order
      const clientPhone = linkedClientPhone(org.organizationId, client)
      const foreignClient = !!order.clientId && (!client || client.organizationId !== org.organizationId)
      const contact = foreignClient
        ? null
        : baselineOrderContact(
            order,
            { organizationId: org.organizationId, linkedCache: order.atiCacheId ? caches.get(order.atiCacheId) : null },
            clientPhone
          )
      return {
        ...rest,
        clientContact: contact ?? "",
        clientPhone: clientPhone ?? null,
        requirements: hideHistoricalContactText(order.requirements, org.organizationId, [order], caches),
        aiReason: hideHistoricalContactText(order.aiReason, org.organizationId, [order], caches),
      }
    })

    return NextResponse.json({
      success: true,
      orders: flatOrders,
      total,
      limit,
      offset,
      hasMore: offset + orders.length < total,
    })
  } catch (error: any) {
    console.error("[Orders API] GET Error:", error)
    captureRouteError("api/orders", error)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера", orders: [] }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireStaffAuth(request)
    if (auth.error) return auth.error
    const org = requireStaffOrganization(auth.user)
    if (!org.ok) return org.response

    const rawBody = await request.json().catch(() => null)
    if (!rawBody) {
      return NextResponse.json({ success: false, error: "Invalid JSON" }, { status: 400 })
    }

    const parsed = createOrderSchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json(zodErrorResponse(parsed.error), { status: 400 })
    }

    const {
      source = "manual",
      sourceId,
      routeFrom,
      routeTo,
      distance,
      weight,
      volume,
      cargoType,
      price,
      clientName,
      clientId,
      clientKind,
      vatType,
      clientContact,
      deadline,
      assignedDriverId,
      assignedVehicleId,
      routeId,
      requirements,
      atiCacheId,
      agreedPrice,
      negotiationStatus,
      nextFollowUpAt,
    } = parsed.data

    if (clientKind && !clientName?.trim())
      return NextResponse.json({ success: false, error: "Укажите имя клиента для выбранного типа" }, { status: 400 })
    if (clientId) {
      const selected = await prisma.client.findFirst({
        where: scopedWhere(org.organizationId, { id: clientId }),
        select: { id: true, nameKey: true },
      })
      if (!selected || !clientName || selected.nameKey !== clientNameKey(clientName))
        return NextResponse.json(
          {
            success: false,
            error: "Выбранная карточка клиента не найдена или имя изменилось. Выберите клиента заново.",
          },
          { status: 400 }
        )
    } else if (clientName && clientNameKey(clientName)) {
      const sameName = await prisma.client.findFirst({
        where: scopedWhere(org.organizationId, { nameKey: clientNameKey(clientName) }),
        select: { id: true, name: true, phone: true, inn: true },
      })
      if (sameName)
        return NextResponse.json(
          {
            success: false,
            code: "client_selection_required",
            client: sameName,
            error:
              "Найден клиент с похожим именем. Выберите его в подсказках и проверьте контакты; для другого клиента уточните имя.",
          },
          { status: 409 }
        )
    }

    // Заказ на строку накопленной базы может быть у организации только один
    if (atiCacheId) {
      const taken = await prisma.order.findFirst({
        where: scopedWhere(org.organizationId, { atiCacheId }),
        select: { id: true },
      })
      if (taken) {
        return NextResponse.json(
          {
            success: false,
            error: "Этот груз уже взят в работу",
            code: "already_taken",
            orderId: taken.id,
          },
          { status: 409 }
        )
      }
    }

    // Назначить можно только своего водителя и свою машину
    if (assignedDriverId) {
      const driver = await prisma.driver.findFirst({
        where: scopedWhere(org.organizationId, { id: assignedDriverId }),
        select: { id: true },
      })
      if (!driver) {
        return NextResponse.json({ success: false, error: "Водитель не найден" }, { status: 404 })
      }
    }
    if (assignedVehicleId) {
      const vehicle = await prisma.vehicle.findFirst({
        where: scopedWhere(org.organizationId, { id: assignedVehicleId }),
        select: { id: true },
      })
      if (!vehicle) {
        return NextResponse.json({ success: false, error: "Машина не найдена" }, { status: 404 })
      }
    }
    // Рейс из тела запроса тоже проверяется: заказ своей организации
    // не должен ссылаться на рейс другой компании
    if (routeId) {
      const ownRoute = await prisma.route.findFirst({
        where: scopedWhere(org.organizationId, { id: routeId }),
        select: { id: true },
      })
      if (!ownRoute) {
        return NextResponse.json({ success: false, error: "Рейс не найден" }, { status: 404 })
      }
    }

    const order = await prisma.$transaction(async (tx: any) => {
      let finalRouteId = routeId
      if (!finalRouteId && (assignedDriverId || assignedVehicleId)) {
        finalRouteId = `route_${Date.now()}`
        await tx.route.create({
          data: {
            id: finalRouteId,
            organizationId: org.organizationId,
            name: `Рейс: ${routeFrom} — ${routeTo}`,
            status: "active",
            driverId: assignedDriverId || null,
            vehicleId: assignedVehicleId || null,
            totalDistance: distance || 0,
            totalCost: price || 0,
            cargoWeight: weight || 0,
          },
        })
      }

      const created = await tx.order.create({
        data: {
          organizationId: org.organizationId,
          source,
          sourceId,
          routeFrom,
          routeTo,
          distance: distance || 0,
          weight: weight || 0,
          volume,
          cargoType: cargoType || "Груз",
          price: price || 0,
          clientName,
          clientId: clientId || null,
          vatType: vatType ?? null,
          clientContact: clientContact || "",
          deadline: deadline ? new Date(deadline as any) : null,
          // Этап заказа определяется тем, что уже известно (канон — lib/orders/stages.ts):
          // назначен водитель → «Назначение», заказ в рейсе → «Маршрут»,
          // иначе заказ, заведённый вручную, начинается с «Согласования».
          status: assignedDriverId ? "assigned" : finalRouteId ? "in_route" : "negotiation",
          assignedDriverId,
          assignedVehicleId,
          routeId: finalRouteId,
          requirements: requirements || null,
          atiCacheId: atiCacheId || null,
          agreedPrice: agreedPrice ?? null,
          negotiationStatus: negotiationStatus ?? "new",
          nextFollowUpAt: nextFollowUpAt ?? null,
        },
      })

      if (assignedDriverId) {
        await tx.driver.updateMany({
          where: scopedWhere(org.organizationId, { id: assignedDriverId }),
          data: { status: "busy" },
        })
      }
      if (assignedVehicleId) {
        await tx.vehicle.updateMany({
          where: scopedWhere(org.organizationId, { id: assignedVehicleId }),
          data: { status: "in_use" },
        })
      }

      return created
    })

    // Клиентская база: карточка есть — заказ сразу попадает в историю,
    // карточки нет — заводим (владелец: «если у заказа в базе такого клиента
    // нет, она создаётся вместе с заказом»). Сбой не роняет сам заказ.
    let clientWarning: string | undefined
    if (clientName) {
      try {
        const linkedClientId = await ensureOrderClient({
          organizationId: org.organizationId,
          orderId: order.id,
          clientName,
          clientId: clientId || undefined,
          clientContact,
          clientKind,
        })
        if (!linkedClientId)
          clientWarning =
            "Заказ сохранён, но клиент не привязан. Проверьте карточку заказа перед повторными действиями."
      } catch (clientError) {
        console.error("[Orders API] не удалось привязать клиента к заказу:", clientError)
        clientWarning = "Заказ сохранён, но клиент не привязан. Проверьте карточку заказа перед повторными действиями."
      }
    }

    return NextResponse.json({ success: true, order, ...(clientWarning ? { warning: clientWarning } : {}) })
  } catch (error: any) {
    const crewConflict = routeCrewConflict(error)
    if (crewConflict)
      return NextResponse.json(
        { success: false, code: `${crewConflict}_busy`, error: routeCrewConflictMessage(crewConflict) },
        { status: 409 }
      )
    console.error("[Orders API] POST Error:", error)
    captureRouteError("api/orders", error)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}
