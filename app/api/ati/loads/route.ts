import { lastScanSummary } from "@/lib/ati/scan-diagnostics"
import { decodeBoardName } from "@/lib/ati/board-name"
// app/api/ati/loads/route.ts
//
// Список из кэша организации. GET не делает сбор: возвращает stale, когда
// активный автоматический профиль пора обновить. Клиент может вызвать POST.
// Ручной профиль и отсутствие профиля не запускают фоновый сбор при открытии.

import { NextRequest, NextResponse } from "next/server"

import { requireStaff } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { getActiveAtiToken } from "@/lib/ati/connection"
import { fetchBoardInfo, scanAtiLoads, getAtiCache } from "@/lib/ati-client"
import { isProfileDue, parseProfileCities } from "@/lib/ati/scan-profile"
import { markProfileScanned, getDueScanProfiles, scanParamsForProfile } from "@/lib/ati/scan-schedule"
import { regionOfBaseAddress } from "@/lib/ati/base-region"
import { prisma } from "@/lib/prisma"
import { rateStatus } from "@/lib/pricing/status"
import { describePrice } from "@/lib/pricing/format"
import { quoteMany } from "@/lib/pricing/service"

export const dynamic = "force-dynamic"

/** Самый свежий груз в кэше организации — база для оценки свежести. */
async function lastCacheScanAt(organizationId: string): Promise<Date | null> {
  const row = await prisma.atiCache.findFirst({
    where: scopedWhere(organizationId, {}),
    orderBy: { scannedAt: "desc" },
    select: { scannedAt: true },
  })
  return row?.scannedAt ?? null
}

export async function GET(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response
  const organizationId = org.organizationId

  try {
    const { searchParams } = new URL(request.url)
    const status = searchParams.get("status") || "new"
    // Помощник сборки просит всю биржу организации: осмотренные 100 из 185
    // грузов — это половина правды в «что осталось на бирже»
    const limit = Math.min(Number(searchParams.get("limit")) || 50, 300)
    const search = searchParams.get("search") || undefined
    const minPricePerKm = searchParams.get("minPricePerKm") || undefined

    // 1. Активный профиль сканирования (города под нашу специфику)
    const { active } = await getDueScanProfiles(organizationId)
    const profile = active[0] ?? null
    const cityIds = profile ? parseProfileCities(profile.cities) : []

    // 2. Свежесть автоматического профиля определяется последним полным сканом.
    const scannedAt = profile
      ? profile.lastScanAt
        ? new Date(profile.lastScanAt)
        : null
      : await lastCacheScanAt(organizationId)
    // Ручной профиль (интервал 0) и отсутствие профиля не запускают ATI сами.
    const needsRefresh = profile ? isProfileDue(profile) : false

    let refreshed = false
    let refreshError: string | null = null

    // Экран не должен ждать скан ATI: он занимает больше минуты, а логист
    // открыл помощник, чтобы строить маршрут. Поэтому кэш отдаём сразу, а
    // «устарел» помечаем флагом — клиент сам обновит биржу в фоне.
    if (needsRefresh) {
      refreshError = "stale"
    }

    // 3. Список из кэша (после возможного обновления)
    const result = await getAtiCache({
      status,
      search,
      limit,
      offset: 0,
      minPricePerKm,
      organizationId,
    })

    // getAtiCache already validates points and removes rawJson. Re-parsing
    // the public projection would erase both coordinates and the source.
    const items = result.items ?? []

    // Цена: где её нет — считаем ориентир по аналогам ОДНИМ проходом по базе.
    //
    // Раньше на экране стояло «0 ₽» — то есть программа утверждала, что
    // перевозка бесплатная. Теперь ноль показывается только как «стоимость не
    // указана», а рядом — расчёт с диапазоном, числом аналогов и уверенностью
    // либо честное «недостаточно данных».
    let priceViews: Record<string, ReturnType<typeof describePrice>> = {}
    let estimateMap: Awaited<ReturnType<typeof quoteMany>> = new Map()
    try {
      const needQuote = items.filter(
        (row: any) => rateStatus({ amount: row.price ?? 0, status: row.priceStatus ?? null }) !== "CONFIRMED"
      )
      if (needQuote.length > 0) {
        estimateMap = await quoteMany(
          organizationId,
          needQuote.map((row: any) => ({
            refKind: "ati" as const,
            refId: String(row.id),
            fromCity: row.routeFrom,
            toCity: row.routeTo,
            km: row.distance && row.distance > 0 ? row.distance : null,
            weightKg: row.weight ?? null,
            volumeM3: row.volume ?? null,
            bodyType: row.truckType ?? null,
            temperature: null,
            date: row.loadingDate ?? null,
          }))
        )
        priceViews = Object.fromEntries(
          needQuote.map((row: any) => {
            const quote = estimateMap.get(String(row.id))
            const status = rateStatus({ amount: row.price ?? 0, status: row.priceStatus ?? null })
            return [
              String(row.id),
              describePrice(
                {
                  status,
                  amountRub: status === "CONFIRMED" ? row.price : null,
                  note: row.priceRaw ?? undefined,
                  costFloorRub: quote && !quote.ok ? quote.costFloorRub : null,
                },
                quote && quote.ok ? quote.estimate : null
              ),
            ]
          })
        )
      }
    } catch {
      // Оценка не должна ронять список: грузы покажем без расчёта, но и без
      // придуманной цены.
      priceViews = {}
    }

    const itemsWithPrice = items.map((row: any) => ({
      ...row,
      priceStatus: rateStatus({ amount: row.price ?? 0, status: row.priceStatus ?? null }),
      priceDisplay: priceViews[String(row.id)] ?? null,
    }))

    // Площадки организации: отдельным необязательным запросом. Не смогли
    // получить — не ошибка экрана, честную подпись просто не покажем.
    let sourceBoards: Array<{ id: string; name: string }> = []
    try {
      const ati = await getActiveAtiToken(organizationId)
      if (ati.ok) {
        sourceBoards = (await fetchBoardInfo(ati.token, organizationId)).map((board) => ({
          ...board,
          // Display text only: React still renders it as text, never as HTML.
          name: decodeBoardName(board.name),
        }))
      }
    } catch {
      sourceBoards = []
    }

    const freshScannedAt = refreshed ? new Date() : scannedAt
    // A successful scheduled run is evidence of a run, not proof that the
    // external GitHub scheduler is currently configured or will run again.
    let scheduledBoardsAt: Date | null = null
    try {
      const lastScheduled = await prisma.auditLog.findFirst({
        where: { organizationId, action: "ati_scheduled_boards_success" },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      })
      scheduledBoardsAt = lastScheduled?.createdAt ?? null
    } catch {
      /* unknown is not a successful run */
    }
    let scanDiagnostics: Awaited<ReturnType<typeof lastScanSummary>> = null
    let diagnosticsAvailable = true
    try {
      scanDiagnostics = await lastScanSummary(organizationId)
    } catch {
      diagnosticsAvailable = false
    }

    // Регион базы организации — помощник отфильтровывает по нему грузы, иначе
    // компания из Тулуна увидит груз из Новосибирска. Раньше регион искали в
    // браузере по своему словарю из 199 городов, и для «Тулуна», «Кировска»,
    // «Надыма» фильтр молча выключался. Теперь регион приходит с сервера:
    // словарь городов → геокодер → все 95 регионов.
    let baseRegion: { id: number; name: string } | null = null
    try {
      const settings = await prisma.fleetSettings.findFirst({
        where: { organizationId },
        select: { baseAddress: true },
      })
      baseRegion = await regionOfBaseAddress(settings?.baseAddress)
    } catch {
      baseRegion = null
    }

    return NextResponse.json({
      success: true,
      ...result,
      items: itemsWithPrice,
      lastScanAt: freshScannedAt,
      scanDiagnostics,
      scheduledBoardsAt,
      diagnosticsAvailable,
      webapiEnabled: process.env.ATI_WEBAPI_ENABLED === "1",
      refreshed,
      refreshError,
      /** Кэш устарел — клиент обновит биржу в фоне (POST на этот же путь) */
      stale: refreshError === "stale",
      /**
       * Источник грузов — честно, без преувеличений. API ATI.SU отдаёт грузы
       * ТОЛЬКО с площадок, к которым подключена организация: общий поиск по
       * бирже (как на сайте loads.ati.su) через API недоступен. Без этой
       * подписи логист решает, что программа «не работает», хотя данные
       * приходят именно оттуда, откуда ATI позволяет.
       */
      source: {
        boards: sourceBoards,
        note:
          process.env.ATI_WEBAPI_ENABLED !== "1"
            ? "Поиск сайта loads.ati.su отключён. Грузы можно получать с подключённых площадок ATI; проверьте результат последнего обновления."
            : sourceBoards.length > 0
              ? `Грузы берём из двух мест. Площадки ATI, к которым подключена организация (${sourceBoards.map((b) => b.name || b.id).join(", ")}) — официальный API. Также используется поиск сайта loads.ati.su; полнота и текущая доступность грузов не гарантируются. Источник виден у каждого груза, искать можно по одному или по обоим сразу.`
              : "К организации не подключена ни одна площадка ATI, поэтому используется поиск сайта loads.ati.su; полнота и текущая доступность грузов не гарантируются. Чтобы появились и грузы площадок, попросите грузовладельца добавить вас на его площадку.",
      },
      /** Регион базы: по нему помощник оставляет только свои грузы */
      baseRegion,
      /** Профиль сканирования организации (города, интервал) — для шторки настроек */
      scanProfile: profile
        ? {
            id: profile.id,
            name: profile.name,
            cities: parseProfileCities(profile.cities),
            minWeight: profile.minWeight,
            truckTypes: profile.truckTypes,
            autoScanInterval: profile.autoScanInterval,
          }
        : null,
    })
  } catch (error) {
    console.error("[ATI Loads] ошибка:", error)
    return NextResponse.json({ success: false, error: "Не удалось загрузить биржу грузов" }, { status: 500 })
  }
}

/** Ручное обновление: всегда дёргаем ATI, проверку свежести пропускаем. */
export async function POST(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response
  const organizationId = org.organizationId

  try {
    const ati = await getActiveAtiToken(organizationId)
    if (!ati.ok) {
      return NextResponse.json({ success: false, code: ati.code, error: ati.error }, { status: 400 })
    }

    const { active } = await getDueScanProfiles(organizationId)
    const profile = active[0] ?? null
    const cityIds = profile ? parseProfileCities(profile.cities) : []

    let effectiveCityIds = cityIds
    if (effectiveCityIds.length === 0) {
      const settings = await prisma.fleetSettings.findFirst({
        where: { organizationId },
        select: { baseAddress: true },
      })
      const region = await regionOfBaseAddress(settings?.baseAddress)
      if (region) effectiveCityIds = [region.id]
    }
    const result = await scanAtiLoads({
      ...(profile ? scanParamsForProfile(profile, "normal") : { mode: "normal", source: "both" }),
      token: ati.token,
      connectionGeneration: ati.connectionId,
      organizationId,
      cityIds: effectiveCityIds,
    })

    if (!result?.success) {
      return NextResponse.json(
        { success: false, error: (result as { error?: string })?.error ?? "Скан ATI.SU не удался" },
        { status: 502 }
      )
    }

    const partial = "partial" in result && Boolean(result.partial)
    const errors = "errors" in result && Array.isArray(result.errors) ? result.errors : []
    if (profile && !partial) await markProfileScanned(profile.id, organizationId)

    const cache = await getAtiCache({ status: "new", limit: 50, organizationId })
    return NextResponse.json({
      success: true,
      count: result.count ?? 0,
      lastScanAt: partial ? (profile?.lastScanAt ?? null) : new Date(),
      refreshed: !partial,
      partial,
      errors,
      coverageLimited: "coverageLimited" in result && result.coverageLimited === true,
      completeness: "completeness" in result ? result.completeness : undefined,
      funnel: "funnel" in result ? result.funnel : undefined,
      found: result.found ?? 0,
      updated: result.updated ?? 0,
      diagnosticsSaved: result.diagnosticsSaved,
      ...cache,
    })
  } catch (error) {
    console.error("[ATI Loads] ошибка ручного обновления:", error)
    return NextResponse.json({ success: false, error: "Не удалось обновить биржу" }, { status: 500 })
  }
}
