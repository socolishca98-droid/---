// lib/ati/exchange-client.ts
// Клиент ОБЩЕЙ биржи ATI: поиск грузов по всей России.
//
// Зачем: официальный API ATI.SU отдаёт грузы ТОЛЬКО с площадок организации
// (метод /v1.0/loads/search/byboards; общая площадка в API исключена —
// «Искать можно только по площадкам, доступным вашей фирме»). Перевозчику,
// которого не пустили на площадки из-за низкого рейтинга, официальный API
// выдаёт ноль грузов, хотя на бирже их тысячи.
//
// Этот модуль обращается к тому же поиску, который использует сам сайт
// loads.ati.su в браузере, — с токеном и организацией самого пользователя.
// Проверено на бою: «Ярославль, радиус 300» → 2 963 груза (официальный API
// давал 0), без фильтра городов → 180 072 груза со всей России.
//
// Важно про аккуратность: лимит ATI — 10 запросов в секунду на контакт
// (правила API). Между страницами держим паузу, количество страниц за один
// сбор ограничено, поэтому мы не превращаемся в нагрузку на биржу.
//
// Модуль намеренно отдельный: официальный источник (lib/ati-client.ts,
// byboards) и общая биржа работают независимо и не мешают друг другу.

import { atiFetch } from "./http"
import {
  EXCHANGE_ITEMS_PER_PAGE,
  EXCHANGE_MAX_PAGES,
  EXCHANGE_SEARCH_URL,
  buildExchangeFilter,
  mapExchangeLoad,
  type ExchangeMappedLoad,
} from "./exchange-mapping"
import { fetchAtiRegions, findRegionByName } from "./regions"

/** Пауза между страницами, мс: правила ATI — не чаще 10 запросов в секунду. */
const PAUSE_BETWEEN_PAGES_MS = 350
// Per-instance safety brake. Serverless instances do not share this state.
const BLOCK_COOLDOWN_MS = 15 * 60 * 1000
const blockedUntil = new Map<string, number>()
export function exchangeEnabled(): boolean {
  return process.env.ATI_WEBAPI_ENABLED === "1"
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export type ExchangeSearchParams = {
  /**
   * id «откуда» в фильтре биржи. Это id РЕГИОНА, а не города: проверено
   * живьём, from:{id:88} — это Ярославская область (грузы со всей области,
   * потому радиус в фильтре и не влиял), from:{id:86} — Челябинская.
   */
  fromCityId?: number | null
  /** Название города базы — резолвится в регион через официальный словарь ATI */
  fromCityName?: string | null
  toCityId?: number | null
  fromRadiusKm?: number
  toRadiusKm?: number
  /** Сколько страниц обойти (по умолчанию — ограничение модуля) */
  maxPages?: number
  /** С какой страницы начать: обход «Собрать регион» уходит глубже с каждым нажатием */
  pageStart?: number
}

export type ExchangeSearchResult = {
  loads: ExchangeMappedLoad[]
  /** Сколько грузов биржа обещает по этому фильтру */
  totalItems: number
  /** Сколько грузов принадлежит «корневым» публикациям (без дублей) */
  rootCount: number
  pages: number
  requests: number
  /** Budget ended on a non-empty page; completeness is unknown, not proven incomplete. */
  pageLimitReached: boolean
  blocked?: "disabled" | "cooldown" | "auth" | "rate" | "captcha"
  httpStatus?: 401 | 403 | 429
  /** Часть страниц не удалось прочитать. */
  warnings?: string[]
  /** Признаки, которые сайт возвращает вместе с выдачей */
  flags: {
    loadBoardsNotAvailable?: unknown
    auctionsNotAvailable?: unknown
    isUserNotFullyRegistered?: boolean
  }
}

/**
 * Поиск по общей бирже: страницы → грузы во внутреннем формате.
 *
 * Ошибки сети не бросаем наружу исключением без нужды: экран должен сказать
 * словами, что не получилось, а не упасть.
 */
export async function searchExchange(
  token: string,
  organizationId: string,
  params: ExchangeSearchParams
): Promise<ExchangeSearchResult> {
  const stopped = (blocked: NonNullable<ExchangeSearchResult["blocked"]>, warning: string): ExchangeSearchResult => ({
    loads: [],
    totalItems: 0,
    rootCount: 0,
    pages: 0,
    requests: 0,
    pageLimitReached: false,
    flags: {},
    blocked,
    warnings: [warning],
  })
  if (!exchangeEnabled()) return stopped("disabled", "Поиск сайта ATI отключён администратором.")
  if ((blockedUntil.get(organizationId) ?? 0) > Date.now())
    return stopped("cooldown", "Поиск сайта ATI приостановлен после ограничения; повторите позже.")
  blockedUntil.delete(organizationId)
  let fromCityId = Number(params.fromCityId) || 0

  // Город задан названием — резолвим в РЕГИОН через официальный словарь ATI.
  // Так живой поиск работает для любой организации, а не только для 28
  // городов старого списка: у каждой компании свой регион базы.
  if (!fromCityId && params.fromCityName) {
    try {
      const regions = await fetchAtiRegions(token, organizationId)
      const region = findRegionByName(String(params.fromCityName), regions)
      if (region) fromCityId = region.id
    } catch (error) {
      console.error("[searchExchange] не удалось определить регион:", error)
    }
  }

  const filter = buildExchangeFilter({
    fromCityId,
    toCityId: params.toCityId,
    fromRadiusKm: params.fromRadiusKm,
    toRadiusKm: params.toRadiusKm,
  })

  const maxPages = Math.max(1, Math.min(Number(params.maxPages) || EXCHANGE_MAX_PAGES, EXCHANGE_MAX_PAGES))
  const loads: ExchangeMappedLoad[] = []
  const seen = new Set<string>()
  let totalItems = 0
  let rootCount = 0
  let pages = 0
  let requests = 0
  let pageLimitReached = false
  const warnings: string[] = []
  const flags: ExchangeSearchResult["flags"] = {}
  let blocked: ExchangeSearchResult["blocked"]
  let httpStatus: ExchangeSearchResult["httpStatus"]
  const stop = (reason: NonNullable<ExchangeSearchResult["blocked"]>, message: string) => {
    blocked = reason
    blockedUntil.set(organizationId, Date.now() + BLOCK_COOLDOWN_MS)
    warnings.push(message)
  }

  const pageStart = Math.max(1, Number(params.pageStart) || 1)
  for (let page = pageStart; page < pageStart + maxPages; page += 1) {
    // Заголовки — как у браузера на loads.ati.su: токен и в Authorization, и
    // в cookie sid (сайт присылает оба). Темп запросов держит atiFetch:
    // При 429 повторов нет: поиск прекращается и включается пауза.
    let res: Response
    try {
      res = await atiFetch(
        EXCHANGE_SEARCH_URL,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            Cookie: `sid=${token};`,
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0",
            Referer: "https://loads.ati.su/",
            Origin: "https://loads.ati.su",
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            exclude_geo_dicts: true,
            page,
            items_per_page: EXCHANGE_ITEMS_PER_PAGE,
            filter,
          }),
          cache: "no-store",
          signal: AbortSignal.timeout(25_000),
        },
        organizationId,
        { retry429: false }
      )
    } catch (error) {
      if (pages === 0) throw error
      warnings.push("Связь с биржей прервалась: сбор неполный.")
      break
    }
    requests += 1

    if (res.status === 401 || res.status === 403 || res.status === 429) {
      httpStatus = res.status
      stop(
        res.status === 429 ? "rate" : "auth",
        res.status === 429
          ? "Поиск сайта ATI ограничил запросы (429); повторите позже."
          : `Поиск сайта ATI отклонил доступ (${res.status}); проверьте подключение.`
      )
      break
    }
    if (!res.ok) {
      // Конец выборки, а не сбой: когда запрошена страница за последней,
      // ATI отвечает 404 (а не пустым списком). Раньше это бросало ошибку и
      // весь поиск обнулялся — диспетчер видел «0 грузов» при 85 реальных.
      // Поэтому на глубине просто заканчиваем обход и отдаём собранное.
      if (res.status === 404 && page > pageStart) break
      if (page > pageStart) {
        warnings.push("Общая биржа ответила не на все страницы: сбор неполный.")
        break
      }
      // Продолжение («Показать ещё»), ушедшее за последнюю страницу, — тот
      // же конец выборки, только сразу на первой запрошенной странице.
      // Живой замер «Ярославль → Казань»: биржа обещает 188 грузов, а
      // страницы кончаются на 11-й. Раньше продолжение отвечало ошибкой
      // «ATI не приняла условие поиска», хотя всё в порядке — выдача
      // просто кончилась. Для свежего поиска (pageStart = 1) 404 остаётся
      // ошибкой: там это действительно «биржа не приняла условие».
      if (res.status === 404 && pageStart > 1) break
      await res.text().catch(() => "")
      // Ошибку переводим на человеческий: логисту не нужен «unknown_server_error»
      // из чужого API. 4xx — почти всегда наш запрос (плохой город, снятый
      // доступ), 5xx — биржа прилегла. И то и другое чинится выбором города
      // из подсказок или повтором, поэтому так и говорим.
      throw new Error(
        res.status >= 500
          ? "Биржа ATI сейчас не отвечает. Попробуйте ещё раз через минуту."
          : "ATI не приняла условие поиска — выберите город из подсказок."
      )
    }

    if (res.headers?.get("content-type")?.toLowerCase().includes("text/html")) {
      const html = await res.text().catch(() => "")
      if (/captcha|капч|challenge-platform/i.test(html)) {
        stop("captcha", "Поиск сайта ATI запросил проверку; автоматический сбор приостановлен.")
        break
      }
      if (pages === 0) throw new Error("Биржа ATI вернула некорректный ответ.")
      warnings.push("Ответ одной из страниц биржи не прочитан: сбор неполный.")
      break
    }
    const data: any = await res.json().catch(() => null)
    const challenge =
      data &&
      typeof data === "object" &&
      (data.captcha === true ||
        typeof data.captcha === "string" ||
        (typeof data.error === "string" && /captcha|капч/i.test(data.error)))
    if (challenge) {
      stop("captcha", "Поиск сайта ATI запросил проверку; автоматический сбор приостановлен.")
      break
    }
    if (!data || !Array.isArray(data.loads)) {
      if (pages === 0) throw new Error("Биржа ATI вернула некорректный ответ.")
      warnings.push("Ответ одной из страниц биржи не прочитан: сбор неполный.")
      break
    }

    // Счётчики читаем с первой ПОЛУЧЕННОЙ страницы, а не с page === 1:
    // при продолжении обхода (pageStart) первая страница другая, и без этого
    // «всего по фильтру» показывалось бы нулём.
    if (pages === 0) {
      totalItems = Number(data.totalItems) || 0
      rootCount = Number(data.rootCount) || 0
      flags.loadBoardsNotAvailable = data.loadBoardsNotAvailable
      flags.auctionsNotAvailable = data.auctionsNotAvailable
      flags.isUserNotFullyRegistered = Boolean(data.isUserNotFullyRegistered)
    }

    const rows: any[] = Array.isArray(data.loads) ? data.loads : []
    pages += 1
    for (const row of rows) {
      const mapped = mapExchangeLoad(row)
      if (!mapped.id || seen.has(mapped.id)) continue
      seen.add(mapped.id)
      loads.push(mapped)
    }

    // Тариф ATI отдаёт около 10–12 грузов на страницу независимо от
    // items_per_page, поэтому «неполная страница» ещё не значит «конец»:
    // идём дальше, пока страница не окажется пустой.
    if (rows.length === 0) break
    if (page === pageStart + maxPages - 1) pageLimitReached = true
    if (page < pageStart + maxPages - 1) await sleep(PAUSE_BETWEEN_PAGES_MS)
  }

  return {
    loads,
    totalItems,
    rootCount,
    pages,
    requests,
    flags,
    warnings,
    pageLimitReached,
    ...(blocked ? { blocked } : {}),
    ...(httpStatus ? { httpStatus } : {}),
  }
}
