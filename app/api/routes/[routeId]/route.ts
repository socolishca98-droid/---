import { routeCrewConflict, routeCrewConflictMessage } from "@/lib/routes/crew-conflict"
// app/api/routes/[routeId]/route.ts
//
// Рейс как запись в таблице Route (задача 2):
//   GET    — рейс с заказами, водителем, машиной и итогами
//   PATCH  — порядок точек, статус рейса, имя/заметки, переназначение водителя/машины
//   DELETE — отмена рейса (заказы отменяются, водитель и машина освобождаются)

import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { baselineOrderContact, hideHistoricalContactText } from "@/lib/ati/contact-policy"
import { linkedOrderCaches } from "@/lib/ati/linked-order-caches"
import { linkedOrderClientPhones } from "@/lib/clients/order-contacts"

import { requireStaff } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { findVehicleOccupant, linkDriverToVehicle } from "@/lib/fleet/assignment"
import { notifyDriverRouteAssigned } from "@/lib/routes/notify-driver"
import { deliverNotificationPush, type NotificationInput } from "@/lib/notifications/create"
import {
  parseManualRouteSnapshot,
  reconcileManualOperations,
  snapshotMatches,
  snapshotEconomicsMatches,
} from "@/lib/routing/manual-operations"
import { estimateFuelL } from "@/lib/fleet/fuel"
import { fuelPriceRubPerL, routeEconomics } from "@/lib/routes/economics"
import {
  ROUTE_STATUSES,
  OCCUPYING_ORDER_STATUSES,
  isRouteStatus,
  routeStatusLabel,
  summarizeRoute,
} from "@/lib/routes/model"
import {
  changeRouteStatus,
  ensureRouteRow,
  getRouteWithOrders,
  recalcRoute,
  routeOrdersOrderBy,
  serializeRoute,
} from "@/lib/routes/service"

type RouteParams = {
  params: Promise<{ routeId: string }>
}

type PatchBody = {
  orderSequence?: { orderId: string; sequence: number }[]
  status?: string
  name?: string | null
  notes?: string | null
  driverId?: string | null
  vehicleId?: string | null
  startedAt?: string | null
  completedAt?: string | null
}

/** Итоги рейса в форме, которую уже ждут клиенты (старые имена полей сохранены). */
function buildStats(orders: Parameters<typeof summarizeRoute>[0]) {
  const summary = summarizeRoute(orders)
  return {
    totalOrders: summary.totalOrders,
    totalDistance: summary.totalDistance,
    totalWeight: summary.cargoWeight,
    totalPrice: summary.revenue,
    completedOrders: summary.deliveredOrders,
    pendingOrders: summary.pendingOrders,
    additionalLoads: summary.additionalLoads,
    // новые поля модели Route
    cargoWeight: summary.cargoWeight,
    cargoVolume: summary.cargoVolume,
    revenue: summary.revenue,
    activeOrders: summary.activeOrders,
    cancelledOrders: summary.cancelledOrders,
  }
}

function buildCapacity(vehicleCapacity: number, usedWeight: number) {
  const total = Number.isFinite(vehicleCapacity) ? Math.max(0, vehicleCapacity) : 0
  const used = Number.isFinite(usedWeight) ? Math.max(0, usedWeight) : 0
  return {
    total,
    used,
    available: Math.max(0, total - used),
    utilizationPercent: total > 0 ? Math.round((used / total) * 100) : 0,
  }
}

// GET /api/routes/[routeId] – рейс со всеми заказами
export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  try {
    const { routeId } = await params
    if (!routeId) {
      return NextResponse.json({ success: false, error: "Route ID is required" }, { status: 400 })
    }

    let route = await prisma.route.findFirst({
      where: scopedWhere(org.organizationId, { id: routeId }),
      include: {
        driver: true,
        vehicle: true,
        // Расходы нужны для блока «Деньги»: выручка, себестоимость, прибыль рейса
        expenses: { select: { type: true, liters: true, amount: true } },
        orders: {
          where: scopedWhere(org.organizationId, {}),
          orderBy: routeOrdersOrderBy,
        },
      },
    })

    // Исторический routeId: заказы есть, строки Route нет — добираем её,
    // чтобы старый рейс продолжал открываться после перехода на модель Route.
    if (!route) {
      const legacyOrders = await prisma.order.count({
        where: scopedWhere(org.organizationId, { routeId }),
      })
      if (legacyOrders === 0) {
        return NextResponse.json({ success: false, error: "Маршрут не найден" }, { status: 404 })
      }
      await ensureRouteRow(prisma, { organizationId: org.organizationId, routeId })
      route = await prisma.route.findFirst({
        where: scopedWhere(org.organizationId, { id: routeId }),
        include: {
          driver: true,
          vehicle: true,
          expenses: { select: { type: true, liters: true, amount: true } },
          orders: {
            where: scopedWhere(org.organizationId, {}),
            orderBy: routeOrdersOrderBy,
          },
        },
      })
    }

    if (!route) {
      return NextResponse.json({ success: false, error: "Маршрут не найден" }, { status: 404 })
    }

    const manualRow = await prisma.manualRoutePlan
      .findFirst({ where: { routeId, organizationId: org.organizationId }, select: { payload: true } })
      .catch((error: unknown) => {
        if ((error as { code?: string })?.code === "P2021") return null
        throw error
      })
    const plan = parseManualRouteSnapshot(manualRow?.payload)
    if (manualRow && !plan) throw new Error("Сохранённый план рейса повреждён")
    const operations = plan
      ? reconcileManualOperations(
          plan,
          route.orders.map((order) => order.id)
        )
      : []
    const byId = new Map(route.orders.map((order) => [order.id, order]))
    const manualWaypoints = plan
      ? [
          ...(plan.start.kind === "selected" ||
          (plan.start.kind === "driver" && plan.driverId === route.driverId && plan.vehicleId === route.vehicleId)
            ? [{ label: plan.start.label, kind: "start" }]
            : []),
          ...operations.flatMap((operation) => {
            const order = byId.get(operation.orderId)
            return order
              ? [{ label: operation.kind === "load" ? order.routeFrom : order.routeTo, kind: operation.kind }]
              : []
          }),
          ...(plan.returnBase ? [{ label: plan.returnBase.label, kind: "return" }] : []),
        ]
      : null
    const planCurrent = plan && snapshotMatches(plan, route.orders, route.driverId, route.vehicleId)
    const stats = buildStats(route.orders)
    if (planCurrent && plan) stats.totalDistance = plan.economics.totalKm

    // ── Деньги рейса: та же арифметика, что в списке рейсов и на борде «Деньги» ──
    const expenses = (route.expenses ?? []) as {
      type: string
      liters: number | null
      amount: number | null
    }[]
    const distanceKm =
      route.totalDistance ?? route.orders.reduce((sum, order) => sum + (Number(order.distance) || 0), 0)
    const factCostRub = expenses.reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0)
    const calculatedEconomics = routeEconomics({
      revenueRub: stats.totalPrice,
      distanceKm,
      factCostRub: expenses.length > 0 ? factCostRub : null,
      estimatedLiters: estimateFuelL(
        {
          capacity: route.vehicle?.capacity ?? null,
          fuelConsumptionPer100: route.vehicle?.fuelConsumptionPer100 ?? null,
        },
        distanceKm,
        stats.totalWeight
      ),
      fuelPriceRubPerL: fuelPriceRubPerL(expenses),
    })

    const economics =
      planCurrent && plan && snapshotEconomicsMatches(plan, route.orders) && expenses.length === 0
        ? {
            ...calculatedEconomics,
            revenueRub: plan.economics.revenue,
            distanceKm: plan.economics.totalKm,
            estimatedCostRub: plan.economics.knownCostRub,
            profitRub: plan.economics.netRub,
            rubPerKmRevenue:
              plan.economics.totalKm > 0 ? Math.round(plan.economics.revenue / plan.economics.totalKm) : null,
            costPerKm:
              plan.economics.totalKm > 0 ? Math.round(plan.economics.knownCostRub / plan.economics.totalKm) : null,
            basis: "estimate" as const,
            unprofitable: plan.economics.netRub < 0,
            calculationStatus: plan.economics.status,
          }
        : calculatedEconomics

    const linkedPhones = await linkedOrderClientPhones(org.organizationId, route.orders)
    const linkedCaches = await linkedOrderCaches(org.organizationId, route.orders)
    return NextResponse.json({
      success: true,
      route: {
        ...serializeRoute(route),
        notes: hideHistoricalContactText(route.notes, org.organizationId, route.orders, linkedCaches),
        statusLabel: routeStatusLabel(route.status),
        driver: route.driver,
        vehicle: route.vehicle,
        orders: route.orders.map(
          (order: {
            id: string
            source?: string | null
            atiCacheId?: string | null
            clientContact?: string | null
            organizationId?: string | null
            requirements?: string | null
            aiReason?: string | null
          }) => ({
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
                linkedPhones.get(order.id)
              ) ?? "",
          })
        ),
        manualWaypoints:
          manualWaypoints?.map((waypoint) => ({
            ...waypoint,
            label: hideHistoricalContactText(waypoint.label, org.organizationId, route.orders, linkedCaches) ?? "",
          })) ?? null,
        manualReturnBy: plan?.returnBy ?? null,
        stats,
        economics,
        expenses: expenses.map((expense) => ({
          type: expense.type,
          amount: Number(expense.amount) || 0,
          liters: expense.liters ?? null,
        })),
        capacity: buildCapacity(route.vehicle?.capacity || 0, stats.totalWeight),
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error"
    console.error("[Route API] GET Error:", message)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}

// PATCH /api/routes/[routeId] – порядок точек, статус, имя, назначение
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  try {
    const { routeId } = await params
    if (!routeId) {
      return NextResponse.json({ success: false, error: "Route ID is required" }, { status: 400 })
    }

    const body = (await request.json().catch(() => ({}))) as PatchBody
    const { orderSequence, status, name, notes, driverId, vehicleId } = body

    const hasOrderSequence = Array.isArray(orderSequence)
    const hasRouteFields =
      status !== undefined ||
      name !== undefined ||
      notes !== undefined ||
      driverId !== undefined ||
      vehicleId !== undefined

    if (!hasOrderSequence && !hasRouteFields) {
      return NextResponse.json(
        {
          success: false,
          error: "Нечего обновлять: передайте orderSequence[], status, name, notes, driverId или vehicleId",
        },
        { status: 400 }
      )
    }

    const route = await prisma.route.findFirst({
      where: scopedWhere(org.organizationId, { id: routeId }),
      select: { id: true, status: true, driverId: true, vehicleId: true },
    })
    if (!route) {
      return NextResponse.json({ success: false, error: "Маршрут не найден" }, { status: 404 })
    }

    // ---------- 1. порядок точек ----------
    if (hasOrderSequence) {
      if (!orderSequence || orderSequence.length === 0) {
        return NextResponse.json({ success: false, error: "orderSequence[] required" }, { status: 400 })
      }

      const normalized = (orderSequence as { orderId?: unknown; sequence?: unknown }[])
        .filter((x) => x && typeof x.orderId === "string")
        .map((x) => ({
          orderId: x.orderId as string,
          sequence: Number.isFinite(Number(x.sequence)) ? Math.floor(Number(x.sequence)) : NaN,
        }))
        .filter((x) => x.orderId.length > 0 && Number.isFinite(x.sequence) && x.sequence >= 1)

      if (normalized.length !== orderSequence.length) {
        return NextResponse.json({ success: false, error: "Invalid orderSequence payload" }, { status: 400 })
      }

      const ids = normalized.map((x) => x.orderId)
      if (new Set(ids).size !== ids.length) {
        return NextResponse.json({ success: false, error: "Duplicate orderId in orderSequence" }, { status: 400 })
      }

      const existing = await prisma.order.findMany({
        where: scopedWhere(org.organizationId, { routeId, id: { in: ids } }),
        select: { id: true },
      })
      if (existing.length !== ids.length) {
        return NextResponse.json({ success: false, error: "Some orders do not belong to this route" }, { status: 400 })
      }

      await prisma.$transaction(
        normalized.map(({ orderId, sequence }) =>
          prisma.order.updateMany({
            where: scopedWhere(org.organizationId, { id: orderId, routeId }),
            data: { routeSequence: sequence },
          })
        )
      )
    }

    // ---------- 2. переназначение водителя/машины ----------
    if (driverId !== undefined || vehicleId !== undefined) {
      const nextDriverId = driverId === undefined ? route.driverId : driverId
      const nextVehicleId = vehicleId === undefined ? route.vehicleId : vehicleId

      if (nextDriverId) {
        const driver = await prisma.driver.findFirst({
          where: scopedWhere(org.organizationId, { id: nextDriverId }),
          select: { id: true, name: true },
        })
        if (!driver) {
          return NextResponse.json({ success: false, error: "Водитель не найден" }, { status: 404 })
        }
      }

      if (nextVehicleId) {
        const vehicle = await prisma.vehicle.findFirst({
          where: scopedWhere(org.organizationId, { id: nextVehicleId }),
          select: { id: true, plate: true },
        })
        if (!vehicle) {
          return NextResponse.json({ success: false, error: "Машина не найдена" }, { status: 404 })
        }

        const occupant = await findVehicleOccupant(prisma, nextVehicleId, nextDriverId, org.organizationId)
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

      const driverChanged = Boolean(nextDriverId) && nextDriverId !== route.driverId

      const assignedPush = await prisma.$transaction(async (tx) => {
        await tx.route.updateMany({
          where: scopedWhere(org.organizationId, { id: routeId }),
          data: { driverId: nextDriverId, vehicleId: nextVehicleId },
        })

        // заказы рейса едут с тем же водителем и машиной
        await tx.order.updateMany({
          where: scopedWhere(org.organizationId, { routeId }),
          data: {
            assignedDriverId: nextDriverId,
            assignedVehicleId: nextVehicleId,
          },
        })

        // единственная запись связи «водитель ↔ машина»
        if (nextDriverId) {
          await linkDriverToVehicle(tx, nextDriverId, nextVehicleId, org.organizationId)
        }

        // Автоматическая передача рейса в мобильное приложение: новый водитель
        // получает уведомление (задача 3, пункт 3). При повторном сохранении
        // того же водителя уведомление не дублируется.
        let reassignedPush: NotificationInput | undefined
        if (driverChanged && nextDriverId) {
          const ordersCount = await tx.order.count({
            where: scopedWhere(org.organizationId, { routeId }),
          })

          const assigned = await notifyDriverRouteAssigned(tx, {
            organizationId: org.organizationId,
            driverId: nextDriverId,
            routeId,
            routeName: null,
            ordersCount,
            actorName: auth.value.user?.name ?? auth.value.user?.email ?? null,
          })
          reassignedPush = assigned.push
        }
        return reassignedPush
      })

      // Пуш — после коммита транзакции (внутри SQLite заблокировал бы базу)
      if (assignedPush) {
        await deliverNotificationPush(assignedPush)
      }
    }

    // ---------- 3. статус рейса (с проверкой перехода) ----------
    if (status !== undefined) {
      if (!isRouteStatus(status)) {
        return NextResponse.json(
          {
            success: false,
            error: `Неизвестный статус рейса: ${status}. Доступно: ${ROUTE_STATUSES.join(", ")}`,
          },
          { status: 400 }
        )
      }

      const result = await changeRouteStatus(
        prisma,
        routeId,
        {
          status,
          reason: typeof body.notes === "string" ? body.notes : undefined,
          actorName: auth.value.kind === "staff" ? auth.value.user.name : undefined,
          startedAt: parseDate(body.startedAt),
          completedAt: parseDate(body.completedAt),
        },
        org.organizationId
      )

      if (!result.ok) {
        return NextResponse.json({ success: false, error: result.error }, { status: 409 })
      }
    } else if (body.startedAt !== undefined || body.completedAt !== undefined) {
      await prisma.route.updateMany({
        where: scopedWhere(org.organizationId, { id: routeId }),
        data: {
          ...(body.startedAt !== undefined ? { startedAt: parseDate(body.startedAt) } : {}),
          ...(body.completedAt !== undefined ? { completedAt: parseDate(body.completedAt) } : {}),
        },
      })
    }

    // ---------- 4. имя и заметки ----------
    if (name !== undefined || notes !== undefined) {
      await prisma.route.updateMany({
        where: scopedWhere(org.organizationId, { id: routeId }),
        data: {
          ...(name !== undefined ? { name: name?.trim() ? name.trim() : null } : {}),
          ...(notes !== undefined ? { notes: notes?.trim() ? notes.trim() : null } : {}),
        },
      })
    }

    // ---------- 5. пересчёт итогов ----------
    const summary = await recalcRoute(prisma, routeId, org.organizationId)

    const updated = await getRouteWithOrders(prisma, routeId, org.organizationId)
    if (!updated) {
      return NextResponse.json({ success: false, error: "Маршрут не найден" }, { status: 404 })
    }
    const linkedPhones = await linkedOrderClientPhones(org.organizationId, updated.orders)
    const linkedCaches = await linkedOrderCaches(org.organizationId, updated.orders)

    return NextResponse.json({
      success: true,
      updated: hasOrderSequence ? (orderSequence?.length ?? 0) : 0,
      route: {
        ...serializeRoute(updated),
        notes: hideHistoricalContactText(updated.notes, org.organizationId, updated.orders, linkedCaches),
        statusLabel: routeStatusLabel(updated.status),
        orders: updated.orders.map(
          (order: {
            id: string
            source?: string | null
            atiCacheId?: string | null
            clientContact?: string | null
            organizationId?: string | null
            requirements?: string | null
            aiReason?: string | null
          }) => ({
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
                linkedPhones.get(order.id)
              ) ?? "",
          })
        ),
        stats: buildStats(updated.orders),
      },
      summary,
    })
  } catch (error) {
    const crewConflict = routeCrewConflict(error)
    if (crewConflict)
      return NextResponse.json(
        { success: false, code: `${crewConflict}_busy`, error: routeCrewConflictMessage(crewConflict) },
        { status: 409 }
      )
    const message = error instanceof Error ? error.message : "Unknown error"
    console.error("[Route API] PATCH Error:", message)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}

function parseDate(value: unknown): Date | null | undefined {
  if (value === undefined) return undefined
  if (value === null || value === "") return null
  const date = value instanceof Date ? value : new Date(String(value))
  return Number.isNaN(date.getTime()) ? undefined : date
}

// DELETE /api/routes/[routeId] – отменить рейс
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  try {
    const { routeId } = await params
    if (!routeId) {
      return NextResponse.json({ success: false, error: "Route ID is required" }, { status: 400 })
    }

    const route = await prisma.route.findFirst({
      where: scopedWhere(org.organizationId, { id: routeId }),
      select: { id: true, status: true, driverId: true, vehicleId: true },
    })

    if (!route) {
      const ordersCount = await prisma.order.count({
        where: scopedWhere(org.organizationId, { routeId }),
      })
      if (ordersCount === 0) {
        return NextResponse.json({ success: false, error: "Маршрут не найден" }, { status: 404 })
      }
      await ensureRouteRow(prisma, { organizationId: org.organizationId, routeId })
    }

    const cancelled = await changeRouteStatus(
      prisma,
      routeId,
      {
        status: "cancelled",
        reason: "Отмена рейса диспетчером",
        actorName: auth.value.kind === "staff" ? auth.value.user.name : undefined,
      },
      org.organizationId
    )

    if (!cancelled.ok) {
      return NextResponse.json({ success: false, error: cancelled.error }, { status: 409 })
    }

    const orders = await prisma.order.findMany({
      where: scopedWhere(org.organizationId, { routeId }),
      select: { id: true, status: true },
    })

    await prisma.$transaction(async (tx) => {
      // закрываем только незавершённые точки: доставленные остаются доставленными
      await tx.order.updateMany({
        where: scopedWhere(org.organizationId, {
          routeId,
          status: { notIn: ["delivered", "cancelled", "rejected"] },
        }),
        data: { status: "cancelled", updatedAt: new Date() },
      })

      const current = await tx.route.findFirst({
        where: scopedWhere(org.organizationId, { id: routeId }),
        select: { driverId: true, vehicleId: true },
      })

      if (current?.driverId) {
        const otherActive = await tx.order.count({
          where: scopedWhere(org.organizationId, {
            assignedDriverId: current.driverId,
            routeId: { not: routeId },
            status: { in: [...OCCUPYING_ORDER_STATUSES] },
          }),
        })
        if (otherActive === 0) {
          await tx.driver.updateMany({
            where: scopedWhere(org.organizationId, { id: current.driverId }),
            data: { status: "available" },
          })
        }
      }

      if (current?.vehicleId) {
        const otherActive = await tx.order.count({
          where: scopedWhere(org.organizationId, {
            assignedVehicleId: current.vehicleId,
            routeId: { not: routeId },
            status: { in: [...OCCUPYING_ORDER_STATUSES] },
          }),
        })
        if (otherActive === 0) {
          await tx.vehicle.updateMany({
            where: scopedWhere(org.organizationId, { id: current.vehicleId }),
            data: { status: "available" },
          })
        }
      }
    })

    await recalcRoute(prisma, routeId, org.organizationId)

    return NextResponse.json({
      success: true,
      message: "Рейс отменён",
      cancelledOrders: orders.filter(
        (o: { status: string }) => !["delivered", "cancelled", "rejected"].includes(o.status)
      ).length,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error"
    console.error("[Route API] DELETE Error:", message)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}
