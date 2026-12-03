// app/api/mail/settings/check/route.ts
//
// Живая проверка почтового подключения: SMTP логинится и подтверждает, что
// пароль приложения рабочий. Отдельный роут — как у ATI, чтобы сохранение
// настроек не зависело от доступности почтовика в этот момент.

import { NextRequest, NextResponse } from "next/server"

import { requireStaff } from "@/lib/auth/session"
import { requireOrganization } from "@/lib/org"
import { verifyMailConnection } from "@/lib/mail/connection"

export const dynamic = "force-dynamic"

export async function POST(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  if (!["admin", "logist"].includes(auth.value.user.role)) {
    return NextResponse.json({ success: false, error: "Проверять подключение могут сотрудники штаба" }, { status: 403 })
  }

  try {
    const result = await verifyMailConnection(org.organizationId)
    if (!result.ok) {
      const error = "error" in result ? result.error : "Почта не подключена"
      return NextResponse.json({ success: false, error }, { status: 400 })
    }
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[mail/settings/check] ошибка проверки:", error)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}
