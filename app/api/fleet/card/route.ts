import { NextRequest, NextResponse } from "next/server"
import { requireStaff } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { prisma } from "@/lib/prisma"

export const dynamic = "force-dynamic"
const LIMIT = 100

/** История опирается на сохранённые назначения рейса, а не на нынешнее закрепление водителя. */
export async function GET(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response
  const kind = request.nextUrl.searchParams.get("kind")
  const id = request.nextUrl.searchParams.get("id")?.trim()
  if ((kind !== "vehicle" && kind !== "driver") || !id) {
    return NextResponse.json({ success: false, error: "Укажите машину или водителя" }, { status: 400 })
  }
  try {
    const person =
      kind === "vehicle"
        ? await prisma.vehicle.findFirst({ where: scopedWhere(org.organizationId, { id }) })
        : await prisma.driver.findFirst({ where: scopedWhere(org.organizationId, { id }) })
    if (!person) return NextResponse.json({ success: false, error: "Карточка не найдена" }, { status: 404 })

    const [routes, currentDrivers, currentVehicle, maintenance] = await Promise.all([
      prisma.route.findMany({
        where: scopedWhere(org.organizationId, kind === "vehicle" ? { vehicleId: id } : { driverId: id }),
        orderBy: { createdAt: "desc" },
        take: LIMIT + 1,
        select: {
          id: true,
          name: true,
          status: true,
          driverId: true,
          vehicleId: true,
          createdAt: true,
          startedAt: true,
          completedAt: true,
        },
      }),
      kind === "vehicle"
        ? prisma.driver.findMany({
            where: scopedWhere(org.organizationId, { vehicleId: id, archivedAt: null }),
            select: { id: true, name: true, phone: true },
            orderBy: { name: "asc" },
          })
        : Promise.resolve([]),
      kind === "driver" && "vehicleId" in person && person.vehicleId
        ? prisma.vehicle.findFirst({
            where: scopedWhere(org.organizationId, { id: person.vehicleId }),
            select: { id: true, plate: true, type: true },
          })
        : Promise.resolve(null),
      kind === "vehicle"
        ? prisma.maintenanceLog.findMany({
            where: scopedWhere(org.organizationId, { vehicleId: id }),
            orderBy: { startedAt: "desc" },
            take: LIMIT + 1,
            select: {
              id: true,
              type: true,
              description: true,
              status: true,
              cost: true,
              mileage: true,
              startedAt: true,
              completedAt: true,
              serviceName: true,
              driverId: true,
            },
          })
        : Promise.resolve([]),
    ])
    const visibleRoutes = routes.slice(0, LIMIT)
    const routeIds = visibleRoutes.map((route) => route.id)
    const [orders, expenses, routeDrivers, routeVehicles] = await Promise.all([
      prisma.order.findMany({
        where: scopedWhere(org.organizationId, {
          OR: [
            { routeId: { in: routeIds } },
            kind === "vehicle" ? { assignedVehicleId: id } : { assignedDriverId: id },
          ],
        }),
        orderBy: { createdAt: "desc" },
        take: LIMIT + 1,
        select: {
          id: true,
          routeId: true,
          status: true,
          routeFrom: true,
          routeTo: true,
          cargoType: true,
          price: true,
          agreedPrice: true,
          priceStatus: true,
          clientName: true,
          createdAt: true,
          deliveredAt: true,
          archivedAt: true,
          assignedDriverId: true,
          assignedVehicleId: true,
        },
      }),
      kind === "vehicle"
        ? prisma.routeExpense.findMany({
            where: scopedWhere(org.organizationId, { routeId: { in: routeIds } }),
            orderBy: { spentAt: "desc" },
            take: LIMIT + 1,
            select: {
              id: true,
              routeId: true,
              type: true,
              amount: true,
              liters: true,
              spentAt: true,
              vendor: true,
              note: true,
              source: true,
            },
          })
        : Promise.resolve([]),
      prisma.driver.findMany({
        where: scopedWhere(org.organizationId, {
          id: { in: visibleRoutes.flatMap((r) => (r.driverId ? [r.driverId] : [])) },
        }),
        select: { id: true, name: true },
      }),
      prisma.vehicle.findMany({
        where: scopedWhere(org.organizationId, {
          id: { in: visibleRoutes.flatMap((r) => (r.vehicleId ? [r.vehicleId] : [])) },
        }),
        select: { id: true, plate: true },
      }),
    ])
    return NextResponse.json({
      success: true,
      person,
      currentDrivers,
      currentVehicle,
      routes: visibleRoutes,
      orders: orders.slice(0, LIMIT),
      expenses: expenses.slice(0, LIMIT),
      maintenance: maintenance.slice(0, LIMIT),
      routeDrivers,
      routeVehicles,
      truncated: {
        routes: routes.length > LIMIT,
        orders: orders.length > LIMIT,
        expenses: expenses.length > LIMIT,
        maintenance: maintenance.length > LIMIT,
      },
    })
  } catch (error) {
    console.error("[fleet/card]", error)
    return NextResponse.json({ success: false, error: "Не удалось загрузить карточку" }, { status: 500 })
  }
}
