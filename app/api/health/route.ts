// app/api/health/route.ts — проверка живости для Docker и диагностика базы
//
// Кроме «сервис жив» здесь есть ответ на вопрос «почему экран открывается
// медленно»: пулер подключений включён или приложение ходит в базу напрямую,
// сколько стоит один запрос и сколько соединений разрешено. Секретов в ответе
// нет — только признаки и числа.

import { NextRequest, NextResponse } from "next/server"

import { prisma } from "@/lib/prisma"

export const dynamic = "force-dynamic"

/**
 * Разбор строки подключения без её раскрытия.
 *
 * Что важно для скорости на Vercel: без пулера каждая функция открывает свои
 * соединения к удалённой базе, и одно обращение стоит 0,5–1 с. Признаки
 * пулера: `pgbouncer=true`, порт 6543 (Supabase transaction pooler) или
 * `pooler.supabase.com` в адресе.
 */
function databaseInfo() {
  const raw = process.env.DATABASE_URL ?? ""
  if (!raw) return { configured: false }

  let host = ""
  let port = ""
  let params: URLSearchParams | null = null

  try {
    const url = new URL(raw)
    host = url.hostname
    port = url.port
    params = url.searchParams
  } catch {
    // Строка нестандартная (например, file: для SQLite) — признаков не будет
  }

  const provider = raw.startsWith("postgres") ? "postgres" : raw.startsWith("file:") ? "sqlite" : "other"
  const pooledByParam = params?.get("pgbouncer") === "true"
  const pooledByHost = host.includes("pooler")
  const pooledByPort = port === "6543"
  const connectionLimit = params?.get("connection_limit") ?? null

  // Регион из адреса пулера (aws-0-eu-central-1.pooler.supabase.com): нужен,
  // чтобы сверить его с регионом функций на Vercel — если они в разных
  // частях света, каждый запрос платит за это сетевым временем.
  const regionMatch = host.match(/([a-z]{2}-[a-z]+-\d)/)

  return {
    configured: true,
    provider,
    region: regionMatch?.[1] ?? null,
    /** Ходим ли мы через пулер подключений (главный фактор скорости). */
    pooled: provider === "postgres" ? pooledByParam || pooledByHost || pooledByPort : null,
    connectionLimit: connectionLimit ? Number(connectionLimit) : null,
    directUrlConfigured: Boolean(process.env.DIRECT_URL),
  }
}

export async function GET(request: NextRequest) {
  // Liveness не делает запросов к БД и не провоцирует рестарт при её сбое.
  if (request.nextUrl.searchParams.get("check") === "live") {
    return NextResponse.json({ status: "alive" }, { headers: { "Cache-Control": "no-store" } })
  }

  // Readiness отличается от liveness: для балансировщика/мониторинга нужна
  // достижимая БД, а перезапуск процесса при кратком сбое БД не обязателен.
  if (request.nextUrl.searchParams.get("check") === "ready") {
    let ready = false
    // Таймаут ограничивает ответ, но не отменяет уже запущенный запрос Prisma.
    if (process.env.DATABASE_URL) {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        ready = await Promise.race([
          prisma.$queryRaw`SELECT 1`.then(() => true),
          new Promise<false>((resolve) => {
            timer = setTimeout(() => resolve(false), 3000)
          }),
        ])
      } catch {
        ready = false
      } finally {
        if (timer) clearTimeout(timer)
      }
    }
    return NextResponse.json(
      { status: ready ? "ready" : "not_ready" },
      { status: ready ? 200 : 503, headers: { "Cache-Control": "no-store" } }
    )
  }

  const database = databaseInfo()

  // Замер одного простого запроса: столько стоит круг до базы.
  let latencyMs: number | null = null
  let reachable: boolean | null = null
  if (database.configured) {
    const started = Date.now()
    try {
      await prisma.$queryRaw`SELECT 1`
      latencyMs = Date.now() - started
      reachable = true
    } catch {
      reachable = false
    }
  }

  return NextResponse.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    version: process.env.npm_package_version || "1.0.0",
    env: process.env.NODE_ENV,
    database: { ...database, reachable, latencyMs },
  })
}
