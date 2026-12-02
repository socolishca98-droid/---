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

  const unknown = Object.keys(body).filter((key) => key !== "orderIds" && key !== "vehicleId")
  if (unknown.length > 0) {
    return NextResponse.json(
      { success: false, error: `Неизвестные поля расчёта: ${unknown.join(", ")}` },
      { status: 400 },
    )
  }

  const orderIds = Array.isArray(body.orderIds) ? body.orderIds : null
  const vehicleId = typeof body.vehicleId === "string" && body.vehicleId.trim() ? body.vehicleId.trim() : null

  try {
    const result = await estimateManualRoute({
      organizationId: org.organizationId,
      orderIds: orderIds ?? [],
      vehicleId,
    })

    if (result.ok) {
      return NextResponse.json({ success: true, ...result })
    }

    if (result.code === "orders_not_found") {
      return NextResponse.json({ success: false, ...result }, { status: 404 })
    }
    if (result.code === "orders_not_routeable") {
      return NextResponse.json({ success: false, ...result }, { status: 409 })
    }
    if (result.code === "vehicle_not_found") {
      return NextResponse.json({ success: false, ...result }, { status: 404 })
    }
    if (result.code === "vehicle_required" || result.code === "invalid_order_ids") {
      return NextResponse.json({ success: false, ...result }, { status: 400 })
    }
    return NextResponse.json({ success: false, ...result }, { status: 200 })
  } catch (error) {
    captureRouteError("routes/estimate", error)
    return NextResponse.json(
      { success: false, error: "Не удалось рассчитать маршрут" },
      { status: 500 },
    )
  }
}
