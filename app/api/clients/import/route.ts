import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { staffSessionFromCookies } from "@/lib/auth/session"

export async function POST(request: NextRequest) {
  const session = await staffSessionFromCookies()
  if (!session) {
    return NextResponse.json({ error: "Необходима авторизация" }, { status: 401 })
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
        organizationId: session.organizationId,
        name,
      },
      select: { id: true },
    })
    if (existing) {
      skipped++
      continue
    }
    await prisma.client.create({
      data: {
        organizationId: session.organizationId,
        name,
        inn: item.inn?.trim() || null,
        phone: item.phone?.trim() || null,
        email: item.email?.trim() || null,
        notes: item.notes?.trim() || null,
      },
    })
    created++
  }

  return NextResponse.json({ success: true, created, skipped })
}
