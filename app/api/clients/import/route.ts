import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireStaffAuth } from "@/lib/api-auth"

export async function POST(request: NextRequest) {
  const auth = await requireStaffAuth(request)
  if ("error" in auth) return auth.error
  const orgId =
    (auth as { organizationId?: string; session?: { organizationId?: string } }).organizationId ??
    (auth as { session?: { organizationId?: string } }).session?.organizationId
  if (!orgId) {
    return NextResponse.json({ error: "Организация не определена" }, { status: 403 })
  }

  let body: { clients?: { name: string; inn?: string; phone?: string; email?: string; notes?: string }[] }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 })
  }

  const list = Array.isArray(body?.clients) ? body.clients : []
  if (!list.length) {
    return NextResponse.json({ error: "Список клиентов пуст" }, { status: 400 })
  }

  let created = 0
  let skipped = 0

  for (const item of list.slice(0, 500)) {
    const name = typeof item?.name === "string" ? item.name.trim() : ""
    if (!name) {
      skipped++
      continue
    }
    const existing = await prisma.client.findFirst({
      where: {
        organizationId: orgId,
        name,
      } as never,
      select: { id: true } as never,
    })
    if (existing) {
      skipped++
      continue
    }
    await prisma.client.create({
      data: {
        organization: { connect: { id: orgId } } as never,
        name,
        inn: item.inn?.trim() || null,
        phone: item.phone?.trim() || null,
        notes: [item.email?.trim(), item.notes?.trim()].filter(Boolean).join(" · ") || null,
      } as never,
    })
    created++
  }

  return NextResponse.json({ success: true, created, skipped })
}
