import { saveScanSummary, summarizeScan } from "./ati/scan-diagnostics"
import { parseCacheDate } from "./cache-date"
import { keepCachePoint } from "./ati/cache-points"
import { cacheContactIdentity } from "./ati/cache-contact-identity"
import { historicalAtiContact } from "./ati/contact-policy"
// lib/ati-client.ts
// ATI.su интеграция — без лишних логов и без создания Order

import { parseAtiRate } from "./pricing/status"
import { prisma } from "@/lib/prisma"
import type { Prisma } from "@prisma/client"
import { atiFetch, atiHeaders, atiHttpError, ATI_API_BASE } from "./ati/http"
import { resolveAtiCities } from "./ati/ati-city-resolver"
import { cityWithRegion, mapBoardsLoad, collectCityIds } from "./ati/boards-mapping"
import { saveBoardObservations } from "./ati/boards-observation"
import { geocodeAddresses } from "./geo/geocode"
import { searchExchange } from "./ati/exchange-client"
import { ATI_REGION_NAMES } from "./ati/ati-city-regions"
import { regionFromText } from "./ati/base-region"
import { isUsablePoint, loadMatchesGeo, type GeoQuery } from "./ati/search-geo"

// Токен больше не глобальный: каждая организация подключает СВОЙ аккаунт
// ATI.SU (своя подписка, свои площадки, свои лимиты). Площадки используют
// официальный API; поиск общей биржи обращается к внутреннему поиску сайта.
// Работоспособность и разрешение на его использование требуют подтверждения ATI.

// CITIES: статический справочник id городов ATI для гео-фильтра профилей
// расписания. Никаких запросов к ATI не делает — фильтрация идёт по ответу.
const CITIES = [
  { id: 151, atiId: 151, name: "Москва", region: "Москва", priority: 1 },
  { id: 153, atiId: 153, name: "Санкт-Петербург", region: "Санкт-Петербург", priority: 1 },
  { id: 78, atiId: 78, name: "Нижний Новгород", region: "Нижегородская область", priority: 1 },
  { id: 54, atiId: 54, name: "Казань", region: "Республика Татарстан", priority: 1 },
  { id: 9, atiId: 9, name: "Самара", region: "Самарская область", priority: 1 },
  { id: 43, atiId: 43, name: "Уфа", region: "Республика Башкортостан", priority: 1 },
  { id: 40, atiId: 40, name: "Краснодар", region: "Краснодарский край", priority: 1 },
  { id: 7, atiId: 7, name: "Ростов-на-Дону", region: "Ростовская область", priority: 1 },
  { id: 21, atiId: 21, name: "Екатеринбург", region: "Свердловская область", priority: 1 },
  { id: 86, atiId: 86, name: "Челябинск", region: "Челябинская область", priority: 1 },
  { id: 80, atiId: 80, name: "Новосибирск", region: "Новосибирская область", priority: 1 },
  { id: 20, atiId: 20, name: "Барнаул", region: "Алтайский край", priority: 0 },
  { id: 81, atiId: 81, name: "Омск", region: "Омская область", priority: 0 },
  { id: 3, atiId: 3, name: "Пермь", region: "Пермский край", priority: 1 },
  { id: 11, atiId: 11, name: "Саратов", region: "Саратовская область", priority: 0 },
  { id: 63, atiId: 63, name: "Астрахань", region: "Астраханская область", priority: 0 },
  { id: 26, atiId: 26, name: "Воронеж", region: "Воронежская область", priority: 1 },
  { id: 67, atiId: 67, name: "Волгоград", region: "Волгоградская область", priority: 1 },
  { id: 65, atiId: 65, name: "Брянск", region: "Брянская область", priority: 0 },
  { id: 74, atiId: 74, name: "Курск", region: "Курская область", priority: 0 },
  { id: 66, atiId: 66, name: "Владимир", region: "Владимирская область", priority: 0 },
  { id: 69, atiId: 69, name: "Иваново", region: "Ивановская область", priority: 0 },
  { id: 88, atiId: 88, name: "Ярославль", region: "Ярославская область", priority: 0 },
  { id: 15, atiId: 15, name: "Тюмень", region: "Тюменская область", priority: 0 },
  { id: 16, atiId: 16, name: "Сургут", region: "ХМАО – Югра", priority: 0 },
  { id: 61, atiId: 61, name: "Хабаровск", region: "Хабаровский край", priority: 0 },
  { id: 60, atiId: 60, name: "Владивосток", region: "Приморский край", priority: 0 },
  { id: 71, atiId: 71, name: "Калининград", region: "Калининградская область", priority: 0 },
]

const HUB_IDS_PRIORITY_1 = CITIES.filter((c: any) => c.priority === 1).map((c: any) => c.atiId)
const ALL_HUB_IDS = HUB_IDS_PRIORITY_1

interface ScanFilters {
  minPrice?: number
  maxPrice?: number
  minDistance?: number
  maxDistance?: number
  minPricePerKm?: number
  maxWeight?: number
  minWeight?: number
  /**
   * Нужные типы кузова («тент», «изотермический», «рефрижератор»).
   * ATI не фильтрует по типу кузова в запросе, поэтому отбираем по ответу.
   */
  truckTypes?: string[]
}

const DEFAULT_FILTERS: ScanFilters = {
  minDistance: 50,
}

// =============================================================================
// ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
// =============================================================================

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/**
 * Сколько страниц общей биржи обходить на один город в плановом скане.
 *
 * Режимы «Быстрый / Обычный / Глубокий» раньше не влияли ни на что: поле
 * mode приходило с экрана и молча игнорировалось, все три режима собирали
 * одинаково (живой замер: fast и deep дали count=195 и «с биржи 0»).
 *
 * Биржа отдаёт примерно по 12 грузов на страницу, поэтому:
 *   быстрый — 2 страницы (~24 груза на город), обычный — 4, глубокий — 12.
 * Потолок EXCHANGE_MAX_PAGES (20) не превышаем, пауза между страницами
 * держит темп в рамках правил ATI (10 запросов в секунду).
 */
function pagesForMode(mode: unknown): number {
  if (mode === "fast") return 2
  if (mode === "deep") return 12
  return 4
}

function filterLoad(item: any, filters: ScanFilters, implicitDistanceFilter: boolean): boolean {
  const rawDistance = Number(item.route?.distance)
  const distanceKnown = Number.isFinite(rawDistance) && rawDistance > 0
  const distance = distanceKnown ? rawDistance : 0
  const weight = item.load?.weight ? Math.round(item.load.weight * 1000) : 0

  // Цена разбирается тем же правилом, что и везде: ноль/пусто/«договорная» —
  // это «не указана», а не «бесплатно». Раньше `priceNds || priceNoNds || 0`
  // давал 0, и фильтры по цене молча пропускали такую заявку — как будто она
  // удовлетворяет любому диапазону.
  const parsed = parseAtiRate(item.rate)
  const price = parsed.amountRub
  const priceKnown = parsed.status === "CONFIRMED"
  const pricePerKm = distance > 0 && price > 0 ? Math.round(price / distance) : 0

  // The implicit 50 km preference cannot prove a missing distance is short.
  // Explicit user filters retain their existing fail-closed semantics.
  if (filters.minDistance && distance < filters.minDistance && (distanceKnown || !implicitDistanceFilter)) return false
  if (filters.maxDistance && distance > filters.maxDistance) return false
  if (filters.minWeight && weight < filters.minWeight) return false
  if (filters.maxWeight && weight > filters.maxWeight) return false

  // Задан фильтр по цене — заявка без цены ему не соответствует: доказать
  // «не дороже 60 000» про заявку без ставки нельзя. Но и не выбрасываем её
  // молча из ПОКАЗА: фильтр по цене явно сужает выдачу, и это ожидаемо.
  const priceFilterSet = Boolean(filters.minPrice || filters.maxPrice || filters.minPricePerKm)
  if (priceFilterSet && !priceKnown) return false
  if (priceKnown) {
    if (filters.minPrice && price < filters.minPrice) return false
    if (filters.maxPrice && price > filters.maxPrice) return false
    if (filters.minPricePerKm && pricePerKm < filters.minPricePerKm) return false
  }

  // Тип кузова: ATI отдаёт его в truck.carTypes — фильтруем по ответу
  if (filters.truckTypes && filters.truckTypes.length > 0) {
    const carTypes: string[] = Array.isArray(item.truck?.carTypes) ? item.truck.carTypes : []
    const haystack = carTypes.join(" ").toLowerCase()
    const wanted = filters.truckTypes.some((type) => haystack.includes(String(type).toLowerCase()))
    if (!wanted) return false
  }
  return true
}

function addIfNew(load: any, filters: ScanFilters, seenIds: Set<string>): boolean {
  const id = typeof load?.id === "string" && load.id.trim() ? load.id : ""
  // Missing identities must not be merged into a fabricated shared key.
  if (!id || seenIds.has(id)) return false
  if (!filterLoad(load, filters, filters === DEFAULT_FILTERS)) return false
  seenIds.add(id)
  return true
}

// =============================================================================
// НОРМАЛИЗАЦИЯ ГОРОДА
// =============================================================================

function makeCityKey(route: string | null | undefined): string | null {
  if (!route) return null
  const trimmed = route.trim()
  if (!trimmed) return null

  let firstPart = trimmed.split(",")[0].trim().toLowerCase()

  firstPart = firstPart
    .replace(/\s+г\.\s*$/i, "")
    .replace(/\s+г\s*$/i, "")
    .replace(/\s+д\.\s*$/i, "")
    .replace(/\s+пос\.\s*$/i, "")
    .replace(/\s+п\.\s*$/i, "")
    .replace(/\s+с\.\s*$/i, "")
    .replace(/\s+х\.\s*$/i, "")
    .trim()

  if (!firstPart) return null
  return firstPart
}

function normalizeGeoToCityKey(geo: any): string | null {
  if (!geo) return null
  const base: string = (geo.fullName as string | undefined) || (geo.name as string | undefined) || ""
  return makeCityKey(base)
}

function normalizeLoadFromToCityKey(load: any): string | null {
  const locFrom = load.loading?.location
  const city = locFrom?.city || locFrom?.cityName || null
  const region = locFrom?.region || locFrom?.region_name || ""
  const route = city ? (region ? `${city}, ${region}` : city) : null
  return makeCityKey(route)
}

// =============================================================================
// ЗАПРОСЫ К ATI API
// =============================================================================

/**
 * Официальный метод: площадки, на которых организация может видеть грузы
 * (GET /v2/boards/public/boards/canView). Поиск грузов через API поддержан
 * ТОЛЬКО по персональным площадкам — документированное ограничение ATI.SU.
 */
async function fetchBoardIds(token: string, organizationId: string): Promise<string[]> {
  const boards = await fetchBoardInfo(token, organizationId)
  return boards.map((board) => board.id)
}

/** Площадки организации с названиями — чтобы честно показать источник грузов. */
export async function fetchBoardInfo(
  token: string,
  organizationId: string
): Promise<Array<{ id: string; name: string }>> {
  const res = await atiFetch(
    `${ATI_API_BASE}/v2/boards/public/boards/canView`,
    {
      headers: atiHeaders(token),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    },
    organizationId
  )
  if (!res.ok) throw new Error(atiHttpError(res.status, "Список площадок"))
  const data: any = await res.json()
  const rows = Array.isArray(data) ? data : (data?.boards ?? data?.items ?? [])
  return rows
    .map((board: any) => ({
      id: String(board?.id ?? board?.Id ?? ""),
      name: String(board?.name ?? board?.Name ?? "").trim(),
    }))
    .filter((board: { id: string }) => board.id.length > 0)
}

/**
 * Официальный метод: грузы, размещённые на площадках организации
 * (GET /v1.0/loads/search/byboards). Свои и чужие грузы участников площадок.
 */
async function fetchLoadsByBoards(token: string, organizationId: string): Promise<any[]> {
  const res = await atiFetch(
    `${ATI_API_BASE}/v1.0/loads/search/byboards`,
    {
      headers: atiHeaders(token),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    },
    organizationId
  )
  if (!res.ok) throw new Error(atiHttpError(res.status, "Поиск грузов"))
  const data: any = await res.json()
  return Array.isArray(data) ? data : (data?.loads ?? data?.items ?? [])
}

// =============================================================================
// СКАНИРОВАНИЕ
// =============================================================================

/** Shared durable pause for website search across serverless instances.
 * A storage read failure fails closed; the official boards path is independent.
 * Concurrent requests already in flight at the moment of a block cannot be recalled.
 */
async function guardedExchangeSearch(
  token: string,
  organizationId: string,
  params: Parameters<typeof searchExchange>[2]
): ReturnType<typeof searchExchange> {
  const empty = (message: string) => ({
    loads: [],
    totalItems: 0,
    rootCount: 0,
    pages: 0,
    requests: 0,
    flags: {},
    pageLimitReached: false,
    blocked: "cooldown" as const,
    warnings: [message],
  })
  if (process.env.ATI_WEBAPI_ENABLED !== "1") return searchExchange(token, organizationId, params)
  try {
    const recent = await prisma.auditLog.findFirst({
      where: { organizationId, action: "ati_webapi_blocked", createdAt: { gte: new Date(Date.now() - 15 * 60_000) } },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    })
    if (recent) return empty("Поиск сайта ATI приостановлен на 15 минут после ограничения.")
  } catch {
    return empty("Поиск сайта ATI приостановлен: невозможно проверить безопасную паузу.")
  }
  const result = await searchExchange(token, organizationId, params)
  if (result.blocked === "auth" || result.blocked === "rate" || result.blocked === "captcha") {
    try {
      await prisma.auditLog.create({
        data: {
          organizationId,
          actorId: "system",
          action: "ati_webapi_blocked",
          targetType: "ati_webapi",
          metadata: JSON.stringify({ reason: result.blocked }),
        },
      })
    } catch {
      // The process-local brake still applies, but cross-instance persistence is unknown.
      result.warnings = [...(result.warnings ?? []), "Не удалось сохранить паузу для других серверов."]
    }
  }
  return result
}

async function performAtiScan(params?: any) {
  const token: string | null = params?.token ?? null
  const organizationId: string | null = params?.organizationId ?? null
  if (!token || !organizationId) {
    return {
      success: false,
      code: "ati_not_connected",
      error: "Скан не выполнен: организация не подключена к ATI.SU",
    }
  }

  const customFilters: ScanFilters = params?.filters || DEFAULT_FILTERS
  const seenIds = new Set<string>()
  // Capture before the provider request; never accept provenance from a load.
  const boardsContext = {
    organizationId,
    connectionGeneration: typeof params?.connectionGeneration === "string" ? params.connectionGeneration : "",
    startedAt: new Date(),
  }

  // Города профиля расписания (ATI id) → ключи имён: официальный поиск по
  // площадкам не фильтрует гео на сервере, поэтому отбираем по ответу.
  const profileCityIds: number[] = Array.isArray(params?.cityIds)
    ? params.cityIds.filter((id: unknown) => Number.isFinite(Number(id))).map(Number)
    : []
  const cityKeys = profileCityIds
    .map((id) => CITIES.find((city: any) => city.atiId === id))
    .filter(Boolean)
    .map((city: any) => makeCityKey(city.name))
    .filter((key): key is string => Boolean(key))

  // Источник грузов: "boards" — площадки организации (официальный API ATI),
  // "exchange" — общая биржа (поиск сайта loads.ati.su), "both" — оба сразу.
  // Источники независимы: один может не работать, второй продолжает.
  // Источник грузов. Раньше значение по умолчанию было "boards" — и плановый
  // сборщик (и cron, и кнопка «Собрать») никогда не смотрел на общую биржу:
  // в базе организации оставались только её площадки. Живой замер кнопки
  // «Собрать»: «собрано 195», с биржи 0, новых грузов 0 — при том что биржа
  // по региону базы отдаёт тысячи. Ручной поиск по умолчанию остаётся на
  // площадках: его запускает человек кнопкой, и источник он выбирает сам.
  const source: "boards" | "exchange" | "both" =
    params?.source === "boards" || params?.source === "exchange" || params?.source === "both"
      ? params.source
      : params?.manualMode
        ? "boards"
        : "both"

  try {
    // Ручной поиск
    if (params?.manualMode) {
      if (source === "both") {
        const [boardsResult, exchangeResult] = await Promise.all([
          manualSearch(
            params,
            customFilters,
            token,
            organizationId,
            process.env.ATI_BOARDS_OBSERVATIONS === "1" ? new Set<string>() : seenIds,
            boardsContext
          ).catch((error: any) => ({
            success: false,
            error: error?.message ?? "Площадки не ответили",
          })),
          exchangeManualSearch(
            params,
            customFilters,
            token,
            organizationId,
            process.env.ATI_BOARDS_OBSERVATIONS === "1" ? new Set<string>() : seenIds,
            boardsContext
          ).catch((error: any) => ({
            success: false,
            error: error?.message ?? "Биржа не ответила",
          })),
        ])
        const boardLoads: any[] = (boardsResult as any)?.loads ?? []
        const exchangeLoads: any[] = (exchangeResult as any)?.loads ?? []
        const seen = new Set(boardLoads.map((load: any) => String(load?.id)))
        const merged = [...boardLoads, ...exchangeLoads.filter((load: any) => !seen.has(String(load?.id)))]
        return {
          success: Boolean((boardsResult as any)?.success || (exchangeResult as any)?.success),
          // Новых грузов может быть меньше, чем показано: часть уже лежит в
          // базе с прошлых поисков. Считаем честно — иначе экран снова
          // начнёт называть «сохранённым» то, что было сохранено давно.
          count: ((boardsResult as any)?.count ?? 0) + ((exchangeResult as any)?.count ?? 0),
          updated: ((boardsResult as any)?.updated ?? 0) + ((exchangeResult as any)?.updated ?? 0),
          found: merged.length,
          loads: merged,
          requests: 2,
          // По какому источнику сколько нашли — интерфейс показывает это словами
          bySource: {
            boards: (boardsResult as any)?.found ?? 0,
            exchange: (exchangeResult as any)?.found ?? 0,
          },
          errors: [
            (boardsResult as any)?.error,
            (exchangeResult as any)?.error,
            ...((exchangeResult as any)?.errors ?? []),
          ].filter(Boolean),
          partial: Boolean(
            !(boardsResult as any)?.success || !(exchangeResult as any)?.success || (exchangeResult as any)?.partial
          ),
          // Масштаб выдачи со стороны биржи: сколько грузов ATI обещает по
          // такому фильтру и до какой страницы мы дошли. Без этого экран
          // показывал «Найдено: 106» и молчал, что по фильтру их 187, —
          // то есть приписывал себе полноту выдачи, которой нет. Сам сайт
          // ATI такое число всегда показывает, и мы будем тоже.
          totalItems: (exchangeResult as any)?.totalItems ?? null,
          pages: (exchangeResult as any)?.pages ?? null,
          nextPageStart: (exchangeResult as any)?.nextPageStart ?? null,
          exhausted: Boolean((exchangeResult as any)?.exhausted),
          coverageLimited: Boolean((exchangeResult as any)?.coverageLimited),
        }
      }
      if (source === "exchange") {
        return await exchangeManualSearch(params, customFilters, token, organizationId, seenIds, boardsContext)
      }
      return await manualSearch(params, customFilters, token, organizationId, seenIds, boardsContext)
    }

    // Источники независимы: отказ площадок не мешает собрать биржу и наоборот.
    const errors: string[] = []
    let boards: string[] = []
    let boardLoads: any[] = []
    let boardOk = false
    let exchangeOk = false
    let exchangeDisabled = false
    let boardsCalls = 0
    let boardsErrorCode: string | null = null
    let exchangeRequests = 0
    let exchangeRequestCountKnown = true
    let exchangeErrorCode: string | null = null
    let exchangeFound = 0
    let exchangePageLimitReached = false
    let exchangeLoads: any[] = []
    if (source === "boards" || source === "both") {
      try {
        boardsCalls += 1
        boards = await fetchBoardIds(token, organizationId)
        boardsCalls += 1
        const rawLoads = await fetchLoadsByBoards(token, organizationId)
        const cities = await resolveAtiCities(collectCityIds(rawLoads))
        boardLoads = rawLoads.map((load) => mapBoardsLoad(load, cities))
        boardOk = true
      } catch (error) {
        console.error("[scanAtiLoads] площадки не ответили:", error)
        const status = error instanceof Error ? /(?:^|\D)(401|403|429)(?:\D|$)/.exec(error.message)?.[1] : null
        boardsErrorCode = status ? `http_${status}` : "other"
        errors.push("Площадки ATI не ответили. Их грузы могли не обновиться.")
      }
    }

    if (source === "exchange" || source === "both") {
      if (profileCityIds.length === 0) {
        errors.push("Регион поиска не указан: общая биржа не опрошена.")
      } else {
        const targets = profileCityIds.slice(0, 3)
        if (profileCityIds.length > targets.length) errors.push("Проверены только первые три региона профиля.")
        for (const cityId of targets) {
          try {
            const exchange = await guardedExchangeSearch(token, organizationId, {
              fromCityId: cityId,
              fromRadiusKm: Number(params?.radius) || 300,
              maxPages: pagesForMode(params?.mode),
            })
            if (typeof exchange.requests === "number") exchangeRequests += exchange.requests
            else exchangeRequestCountKnown = false
            if (exchange.blocked)
              exchangeErrorCode = exchange.httpStatus ? `http_${exchange.httpStatus}` : exchange.blocked
            exchangeOk ||= !exchange.blocked || exchange.pages > 0
            exchangeFound += exchange.loads.length
            exchangePageLimitReached ||= exchange.pageLimitReached === true
            exchangeLoads = exchangeLoads.concat(exchange.loads)
            if (exchange.blocked === "disabled") exchangeDisabled = true
            else if (exchange.warnings?.length) errors.push(...exchange.warnings)
            if (exchange.blocked) break
          } catch (error) {
            console.error("[scanAtiLoads] общая биржа не ответила:", error)
            exchangeRequestCountKnown = false
            exchangeErrorCode = "other"
            errors.push("Общая биржа ATI не ответила для одного из регионов.")
          }
        }
      }
    }

    if (!boardOk && !exchangeOk) {
      return {
        success: false,
        error: errors.join(" ") || (exchangeDisabled ? "Поиск сайта ATI отключён." : "Источники ATI не ответили."),
        errors,
        exchangeDisabled,
        sourceStats: {
          boards: {
            calls: source === "exchange" ? 0 : boardsCalls,
            received: null,
            outsideRegion: null,
            missingIdentity: null,
            repeatedIdentity: null,
            filtered: null,
            selected: null,
            written: null,
            errorCode: boardsErrorCode,
          },
          exchange: {
            calls: source === "boards" ? 0 : exchangeRequestCountKnown ? exchangeRequests : null,
            received: null,
            outsideRegion: null,
            missingIdentity: null,
            repeatedIdentity: null,
            filtered: null,
            selected: null,
            written: null,
            errorCode: exchangeErrorCode,
          },
        },
      }
    }

    // Биржа уже отфильтровала результаты на сервере по региону/радиусу. Для
    // площадок сравниваем регион ОБОИХ концов, а не только областной центр.
    const regionIds = new Set(profileCityIds.filter((id) => ATI_REGION_NAMES[id]))
    const matchesBoardRegion = (load: any) => {
      if (profileCityIds.length === 0) return true
      const fromKey = normalizeLoadFromToCityKey(load)
      const toKey = normalizeLoadToCityKey(load)
      if ((fromKey && cityKeys.includes(fromKey)) || (toKey && cityKeys.includes(toKey))) return true
      for (const loc of [load.loading?.location, load.unloading?.location]) {
        const region = regionFromText(loc?.region || loc?.region_name || "")
        if (region && regionIds.has(region.id)) return true
      }
      return false
    }
    const boardCandidates = boardLoads.filter(matchesBoardRegion)
    const funnel = {
      boardsReceived: boardLoads.length,
      boardsOutsideProfile: boardLoads.length - boardCandidates.length,
      exchangeMapped: exchangeLoads.length, // already deduplicated within each query
      missingIdentity: 0,
      repeatedIdentity: 0,
      filtered: 0,
      selected: 0,
    }
    const counters = {
      boards: { missingIdentity: 0, repeatedIdentity: 0, filtered: 0 },
      exchange: { missingIdentity: 0, repeatedIdentity: 0, filtered: 0 },
    }
    const picked: any[] = []
    const boardPicked: any[] = []
    const exchangePicked: any[] = []
    // Source is assigned by the server's response path, not by item fields.
    // Select each source before the legacy merge/deduplication.
    for (const [sourceRows, target, detail] of [
      [boardCandidates, boardPicked, counters.boards],
      [exchangeLoads, exchangePicked, counters.exchange],
    ] as const) {
      for (const load of sourceRows) {
        const id = typeof load?.id === "string" && load.id.trim() ? load.id : ""
        if (!id) {
          funnel.missingIdentity += 1
          detail.missingIdentity += 1
          continue
        }
        if (seenIds.has(id)) {
          funnel.repeatedIdentity += 1
          detail.repeatedIdentity += 1
          continue
        }
        if (addIfNew(load, customFilters, seenIds)) {
          picked.push(load)
          target.push(load)
        } else {
          funnel.filtered += 1
          detail.filtered += 1
        }
      }
    }
    funnel.selected = picked.length

    let created: number, updated: number
    if (process.env.ATI_BOARDS_OBSERVATIONS === "1") {
      const boardsSaved = await saveBoardsWithUnavailableFallback({ ...boardsContext, loads: boardPicked })
      const exchangeSaved = await saveUnverifiedCache(exchangePicked, organizationId, boardsContext)
      created = boardsSaved.created + exchangeSaved.created
      updated = boardsSaved.updated + exchangeSaved.updated
    } else {
      ;({ created, updated } = await saveToCache(picked, organizationId))
    }
    return {
      success: true,
      partial: errors.length > 0,
      count: created,
      updated,
      found: picked.length,
      errors,
      boards: boards.length,
      exchangeFound,
      exchangeDisabled,
      // Counts are scoped to this execution, not a claim about ATI's total.
      // Updated counts writes, not distinct changed records.
      funnel: { ...funnel, created, updated },
      sourceStats: {
        boards: {
          calls: source === "exchange" ? 0 : boardsCalls,
          received: boardOk ? boardLoads.length : null,
          outsideRegion: funnel.boardsOutsideProfile,
          ...counters.boards,
          selected: boardPicked.length,
          written: source === "boards" ? created + updated : null,
          errorCode: source === "exchange" || boardOk ? null : boardsErrorCode,
        },
        exchange: {
          calls: source === "boards" ? 0 : exchangeRequestCountKnown ? exchangeRequests : null,
          received: exchangeOk ? exchangeLoads.length : null,
          outsideRegion: 0,
          ...counters.exchange,
          selected: exchangePicked.length,
          written: source === "exchange" ? created + updated : null,
          errorCode: exchangeErrorCode,
        },
      },
      coverageLimited: exchangePageLimitReached,
      completeness: {
        boards: boardOk ? "unknown" : "unavailable",
        exchange: exchangeDisabled ? "disabled" : exchangeOk ? "unknown" : "unavailable",
      },
    }
  } catch (e: any) {
    console.error("[scanAtiLoads] Fatal error:", e)
    return { success: false, error: e.message || "ATI scan failed" }
  }
}

/** Город выгрузки из ответа ATI (пара к normalizeLoadFromToCityKey). */
function normalizeLoadToCityKey(load: any): string | null {
  const locTo = load.unloading?.location
  const city = locTo?.city || locTo?.cityName || null
  const region = locTo?.region || locTo?.region_name || ""
  const route = city ? (region ? `${city}, ${region}` : city) : null
  return makeCityKey(route)
}

/**
 * Ручной поиск: те же грузы площадок организации + фильтры по городу
 * погрузки/выгрузки и параметрам (цена, вес, расстояние) по ответу.
 */
/**
 * Живой поиск по площадкам: «Откуда / Куда / радиус / вес».
 *
 * Гео-фильтр — как на сайте ATI: точное совпадение города ИЛИ попадание
 * точки груза в радиус от центра запрошенного города. Раньше работало
 * только точное совпадение, и запрос «Ярославль» не находил груз,
 * выгружающийся в Корюково (8 км от Ярославля), — город в грузе назван
 * иначе. Радиус из интерфейса при этом молча игнорировался.
 */
async function manualSearch(
  params: any,
  filters: ScanFilters,
  token: string,
  organizationId: string,
  seenIds: Set<string>,
  boardsContext: { organizationId: string; connectionGeneration: string; startedAt: Date }
) {
  const fromCityKey = normalizeGeoToCityKey(params.fromGeo)
  const toCityKey = normalizeGeoToCityKey(params.toGeo)
  const fromRadiusKm = Math.max(0, Number(params.fromRadius) || 0)
  const toRadiusKm = Math.max(0, Number(params.toRadius) || 0)

  // Центры городов запроса: без них радиус не с чем сравнивать. Геокодер
  // общий, с постоянным кэшем (GeoCache) — повторный вопрос бесплатный.
  const geoName = (geo: any): string | null => {
    if (!geo) return null
    const name = geo.fullName || geo.name || null
    return name ? String(name).trim() : null
  }
  const fromName = geoName(params.fromGeo)
  const toName = geoName(params.toGeo)
  const geoQueries = [fromName, toName].filter((v): v is string => Boolean(v))
  const geoPoints =
    geoQueries.length > 0 ? await geocodeAddresses(geoQueries) : new Map<string, { lat: number; lng: number } | null>()
  const centerOf = (name: string | null) => (name ? (geoPoints.get(name) ?? null) : null)

  const fromQuery: GeoQuery = {
    cityKey: fromCityKey,
    center: centerOf(fromName),
    radiusKm: fromRadiusKm,
  }
  const toQuery: GeoQuery = {
    cityKey: toCityKey,
    center: centerOf(toName),
    radiusKm: toRadiusKm,
  }

  const rawLoads = await fetchLoadsByBoards(token, organizationId)
  const cities = await resolveAtiCities(collectCityIds(rawLoads))
  const loads = rawLoads.map((load) => mapBoardsLoad(load, cities))
  const allLoads: any[] = []
  let byCity = 0
  let byRadius = 0
  for (const load of loads) {
    const match = loadMatchesGeo(load, fromQuery, toQuery)
    if (!match.ok) continue
    if (match.fromReason === "city" || match.toReason === "city") byCity += 1
    else byRadius += 1
    if (addIfNew(load, filters, seenIds)) allLoads.push(load)
  }

  const {
    rows: saved,
    created,
    updated,
  } = process.env.ATI_BOARDS_OBSERVATIONS === "1"
    ? await saveBoardsWithUnavailableFallback({ ...boardsContext, loads: allLoads })
    : await saveToCache(allLoads, organizationId)
  return {
    success: true,
    count: created,
    updated,
    found: allLoads.length,
    loads: saved,
    requests: 1,
    // Честная расшифровка выдачи: сколько нашли по городу, сколько — по радиусу
    matched: { byCity, byRadius },
    // Центр не нашёлся — радиус не применился, и это надо сказать словами
    // Предупреждаем ТОЛЬКО если город запрошен, но его центр не нашёлся:
    // пустое поле «Откуда» — это не ошибка, радиус там и не нужен.
    geoWarning:
      fromQuery.cityKey && fromRadiusKm > 0 && !fromQuery.center
        ? "Не удалось определить центр города «Откуда» — искали только по точному названию"
        : toQuery.cityKey && toRadiusKm > 0 && !toQuery.center
          ? "Не удалось определить центр города «Куда» — искали только по точному названию"
          : null,
  }
}

/**
 * Живой поиск по ОБЩЕЙ бирже (тот же поиск, что на loads.ati.su).
 *
 * Отличие от manualSearch (площадки): город задаётся идентификатором ATI,
 * гео-фильтр берёт на себя сайт — радиус работает по-настоящему, а не по
 * совпадению названий. Ответ сразу с именем фрахтователя.
 *
 * Город запроса: id приходит из гео-подсказки (/api/ati/geo). Если id нет,
 * пробуем найти его в справочнике городов по названию — иначе биржа не поймёт
 * фильтр, и лучше сказать об этом словами, чем молча вернуть всю Россию.
 */
async function exchangeManualSearch(
  params: any,
  filters: ScanFilters,
  token: string,
  organizationId: string,
  seenIds: Set<string>,
  boardsContext: { connectionGeneration: string }
) {
  const fromId = Number(params?.fromCityId ?? params?.fromGeo?.id) || 0
  const toId = Number(params?.toCityId ?? params?.toGeo?.id) || 0
  const fromName = params?.fromGeo?.name || params?.fromGeo?.fullName || ""
  const toName = params?.toGeo?.name || params?.toGeo?.fullName || ""

  const fromCityId = fromId || findCityIdByName(fromName)
  const toCityId = toId || findCityIdByName(toName)

  if (!fromCityId && !toCityId) {
    return {
      success: false,
      error: "Не удалось определить город для поиска по бирже — уточните его в подсказках",
    }
  }

  const exchange = await guardedExchangeSearch(token, organizationId, {
    fromCityId,
    // Название — запасной путь: если id города не нашлось в старом списке,
    // поиск резолвит город в РЕГИОН через официальный словарь ATI. Так
    // живой поиск работает у организации с любой базой.
    fromCityName: fromCityId ? null : fromName || null,
    toCityId,
    fromRadiusKm: Number(params?.fromRadius) || 0,
    toRadiusKm: Number(params?.toRadius) || 0,
    maxPages: Number(params?.maxPages) || 20,
    pageStart: Number(params?.pageStart) || 1,
  })

  if (exchange.blocked && exchange.pages === 0) {
    return {
      success: false,
      error: exchange.warnings?.[0] ?? "Поиск сайта ATI приостановлен.",
      blocked: exchange.blocked,
    }
  }
  const picked: any[] = []
  for (const load of exchange.loads) {
    if (addIfNew(load, filters, seenIds)) picked.push(load)
  }
  const pageStartUsed = Math.max(1, Number(params?.pageStart) || 1)
  // Попросили продолжение, а биржа не отдала ни одного груза — значит
  // страницы кончились. Без этого признака экран показывает кнопку
  // «Показать ещё», которая возвращает пустоту, и выдаёт это за результат
  // результатом. Биржа обещает totalItems, но страницы отдаёт не все.
  const exhausted = pageStartUsed > 1 && exchange.loads.length === 0 && !exchange.warnings?.length

  const { rows: saved, created, updated } = await saveUnverifiedCache(picked, organizationId, boardsContext)
  return {
    success: true,
    count: created,
    updated,
    found: picked.length,
    loads: saved,
    requests: exchange.requests,
    source: "exchange" as const,
    // Сколько грузов биржа обещает по этому фильтру — честный масштаб
    totalItems: exchange.totalItems,
    pages: exchange.pages,
    // До какой страницы дошли — следующим нажатием идём глубже
    nextPageStart: pageStartUsed + exchange.pages,
    exhausted,
    coverageLimited: exchange.pageLimitReached,
    flags: exchange.flags,
    errors: exchange.warnings ?? [],
    partial: Boolean(exchange.warnings?.length),
  }
}

/**
 * id города ATI по названию — из того же справочника, что использует гео.
 * Нужно, когда интерфейс прислал только текст («Ярославль»).
 */
function findCityIdByName(name: unknown): number | null {
  const text = String(name ?? "")
    .trim()
    .toLowerCase()
  if (!text) return null
  const first = text.split(",")[0].trim()
  const hit = CITIES.find((city: any) => {
    const cityName = city.name.toLowerCase()
    return cityName === first || cityName === text || cityName.startsWith(`${first} `)
  })
  return hit ? hit.atiId : null
}

/** Record only allowlisted aggregate diagnostics; a failed audit write never
 * converts a failed scan into success or prevents the underlying scan. */
export async function scanAtiLoads(params?: any) {
  const result = await performAtiScan(params)
  const organizationId = typeof params?.organizationId === "string" ? params.organizationId : ""
  const source =
    params?.source === "exchange" || params?.source === "both"
      ? params.source
      : params?.manualMode
        ? "boards"
        : params?.source === "boards"
          ? "boards"
          : "both"
  const diagnosticsSaved = organizationId ? await saveScanSummary(organizationId, summarizeScan(result, source)) : false
  return { ...result, diagnosticsSaved }
}

// =============================================================================
// СОХРАНЕНИЕ В КЭШ (без rawJson и без контактов)
// =============================================================================

/** Only absence of the two new tables is recoverable. Never treat a missing
 * legacy table, permissions error, or revoked scope as an availability issue. */
export function isMissingBoardObservationStorage(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const e = error as {
    code?: unknown
    message?: unknown
    meta?: { table?: unknown; code?: unknown; message?: unknown }
  }
  const detail = [e.message, e.meta?.table, e.meta?.message].filter((x) => typeof x === "string").join(" ")
  if (!/\b(?:AtiBoardsAccessScope|ExternalLoadObservation)\b/i.test(detail)) return false
  if (e.code === "P2021") return true
  return (
    (e.code === "P2010" || e.code === "42P01" || e.meta?.code === "42P01" || e.code === undefined) &&
    /relation[\s\S]*does not exist/i.test(detail)
  )
}

export async function saveBoardsWithUnavailableFallback(context: {
  organizationId: string
  connectionGeneration: string
  startedAt: Date
  loads: readonly unknown[]
}) {
  try {
    return await saveBoardObservations(context)
  } catch (error) {
    if (!isMissingBoardObservationStorage(error)) throw error
    // No new observation or scope is invented. The old cache path locks the
    // current connection generation before persisting and hides old contacts.
    console.warn("[ATI] Наблюдения недоступны: требуется обновление базы; сбор продолжен без наблюдений.")
    return saveUnverifiedCache([...context.loads], context.organizationId, context)
  }
}

/** The unverified source never receives boards provenance. When observations
 * are enabled, reject responses from a replaced/disconnected connection before
 * they can modify even the legacy cache. No extra provider calls are made. */
async function saveUnverifiedCache(
  loads: unknown[],
  organizationId: string,
  context: { connectionGeneration: string }
) {
  if (process.env.ATI_BOARDS_OBSERVATIONS !== "1") return saveToCache(loads, organizationId)
  if (!loads.length) return { rows: [], created: 0, updated: 0 }
  if (!context.connectionGeneration) throw new Error("unverified_connection_missing")
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const locked = await tx.atiConnection.updateMany({
      where: { id: context.connectionGeneration, organizationId, status: "active" },
      data: { status: "active" },
    })
    if (locked.count !== 1) throw new Error("unverified_connection_changed")
    return saveToCache(loads, organizationId, tx)
  })
}

async function saveToCache(
  rawLoads: any[],
  organizationId: string,
  db: Pick<Prisma.TransactionClient, "atiCache"> = prisma
): Promise<{ rows: any[]; created: number; updated: number }> {
  const now = new Date()
  if (rawLoads.length === 0) return { rows: [], created: 0, updated: 0 }

  // Один запрос вместо запроса на каждый груз: сбор региона тянет сотни
  // грузов, и поштучный findFirst превращал сбор в трехминутное ожидание.
  const ids = rawLoads.map((item) => String(item.id))
  // org-audit: ok — строки ищутся в накопленной базе своей организации
  const existingRows = await db.atiCache.findMany({
    where: { organizationId, atiLoadId: { in: ids } },
  })
  const existingById = new Map(existingRows.map((row: any) => [row.atiLoadId, row]))

  const toCreate: any[] = []
  const toUpdate: any[] = []

  for (const item of rawLoads) {
    const atiId = String(item.id)
    const existing = existingById.get(atiId)
    const isExchange = item.source === "exchange"

    if (existing) {
      // Не переписываем взятые в работу/архивированные грузы и контакты.
      if (existing.status !== "new") continue
      const parsedRate = parseAtiRate(item.rate)
      const priceType = item.rate?.priceNds
        ? "with_nds"
        : item.rate?.priceNoNds
          ? "without_nds"
          : item.rate?.price
            ? "unknown"
            : null
      let oldPoints: { fromPoint?: unknown; toPoint?: unknown; source?: string; contactId?: number | null } = {}
      try {
        oldPoints = JSON.parse(existing.rawJson || "{}") || {}
      } catch {
        /* старый формат */
      }
      // Координаты относятся к прежнему пункту; при смене адреса нельзя
      // незаметно переносить их на новый, если источник новых точек не дал.
      const updatedRoute = (loc: any) => {
        const city = loc?.city || loc?.cityName
        return city ? cityWithRegion(city, loc.region || loc.region_name || "") : null
      }
      const routeFrom = updatedRoute(item.loading?.location)
      const routeTo = updatedRoute(item.unloading?.location)
      const rawJson = JSON.stringify({
        ...oldPoints,
        fromPoint: keepCachePoint(item.loading?.point, oldPoints.fromPoint, routeFrom, existing.routeFrom),
        toPoint: keepCachePoint(item.unloading?.point, oldPoints.toPoint, routeTo, existing.routeTo),
        source: isExchange ? "exchange" : (oldPoints.source ?? "boards"),
        // Only official boards have a documented contact ID. Never guess one.
        contactId: isExchange ? null : (item.contactId ?? null),
      })
      const identity = cacheContactIdentity(
        existing.firmId,
        oldPoints.contactId,
        item.firm?.id,
        isExchange ? null : item.contactId
      )
      const loadingDate = parseCacheDate(item.loading?.firstDate)
      const incomingDistance = Number(item.route?.distance)
      const distanceKnown = Number.isFinite(incomingDistance) && incomingDistance > 0
      const previousRoute: { routeFrom?: string | null; routeTo?: string | null } = existing
      const routeChanged = Boolean(
        (routeFrom && routeFrom !== previousRoute.routeFrom) || (routeTo && routeTo !== previousRoute.routeTo)
      )
      const samePoint = (a: unknown, b: unknown) =>
        isUsablePoint(a) && isUsablePoint(b) && a.lat === b.lat && a.lng === b.lng
      // City names alone cannot prove that a route is unchanged. Preserve an
      // older distance only when both actual endpoint coordinates agree.
      const sameRoute =
        !routeChanged &&
        samePoint(item.loading?.point, oldPoints.fromPoint) &&
        samePoint(item.unloading?.point, oldPoints.toPoint)
      const incomingWeight = Number(item.load?.weight)
      const weightKnown = Number.isFinite(incomingWeight) && incomingWeight > 0
      // Отсутствующая или снятая ставка не должна оставаться подтверждённой.
      const priceRaw = parsedRate.raw == null ? null : String(parsedRate.raw)
      toUpdate.push({
        id: existing.id,
        data: {
          scannedAt: now,
          ...(routeFrom ? { routeFrom, routeFromId: makeCityKey(routeFrom) } : {}),
          ...(routeTo ? { routeTo, routeToId: makeCityKey(routeTo) } : {}),
          ...(distanceKnown ? { distance: Math.round(incomingDistance) } : sameRoute ? {} : { distance: null }),
          weight: weightKnown ? Math.round(incomingWeight * 1000) : null,
          ...(item.load?.volume != null ? { volume: item.load.volume } : {}),
          ...(item.load?.cargoType ? { cargoType: item.load.cargoType } : {}),
          ...(item.truck?.carTypes?.length ? { truckType: item.truck.carTypes.join(", ") } : {}),
          ...(item.truck?.loadingTypes?.length ? { loadingType: item.truck.loadingTypes.join(", ") } : {}),
          ...(loadingDate ? { loadingDate, expiresAt: new Date(loadingDate.getTime() + 2 * 24 * 60 * 60 * 1000) } : {}),
          price: parsedRate.amountRub,
          priceStatus: parsedRate.status,
          priceRaw,
          priceType,
          vatIncluded: parsedRate.vatIncluded,
          firmId: identity.firmId,
          firmName: item.firm?.name ?? existing.firmName,
          ...(identity.contactChanged ? { contactPhone: null, contactName: null } : {}),
          rawJson,
        },
      })
      continue
    }

    const locFrom = item.loading?.location
    const locTo = item.unloading?.location
    const fromCity = locFrom?.city || locFrom?.cityName || "N/A"
    const fromRegion = locFrom?.region || locFrom?.region_name || ""
    const toCity = locTo?.city || locTo?.cityName || "N/A"
    const toRegion = locTo?.region || locTo?.region_name || ""
    const routeFrom = cityWithRegion(fromCity, fromRegion)
    const routeTo = cityWithRegion(toCity, toRegion)
    const fromKey = makeCityKey(routeFrom)
    const toKey = makeCityKey(routeTo)

    // Цена и её статус — из общего разбора (lib/pricing/status.ts).
    // В базу пишется и сумма (0 при «не указана»), и статус, и СЫРОЕ значение:
    // без последнего «договорная» и битый формат терялись безвозвратно, и
    // потом нельзя было ни перепроверить, ни показать источник.
    const parsedRate = parseAtiRate(item.rate)
    const price = parsedRate.amountRub
    const priceType: "with_nds" | "without_nds" | "unknown" | null = item.rate?.priceNds
      ? "with_nds"
      : item.rate?.priceNoNds
        ? "without_nds"
        : item.rate?.price
          ? "unknown"
          : null

    const loadingDate = parseCacheDate(item.loading?.firstDate)

    const incomingDistance = Number(item.route?.distance)
    const incomingWeight = Number(item.load?.weight)
    const distance = Number.isFinite(incomingDistance) && incomingDistance > 0 ? Math.round(incomingDistance) : null
    const weight = Number.isFinite(incomingWeight) && incomingWeight > 0 ? Math.round(incomingWeight * 1000) : null
    // TTL: 2 дня от даты загрузки, иначе от времени наблюдения.
    const ttlSource = loadingDate ?? now
    const expiresAt = new Date(ttlSource.getTime() + 2 * 24 * 60 * 60 * 1000)

    toCreate.push({
      organizationId,
      atiLoadId: atiId,
      routeFrom,
      routeFromId: fromKey,
      routeTo,
      routeToId: toKey,
      distance,
      weight,
      volume: item.load?.volume || null,
      cargoType: item.load?.cargoType || "Груз",
      truckType: item.truck?.carTypes?.join(", ") || null,
      loadingType: item.truck?.loadingTypes?.join(", ") || null,
      price: Math.round(price),
      priceType: priceType || undefined,
      priceStatus: parsedRate.status,
      vatIncluded: parsedRate.vatIncluded,
      priceRaw:
        parsedRate.raw === null || parsedRate.raw === undefined
          ? null
          : typeof parsedRate.raw === "string"
            ? parsedRate.raw
            : String(parsedRate.raw),
      firmId: item.firm?.id ? String(item.firm.id) : null,
      firmName: item.firm?.name || "Частник",
      loadingDate,
      status: "new",
      contactName: null,
      contactPhone: null,
      note: null,
      // Точные координаты точек погрузки/выгрузки: помощник берёт по ним
      // грузы "по пути" (геокодер мелкие сёла не знает)
      rawJson: JSON.stringify({
        fromPoint: item.loading?.point ?? null,
        toPoint: item.unloading?.point ?? null,
        // Откуда груз: общая биржа или площадка организации.
        source: isExchange ? "exchange" : "boards",
        contactId: isExchange ? null : (item.contactId ?? null),
      }),
      scannedAt: now,
      expiresAt,
    })
  }

  // Новые грузы — одним запросом. Дубл внутри пачки (биржа иногда отдаёт
  // один груз дважды) отсекаем по atiLoadId, иначе createMany упадёт.
  const seen = new Set<string>()
  const uniqueCreate = toCreate.filter((row) => {
    if (seen.has(row.atiLoadId)) return false
    seen.add(row.atiLoadId)
    return true
  })
  let createdCount = 0
  let updatedCount = 0
  const CHUNK = 50
  for (let i = 0; i < uniqueCreate.length; i += CHUNK) {
    const chunk = uniqueCreate.slice(i, i + CHUNK)
    try {
      const inserted = await db.atiCache.createMany({ data: chunk })
      createdCount += inserted.count
    } catch (error) {
      // Гонка по уникальному ключу не должна терять остальные грузы. Другие
      // ошибки записи нельзя выдавать за дубликат или успешный сбор.
      if ((error as { code?: string }).code !== "P2002") throw error
      for (const row of chunk) {
        try {
          await db.atiCache.create({ data: row })
          createdCount += 1
        } catch (rowError) {
          if ((rowError as { code?: string }).code !== "P2002") throw rowError
        }
      }
    }
  }
  for (const row of toUpdate) {
    const updated = await db.atiCache.updateMany({
      where: { id: row.id, organizationId, status: "new" },
      data: row.data,
    })
    updatedCount += updated.count
  }

  // Возвращаем строку на КАЖДЫЙ входной груз, в исходном порядке.
  // Возвращать только что созданные записи нельзя: при повторном поиске по
  // уже собранному региону грузы все в кэше, и помощник получал бы пустой
  // список — найденное пропадало прямо из ответа.
  const createdIds = uniqueCreate.map((row) => row.atiLoadId)
  const updatedIds = toUpdate.map((row) => row.id)
  const byAtiId = new Map<string, any>((existingRows as any[]).map((row) => [row.atiLoadId, row]))
  const updatedById = new Map<string, any>()
  if (createdIds.length > 0) {
    // org-audit: ok — только что созданные строки своей организации
    const created = await db.atiCache.findMany({
      where: { organizationId, atiLoadId: { in: createdIds } },
    })
    for (const row of created as any[]) byAtiId.set(row.atiLoadId, row)
  }
  if (updatedIds.length > 0) {
    const updated = await db.atiCache.findMany({ where: { id: { in: updatedIds } } })
    for (const row of updated as any[]) updatedById.set(row.id, row)
  }

  const result: any[] = []
  for (const item of rawLoads) {
    const row = byAtiId.get(String(item.id))
    if (!row) continue
    result.push(decorateCacheRow(updatedById.get(row.id) ?? row))
  }
  return { rows: result, created: createdCount, updated: updatedCount }
}

/**
 * Строка кэша → удобный для интерфейса вид: точки погрузки/выгрузки и
 * источник груза достаются из rawJson. Нужно, чтобы живой поиск отдавал
 * грузы сразу пригодными для сборщика маршрутов, а не «сырой» json.
 */
function decorateCacheRow(row: any): any {
  if (!row || typeof row !== "object") return row
  let fromPoint: { lat: number; lng: number } | null = null
  let toPoint: { lat: number; lng: number } | null = null
  let source: "boards" | "exchange" | "cargomart" | null = null
  if (typeof row.rawJson === "string") {
    try {
      const parsed: unknown = JSON.parse(row.rawJson)
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const data = parsed as Record<string, unknown>
        if (isUsablePoint(data.fromPoint)) fromPoint = { lat: data.fromPoint.lat, lng: data.fromPoint.lng }
        if (isUsablePoint(data.toPoint)) toPoint = { lat: data.toPoint.lat, lng: data.toPoint.lng }
        if (data.source === "boards" || data.source === "exchange" || data.source === "cargomart") source = data.source
      }
    } catch {
      /* битый rawJson — отдаём без точек и подтверждённого источника */
    }
  }
  const { rawJson: _rawJson, ...rest } = row
  return {
    ...rest,
    contactPhone: historicalAtiContact(),
    contactName: null,
    fromPoint,
    toPoint,
    source,
    firmUrl: atiFirmUrl(rest.firmId),
  }
}

/**
 * Ссылка на «Паспорт фирмы» в ATI — там телефон фрахтователя виден.
 *
 * Зачем ссылка, а не телефон в интерфейсе: ATI.SU делает замечания за
 * автоматический сбор контактных данных, и API контакты фрахтователя не
 * отдаёт (проверено: /firms/{id}, /firms/{id}/contacts, /loads/{id}/contacts
 * — все 404). Поэтому телефон логист смотрит на самом ATI, куда его
 * авторизованным пускает. Ссылка честная и всегда рабочая, в отличие от
 * кнопки, которая отвечала 502.
 */
export function atiFirmUrl(firmId: unknown): string | null {
  const id = String(firmId ?? "").trim()
  if (!id) return null
  return `https://ati.su/firms/${id}/info`
}

// =============================================================================
// ПОИСК ПО ЛОКАЛЬНОЙ БАЗЕ
// =============================================================================

export async function getAtiCache(params: any) {
  const {
    status = "new",
    search,
    limit = 50,
    offset = 0,
    minPrice,
    maxPrice,
    minDistance,
    maxDistance,
    minPricePerKm,
    sortBy = "scannedAt",
    sortOrder = "desc",
  } = params

  // org-audit: ok — накопленная база у каждой организации своя (organizationId
  // приходит из проверенной сессии, а не из тела запроса)
  const where: any = { status, organizationId: params.organizationId ?? null }

  if (search) {
    where.OR = [
      { routeFrom: { contains: search } },
      { routeTo: { contains: search } },
      { firmName: { contains: search } },
    ]
  }

  if (minPrice) {
    where.price = { ...(where.price || {}), gte: Number(minPrice) || 0 }
  }
  if (maxPrice) {
    where.price = { ...(where.price || {}), lte: Number(maxPrice) || 0 }
  }

  if (minDistance) {
    where.distance = { ...(where.distance || {}), gte: Number(minDistance) || 0 }
  }
  if (maxDistance) {
    where.distance = { ...(where.distance || {}), lte: Number(maxDistance) || 0 }
  }

  const orderBy: any = {}
  const order: "asc" | "desc" = sortOrder === "asc" ? "asc" : "desc"

  if (sortBy === "price") {
    orderBy.price = order
  } else if (sortBy === "distance") {
    orderBy.distance = order
  } else if (sortBy === "loadingDate") {
    orderBy.loadingDate = order
  } else {
    orderBy.scannedAt = order
  }

  let items = await prisma.atiCache.findMany({
    where,
    skip: offset,
    take: limit * 3,
    orderBy,
    // Preserve the existing AtiCache response fields without exposing future
    // internal columns; rawJson is consumed by decorateCacheRow, never returned.
    select: {
      id: true,
      organizationId: true,
      atiLoadId: true,
      routeFrom: true,
      routeFromId: true,
      routeTo: true,
      routeToId: true,
      distance: true,
      weight: true,
      volume: true,
      cargoType: true,
      truckType: true,
      loadingType: true,
      price: true,
      priceType: true,
      priceStatus: true,
      priceRaw: true,
      paymentType: true,
      vatIncluded: true,
      loadingDate: true,
      unloadingDate: true,
      firmId: true,
      firmName: true,
      contactName: true,
      contactPhone: true,
      note: true,
      rawJson: true,
      status: true,
      aiScore: true,
      aiReason: true,
      scannedAt: true,
      expiresAt: true,
    },
  })

  if (minPricePerKm) {
    const minPpk = Number(minPricePerKm) || 0
    items = items.filter((item: any) => {
      const distance = item.distance || 0
      const price = item.price || 0
      if (!distance || !price) return false
      const ppk = Math.round(price / distance)
      return ppk >= minPpk
    })
  }

  const sliced = items.slice(0, limit)
  const total = await prisma.atiCache.count({ where })

  return {
    // Каждую строку оформляем: точки погрузки/выгрузки, источник и ссылка
    // на паспорт фирмы. Без этого интерфейс не знает ни откуда груз, ни
    // где смотреть телефон фрахтователя.
    items: sliced.map((row: any) => decorateCacheRow(row)),
    total,
    limit,
    offset,
    hasMore: offset + sliced.length < total,
  }
}

export async function getAtiStats(organizationId: string | null = null) {
  // org-audit: ok — все счётчики только по строкам своей организации
  const total = await prisma.atiCache.count({ where: { organizationId } })
  // «Взято в работу» — строки базы, на которые организация завела заказ
  // (Order.atiCacheId), плюс легас-строки, помеченные прежним «импортом».
  const legacyImported = await prisma.atiCache.count({
    where: { organizationId, status: "imported" },
  })
  const takenOrders = await prisma.order.findMany({
    where: { organizationId, atiCacheId: { not: null } },
    select: { atiCacheId: true },
    distinct: ["atiCacheId"],
  })
  const imported = takenOrders.length + legacyImported
  const expired = await prisma.atiCache.count({ where: { organizationId, status: "expired" } })
  const fresh = Math.max(0, total - imported - expired)

  const now = new Date()
  const soonThreshold = new Date(now.getTime() + 6 * 60 * 60 * 1000) // 6 часов
  const expiringSoon = await prisma.atiCache.count({
    where: {
      organizationId,
      status: "new",
      expiresAt: { lte: soonThreshold },
    },
  })

  return {
    total,
    new: fresh,
    imported,
    expired,
    expiringSoon,
  }
}

// =============================================================================
// ОЧИСТКА УСТАРЕВШИХ ЗАПИСЕЙ
// =============================================================================

export async function cleanExpiredCache() {
  const now = new Date()

  // 1. Удаляем "new" с истекшим TTL
  const deletedNew = await prisma.atiCache.deleteMany({
    where: {
      status: "new",
      expiresAt: { lt: now },
    },
  })

  // 2. Помечаем "expired" те imported, которым > 7 дней
  const expiredThreshold = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
  const markedExpired = await prisma.atiCache.updateMany({
    where: {
      status: "imported",
      scannedAt: { lt: expiredThreshold },
    },
    data: { status: "expired" },
  })

  // 3. Удаляем expired старше 30 дней
  const deleteThreshold = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
  const deletedExpired = await prisma.atiCache.deleteMany({
    where: {
      status: "expired",
      scannedAt: { lt: deleteThreshold },
    },
  })

  return {
    deletedNew: deletedNew.count,
    markedExpired: markedExpired.count,
    deletedExpired: deletedExpired.count,
  }
}

// =============================================================================
// ВЗЯТЬ ГРУЗ В РАБОТУ
// =============================================================================
//
// Прежняя функция importAtiLoadToOrder удалена намеренно: она помечала строку
// ОБЩЕЙ таблицы AtiCache как «imported», из-за чего груз исчезал из базы у всех
// остальных организаций, а заказ так и не создавался.
//
// Теперь «взять в работу» = POST /api/orders/from-cache: создаёт заказ своей
// организации на этапе «Поиск» и не меняет общую базу. Связь заказа со строкой
// базы хранится в Order.atiCacheId (уникально в рамках организации).

// =============================================================================
// ЭКСПОРТЫ
// =============================================================================

export function getCitiesList() {
  return CITIES
}

export { CITIES, ALL_HUB_IDS, DEFAULT_FILTERS }
export type { ScanFilters }
