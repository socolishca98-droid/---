// app/api/drivers/[id]/route.ts

import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import {
  forbidden,
  isSelfOrStaff,
  requireAnySession,
  requireStaff,
  revokeAllSessions,
} from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { friendlyDbError, friendlyDbErrorStatus } from "@/lib/db/errors"
import { normalizePhone } from "@/lib/auth/constants"
import { linkDriverToVehicle } from "@/lib/fleet/assignment"
import { parseDateValue } from "@/lib/dates"
import { decideDriverRemoval } from "@/lib/fleet/archive-policy"
import { logAudit } from "@/lib/audit"
import { getClientIp } from "@/lib/rate-limiter"
// ✅ Добавлен 'offline' в список разрешённых статусов
const ALLOWED_DRIVER_STATUSES = ["available", "busy", "maintenance", "offline"] as const
type DriverStatus = typeof ALLOWED_DRIVER_STATUSES[number]

type RouteParams = {
  params: Promise<{ id: string }>
}

// GET /api/drivers/[id]
export async function GET(
  request: NextRequest,
  { params }: RouteParams
) {
  const auth = await requireAnySession(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  try {
    const { id } = await params

    if (!id) {
      return NextResponse.json(
        { success: false, error: "Driver ID is required" },
        { status: 400 }
      )
    }

    // Водитель читает только свою карточку
    if (!isSelfOrStaff(auth.value, id)) {
      return forbidden("Недостаточно прав для просмотра этой карточки водителя")
    }

    const driver = await prisma.driver.findFirst({
      where: scopedWhere(org.organizationId, { id }),
    })

    if (!driver) {
      return NextResponse.json(
        { success: false, error: "Driver not found" },
        { status: 404 }
      )
    }

    return NextResponse.json({ success: true, driver })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Driver GET error"
    console.error("[Driver] GET Error:", message)
    return NextResponse.json(
      { success: false, error: "Внутренняя ошибка сервера" },
      { status: 500 }
    )
  }
}

// PATCH /api/drivers/[id]
export async function PATCH(
  request: NextRequest,
  { params }: RouteParams
) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  try {
    const { id } = await params

    if (!id) {
      return NextResponse.json(
        { success: false, error: "Driver ID is required" },
        { status: 400 }
      )
    }

    const body = await request.json().catch(() => ({}))
    const {
      name,
      phone,
      status,
      vehicleId,
      licenseNumber,
      licenseExpiry,
      medicalExpiry,
      currentLocation,
      latitude,
      longitude,
    } = body as {
      name?: string
      phone?: string
      status?: string
      vehicleId?: string | null
      licenseNumber?: string | null
      licenseExpiry?: string | null
      medicalExpiry?: string | null
      currentLocation?: string | null
      latitude?: number
      longitude?: number
    }

    const data: Record<string, unknown> = {}

    if (name !== undefined) data.name = name
    // Канонический номер — как при создании: иначе правка телефона возвращает
    // карточку в состояние «тот же человек, но другой строкой» и ломает вход.
    if (phone !== undefined) {
      const normalized = normalizePhone(String(phone))
      data.phone = normalized.length >= 10 ? normalized : String(phone).trim()
    }

    // ✅ Проверка статуса с поддержкой 'offline'
    if (status !== undefined) {
      if (!ALLOWED_DRIVER_STATUSES.includes(status as DriverStatus)) {
        return NextResponse.json(
          { success: false, error: `Invalid driver status. Allowed: ${ALLOWED_DRIVER_STATUSES.join(", ")}` },
          { status: 400 }
        )
      }
      data.status = status
    }

    if (licenseNumber !== undefined) data.licenseNumber = licenseNumber
    // Календарная дата из <input type="date"> — как местный день (lib/dates.ts)
    if (licenseExpiry !== undefined || medicalExpiry !== undefined) {
      const licenseExpiryDate = parseDateValue(licenseExpiry)
      const medicalExpiryDate = parseDateValue(medicalExpiry)
      if ((licenseExpiry && !licenseExpiryDate) || (medicalExpiry && !medicalExpiryDate)) {
        return NextResponse.json(
          { success: false, error: "Дата указана неверно: ожидается ГГГГ-ММ-ДД" },
          { status: 400 }
        )
      }
      if (licenseExpiry !== undefined) data.licenseExpiry = licenseExpiryDate
      if (medicalExpiry !== undefined) data.medicalExpiry = medicalExpiryDate
    }
    if (currentLocation !== undefined) data.currentLocation = currentLocation
    if (latitude !== undefined) data.latitude = latitude
    if (longitude !== undefined) data.longitude = longitude

    // Закрепление машины пишется только через единый путь (задача 2):
    // Driver.vehicleId — источник правды, vehicleType/vehiclePlate — кэш,
    // который заполняется из данных машины, а не из тела запроса.
    // Править можно только водителя своей организации
    const existingDriver = await prisma.driver.findFirst({
      where: scopedWhere(org.organizationId, { id }),
      select: { id: true },
    })
    if (!existingDriver) {
      return NextResponse.json(
        { success: false, error: "Driver not found" },
        { status: 404 }
      )
    }

    let driver
    if (vehicleId !== undefined) {
      await prisma.$transaction(async (tx) => {
        await tx.driver.updateMany({
          where: scopedWhere(org.organizationId, { id }),
          data,
        })
        await linkDriverToVehicle(tx, id, vehicleId, org.organizationId)
      })
      driver = await prisma.driver.findFirstOrThrow({
        where: scopedWhere(org.organizationId, { id }),
      })
    } else {
      driver = await prisma.driver.updateMany({
        where: scopedWhere(org.organizationId, { id }),
        data,
      }).then(() =>
        prisma.driver.findFirstOrThrow({
          where: scopedWhere(org.organizationId, { id }),
        })
      )
    }

    return NextResponse.json({ success: true, driver })
  } catch (error) {
    // повтор телефона (Driver.phone @unique) → 409 с понятным текстом
    const friendly = friendlyDbError(error)
    console.error("[Driver] PATCH Error:", friendly ?? error)
    return NextResponse.json(
      { success: false, error: friendly ?? "Внутренняя ошибка сервера" },
      { status: friendly ? friendlyDbErrorStatus(error) : 500 }
    )
  }
}

// DELETE /api/drivers/[id]
export async function DELETE(
  request: NextRequest,
  { params }: RouteParams
) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  try {
    const { id } = await params

    if (!id) {
      return NextResponse.json(
        { success: false, error: "Driver ID is required" },
        { status: 400 }
      )
    }

    // Удалить можно только водителя своей организации
    const existingDriver = await prisma.driver.findFirst({
      where: scopedWhere(org.organizationId, { id }),
      select: {
        id: true,
        name: true,
        phone: true,
        _count: {
          select: {
            shifts: true,
            sosAlerts: true,
            photos: true,
            events: true,
            stages: true,
            routes: true,
          },
        },
      },
    })
    if (!existingDriver) {
      return NextResponse.json(
        { success: false, error: "Driver not found" },
        { status: 404 }
      )
    }

    // Этап «сохранность данных»: с историей (смены, SOS, фото, события) —
    // архив, без истории — физическое удаление, как раньше.
    const shiftEvents = await prisma.shiftEvent.count({
      // org-audit: ok — водитель проверен scopedWhere этой организации выше
      where: { organizationId: org.organizationId, shift: { driverId: id } },
    })
    const removal = decideDriverRemoval({
      shifts: existingDriver._count?.shifts ?? 0,
      shiftEvents,
      sosAlerts: existingDriver._count?.sosAlerts ?? 0,
      photos: existingDriver._count?.photos ?? 0,
      routeEvents: existingDriver._count?.events ?? 0,
    })
    const driverMeta = {
      driverName: existingDriver.name,
      driverPhone: existingDriver.phone,
      shifts: existingDriver._count?.shifts ?? 0,
      shiftEvents,
      sosAlerts: existingDriver._count?.sosAlerts ?? 0,
      photos: existingDriver._count?.photos ?? 0,
      events: existingDriver._count?.events ?? 0,
    }

    // Доступ водителя закрываем вместе с карточкой: иначе учётка останется
    // активной, а войти по ней будет нельзя (связь с Driver обнулится)
    const linkedUser = await prisma.user.findFirst({
      where: scopedWhere(org.organizationId, { driverId: id }),
      select: { id: true, name: true },
    })
    if (linkedUser) {
      // org-audit: ok — учётка найдена выше внутри организации вызывающего
      await prisma.user.update({
        where: { id: linkedUser.id },
        data: {
          status: "suspended",
          suspendedAt: new Date(),
          suspendReason: `Карточка водителя «${linkedUser.name}» удалена`,
        },
      })
      await revokeAllSessions(linkedUser.id, "Карточка водителя удалена")
    }

    if (removal.action === "archive") {
      // Архив: карточка скрыта из выбора и назначения, история остаётся.
      // Учётку и сессии гасим в любом случае — архивный водитель не работает.
      await prisma.driver.updateMany({
        where: scopedWhere(org.organizationId, { id }),
        data: {
          archivedAt: new Date(),
          status: "offline",
          vehicleId: null,
        },
      })
      await logAudit({
        organizationId: org.organizationId,
        actorId: org.userId,
        actorEmail: auth.value.user?.email ?? null,
        action: "driver_archived",
        targetId: id,
        targetType: "driver",
        metadata: { ...driverMeta, reason: "есть связанная история" },
        ip: getClientIp(request),
      })
      return NextResponse.json({
        success: true,
        archived: true,
        message:
          "Водитель архивирован: карточка скрыта из выбора и назначения, история смен, рейсов и фото сохранена. Доступ в приложение закрыт.",
      })
    }

    // Машина отвязывается автоматически: связь хранится в Driver.vehicleId
    // и удаляется вместе с карточкой водителя (поле Vehicle.driverId удалено
    // из схемы в задаче 2).
    await prisma.driver.deleteMany({
      where: scopedWhere(org.organizationId, { id }),
    })

    await logAudit({
      organizationId: org.organizationId,
      actorId: org.userId,
      actorEmail: auth.value.user?.email ?? null,
      action: "driver_deleted",
      targetId: id,
      targetType: "driver",
      metadata: driverMeta,
      ip: getClientIp(request),
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Driver DELETE error"
    console.error("[Driver] DELETE Error:", message)
    return NextResponse.json(
      { success: false, error: "Внутренняя ошибка сервера" },
      { status: 500 }
    )
  }
}