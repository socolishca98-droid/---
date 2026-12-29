import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { hideHistoricalContactText } from "@/lib/ati/contact-policy"
import { linkedOrderCaches } from "@/lib/ati/linked-order-caches"
import { requireStaff } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import {
  describeDispatch,
  dispatchHistory,
  DISPATCH_KIND,
  DISPATCH_CANCEL_KIND,
  parseDispatchPayload,
} from "@/lib/documents/dispatch"

export const dynamic = "force-dynamic"
type Params = { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, { params }: Params) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response
  const { id } = await params
  try {
    const order = await prisma.order.findFirst({
      where: scopedWhere(org.organizationId, { id }),
      select: { id: true, organizationId: true, atiCacheId: true },
    })
    if (!order) return NextResponse.json({ success: false, error: "Заказ не найден" }, { status: 404 })
    const rows = await prisma.orderNegotiation.findMany({
      where: scopedWhere(org.organizationId, { orderId: id, kind: { in: [DISPATCH_KIND, DISPATCH_CANCEL_KIND] } }),
      orderBy: { createdAt: "desc" },
    })
    const caches = await linkedOrderCaches(org.organizationId, [order])
    const entries = dispatchHistory(rows).map((entry) => ({
      ...entry,
      recipient: hideHistoricalContactText(entry.recipient, org.organizationId, [order], caches) ?? "",
    }))
    return NextResponse.json({ success: true, entries })
  } catch (error) {
    console.error("[document-dispatch GET]", error)
    return NextResponse.json({ success: false, error: "Не удалось загрузить историю отправки" }, { status: 500 })
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response
  const { id } = await params
  let body: unknown
  try {
    const raw = await request.text()
    if (raw.length > 2048)
      return NextResponse.json({ success: false, error: "Слишком большой запрос" }, { status: 400 })
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ success: false, error: "Некорректный запрос" }, { status: 400 })
  }
  if (!body || typeof body !== "object")
    return NextResponse.json({ success: false, error: "Некорректный запрос" }, { status: 400 })
  const input = body as Record<string, unknown>
  const recipient = typeof input.recipient === "string" ? input.recipient.trim() : ""
  const payload = parseDispatchPayload(
    JSON.stringify({ version: 1, document: input.document, source: "manual", channel: input.channel, recipient })
  )
  if (!payload || recipient.length > 200 || /[\r\n]/.test(recipient))
    return NextResponse.json(
      { success: false, error: "Укажите документ, способ и получателя (до 200 символов)" },
      { status: 400 }
    )
  try {
    const order = await prisma.order.findFirst({
      where: scopedWhere(org.organizationId, { id }),
      select: { id: true, organizationId: true, atiCacheId: true },
    })
    if (!order) return NextResponse.json({ success: false, error: "Заказ не найден" }, { status: 404 })
    const entry = await prisma.orderNegotiation.create({
      data: {
        organizationId: org.organizationId,
        orderId: id,
        kind: DISPATCH_KIND,
        text: JSON.stringify(payload),
        authorId: org.userId,
        authorName: auth.value.user.name ?? auth.value.user.email ?? null,
      },
    })
    const caches = await linkedOrderCaches(org.organizationId, [order])
    const described = describeDispatch(entry)
    return NextResponse.json({
      success: true,
      entry: described && {
        ...described,
        recipient: hideHistoricalContactText(described.recipient, org.organizationId, [order], caches) ?? "",
      },
    })
  } catch (error) {
    console.error("[document-dispatch POST]", error)
    return NextResponse.json({ success: false, error: "Не удалось сохранить отметку" }, { status: 500 })
  }
}
