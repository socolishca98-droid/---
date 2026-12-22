// app/api/ati/cron/route.ts
// Эндпоинт для cron-задач: сканирование ATI по расписанию + очистка кэша.
// Вызывать раз в 10-15 минут через внешний cron или Vercel Cron.
//
// Что именно сканируется, решают профили расписания (таблица AtiScanConfig):
// города, радиус, минимальный вес, типы кузова и интервал запуска. Профили с
// autoScanInterval = 0 сами не запускаются — только вручную.
//
// Глобальный планировщик доступен только по секрету в Authorization.
// Ручной запуск дежурного ограничен организацией через /api/logist/duty.
//
// Было: process.env.CRON_SECRET || "your-secret-key" — без переменной окружения
// секрет становился публично известной строкой, то есть эндпоинт был открыт всем.
// Стало: если CRON_SECRET не задан, эндпоинт закрыт (fail closed).

import { NextRequest, NextResponse } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { scanAtiLoads, cleanExpiredCache } from "@/lib/ati-client"
import { getActiveAtiToken } from "@/lib/ati/connection"
import { regionOfBaseAddress } from "@/lib/ati/base-region"
import { prisma } from "@/lib/prisma"
import { runDuty } from "@/lib/logist-mobile/duty-service"
import { getDueScanProfiles, markProfileScanned, scanParamsForProfile } from "@/lib/ati/scan-schedule"
import { cleanupPasswordResetTokens } from "@/lib/password-reset"

import { captureRouteError } from "@/lib/sentry"
export const dynamic = "force-dynamic"

/**
 * Сколько длится вызов планировщика. Скан идёт по организациям одна за другой,
 * и на проде (Pro) лимит по умолчанию в 60 секунд может не хватить. На Hobby
 * значение урезается планом (10 с) — там расписание всё равно реже.
 */
export const maxDuration = 60

const ACTIONS = ["all", "scan", "clean", "duty"] as const
type Action = (typeof ACTIONS)[number]

function secretMatches(provided: string | null | undefined): boolean {
  const expected = process.env.CRON_SECRET
  if (!expected || !provided) return false
  const a = Buffer.from(String(provided))
  const b = Buffer.from(expected)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

async function isAllowed(request: NextRequest): Promise<{ ok: true } | { ok: false; response: NextResponse }> {
  if (!process.env.CRON_SECRET) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          error: "Cron отключён: не задан CRON_SECRET в окружении",
        },
        { status: 503 }
      ),
    }
  }

  const authHeader = request.headers.get("authorization")
  const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null
  if (secretMatches(bearer)) return { ok: true }

  return {
    ok: false,
    response: NextResponse.json(
      { success: false, error: "Недоступно: требуется CRON_SECRET в заголовке Authorization" },
      { status: 401 }
    ),
  }
}

function resolveAction(value: string | null | undefined): Action | null {
  const action = String(value ?? "all")
  return (ACTIONS as readonly string[]).includes(action) ? (action as Action) : null
}

async function runScheduledDuty() {
  const connections = await prisma.atiConnection.findMany({
    where: { status: { in: ["active", "unverified"] } },
    select: { organizationId: true },
    orderBy: { createdAt: "asc" },
  })
  let ran = 0,
    skipped = 0,
    failed = 0
  for (const { organizationId } of connections) {
    if (!organizationId) continue
    try {
      const result = await runDuty(organizationId)
      if (result.scanFailed) failed += 1
      else if (result.ran) ran += 1
      else skipped += 1
    } catch (error) {
      failed += 1
      captureRouteError("api/ati/cron", error)
    }
  }
  return { ran, skipped, failed }
}

/**
 * Скан по расписанию — обход подключений организаций.
 *
 * У каждой организации свой аккаунт ATI.SU: cron берёт её токен
 * (AtiConnection), её профили расписания (AtiScanConfig) и наполняет ЕЁ
 * накопленную базу грузов (AtiCache.organizationId). Организации без
 * подключения пропускаются — общий токен из .env больше не используется.
 *
 * Профили без интервала (autoScanInterval = 0) сами не запускаются — только
 * вручную из интерфейса. Без активного профиля плановый обход не запускается.
 */
async function runScheduledScan(mode: string) {
  // org-audit: manual — cron легально обходит подключения ВСЕХ организаций:
  // для каждой используется только её собственный токен и её профили
  const connections = await prisma.atiConnection.findMany({
    where: { status: { in: ["active", "unverified"] } },
    orderBy: { createdAt: "asc" },
  })

  if (connections.length === 0) {
    return {
      mode: "skipped",
      reason: "нет организаций, подключённых к ATI.SU — сканировать нечего",
    }
  }

  const organizations: { organizationId: string; profile?: string; result: unknown }[] = []

  for (const connection of connections) {
    const organizationId = connection.organizationId
    if (!organizationId) continue

    const ati = await getActiveAtiToken(organizationId)
    if (!ati.ok) {
      organizations.push({
        organizationId,
        result: { success: false, code: ati.code, error: ati.error },
      })
      continue
    }

    const { active, due } = await getDueScanProfiles(organizationId)

    // Нет активного профиля — это не разрешение опрашивать всю страну.
    if (active.length === 0) continue

    for (const profile of due) {
      try {
        const params = scanParamsForProfile(profile, mode)
        if (params.cityIds.length === 0) {
          const settings = await prisma.fleetSettings.findFirst({
            where: { organizationId },
            select: { baseAddress: true },
          })
          const region = await regionOfBaseAddress(settings?.baseAddress)
          if (region) params.cityIds = [region.id]
        }
        const result = await scanAtiLoads({
          ...params,
          token: ati.token,
          connectionGeneration: ati.connectionId,
          organizationId,
        })
        if (result.success && !("partial" in result && result.partial))
          await markProfileScanned(profile.id, organizationId)
        organizations.push({ organizationId, profile: profile.name, result })
      } catch (error) {
        // один сломанный профиль не должен останавливать остальные
        organizations.push({
          organizationId,
          profile: profile.name,
          result: {
            success: false,
            error: error instanceof Error ? error.message : "ошибка скана",
          },
        })
      }
    }
  }

  return {
    mode: "organizations",
    scanned: organizations.length,
    organizations,
  }
}

async function runActions(action: Action, mode: string) {
  const results: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    action,
    mode,
  }

  if (action === "duty") {
    const duty = await runScheduledDuty()
    if (duty.failed > 0) throw new Error(`Не удалось запустить дежурного для ${duty.failed} организаций`)
    results.duty = duty
  }

  if (action === "clean" || action === "all") {
    console.log("[CRON] Starting cleanup...")
    results.cleanup = await cleanExpiredCache()
    // Ссылки восстановления пароля тоже мусор: держать их после истечения незачем
    results.passwordResetTokens = await cleanupPasswordResetTokens()
  }

  if (action === "scan" || action === "all") {
    console.log("[CRON] Starting scan...")
    const scan = await runScheduledScan(mode)
    results.scan = scan
    if (
      scan.mode === "organizations" &&
      scan.organizations?.some((entry) => {
        const result = entry.result as { success?: boolean; partial?: boolean }
        return result.success === false || result.partial === true
      })
    )
      throw new Error("Плановый сбор ATI завершился с ошибками")
  }

  return results
}

export async function GET(request: NextRequest) {
  const access = await isAllowed(request)
  if (!access.ok) return access.response

  const action = resolveAction(request.nextUrl.searchParams.get("action"))
  if (!action) return NextResponse.json({ success: false, error: "Неизвестное действие" }, { status: 400 })

  try {
    const results = await runActions(action, "fast")
    console.log("[CRON] Complete:", action)
    return NextResponse.json({ success: true, ...results })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error"
    console.error("[CRON GET] Error:", message)
    captureRouteError("api/ati/cron", error)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const access = await isAllowed(request)
  if (!access.ok) return access.response

  try {
    const body = (await request.json().catch(() => ({}))) as {
      action?: string
      mode?: string
    }
    const action = resolveAction(body.action)
    if (!action) return NextResponse.json({ success: false, error: "Неизвестное действие" }, { status: 400 })
    const mode = body.mode === "fast" || body.mode === "full" ? body.mode : "normal"

    const results = await runActions(action, mode)
    return NextResponse.json({ success: true, ...results })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error"
    console.error("[CRON POST] Error:", message)
    captureRouteError("api/ati/cron", error)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}
