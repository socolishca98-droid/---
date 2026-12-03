// app/api/mail/settings/route.ts
//
// Почта организации (SMTP). У каждой организации СВОЙ ящик: сервер, логин
// и пароль приложения. Пароль в ответах не возвращается никогда.
//
//   GET    — состояние подключения (для всех сотрудников штаба)
//   PUT    — подключить/изменить (сотрудники штаба; пароль шифруется)
//   DELETE — отключить (сотрудники штаба)
//
// Живая проверка — POST /api/mail/settings/check (отдельно, чтобы сохранение
// не зависело от доступности почтовика в эту секунду).

import { NextRequest, NextResponse } from "next/server"

import { requireStaff } from "@/lib/auth/session"
import { requireOrganization } from "@/lib/org"
import { disconnectMail, mailConnectionStatus, saveMailConnection } from "@/lib/mail/connection"
import { logAudit } from "@/lib/audit"
import { getClientIp } from "@/lib/rate-limiter"

export const dynamic = "force-dynamic"

const MAX_BODY = 8_000

export async function GET(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  const status = await mailConnectionStatus(org.organizationId)
  return NextResponse.json({ success: true, ...status })
}

export async function PUT(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  if (!["admin", "logist"].includes(auth.value.user.role)) {
    return NextResponse.json({ success: false, error: "Подключать почту могут сотрудники штаба" }, { status: 403 })
  }

  let body: {
    host?: unknown
    port?: unknown
    secure?: unknown
    username?: unknown
    fromName?: unknown
    fromEmail?: unknown
    password?: unknown
  }
  try {
    const raw = await request.text()
    if (raw.length > MAX_BODY) {
      return NextResponse.json({ success: false, error: "Слишком длинный запрос" }, { status: 400 })
    }
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ success: false, error: "Некорректное тело запроса" }, { status: 400 })
  }

  const host = String(body.host ?? "").trim()
  const portRaw = Number(body.port)
  const port = Number.isFinite(portRaw) ? Math.trunc(portRaw) : NaN
  const secure = typeof body.secure === "boolean" ? body.secure : undefined
  const username = String(body.username ?? "").trim()
  const fromName = body.fromName == null || body.fromName === "" ? null : String(body.fromName).trim()
  const fromEmail = String(body.fromEmail ?? "").trim()
  const password = body.password == null || body.password === "" ? null : String(body.password)

  if (secure === undefined) {
    return NextResponse.json(
      { success: false, error: "Не указано, нужен ли SSL/TLS (secure: true для 465, false для 587)" },
      { status: 400 }
    )
  }

  try {
    const saved = await saveMailConnection(org.organizationId, {
      host,
      port,
      secure,
      username,
      fromName,
      fromEmail,
      password,
    })
    if (!saved.ok) {
      return NextResponse.json({ success: false, error: saved.error }, { status: 400 })
    }
    await logAudit({
      actorId: org.userId,
      actorEmail: auth.value.user?.email ?? null,
      action: "update",
      targetType: "mail_connection",
      organizationId: org.organizationId,
      ip: getClientIp(request),
    })
    return NextResponse.json({ success: true, verified: false })
  } catch (error) {
    console.error("[mail/settings] ошибка сохранения подключения:", error)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  if (!["admin", "logist"].includes(auth.value.user.role)) {
    return NextResponse.json({ success: false, error: "Отключать почту могут сотрудники штаба" }, { status: 403 })
  }

  await disconnectMail(org.organizationId)
  await logAudit({
    actorId: org.userId,
    actorEmail: auth.value.user?.email ?? null,
    action: "delete",
    targetType: "mail_connection",
    organizationId: org.organizationId,
    ip: getClientIp(request),
  })
  return NextResponse.json({ success: true })
}
