// app/api/vehicles/[id]/route.ts

import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization, scopedWhere } from "@/lib/org"
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { decideVehicleRemoval } from "@/lib/fleet/archive-policy"
import { lockVehicle } from "@/lib/fleet/lock-vehicle"
import { logAudit } from "@/lib/audit"
import { getClientIp } from "@/lib/rate-limiter"

const ALLOWED_VEHICLE_STATUSES = ["available", "in_use", "maintenance"] as const
type VehicleStatus = (typeof ALLOWED_VEHICLE_STATUSES)[number]

type RouteParams = {
  params: Promise<{ id: string }>
}

// GET /api/vehicles/[id]
export async function GET(_request: NextRequest, { params }: RouteParams) {
  const __auth = await requireStaffAuth(_request)
  if (__auth.error) return __auth.error
  const __org = requireStaffOrganization(__auth.user)
  if (!__org.ok) return __org.response

  try {
    const { id } = await params

    if (!id) {
      return NextResponse.json({ success: false, error: "Vehicle ID is required" }, { status: 400 })
    }

    const vehicle = await prisma.vehicle.findFirst({
      where: scopedWhere(__org.organizationId, { id }),
    })

    if (!vehicle) {
      return NextResponse.json({ success: false, error: "Vehicle not found" }, { status: 404 })
    }

    return NextResponse.json({ success: true, vehicle })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Vehicle GET error"
    console.error("[Vehicle] GET Error:", message)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}

// PATCH /api/vehicles/[id]
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const __auth = await requireStaffAuth(request)
  if (__auth.error) return __auth.error
  const __org = requireStaffOrganization(__auth.user)
  if (!__org.ok) return __org.response

  try {
    const { id } = await params

    if (!id) {
      return NextResponse.json({ success: false, error: "Vehicle ID is required" }, { status: 400 })
    }

    // Менять можно только машину своей организации: чужой id — 404,
    // чтобы не подтверждать существование записи в другой компании.
    const existing = await prisma.vehicle.findFirst({
      where: scopedWhere(__org.organizationId, { id }),
      select: { id: true },
    })

    if (!existing) {
      return NextResponse.json({ success: false, error: "Vehicle not found" }, { status: 404 })
    }

    const body = await request.json().catch(() => ({}))
    const { plate, type, brand, model, year, capacity, volume, length, width, height, status, features } = body as {
      plate?: string
      type?: string
      brand?: string
      model?: string
      year?: string | number
      capacity?: string | number
      volume?: string | number
      length?: string | number
      width?: string | number
      height?: string | number
      status?: string
      features?: string[] | string
    }

    const data: Record<string, unknown> = {}

    if (plate !== undefined) data.plate = plate
    if (type !== undefined) data.type = type
    if (brand !== undefined) data.brand = brand
    if (model !== undefined) data.model = model

    if (year !== undefined) {
      const y = typeof year === "string" ? parseInt(year, 10) : year
      data.year = Number.isNaN(y) ? null : y
    }
    if (capacity !== undefined) {
      const c = typeof capacity === "string" ? parseInt(capacity, 10) : capacity
      data.capacity = Number.isNaN(c) ? 0 : c
    }
    // Топливные поля: число, пусто — сброс в null
    for (const key of ["fuelTankL", "fuelConsumptionPer100", "fuelLevelL", "operatingCostPerKm"] as const) {
      const raw = (body as Record<string, unknown>)[key]
      if (raw === undefined) continue
      if (raw === null || raw === "") {
        data[key] = null
        continue
      }
      const value = typeof raw === "string" ? parseFloat(raw) : raw
      data[key] = typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null
    }
    if (volume !== undefined) {
      const v = typeof volume === "string" ? parseFloat(volume) : volume
      data.volume = Number.isNaN(v) ? null : v
    }
    if (length !== undefined) {
      const l = typeof length === "string" ? parseFloat(length) : length
      data.length = Number.isNaN(l) ? null : l
    }
    if (width !== undefined) {
      const w = typeof width === "string" ? parseFloat(width) : width
      data.width = Number.isNaN(w) ? null : w
    }
    if (height !== undefined) {
      const h = typeof height === "string" ? parseFloat(height) : height
      data.height = Number.isNaN(h) ? null : h
    }

    if (status !== undefined) {
      if (!ALLOWED_VEHICLE_STATUSES.includes(status as VehicleStatus)) {
        return NextResponse.json(
          { success: false, error: `Invalid vehicle status. Allowed: ${ALLOWED_VEHICLE_STATUSES.join(", ")}` },
          { status: 400 }
        )
      }
      data.status = status
    }

    if (features !== undefined) {
      data.features = Array.isArray(features) || typeof features === "string" ? JSON.stringify(features) : "[]"
    }

    // org-audit: ok — машина найдена выше внутри организации вызывающего
    const vehicle = await prisma.vehicle.update({
      where: { id },
      data,
    })

    return NextResponse.json({ success: true, vehicle })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Vehicle PATCH error"
    console.error("[Vehicle] PATCH Error:", message)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}

// DELETE /api/vehicles/[id]
class VehicleRemovalConflict extends Error {}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const auth = await requireStaffAuth(request)
  if (auth.error) return auth.error
  const org = requireStaffOrganization(auth.user)
  if (!org.ok) return org.response

  try {
    const { id } = await params
    if (!id) return NextResponse.json({ success: false, error: "Vehicle ID is required" }, { status: 400 })
    const exists = await prisma.vehicle.findFirst({
      where: scopedWhere(org.organizationId, { id }),
      select: { id: true },
    })
    if (!exists) return NextResponse.json({ success: false, error: "Vehicle not found" }, { status: 404 })

    const result = await prisma.$transaction(async (tx) => {
      // Один порядок блокировок с водительским расходом: сначала водитель, потом машина.
      // При ошибке вся транзакция откатывается, в том числе отвязка водителей.
      await tx.driver.updateMany({
        where: scopedWhere(org.organizationId, { vehicleId: id }),
        data: { vehicleId: null, vehiclePlate: null, vehicleType: null },
      })
      if (!(await lockVehicle(tx, org.organizationId, id, false))) throw new VehicleRemovalConflict()
      // Считаем историю только после блокировки: расход машины не сможет появиться
      // между этой проверкой и удалением, а запись, начатая раньше, уже будет видна.
      const vehicle = await tx.vehicle.findFirst({
        where: scopedWhere(org.organizationId, { id }),
        select: {
          plate: true,
          _count: {
            select: {
              maintenanceLogs: true,
              vehicleExpenses: true,
              routes: true,
              orders: true,
              events: true,
              stages: true,
            },
          },
        },
      })
      if (!vehicle) throw new VehicleRemovalConflict()
      const counts = {
        maintenanceLogs: vehicle._count.maintenanceLogs,
        vehicleExpenses: vehicle._count.vehicleExpenses,
        routes: vehicle._count.routes,
        orders: vehicle._count.orders,
        routeEvents: vehicle._count.events,
        stages: vehicle._count.stages,
      }
      const metadata = { plate: vehicle.plate, ...counts, events: counts.routeEvents }
      if (decideVehicleRemoval(counts).action === "archive") {
        const changed = await tx.vehicle.updateMany({
          where: scopedWhere(org.organizationId, { id }),
          data: { archivedAt: new Date(), status: "maintenance" },
        })
        if (changed.count !== 1) throw new VehicleRemovalConflict()
        return { archived: true, metadata }
      }
      const deleted = await tx.vehicle.deleteMany({ where: scopedWhere(org.organizationId, { id }) })
      if (deleted.count !== 1) throw new VehicleRemovalConflict()
      return { archived: false, metadata }
    })
    await logAudit({
      organizationId: org.organizationId,
      actorId: org.userId,
      actorEmail: auth.user?.email ?? null,
      action: result.archived ? "vehicle_archived" : "vehicle_deleted",
      targetId: id,
      targetType: "vehicle",
      metadata: result.archived ? { ...result.metadata, reason: "есть связанная история" } : result.metadata,
      ip: getClientIp(request),
    })
    return result.archived
      ? NextResponse.json({
          success: true,
          archived: true,
          message: "ТС архивирована: она скрыта из автопарка и выбора, история рейсов и обслуживания сохранена.",
        })
      : NextResponse.json({ success: true })
  } catch (error) {
    if (error instanceof VehicleRemovalConflict)
      return NextResponse.json(
        { success: false, error: "Машина изменилась. Обновите страницу и повторите действие." },
        { status: 409 }
      )
    const message = error instanceof Error ? error.message : "Vehicle DELETE error"
    console.error("[Vehicle] DELETE Error:", message)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}
