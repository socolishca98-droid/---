import { NextRequest, NextResponse } from "next/server"
import { requireDriver } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { prisma } from "@/lib/prisma"
import { parseExpenseRequest, saveVehicleExpense } from "@/lib/fleet/save-vehicle-expense"
import { readExpenseBody, prepareReceipt, EXPENSE_FIELDS, expenseForResponse } from "@/lib/fleet/expense-receipt"

export const dynamic = "force-dynamic"
async function currentVehicle(request: NextRequest) {
  const auth = await requireDriver(request)
  if (!auth.ok) return { response: auth.response }
  const org = requireOrganization(auth.value)
  if (!org.ok) return { response: org.response }
  // Сессия может быть закеширована: актуальное закрепление читаем заново.
  const driver = await prisma.driver.findFirst({
    where: scopedWhere(org.organizationId, { id: auth.value.driver.id, archivedAt: null }),
    select: { vehicleId: true },
  })
  const id = driver?.vehicleId
  if (!id) return { response: NextResponse.json({ success: false, error: "Сначала выберите машину" }, { status: 409 }) }
  const vehicle = await prisma.vehicle.findFirst({
    where: scopedWhere(org.organizationId, { id, archivedAt: null }),
    select: { id: true, plate: true },
  })
  if (!vehicle)
    return { response: NextResponse.json({ success: false, error: "Закреплённая машина недоступна" }, { status: 404 }) }
  return { organizationId: org.organizationId, userId: auth.value.userId, driverId: auth.value.driver.id, vehicle }
}
export async function GET(request: NextRequest) {
  try {
    const ctx = await currentVehicle(request)
    if (ctx.response) return ctx.response
    // Водитель видит только свои записи, а не финансовый журнал других сотрудников.
    const rows = await prisma.vehicleExpense.findMany({
      where: scopedWhere(ctx.organizationId, { vehicleId: ctx.vehicle.id, createdById: ctx.userId }),
      orderBy: [{ spentAt: "desc" }, { createdAt: "desc" }],
      take: 101,
      select: EXPENSE_FIELDS,
    })
    return NextResponse.json({
      success: true,
      vehicle: ctx.vehicle,
      expenses: rows.slice(0, 100).map(expenseForResponse),
      truncated: rows.length > 100,
    })
  } catch (error) {
    console.error("[m/vehicle-expenses] GET", error)
    return NextResponse.json({ success: false, error: "Не удалось загрузить расходы" }, { status: 500 })
  }
}
export async function POST(request: NextRequest) {
  try {
    const ctx = await currentVehicle(request)
    if (ctx.response) return ctx.response
    const read = await readExpenseBody(request)
    if (read.response) return read.response
    const body = read.body as Record<string, unknown> | null
    if (!body || typeof body !== "object" || Array.isArray(body) || body.expectedVehicleId !== ctx.vehicle.id)
      return NextResponse.json(
        { success: false, error: "Машина изменилась. Обновите страницу и проверьте расход." },
        { status: 409 }
      )
    const { expectedVehicleId: _expectedVehicleId, ...values } = body
    const parsed = parseExpenseRequest(values)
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
      driverId: ctx.driverId,
    })
    if (saved.vehicleChanged)
      return NextResponse.json(
        { success: false, error: "Машина или данные водителя изменились. Обновите страницу и проверьте расход." },
        { status: 409 }
      )
    if (saved.conflict)
      return NextResponse.json(
        { success: false, error: "Эта запись уже сохранена с другими данными. Обновите журнал." },
        { status: 409 }
      )
    return NextResponse.json({ success: true, expense: expenseForResponse(saved.expense) }, { status: 201 })
  } catch (error) {
    console.error("[m/vehicle-expenses] POST", error)
    return NextResponse.json({ success: false, error: "Не удалось сохранить расход" }, { status: 500 })
  }
}
