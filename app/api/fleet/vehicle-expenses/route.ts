import { NextRequest, NextResponse } from "next/server"
import { requireStaff } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { prisma } from "@/lib/prisma"
import { parseExpenseRequest, saveVehicleExpense } from "@/lib/fleet/save-vehicle-expense"
import { readExpenseBody, prepareReceipt, EXPENSE_FIELDS, expenseForResponse } from "@/lib/fleet/expense-receipt"

export const dynamic = "force-dynamic"

async function vehicleFor(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return { response: auth.response }
  const org = requireOrganization(auth.value)
  if (!org.ok) return { response: org.response }
  const id = request.nextUrl.searchParams.get("vehicleId")?.trim()
  if (!id) return { response: NextResponse.json({ success: false, error: "Выберите машину" }, { status: 400 }) }
  const vehicle = await prisma.vehicle.findFirst({
    where: scopedWhere(org.organizationId, { id }),
    select: { id: true, archivedAt: true },
  })
  if (!vehicle) return { response: NextResponse.json({ success: false, error: "Машина не найдена" }, { status: 404 }) }
  return { organizationId: org.organizationId, userId: auth.value.user.id, vehicle }
}
export async function GET(request: NextRequest) {
  try {
    const ctx = await vehicleFor(request)
    if (ctx.response) return ctx.response
    const rows = await prisma.vehicleExpense.findMany({
      where: scopedWhere(ctx.organizationId, { vehicleId: ctx.vehicle.id }),
      orderBy: [{ spentAt: "desc" }, { createdAt: "desc" }],
      take: 101,
      select: EXPENSE_FIELDS,
    })
    return NextResponse.json({
      success: true,
      expenses: rows.slice(0, 100).map(expenseForResponse),
      truncated: rows.length > 100,
    })
  } catch (error) {
    console.error("[vehicle-expenses] GET", error)
    return NextResponse.json({ success: false, error: "Не удалось загрузить расходы" }, { status: 500 })
  }
}
export async function POST(request: NextRequest) {
  try {
    const ctx = await vehicleFor(request)
    if (ctx.response) return ctx.response
    if (ctx.vehicle.archivedAt) return NextResponse.json({ success: false, error: "Машина в архиве" }, { status: 409 })
    const read = await readExpenseBody(request)
    if (read.response) return read.response
    const parsed = parseExpenseRequest(read.body)
    if (parsed.error) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
    let receipt
    try {
      receipt = await prepareReceipt(parsed.receipt)
    } catch (error) {
      return NextResponse.json(
        { success: false, error: error instanceof Error ? error.message : "Некорректное фото" },
        { status: 400 }
      )
    }
    const saved = await saveVehicleExpense({
      organizationId: ctx.organizationId,
      vehicleId: ctx.vehicle.id,
      userId: ctx.userId,
      clientId: parsed.clientId,
      values: parsed.data,
      receipt,
    })
    if (saved.vehicleChanged)
      return NextResponse.json(
        { success: false, error: "Машина изменилась или была архивирована. Обновите журнал и проверьте расход." },
        { status: 409 }
      )
    if (saved.conflict)
      return NextResponse.json(
        { success: false, error: "Эта запись уже сохранена с другими данными. Обновите журнал." },
        { status: 409 }
      )
    return NextResponse.json({ success: true, expense: expenseForResponse(saved.expense) }, { status: 201 })
  } catch (error) {
    console.error("[vehicle-expenses] POST", error)
    return NextResponse.json({ success: false, error: "Не удалось сохранить расход" }, { status: 500 })
  }
}

/** Аннулирование сохраняет след и убирает запись из отчётов; водитель менять её не может. */
export async function PATCH(request: NextRequest) {
  try {
    const ctx = await vehicleFor(request)
    if (ctx.response) return ctx.response
    const body = await request.json().catch(() => null)
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).some((key) => !["id", "reason"].includes(key)) ||
      typeof body.id !== "string" ||
      !body.id ||
      typeof body.reason !== "string" ||
      !body.reason.trim() ||
      body.reason.length > 500
    ) {
      return NextResponse.json(
        { success: false, error: "Укажите запись и причину аннулирования (до 500 символов)" },
        { status: 400 }
      )
    }
    const existing = await prisma.vehicleExpense.findFirst({
      where: scopedWhere(ctx.organizationId, { id: body.id, vehicleId: ctx.vehicle.id }),
      select: { id: true, voidedAt: true },
    })
    if (!existing) return NextResponse.json({ success: false, error: "Расход не найден" }, { status: 404 })
    if (existing.voidedAt) return NextResponse.json({ success: true })
    const updated = await prisma.vehicleExpense.updateMany({
      where: scopedWhere(ctx.organizationId, { id: body.id, vehicleId: ctx.vehicle.id, voidedAt: null }),
      data: { voidedAt: new Date(), voidedById: ctx.userId, voidReason: body.reason.trim() },
    })
    if (updated.count !== 1)
      return NextResponse.json({ success: false, error: "Запись уже изменилась. Обновите журнал." }, { status: 409 })
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[vehicle-expenses] PATCH", error)
    return NextResponse.json({ success: false, error: "Не удалось аннулировать расход" }, { status: 500 })
  }
}
