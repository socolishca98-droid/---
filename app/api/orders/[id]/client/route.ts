// Явный выбор карточки клиента для заказа без привязки.
// Ничего не переносим в карточку автоматически: совпадение имени не доказывает,
// что это тот же контрагент. Обе записи ограничены организацией сессии.
import { NextRequest, NextResponse } from "next/server"
import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization, scopedWhere } from "@/lib/org"
import { prisma } from "@/lib/prisma"

export const dynamic = "force-dynamic"

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireStaffAuth(request)
  if (auth.error) return auth.error
  const org = requireStaffOrganization(auth.user)
  if (!org.ok) return org.response
  const { id } = await params
  let body: { clientId?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ success: false, error: "Некорректный запрос" }, { status: 400 })
  }
  if (typeof body?.clientId !== "string" || !body.clientId.trim() || body.clientId.length > 100) {
    return NextResponse.json({ success: false, error: "Выберите клиента" }, { status: 400 })
  }
  const client = await prisma.client.findFirst({
    where: scopedWhere(org.organizationId, { id: body.clientId.trim() }),
    select: { id: true },
  })
  if (!client) return NextResponse.json({ success: false, error: "Клиент не найден" }, { status: 404 })
  const order = await prisma.order.findFirst({
    where: scopedWhere(org.organizationId, { id }),
    select: { id: true, clientId: true },
  })
  if (!order) return NextResponse.json({ success: false, error: "Заказ не найден" }, { status: 404 })
  if (order.clientId && order.clientId !== client.id)
    return NextResponse.json({ success: false, error: "К заказу уже привязан другой клиент" }, { status: 409 })
  if (!order.clientId) {
    const result = await prisma.order.updateMany({
      where: scopedWhere(org.organizationId, { id, clientId: null }),
      data: { clientId: client.id },
    })
    if (result.count !== 1)
      return NextResponse.json({ success: false, error: "Заказ изменился. Обновите страницу." }, { status: 409 })
  }
  return NextResponse.json({ success: true })
}
