import { matchesExpectedQuote } from "@/lib/routing/expected-quote"
import { routeCrewConflict, routeCrewConflictMessage } from "@/lib/routes/crew-conflict"
import { cityKey } from "@/lib/routing/geo/address"
import { estimateManualRoute } from "@/lib/routing/manual"
import type { ManualRouteSnapshot } from "@/lib/routing/manual-operations"
import { matchesExpectedPoints } from "@/lib/routing/expected-points"
// app/api/routes/route.ts
// Рейсы (задача 2: Route — настоящая модель в БД, а не «виртуальная» группа заказов)
//
// GET  /api/routes            — список рейсов из таблицы Route
// POST /api/routes            — создать рейс из песочницы заказов

import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { baselineOrderContact, hideHistoricalContactText } from "@/lib/ati/contact-policy"
import { linkedOrderCaches } from "@/lib/ati/linked-order-caches"
import { linkedOrderClientPhones } from "@/lib/clients/order-contacts"
import { backhaulCandidates, emptyReturnKm, routeEndpointCity, showBackhaulWarning } from "@/lib/routes/backhaul"
import { normalizeCity } from "@/lib/routes/optimizer"
import { factFuelLiters, fuelAuditDiffPct, fuelAuditFlag } from "@/lib/fleet/fuel-audit"
import { estimateFuelL } from "@/lib/fleet/fuel"
import { fuelPriceRubPerL, legEconomics, routeEconomics } from "@/lib/routes/economics"

import { requireStaff } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { findVehicleOccupant, linkDriverToVehicle } from "@/lib/fleet/assignment"
import { notifyDriverRouteAssigned } from "@/lib/routes/notify-driver"
import { deliverNotificationPush, type NotificationInput } from "@/lib/notifications/create"
import {
  ROUTE_STATUSES,
  buildRouteName,
  deriveRouteStatus,
  isRouteStatus,
  summarizeRoute,
  type RouteOrderLike,
} from "@/lib/routes/model"
import { routeOrdersOrderBy, serializeRoute } from "@/lib/routes/service"
import { parseDateParam, routePeriodWhere } from "@/lib/routes/date-range"
import { captureRouteError } from "@/lib/sentry"
import {
  CLOSED_ORDER_STATUSES,
  canChangeOrderStatus,
  isOrderRouteable,
  normalizeOrderStatus,
  orderStatusLabel,
} from "@/lib/orders/stages"

/** Сколько заказов можно включить в один рейс одним запросом. */
const MAX_ROUTE_ORDERS = 50

type SandboxOrderPayload = {
  atiCacheId?: string
  routeFrom: string
  routeTo: string
  distance: number
  weight: number
  volume?: number
  price: number
  cargo: string
  clientCompany?: string
  clientPhone?: string
  groupId?: string | null
}

type CreateRouteBody = {
  /** Машина необязательна: рейс можно собрать до этапа «Назначение». */
  vehicleId?: string | null
  driverId?: string | null
  /** Новые грузы (путь песочницы): по ним создаются заказы организации. */
  orders?: SandboxOrderPayload[]
  /**
   * Существующие заказы организации, которые включаются в рейс.
   * Основной путь: на холст попадают только согласованные заказы.
   */
  orderIds?: string[]
  name?: string | null
  notes?: string | null
  manualRoute?: {
    operations: unknown
    userPoints?: unknown
    expectedPoints?: unknown
    expectedQuote?: unknown
    expectedWarnings?: unknown
    returnToBase: boolean
    maxHours?: number
    returnBy?: string
    start?: { label: string; point: { lat: number; lng: number } }
    destination?: { label: string; point: { lat: number; lng: number } }
  }
  totalPrice?: number
  totalDistance?: number
  totalWeight?: number
}

/** Строка списка рейсов: запись Route + подгруженные водитель, машина и заказы. */
type RouteListRow = Parameters<typeof serializeRoute>[0] & {
  driver: unknown
  vehicle: {
    id: string
    plate: string
    type: string
    capacity: number
    status: string
    fuelConsumptionPer100: number | null
  } | null
  orders: (RouteOrderLike & {
    source?: string | null
    atiCacheId?: string | null
    clientContact?: string | null
    organizationId?: string | null
    requirements?: string | null
    aiReason?: string | null
  })[]
  /** Расходы рейса для сверки топлива: только тип и литры */
  expenses: Array<{ type: string; liters: number | null; amount: number | null }>
  /** Последняя точка позиции — для оценки порожнего обратного плеча */
  events: Array<{ latitude: number | null; longitude: number | null }>
}

const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 200

/**
 * GET /api/routes
 *   ?status=planned,active,in_transit — фильтр по статусам рейса
 *   ?includeClosed=1                  — не отрезать завершённые/отменённые
 *   ?dateFrom=YYYY-MM-DD&dateTo=...   — период (история рейсов)
 *   ?limit=50&offset=0                — пагинация (без неё список рос бы вечно)
 */
export async function GET(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  try {
    const { searchParams } = new URL(request.url)

    const statusFilter = (searchParams.get("status") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    const invalid = statusFilter.filter((s) => !isRouteStatus(s))
    if (invalid.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: `Неизвестные статусы рейса: ${invalid.join(", ")}. Доступно: ${ROUTE_STATUSES.join(", ")}`,
        },
        { status: 400 }
      )
    }

    const includeClosed = searchParams.get("includeClosed") === "1"
    const limit = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, Number.parseInt(searchParams.get("limit") || "", 10) || DEFAULT_PAGE_SIZE)
    )
    const offset = Math.max(0, Number.parseInt(searchParams.get("offset") || "", 10) || 0)

    const where: Record<string, unknown> = {}
    if (statusFilter.length > 0) {
      where.status = { in: statusFilter }
    } else if (!includeClosed) {
      where.status = { notIn: ["completed", "cancelled"] }
    }

    // Рейс без единого заказа работой не является: везти нечего, водителю он
    // ничего не показывает. На приёмке такой «черновик» висел в «Активных
    // маршрутах» с 0 точек и 0 км и портил сводку (Всего 1, Ожидание 1,
    // Загрузка 0%). В историю (includeClosed=1) и в фильтр по конкретному
    // статусу он по-прежнему попадает — там это осознанная выборка.
    // Условие — по признаку «история», а не по наличию фильтра: экран
    // «Активные» присылает явный список статусов, и правило должно работать
    // и для него.
    if (!includeClosed) {
      where.orders = { some: {} }
    }

    // Период для истории рейсов («что было за неделю»). Ориентируемся на дату
    // завершения, но у отменённого рейса её может не быть — тогда берём дату
    // создания, иначе отменённые выпадали бы из выборки по периоду совсем.
    const fromParam = parseDateParam(searchParams.get("dateFrom"), false)
    if (!fromParam.ok) {
      return NextResponse.json(
        { success: false, error: "Неверная дата начала периода — ожидается YYYY-MM-DD" },
        { status: 400 }
      )
    }
    const toParam = parseDateParam(searchParams.get("dateTo"), true)
    if (!toParam.ok) {
      return NextResponse.json(
        { success: false, error: "Неверная дата окончания периода — ожидается YYYY-MM-DD" },
        { status: 400 }
      )
    }
    const periodWhere = routePeriodWhere(fromParam.value, toParam.value)
    if (periodWhere) Object.assign(where, periodWhere)

    const [settings, atiLoads] = await Promise.all([
      prisma.fleetSettings.findFirst({
        where: scopedWhere(org.organizationId),
        select: { baseAddress: true, baseLat: true, baseLng: true },
      }),
      prisma.atiCache.findMany({
        where: scopedWhere(org.organizationId, { status: "new" }),
        select: {
          id: true,
          routeFrom: true,
          routeTo: true,
          distance: true,
          weight: true,
          price: true,
          cargoType: true,
        },
        take: 100,
        // У AtiCache нет createdAt: время появления записи — scannedAt.
        orderBy: { scannedAt: "desc" },
      }),
    ])
    const baseCity = normalizeCity(settings?.baseAddress ?? "")
    const basePoint =
      settings?.baseLat != null && settings?.baseLng != null ? { lat: settings.baseLat, lng: settings.baseLng } : null

    const [total, rows] = await Promise.all([
      prisma.route.count({ where: scopedWhere(org.organizationId, where) }),
      prisma.route.findMany({
        where: scopedWhere(org.organizationId, where),
        include: {
          driver: { select: { id: true, name: true, phone: true, status: true, vehiclePlate: true } },
          vehicle: {
            select: {
              id: true,
              plate: true,
              type: true,
              capacity: true,
              status: true,
              fuelConsumptionPer100: true,
            },
          },
          expenses: { select: { type: true, liters: true, amount: true } },
          events: {
            where: { type: "location" },
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { latitude: true, longitude: true },
          },
          orders: {
            where: scopedWhere(org.organizationId, {}),
            orderBy: routeOrdersOrderBy,
          },
        },
        orderBy: [{ createdAt: "desc" }],
        take: limit,
        skip: offset,
      }),
    ])

    // Самолечение старых данных: рейс, у которого все заказы закрыты, но
    // статус остался «плановый», висел в «Активных» с прогрессом 100% —
    // логист видел одновременно «завершено» и «ещё едет». Правило применяем
    // на чтении (закрытие заказа теперь закрывает рейс само), а здесь
    // поправляем записи, созданные до этого правила.
    const staleDoneIds: string[] = []
    for (const route of rows as RouteListRow[]) {
      const status = String(route.status ?? "")
      if (status === "completed" || status === "cancelled") continue
      const orders = Array.isArray(route.orders) ? route.orders : []
      if (orders.length === 0) continue
      const closed = new Set<string>(CLOSED_ORDER_STATUSES)
      const allClosed = orders.every((order) => closed.has(String(order.status ?? "")))
      if (!allClosed) continue

      staleDoneIds.push(route.id)
      ;(route as { status?: string }).status = "completed"
    }
    if (staleDoneIds.length > 0) {
      // Не блокируем ответ записью: экран уже показывает правильный статус,
      // а база догоняет следом.
      void prisma.route
        .updateMany({
          where: scopedWhere(org.organizationId, {
            id: { in: staleDoneIds },
            status: { notIn: ["completed", "cancelled"] },
          }),
          data: { status: "completed", completedAt: new Date() },
        })
        .catch((error: unknown) => {
          console.error("[Routes API] не удалось закрыть отработанные рейсы:", error)
        })
    }

    const linkedPhones = await linkedOrderClientPhones(
      org.organizationId,
      rows.flatMap((route) => route.orders)
    )
    const linkedCaches = await linkedOrderCaches(
      org.organizationId,
      rows.flatMap((route) => route.orders)
    )
    const routes = (rows as RouteListRow[]).map((route) => {
      // ── Обратное плечо: конец рейса против базы компании ──
      const endpointCity = routeEndpointCity(route.orders)
      const lastEvent = route.events?.[0]
      const lastPoint =
        lastEvent?.latitude != null && lastEvent?.longitude != null
          ? { lat: lastEvent.latitude, lng: lastEvent.longitude }
          : null
      const returnKm = emptyReturnKm(lastPoint, basePoint)
      const candidates = backhaulCandidates(endpointCity, baseCity, atiLoads)
      const backhaul = showBackhaulWarning(endpointCity, baseCity, returnKm)
        ? {
            endpointCity,
            baseCity,
            emptyReturnKm: returnKm,
            candidatesCount: candidates.length,
          }
        : null

      // ── Сверка топлива: чеки водителя против оценочного расхода ──
      const factL = factFuelLiters(route.expenses ?? [])
      const plannedKm =
        route.totalDistance ?? route.orders.reduce((sum: number, order: any) => sum + (Number(order.distance) || 0), 0)
      const cargoKg = route.orders.reduce((sum: number, order: any) => sum + (Number(order.weight) || 0), 0)
      const estimatedL = route.vehicle
        ? estimateFuelL(
            {
              capacity: route.vehicle.capacity,
              fuelConsumptionPer100: route.vehicle.fuelConsumptionPer100,
            },
            plannedKm,
            cargoKg
          )
        : null
      const diffPct = fuelAuditDiffPct(factL, estimatedL)

      // ── Экономика рейса: выручка на км против стоимости км ──
      const stats = summarizeRoute(route.orders)
      const factCostRub = (route.expenses ?? []).reduce(
        (sum: number, expense: any) => sum + (Number(expense.amount) || 0),
        0
      )
      const pricePerL = fuelPriceRubPerL(route.expenses ?? [])
      const economics = routeEconomics({
        revenueRub: stats.revenue,
        distanceKm:
          route.totalDistance ?? route.orders.reduce((sum: any, order: any) => sum + (Number(order.distance) || 0), 0),
        factCostRub: (route.expenses ?? []).length > 0 ? factCostRub : null,
        estimatedLiters: estimatedL,
        fuelPriceRubPerL: pricePerL,
      })
      const unprofitableOrderIds = route.orders
        .map((order: any) => ({
          id: order.id,
          leg: legEconomics({
            priceRub: order.price,
            distanceKm: order.distance,
            consumptionPer100: route.vehicle?.fuelConsumptionPer100 ?? null,
            loadKg: order.weight,
            capacityKg: route.vehicle?.capacity ?? null,
            fuelPriceRubPerL: pricePerL,
          }),
        }))
        .filter((item: any) => item.leg?.unprofitable)
        .map((item: any) => item.id)

      const fuelAudit =
        factL !== null && estimatedL !== null
          ? {
              factL,
              estimatedL: Math.round(estimatedL * 10) / 10,
              diffPct,
              flag: fuelAuditFlag(factL, estimatedL),
            }
          : null

      return {
        ...serializeRoute(route),
        notes: hideHistoricalContactText(route.notes, org.organizationId, route.orders, linkedCaches),
        driver: route.driver,
        vehicle: route.vehicle,
        orders: route.orders.map((order) => ({
          ...order,
          requirements: hideHistoricalContactText(order.requirements, org.organizationId, [order], linkedCaches),
          aiReason: hideHistoricalContactText(order.aiReason, org.organizationId, [order], linkedCaches),
          clientContact:
            baselineOrderContact(
              order,
              {
                organizationId: org.organizationId,
                linkedCache: order.atiCacheId ? linkedCaches.get(order.atiCacheId) : null,
              },
              order.id ? linkedPhones.get(order.id) : undefined
            ) ?? "",
        })),
        stats,
        backhaul,
        fuelAudit,
        economics,
        unprofitableOrderIds,
      }
    })

    return NextResponse.json({
      success: true,
      routes,
      // форма ответа для клиентов, которые ждут массив в поле data
      count: routes.length,
      total,
      limit,
      offset,
      hasMore: offset + routes.length < total,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Route list error"
    console.error("[Routes API] GET /api/routes error:", message, error)
    captureRouteError("api/routes", error)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}

/**
 * POST /api/routes — собрать рейс из песочницы заказов.
 * Создаёт запись Route, привязывает к ней заказы (Order.routeId — внешний ключ),
 * закрепляет машину за водителем через единый путь записи (lib/fleet/assignment)
 * и сразу считает итоги рейса по заказам.
 */
export async function POST(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  try {
    const body = (await request.json().catch(() => null)) as CreateRouteBody | null

    if (!body) {
      return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 })
    }

    const { vehicleId, driverId, orders, orderIds, name, notes } = body

    const payloads = Array.isArray(orders) ? orders : []
    const linkIds = Array.isArray(orderIds)
      ? orderIds.filter((value): value is string => typeof value === "string" && value.length > 0)
      : []

    if (payloads.length === 0 && linkIds.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error: "Передайте orderIds[] (существующие заказы) или orders[] (новые грузы)",
        },
        { status: 400 }
      )
    }
    if (linkIds.length > MAX_ROUTE_ORDERS) {
      return NextResponse.json(
        { success: false, error: `В одном рейсе максимум ${MAX_ROUTE_ORDERS} заказов` },
        { status: 400 }
      )
    }

    let manualEstimate: Awaited<ReturnType<typeof estimateManualRoute>> | null = null
    let estimateStartedAt = 0
    if (body.manualRoute !== undefined) {
      if (
        !body.manualRoute ||
        typeof body.manualRoute !== "object" ||
        typeof body.manualRoute.returnToBase !== "boolean" ||
        !Array.isArray(body.manualRoute.operations) ||
        payloads.length ||
        !vehicleId
      ) {
        return NextResponse.json(
          { success: false, error: "Для ручного маршрута выберите машину, водителя и порядок точек" },
          { status: 400 }
        )
      }
      estimateStartedAt = Date.now()
      manualEstimate = await estimateManualRoute({
        organizationId: org.organizationId,
        orderIds: linkIds,
        vehicleId,
        driverId,
        returnToBase: body.manualRoute.returnToBase,
        operations: body.manualRoute.operations,
        userPoints: body.manualRoute.userPoints,
        maxHours: body.manualRoute.maxHours,
        returnBy: body.manualRoute.returnBy,
        start: body.manualRoute.start,
        destination: body.manualRoute.destination,
      })
      if (!manualEstimate.ok) return NextResponse.json({ success: false, ...manualEstimate }, { status: 422 })
      if (
        body.manualRoute.expectedPoints !== undefined &&
        !matchesExpectedPoints(body.manualRoute.expectedPoints, manualEstimate.operations, manualEstimate.orderPlaces)
      ) {
        return NextResponse.json(
          {
            success: false,
            code: "route_points_changed",
            error: "Координаты точек изменились после подбора. Пересоберите маршрут и проверьте адреса.",
          },
          { status: 409 }
        )
      }
      const actualWarnings = manualEstimate.plan.warnings
      if (
        body.manualRoute.expectedWarnings !== undefined &&
        (!Array.isArray(body.manualRoute.expectedWarnings) ||
          body.manualRoute.expectedWarnings.length !== actualWarnings.length ||
          body.manualRoute.expectedWarnings.some((warning, index) => warning !== actualWarnings[index]))
      ) {
        return NextResponse.json(
          {
            success: false,
            code: "route_warnings_changed",
            error: "Предупреждения рейса изменились. Пересчитайте и проверьте условия.",
          },
          { status: 409 }
        )
      }
      if (
        body.manualRoute.expectedQuote !== undefined &&
        !matchesExpectedQuote(body.manualRoute.expectedQuote, manualEstimate.plan.economics)
      ) {
        return NextResponse.json(
          {
            success: false,
            code: "route_quote_changed",
            error: "Расчёт рейса изменился после подтверждения. Обновите расчёт и проверьте суммы.",
          },
          { status: 409 }
        )
      }
    }

    // ── Машина и водитель: необязательны ──
    // Этап «Маршрут» идёт раньше этапов «Документы» и «Назначение», поэтому
    // рейс можно собрать, ещё не выбрав машину.
    let vehicle: {
      id: string
      plate: string | null
      type: string | null
      capacity: number
      status: string
    } | null = null

    if (vehicleId) {
      const found = await prisma.vehicle.findFirst({
        where: scopedWhere(org.organizationId, { id: vehicleId }),
        select: { id: true, plate: true, type: true, capacity: true, status: true },
      })
      if (!found) {
        return NextResponse.json({ success: false, error: "Машина не найдена" }, { status: 404 })
      }
      vehicle = found
    }

    if (driverId) {
      const driver = await prisma.driver.findFirst({
        where: scopedWhere(org.organizationId, { id: driverId }),
        select: { id: true, name: true },
      })
      if (!driver) {
        return NextResponse.json({ success: false, error: "Водитель не найден" }, { status: 404 })
      }

      // машина может быть закреплена только за одним водителем
      if (vehicle) {
        const occupant = await findVehicleOccupant(prisma, vehicle.id, driverId, org.organizationId)
        if (occupant) {
          return NextResponse.json(
            {
              success: false,
              error: `Машина уже закреплена за ${occupant.name || "другим водителем"}`,
            },
            { status: 409 }
          )
        }
      }
    }

    // ── Существующие заказы, которые привязываются к рейсу ──
    const linked =
      linkIds.length > 0
        ? await prisma.order.findMany({
            where: scopedWhere(org.organizationId, { id: { in: linkIds } }),
            select: {
              id: true,
              status: true,
              routeId: true,
              archivedAt: true,
              assignedDriverId: true,
              assignedVehicleId: true,
              routeFrom: true,
              routeTo: true,
              distance: true,
              weight: true,
              volume: true,
              price: true,
              agreedPrice: true,
              priceStatus: true,
              isAdditionalLoad: true,
            },
          })
        : []

    // Prisma does not guarantee the order of an IN query.
    linked.sort((a, b) => linkIds.indexOf(a.id) - linkIds.indexOf(b.id))
    const notFound = linkIds.filter((id) => !linked.some((order) => order.id === id))
    if (notFound.length > 0) {
      return NextResponse.json({ success: false, error: `Заказы не найдены: ${notFound.join(", ")}` }, { status: 404 })
    }

    // На холст и в рейс попадают только согласованные заказы
    const notAgreed = linked.filter((order) => !isOrderRouteable(order.status))
    if (notAgreed.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: `В рейс можно брать только согласованные заказы. Не подходят: ${notAgreed
            .map((order) => `${order.routeFrom} → ${order.routeTo} (${orderStatusLabel(order.status)})`)
            .join("; ")}`,
          code: "orders_not_agreed",
          orderIds: notAgreed.map((order) => order.id),
        },
        { status: 409 }
      )
    }

    const alreadyInRoute = linked.filter(
      (order) => order.routeId || order.archivedAt || order.assignedDriverId || order.assignedVehicleId
    )
    if (alreadyInRoute.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: `Заказы уже включены в другой рейс: ${alreadyInRoute
            .map((order) => `${order.routeFrom} → ${order.routeTo}`)
            .join("; ")}`,
          code: "orders_already_in_route",
          orderIds: alreadyInRoute.map((order) => order.id),
        },
        { status: 409 }
      )
    }

    // ── Новые грузы: проверяем, нет ли уже заказа на эту строку базы ATI ──
    const payloadCacheIds = payloads
      .map((o) => o.atiCacheId)
      .filter((value): value is string => typeof value === "string" && value.length > 0)
    const duplicatePayloads = payloadCacheIds.filter((value, index) => payloadCacheIds.indexOf(value) !== index)
    if (duplicatePayloads.length > 0) {
      return NextResponse.json({ success: false, error: "Один и тот же груз передан в рейс дважды" }, { status: 400 })
    }

    const existingByCache =
      payloadCacheIds.length > 0
        ? await prisma.order.findMany({
            where: scopedWhere(org.organizationId, { atiCacheId: { in: payloadCacheIds } }),
            select: {
              id: true,
              atiCacheId: true,
              status: true,
              routeId: true,
              archivedAt: true,
              assignedDriverId: true,
              assignedVehicleId: true,
              routeFrom: true,
              routeTo: true,
              distance: true,
              weight: true,
              volume: true,
              price: true,
              isAdditionalLoad: true,
            },
          })
        : []

    // Existing orders are already scoped and may outlive their cache rows.
    // New references, however, must point to a cache row of this organisation.
    const newCacheIds = payloadCacheIds.filter(
      (id) => !existingByCache.some((order: { atiCacheId: string | null }) => order.atiCacheId === id)
    )
    if (newCacheIds.length > 0) {
      const caches = await prisma.atiCache.findMany({
        where: scopedWhere(org.organizationId, { id: { in: newCacheIds } }),
        select: { id: true },
      })
      if (newCacheIds.some((id) => !caches.some((cache: { id: string }) => cache.id === id))) {
        return NextResponse.json({ success: false, error: "Груз не найден" }, { status: 404 })
      }
      // A cache row is a proposal, not a confirmed order. Creating a route
      // directly from it would let clients drop the preliminary marker.
      return NextResponse.json(
        {
          success: false,
          code: "confirmation_required",
          error: "Предварительный груз нельзя сразу включить в рейс. Сначала оформите и согласуйте заказ.",
        },
        { status: 409 }
      )
    }

    const conflicting = existingByCache.filter(
      (order) =>
        order.routeId ||
        order.archivedAt ||
        order.assignedDriverId ||
        order.assignedVehicleId ||
        !isOrderRouteable(order.status)
    )
    if (conflicting.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: `Заказы уже включены в другой рейс: ${conflicting
            .map((order) => `${order.routeFrom} → ${order.routeTo}`)
            .join("; ")}`,
          code: "orders_already_in_route",
          orderIds: conflicting.map((order) => order.id),
        },
        { status: 409 }
      )
    }

    // Многоплечевой рейс везёт грузы по очереди: сумма весов — не признак
    // перегруза (18 + 18 т на 20-тоннике — это два плеча, а не одна загрузка).
    // Перегруз — конкретный заказ тяжелее машины; такой не пропускаем.
    const routeOrdersAll = [...payloads, ...linked]
    const overweight =
      vehicle && vehicle.capacity > 0 ? routeOrdersAll.filter((o) => (o.weight || 0) > vehicle.capacity) : []
    if (vehicle && overweight.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: "Превышена грузоподъёмность машины",
          details: {
            capacity: vehicle.capacity,
            orders: overweight.map((o) => ({
              weight: o.weight || 0,
              route: `${o.routeFrom} → ${o.routeTo}`,
            })),
          },
        },
        { status: 400 }
      )
    }
    // Совместную загрузку нескольких заказов здесь проверить нельзя: профиль
    // плеч строит оптимизатор, а создание рейса его не получает. Если грузы
    // могут ехать только вместе (сумма выше грузоподъёмности), честно
    // предупреждаем в ответе — молчать о непроверенном нельзя.
    const jointWeight = routeOrdersAll.reduce((sum, o) => sum + (o.weight || 0), 0)
    const jointLoadWarning =
      vehicle && routeOrdersAll.length > 1 && jointWeight > vehicle.capacity
        ? `Суммарный вес заказов ${jointWeight} кг выше грузоподъёмности ${vehicle.capacity} кг: рейс возможен, только если грузы едут по плечам по очереди — совместную загрузку проверьте сами`
        : null

    const created = await prisma.$transaction(async (tx: any) => {
      // Account conservatively for time spent calculating and waiting for the
      // transaction: a deadline must still hold at actual route creation.
      const assertDeadline = () => {
        if (
          manualEstimate?.ok &&
          body.manualRoute?.returnBy &&
          manualEstimate.plan.schedule.endAt.getTime() + (Date.now() - estimateStartedAt) >
            Date.parse(body.manualRoute.returnBy)
        )
          throw new Error("route_deadline_expired")
      }
      assertDeadline()
      // Ручной маршрут (включая помощника) рассчитан до транзакции. Сначала
      // блокируем экипаж в порядке водитель → машина, затем проверяем занятость
      // и неизменность параметров, по которым только что считали маршрут.
      if (manualEstimate?.ok && vehicle) {
        if (driverId) {
          const currentDriver = await tx.driver.findFirst({
            where: scopedWhere(org.organizationId, { id: driverId, archivedAt: null }),
            select: { status: true, vehicleId: true },
          })
          if (
            !currentDriver ||
            currentDriver.status !== "available" ||
            (currentDriver.vehicleId && currentDriver.vehicleId !== vehicle.id)
          )
            throw new Error("route_driver_busy")
          const driverLock = await tx.driver.updateMany({
            where: scopedWhere(org.organizationId, {
              id: driverId,
              archivedAt: null,
              status: currentDriver.status,
              vehicleId: currentDriver.vehicleId ?? null,
            }),
            data: { status: currentDriver.status },
          })
          if (driverLock.count !== 1) throw new Error("route_driver_busy")
          const occupied = await tx.route.findFirst({
            where: scopedWhere(org.organizationId, { driverId, status: { notIn: ["completed", "cancelled"] } }),
            select: { id: true },
          })
          if (occupied) throw new Error("route_driver_busy")
        }
        // Быстрый отказ по уже занятой машине; повтор после блокировки ниже
        // нужен для случая, когда другой запрос успел между чтением и записью.
        const existingRoute = await tx.route.findFirst({
          where: scopedWhere(org.organizationId, {
            vehicleId: vehicle.id,
            status: { notIn: ["completed", "cancelled"] },
          }),
          select: { id: true },
        })
        if (existingRoute) throw new Error("route_vehicle_busy_or_changed")
        const source = manualEstimate.sourceVehicle
        const reserved = await tx.vehicle.updateMany({
          where: scopedWhere(org.organizationId, {
            id: vehicle.id,
            archivedAt: null,
            status: "available",
            capacity: source.capacity,
            volume: source.volume ?? null,
            type: source.type,
            fuelConsumptionPer100: source.fuelConsumptionPer100 ?? null,
            operatingCostPerKm: source.operatingCostPerKm ?? null,
          }),
          data: { status: "in_use" },
        })
        if (reserved.count !== 1) throw new Error("route_vehicle_busy_or_changed")
        const occupied = await tx.route.findFirst({
          where: scopedWhere(org.organizationId, {
            vehicleId: vehicle.id,
            status: { notIn: ["completed", "cancelled"] },
          }),
          select: { id: true },
        })
        if (occupied) throw new Error("route_vehicle_busy_or_changed")
        if (driverId && (await findVehicleOccupant(tx, vehicle.id, driverId, org.organizationId))) {
          throw new Error("route_vehicle_busy_or_changed")
        }
      }
      if (manualEstimate?.ok) {
        // Точки и требования кузова ATI не должны измениться между повторным
        // расчётом и сохранением рейса. Условная запись берёт блокировку строки.
        for (const cache of manualEstimate.sourceCaches) {
          const locked = await tx.atiCache.updateMany({
            where: scopedWhere(org.organizationId, {
              id: cache.id,
              routeFrom: cache.routeFrom,
              routeTo: cache.routeTo,
              rawJson: cache.rawJson ?? null,
              truckType: cache.truckType ?? null,
              loadingDate: cache.loadingDate ?? null,
              unloadingDate: cache.unloadingDate ?? null,
              status: cache.status,
            }),
            data: { status: cache.status },
          })
          if (locked.count !== 1) throw new Error("route_order_changed")
        }
      }
      const route = await tx.route.create({
        data: {
          organizationId: org.organizationId,
          name: name?.trim() || null,
          status: "planned",
          driverId: driverId || null,
          vehicleId: vehicle?.id ?? null,
          notes: notes?.trim() || null,
        },
      })

      if (manualEstimate?.ok) {
        const snapshot: ManualRouteSnapshot = {
          version: 1,
          operations: manualEstimate.operations,
          driverId: driverId || null,
          vehicleId: vehicle!.id,
          start: { ...manualEstimate.start.point, label: manualEstimate.start.label, kind: manualEstimate.start.kind },
          ...(body.manualRoute?.returnBy ? { returnBy: body.manualRoute.returnBy } : {}),
          returnBase: manualEstimate.endBase
            ? {
                ...manualEstimate.endBase,
                label: manualEstimate.endLabel ?? "База",
              }
            : null,
          legs: manualEstimate.plan.segments.map((segment) => ({
            from: segment.fromPoint,
            to: segment.toPoint,
            km: segment.km,
            source: segment.source,
          })),
          economics: {
            revenue: manualEstimate.plan.economics.revenue,
            knownCostRub: manualEstimate.plan.economics.knownCostRub,
            netRub: manualEstimate.plan.economics.netRub,
            totalKm: manualEstimate.plan.economics.totalKm,
            status: manualEstimate.plan.economics.status,
          },
          orders: linked.map((order) => ({
            id: order.id,
            from: order.routeFrom,
            to: order.routeTo,
            fromPoint: manualEstimate!.ok ? manualEstimate!.orderPlaces[order.id].fromPoint : null!,
            toPoint: manualEstimate!.ok ? manualEstimate!.orderPlaces[order.id].toPoint : null!,
            fromSource:
              Array.isArray(body.manualRoute?.userPoints) &&
              body.manualRoute.userPoints.some(
                (item: { address?: unknown }) =>
                  typeof item?.address === "string" && cityKey(item.address) === cityKey(order.routeFrom.trim())
              )
                ? "user-selected"
                : undefined,
            toSource:
              Array.isArray(body.manualRoute?.userPoints) &&
              body.manualRoute.userPoints.some(
                (item: { address?: unknown }) =>
                  typeof item?.address === "string" && cityKey(item.address) === cityKey(order.routeTo.trim())
              )
                ? "user-selected"
                : undefined,
            economicsInputs: {
              price: order.price,
              agreedPrice: order.agreedPrice,
              priceStatus: order.priceStatus,
              weight: order.weight,
              volume: order.volume,
            },
          })),
        }
        await tx.manualRoutePlan.create({
          data: { routeId: route.id, organizationId: org.organizationId, payload: JSON.stringify(snapshot) },
        })
      }

      const actorName = auth.value.user?.name ?? auth.value.user?.email ?? null
      const routeOrders: RouteOrderLike[] = []
      const takenOrderIds = new Set<string>(linkIds)
      let sequence = 0

      /** Запись в ленту согласования: статус заказа изменился сервером. */
      const logStatusChange = async (orderId: string, from: string, to: string, reason: string) => {
        await tx.orderNegotiation.create({
          data: {
            organizationId: org.organizationId,
            orderId,
            kind: "status_change",
            text: `Статус: ${orderStatusLabel(from)} → ${orderStatusLabel(to)} (${reason})`,
            priceOffer: null,
            authorId: org.userId,
            authorName: actorName,
          },
        })
      }

      // 1) Существующие согласованные заказы — основной путь сборки рейса
      for (const order of linked) {
        sequence += 1
        const current = normalizeOrderStatus(order.status)
        const next = canChangeOrderStatus(order.status, "in_route") ? "in_route" : current

        const estimatedOrder = manualEstimate?.ok
          ? manualEstimate.sourceOrders.find((item) => item.id === order.id)
          : null
        if (manualEstimate?.ok && !estimatedOrder) throw new Error("route_order_changed")
        const claimed = await tx.order.updateMany({
          where: scopedWhere(org.organizationId, {
            id: order.id,
            routeId: null,
            archivedAt: null,
            assignedDriverId: null,
            assignedVehicleId: null,
            status: estimatedOrder?.status ?? order.status,
            ...(estimatedOrder
              ? {
                  routeFrom: estimatedOrder.routeFrom,
                  routeTo: estimatedOrder.routeTo,
                  distance: estimatedOrder.distance,
                  weight: estimatedOrder.weight,
                  volume: estimatedOrder.volume ?? null,
                  price: estimatedOrder.price ?? null,
                  agreedPrice: estimatedOrder.agreedPrice ?? null,
                  priceStatus: estimatedOrder.priceStatus ?? null,
                  loadingType: estimatedOrder.loadingType ?? null,
                  deadline: estimatedOrder.deadline ?? null,
                  atiCacheId: estimatedOrder.atiCacheId ?? null,
                }
              : {}),
          }),
          data: {
            routeId: route.id,
            routeSequence: sequence,
            addedToRouteAt: new Date(),
            ...(next && { status: next }),
            ...(vehicle && { assignedVehicleId: vehicle.id }),
            ...(driverId && { assignedDriverId: driverId }),
          },
        })

        if (claimed.count !== 1) throw new Error("route_order_changed")

        if (next && current && next !== current) {
          await logStatusChange(order.id, order.status, next, "включён в рейс")
        }

        routeOrders.push({ ...order, status: next ?? order.status, routeSequence: sequence })
      }

      // 2) Новые грузы из песочницы. Если заказ на эту строку базы ATI у
      //    организации уже есть — дубль не создаём (в схеме уникальность
      //    [organizationId, atiCacheId]), а привязываем существующий.
      for (const payload of payloads) {
        const existing = payload.atiCacheId
          ? existingByCache.find((order) => order.atiCacheId === payload.atiCacheId)
          : undefined

        if (existing) {
          if (takenOrderIds.has(existing.id)) continue // уже включён в этот рейс
          takenOrderIds.add(existing.id)
          sequence += 1
          const current = normalizeOrderStatus(existing.status)
          const next = canChangeOrderStatus(existing.status, "in_route") ? "in_route" : current

          const claimed = await tx.order.updateMany({
            where: scopedWhere(org.organizationId, {
              id: existing.id,
              routeId: null,
              archivedAt: null,
              assignedDriverId: null,
              assignedVehicleId: null,
              status: existing.status,
            }),
            data: {
              routeId: route.id,
              routeSequence: sequence,
              addedToRouteAt: new Date(),
              ...(next && { status: next }),
              ...(vehicle && { assignedVehicleId: vehicle.id }),
              ...(driverId && { assignedDriverId: driverId }),
            },
          })

          if (claimed.count !== 1) throw new Error("route_order_changed")
          if (next && current && next !== current) {
            await logStatusChange(existing.id, existing.status, next, "включён в рейс")
          }

          routeOrders.push({ ...existing, status: next ?? existing.status, routeSequence: sequence })
          continue
        }

        sequence += 1
        const createdOrder = await tx.order.create({
          data: {
            organizationId: org.organizationId,
            source: payload.atiCacheId ? "ATI" : "manual",
            sourceId: payload.atiCacheId || null,
            // связь со строкой накопленной базы: по ней заказ находится в базе ATI
            atiCacheId: payload.atiCacheId || null,
            routeFrom: payload.routeFrom,
            routeTo: payload.routeTo,
            distance: payload.distance || 0,
            weight: payload.weight || 0,
            volume: payload.volume ?? null,
            cargoType: payload.cargo || "Груз",
            loadingType: "other",
            price: payload.price || 0,
            priceNegotiable: !payload.price || payload.price === 0,
            clientName: payload.clientCompany || null,
            clientContact: payload.clientPhone || "",
            deadline: null,
            // заказ сразу в рейсе: согласование пройдено до сборки маршрута
            status: "in_route",
            priority: "needs_clarification",
            aiScore: 50,
            assignedDriverId: driverId || null,
            assignedVehicleId: vehicle?.id ?? null,
            routeId: route.id,
            isAdditionalLoad: false,
            addedToRouteAt: new Date(),
            proposedToDriver: false,
            routeSequence: sequence,
          },
        })
        routeOrders.push(createdOrder)
      }

      // Общая таблица AtiCache намеренно не меняется: это накопленная база всей
      // платформы, и пометка «imported» спрятала бы груз от других организаций.
      // Принадлежность заказа строке базы хранится в Order.atiCacheId.

      // связь «водитель ↔ машина» пишется ровно один раз и только здесь
      if (driverId && vehicle) {
        await linkDriverToVehicle(tx, driverId, vehicle.id, org.organizationId)
        await tx.driver.updateMany({
          where: scopedWhere(org.organizationId, { id: driverId }),
          data: { status: "busy" },
        })
      }

      if (vehicle) {
        await tx.vehicle.updateMany({
          where: scopedWhere(org.organizationId, { id: vehicle.id }),
          data: { status: "in_use" },
        })
      }

      // Рейс сразу назначен водителю — он должен увидеть его в мобильном
      // приложении без звонка логиста (задача 3, пункт 3).
      let routePush: NotificationInput | undefined
      if (driverId) {
        const assigned = await notifyDriverRouteAssigned(tx, {
          organizationId: org.organizationId,
          driverId,
          routeId: route.id,
          routeName: name?.trim() || buildRouteName(routeOrders) || null,
          ordersCount: routeOrders.length,
          actorName,
        })
        routePush = assigned.push
      }

      const summary = summarizeRoute(routeOrders)
      // org-audit: manual — рейс создан этой же транзакцией с organizationId вызывающего
      const finalRoute = await tx.route.update({
        where: { id: route.id },
        data: {
          name: name?.trim() || buildRouteName(routeOrders) || null,
          status: deriveRouteStatus(routeOrders.map((o) => o.status)),
          totalDistance: manualEstimate?.ok ? manualEstimate.plan.economics.totalKm : summary.totalDistance || null,
          cargoWeight: summary.cargoWeight || null,
          cargoVolume: summary.cargoVolume || null,
        },
      })

      assertDeadline()
      return { route: finalRoute, orders: routeOrders, routePush }
    })

    // Пуш уведомления — только после коммита: внутри транзакции SQLite
    // заблокировал бы базу, и доставка встала бы колом.
    if (created.routePush) {
      await deliverNotificationPush(created.routePush)
    }

    return NextResponse.json({
      success: true,
      routeId: created.route.id,
      ordersCount: created.orders.length,
      route: serializeRoute(created.route),
      stats: summarizeRoute(created.orders),
      warnings: jointLoadWarning && !manualEstimate?.ok ? [jointLoadWarning] : [],
    })
  } catch (error) {
    const crewConflict = routeCrewConflict(error)
    if (crewConflict)
      return NextResponse.json(
        { success: false, code: `${crewConflict}_busy`, error: routeCrewConflictMessage(crewConflict) },
        { status: 409 }
      )
    const message = error instanceof Error ? error.message : "Route creation error"
    console.error("[Routes API] POST /api/routes error:", message, error)
    if (message === "route_driver_busy")
      return NextResponse.json(
        {
          success: false,
          code: "driver_busy",
          error: "Водитель уже назначен на другой рейс или недоступен. Выберите другого водителя.",
        },
        { status: 409 }
      )
    if (message === "route_deadline_expired")
      return NextResponse.json(
        {
          success: false,
          code: "route_deadline_expired",
          error: "Рейс больше не успевает к выбранному сроку. Пересоберите маршрут.",
        },
        { status: 409 }
      )
    if (message === "route_vehicle_busy_or_changed")
      return NextResponse.json(
        {
          success: false,
          code: "vehicle_busy_or_changed",
          error: "Машина занята, недоступна или её данные изменились. Обновите данные и пересоберите маршрут.",
        },
        { status: 409 }
      )
    if (message === "route_order_changed")
      return NextResponse.json(
        {
          success: false,
          code: "order_changed",
          error: "Заказ или данные груза изменились либо заказ уже включён в рейс. Обновите список и повторите расчёт.",
        },
        { status: 409 }
      )
    if ((error as { code?: string })?.code === "P2021")
      return NextResponse.json(
        { success: false, error: "Не применена миграция хранения ручных маршрутов" },
        { status: 503 }
      )
    captureRouteError("api/routes", error)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}
