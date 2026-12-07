import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireStaff } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { DISPATCH_KIND, DISPATCH_CANCEL_KIND, parseDispatchPayload } from "@/lib/documents/dispatch"

export const dynamic = "force-dynamic"
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string; entryId: string }> }) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response
  const { id, entryId } = await params
  try {
    const order = await prisma.order.findFirst({ where: scopedWhere(org.organizationId, { id }), select: { id: true } })
    if (!order) return NextResponse.json({ success: false, error: "Заказ не найден" }, { status: 404 })
    const entry = await prisma.orderNegotiation.findFirst({
      where: scopedWhere(org.organizationId, { id: entryId, orderId: id, kind: DISPATCH_KIND }),
    })
    if (!entry) return NextResponse.json({ success: false, error: "Отметка не найдена" }, { status: 404 })
    if (parseDispatchPayload(entry.text)?.source !== "manual")
      return NextResponse.json({ success: false, error: "Можно отменить только ручную отметку" }, { status: 400 })
    await prisma.orderNegotiation.create({
      data: {
        organizationId: org.organizationId,
        orderId: id,
        kind: DISPATCH_CANCEL_KIND,
        text: JSON.stringify({ version: 1, target: entryId }),
        authorId: org.userId,
        authorName: auth.value.user.name ?? auth.value.user.email ?? null,
      },
    })
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[document-dispatch cancel]", error)
    return NextResponse.json({ success: false, error: "Не удалось отменить отметку" }, { status: 500 })
  }
}
