import { NextRequest, NextResponse } from "next/server"
import { requireAnySession } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { prisma } from "@/lib/prisma"

export const dynamic = "force-dynamic"
/** Сотрудник видит свою организацию, водитель — только загруженные им чеки. */
export async function GET(request: NextRequest) {
  const auth = await requireAnySession(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response
  const id = request.nextUrl.searchParams.get("id")?.trim()
  if (!id || id.length > 200) return NextResponse.json({ success: false, error: "Чек не найден" }, { status: 404 })
  try {
    const expense = await prisma.vehicleExpense.findFirst({
      where: scopedWhere(org.organizationId, {
        id,
        ...(auth.value.kind === "driver" ? { createdById: auth.value.userId } : {}),
      }),
      select: { receiptBytes: true, receiptMime: true },
    })
    if (!expense?.receiptBytes || expense.receiptMime !== "image/jpeg")
      return NextResponse.json({ success: false, error: "Чек не найден" }, { status: 404 })
    return new NextResponse(new Uint8Array(expense.receiptBytes), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, no-store",
        "Content-Disposition": 'inline; filename="receipt.jpg"',
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (error) {
    console.error("[vehicle-receipt] read error", error)
    return NextResponse.json({ success: false, error: "Не удалось открыть чек" }, { status: 500 })
  }
}
