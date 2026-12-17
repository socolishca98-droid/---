// app/api/routes/estimate/route.ts
//
// POST /api/routes/estimate — серверный расчёт ручного маршрута.
//
// Ручной режим не считает в браузере: выбранный логистам порядок передаётся
// сюда, ответ строится тем же расчётным ядром, что и помощник. В тело можно
// положить только свои заказы и свою машину; организация берётся из сессии.

import { NextRequest, NextResponse } from "next/server"

import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization } from "@/lib/org"
import { captureRouteError } from "@/lib/sentry"
import { estimateManualRoute } from "@/lib/routing/manual"

export const dynamic = "force-dynamic"
export const maxDuration = 60

export async function POST(request: NextRequest) {
  const auth = await requireStaffAuth(request)
  if (auth.error) return auth.error
  const org = requireStaffOrganization(auth.user)
  if (!org.ok) return org.response

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) {
    return NextResponse.json({ success: false, error: "Некорректное тело запроса" }, { status: 400 })
  }

  const unknown = Object.keys(body).filter(
    (key) =>
      key !== "orderIds" &&
      key !== "vehicleId" &&
      key !== "driverId" &&
      key !== "returnToBase" &&
      key !== "operations" &&
      key !== "userPoints" &&
      key !== "maxHours" &&
      key !== "start" &&
      key !== "destination" &&
      key !== "returnBy"
  )
  if (unknown.length > 0) {
    return NextResponse.json(
      { success: false, error: `Неизвестные поля расчёта: ${unknown.join(", ")}` },
      { status: 400 }
    )
  }

  const orderIds = Array.isArray(body.orderIds) ? body.orderIds : null
  const vehicleId = typeof body.vehicleId === "string" && body.vehicleId.trim() ? body.vehicleId.trim() : null

  if (body.returnToBase !== undefined && typeof body.returnToBase !== "boolean") {
    return NextResponse.json({ success: false, error: "Некорректный параметр возврата" }, { status: 400 })
  }
  if (body.driverId !== undefined && body.driverId !== null && typeof body.driverId !== "string") {
    return NextResponse.json({ success: false, error: "Некорректный водитель" }, { status: 400 })
  }
  const driverId = typeof body.driverId === "string" && body.driverId.trim() ? body.driverId.trim() : null

  try {
    const result = await estimateManualRoute({
      organizationId: org.organizationId,
      orderIds: orderIds ?? [],
      vehicleId,
      driverId,
      returnToBase: body.returnToBase === true,
      operations: body.operations,
      userPoints: body.userPoints,
      maxHours: body.maxHours as number | undefined,
      returnBy: body.returnBy as string | undefined,
      start: body.start as { label: string; point: { lat: number; lng: number } } | undefined,
      destination: body.destination as { label: string; point: { lat: number; lng: number } } | undefined,
    })

    if (result.ok) {
      // Снимок входа нужен только транзакции создания рейса, не API оценки.
      const { sourceOrders: _orders, sourceVehicle: _vehicle, sourceCaches: _caches, ...publicResult } = result
      return NextResponse.json({ success: true, ...publicResult })
    }

    if (result.code === "orders_not_found") {
      return NextResponse.json({ success: false, ...result }, { status: 404 })
    }
    if (result.code === "orders_not_routeable") {
      return NextResponse.json({ success: false, ...result }, { status: 409 })
    }
    if (result.code === "vehicle_not_found" || result.code === "driver_not_found") {
      return NextResponse.json({ success: false, ...result }, { status: 404 })
    }
    if (
      result.code === "vehicle_required" ||
      result.code === "invalid_order_ids" ||
      result.code === "invalid_operations" ||
      result.code === "invalid_user_points" ||
      result.code === "invalid_max_hours" ||
      result.code === "invalid_deadline" ||
      result.code === "invalid_start"
    ) {
      return NextResponse.json({ success: false, ...result }, { status: 400 })
    }
    return NextResponse.json({ success: false, ...result }, { status: 200 })
  } catch (error) {
    captureRouteError("routes/estimate", error)
    return NextResponse.json({ success: false, error: "Не удалось рассчитать маршрут" }, { status: 500 })
  }
}
