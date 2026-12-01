// app/api/admin/dev/migrate/route.ts
//
// Кабинет разработчика (и60): применение SQL-миграций из prisma/sql/
// прямо из программы — без psql и ручного захода на сервер.
//
// GET  /api/admin/dev/migrate — какие файлы миграций есть и какие применены.
// POST /api/admin/dev/migrate { names?: string[] } — применить недостающие
//      (или только перечисленные; имена — строго из списка файлов репозитория).
//
// Права — как у остального кабинета разработчика: только владелец платформы
// (requireStaff + isOwnerEmail). CSRF обеспечивает proxy.ts для всех
// мутирующих /api/*, отдельно проверять не нужно. Действие пишется в журнал.

import { NextRequest, NextResponse } from "next/server"

import { forbidden, requireStaff } from "@/lib/auth/session"
import { isOwnerEmail } from "@/lib/auth/owner"
import { logAudit } from "@/lib/audit"
import { applySqlMigrations, sqlMigrationStatus } from "@/lib/sql-migrations"

export const dynamic = "force-dynamic"

async function requireOwner(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return { ok: false as const, response: auth.response }
  if (!isOwnerEmail(auth.value.user.email)) {
    // Нейтральный отказ: существование пульта владельца не раскрываем
    return { ok: false as const, response: forbidden() }
  }
  return { ok: true as const, user: auth.value.user }
}

export async function GET(request: NextRequest) {
  const guard = await requireOwner(request)
  if (!guard.ok) return guard.response

  try {
    const status = await sqlMigrationStatus()
    return NextResponse.json({
      success: true,
      dialect: status.dialect,
      pending: status.migrations.filter((m) => !m.applied && !m.unavailable).length,
      migrations: status.migrations,
    })
  } catch (error) {
    console.error("[sql-migrations] status failed:", error)
    return NextResponse.json(
      { success: false, error: "Не удалось прочитать список миграций." },
      { status: 500 },
    )
  }
}

export async function POST(request: NextRequest) {
  const guard = await requireOwner(request)
  if (!guard.ok) return guard.response

  let body: { names?: unknown } | null = null
  try {
    body = (await request.json().catch(() => null)) as { names?: unknown } | null
  } catch {
    body = null
  }
  let only: string[] | undefined
  if (body && Array.isArray(body.names)) {
    // имена — только из реального списка файлов; произвольный путь не пройдёт
    const status = await sqlMigrationStatus()
    const known = new Set(status.migrations.map((m) => m.name))
    only = body.names.filter((n): n is string => typeof n === "string").filter((n) => known.has(n))
    if (only.length === 0) {
      return NextResponse.json(
        { success: false, error: "Не выбрано ни одной известной миграции." },
        { status: 400 },
      )
    }
  }

  const result = await applySqlMigrations(only)
  const failed = result.failed

  const auditLogged = await logAudit({
    organizationId: guard.user.organizationId,
    actorId: guard.user.id,
    actorEmail: guard.user.email,
    action: "update",
    targetType: "sql_migration",
    metadata: {
      applied: result.applied,
      autoAccepted: result.autoAccepted,
      failed: failed.map((f) => ({ name: f.name, error: f.error.slice(0, 300) })),
    },
    ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
  })

  return NextResponse.json(
    {
      success: failed.length === 0,
      applied: result.applied,
      autoAccepted: result.autoAccepted,
      failed,
      auditLogged,
      ...(auditLogged
        ? {}
        : { auditWarning: "Миграции применены, но запись в журнал не сохранилась. Проверьте журнал позже." }),
    },
    { status: failed.length === 0 ? 200 : 500 },
  )
}
