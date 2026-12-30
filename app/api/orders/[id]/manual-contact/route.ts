import { NextRequest, NextResponse } from "next/server"
import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization, scopedWhere } from "@/lib/org"
import { prisma } from "@/lib/prisma"
import { extractPhones } from "@/lib/clients/normalize"

export const dynamic = "force-dynamic"
type Params = { params: Promise<{ id: string }> }
const headers = { "Cache-Control": "private, no-store" }

// Enabled only after the schema migration and regenerated Prisma Client have
// been deployed. The default-off path does not touch the new table.
async function authorize(request: NextRequest, params: Params["params"]) {
  const auth = await requireStaffAuth(request)
  if (auth.error) return { ok: false as const, response: auth.error }
  const org = requireStaffOrganization(auth.user)
  if (!org.ok) return { ok: false as const, response: org.response }
  if (process.env.ROUTE_MANUAL_ORDER_CONTACTS !== "1")
    return {
      ok: false as const,
      response: NextResponse.json({ success: false, code: "manual_contacts_disabled" }, { status: 409, headers }),
    }
  const { id } = await params
  if (typeof id !== "string" || !id.trim() || id.length > 200)
    return {
      ok: false as const,
      response: NextResponse.json({ success: false, code: "invalid_order" }, { status: 400, headers }),
    }
  const order = await prisma.order.findFirst({ where: scopedWhere(org.organizationId, { id }), select: { id: true } })
  if (!order)
    return {
      ok: false as const,
      response: NextResponse.json({ success: false, code: "order_not_found" }, { status: 404, headers }),
    }
  return { ok: true as const, organizationId: org.organizationId, userId: org.userId, orderId: order.id }
}

export async function GET(request: NextRequest, { params }: Params) {
  const scope = await authorize(request, params)
  if (!scope.ok) return scope.response
  try {
    const contact = await prisma.manualOrderContact.findUnique({
      where: { organizationId_orderId: { organizationId: scope.organizationId, orderId: scope.orderId } },
      select: { phone: true },
    })
    return NextResponse.json(
      { success: true, phone: contact?.phone ?? null, origin: contact ? "MANUAL" : null },
      { headers }
    )
  } catch {
    return NextResponse.json(
      {
        success: false,
        code: "manual_contacts_unavailable",
        message: "Ручные контакты недоступны: требуется обновление базы. Отключите функцию до обновления.",
      },
      { status: 503, headers }
    )
  }
}

export async function PUT(request: NextRequest, { params }: Params) {
  const scope = await authorize(request, params)
  if (!scope.ok) return scope.response
  const body: unknown = await request.json().catch(() => null)
  // No caller-supplied provenance, organization, linked cache or actor.
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some((key) => key !== "phone") ||
    !("phone" in body)
  ) {
    return NextResponse.json({ success: false, code: "invalid_contact" }, { status: 400, headers })
  }
  const raw = (body as { phone: unknown }).phone
  const phones = extractPhones(raw)
  if (typeof raw !== "string" || raw.length > 100 || phones.length !== 1) {
    return NextResponse.json({ success: false, code: "invalid_contact" }, { status: 400, headers })
  }
  const key = { organizationId: scope.organizationId, orderId: scope.orderId }
  try {
    const contact = await prisma.manualOrderContact.upsert({
      where: { organizationId_orderId: key },
      create: { ...key, phone: phones[0], enteredById: scope.userId },
      update: { phone: phones[0], enteredById: scope.userId },
      select: { phone: true },
    })
    return NextResponse.json({ success: true, phone: contact.phone, origin: "MANUAL" }, { headers })
  } catch {
    // Errors can contain query parameters: never log or return them here.
    return NextResponse.json(
      {
        success: false,
        code: "manual_contacts_unavailable",
        message: "Ручные контакты недоступны: требуется обновление базы. Отключите функцию до обновления.",
      },
      { status: 503, headers }
    )
  }
}
