// app/api/vehicles/[id]/route.ts

import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization, scopedWhere } from "@/lib/org"
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { decideVehicleRemoval } from "@/lib/fleet/archive-policy"
import { logAudit } from "@/lib/audit"
import { getClientIp } from "@/lib/rate-limiter"

const ALLOWED_VEHICLE_STATUSES = ["available", "in_use", "maintenance"] as const
type VehicleStatus = typeof ALLOWED_VEHICLE_STATUSES[number]

type RouteParams = {
  params: Promise<{ id: string }>
}

// GET /api/vehicles/[id]
export async function GET(_request: NextRequest,
  { params }: RouteParams) {
  const __auth = await requireStaffAuth(_request);
  if (__auth.error) return __auth.error;
  const __org = requireStaffOrganization(__auth.user);
  if (!__org.ok) return __org.response;


  try {
    const { id } = await params

    if (!id) {
      return NextResponse.json(
        { success: false, error: "Vehicle ID is required" },
        { status: 400 }
      )
    }

    const vehicle = await prisma.vehicle.findFirst({
      where: scopedWhere(__org.organizationId, { id }),
    })

    if (!vehicle) {
      return NextResponse.json(
        { success: false, error: "Vehicle not found" },
        { status: 404 }
      )
    }

    return NextResponse.json({ success: true, vehicle })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Vehicle GET error"
    console.error("[Vehicle] GET Error:", message)
    return NextResponse.json(
      { success: false, error: "Внутренняя ошибка сервера" },
      { status: 500 }
    )
  }
}

// PATCH /api/vehicles/[id]
export async function PATCH(request: NextRequest,
  { params }: RouteParams) {
  const __auth = await requireStaffAuth(request);
  if (__auth.error) return __auth.error;
  const __org = requireStaffOrganization(__auth.user);
  if (!__org.ok) return __org.response;


  try {
    const { id } = await params

    if (!id) {
      return NextResponse.json(
        { success: false, error: "Vehicle ID is required" },
        { status: 400 }
      )
    }

    // Менять можно только машину своей организации: чужой id — 404,
    // чтобы не подтверждать существование записи в другой компании.
    const existing = await prisma.vehicle.findFirst({
      where: scopedWhere(__org.organizationId, { id }),
      select: { id: true },
    })

    if (!existing) {
      return NextResponse.json(
        { success: false, error: "Vehicle not found" },
        { status: 404 }
      )
    }

    const body = await request.json().catch(() => ({}))
    const {
      plate,
      type,
      brand,
      model,
      year,
      capacity,
      volume,
      length,
      width,
      height,
      status,
      features,
    } = body as {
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
    for (const key of [
      "fuelTankL",
      "fuelConsumptionPer100",
      "fuelLevelL",
      "operatingCostPerKm",
    ] as const) {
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
      data.features =
        Array.isArray(features) || typeof features === "string"
          ? JSON.stringify(features)
          : "[]"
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
    return NextResponse.json(
      { success: false, error: "Внутренняя ошибка сервера" },
      { status: 500 }
    )
  }
}

// DELETE /api/vehicles/[id]
export async function DELETE(_request: NextRequest,
  { params }: RouteParams) {
  const __auth = await requireStaffAuth(_request);
  if (__auth.error) return __auth.error;
  const __org = requireStaffOrganization(__auth.user);
  if (!__org.ok) return __org.response;


  try {
    const { id } = await params

    if (!id) {
      return NextResponse.json(
        { success: false, error: "Vehicle ID is required" },
        { status: 400 }
      )
    }

    // Удаляем только машину своей организации: чужой id — 404
    const existing = await prisma.vehicle.findFirst({
      where: scopedWhere(__org.organizationId, { id }),
      select: {
        id: true,
        plate: true,
        _count: {
          select: {
            maintenanceLogs: true,
            routes: true,
            orders: true,
            events: true,
            stages: true,
          },
        },
      },
    })

    if (!existing) {
      return NextResponse.json(
        { success: false, error: "Vehicle not found" },
        { status: 404 }
      )
    }

    // Этап «сохранность данных»: с историей (ТО, рейсы, заказы, этапы) — архив,
    // без истории — физическое удаление, как раньше.
    const removal = decideVehicleRemoval({
      maintenanceLogs: existing._count?.maintenanceLogs ?? 0,
      routes: existing._count?.routes ?? 0,
      orders: existing._count?.orders ?? 0,
      routeEvents: existing._count?.events ?? 0,
      stages: existing._count?.stages ?? 0,
    })
    const vehicleMeta = {
      plate: existing.plate,
      maintenanceLogs: existing._count?.maintenanceLogs ?? 0,
      routes: existing._count?.routes ?? 0,
      orders: existing._count?.orders ?? 0,
      events: existing._count?.events ?? 0,
      stages: existing._count?.stages ?? 0,
    }

    if (removal.action === "archive") {
      // Архив: машина скрыта из автопарка и назначения, история остаётся.
      await prisma.driver.updateMany({
        where: scopedWhere(__org.organizationId, { vehicleId: id }),
        data: { vehicleId: null },
      })
      await prisma.vehicle.updateMany({
        where: scopedWhere(__org.organizationId, { id }),
        data: { archivedAt: new Date(), status: "maintenance" },
      })
      await logAudit({
        organizationId: __org.organizationId,
        actorId: __org.userId,
        actorEmail: __auth.user?.email ?? null,
        action: "vehicle_archived",
        targetId: id,
        targetType: "vehicle",
        metadata: { ...vehicleMeta, reason: "есть связанная история" },
        ip: getClientIp(_request),
      })
      return NextResponse.json({
        success: true,
        archived: true,
        message:
          "ТС архивирована: она скрыта из автопарка и выбора, история рейсов и обслуживания сохранена.",
      })
    }

    // Отвязываем водителя
    await prisma.driver.updateMany({
      where: scopedWhere(__org.organizationId, { vehicleId: id }),
      data: { vehicleId: null },
    })

    await prisma.vehicle.deleteMany({
      where: scopedWhere(__org.organizationId, { id }),
    })

    await logAudit({
      organizationId: __org.organizationId,
      actorId: __org.userId,
      actorEmail: __auth.user?.email ?? null,
      action: "vehicle_deleted",
      targetId: id,
      targetType: "vehicle",
      metadata: vehicleMeta,
      ip: getClientIp(_request),
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Vehicle DELETE error"
    console.error("[Vehicle] DELETE Error:", message)
    return NextResponse.json(
      { success: false, error: "Внутренняя ошибка сервера" },
      { status: 500 }
    )
  }
}