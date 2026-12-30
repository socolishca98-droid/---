// lib/routing/api.ts
//
// Контракт эндпоинта `POST /api/logist/routing/plan`: вход и выход.
//
// Зачем отдельным модулем. Всё, что стоит между ядром и логистом, — это разбор
// тела запроса и сборка ответа. Ошибка здесь не видна ни в тестах ядра, ни в
// аудите качества: ядро посчитает правильно, а экран получит не то. Пример из
// этой же работы: сервер отдавал по семь вариантов на машину — 143 КБ на пять
// машин и около 1,8 МБ в худшем случае, — а экран всё равно показывал три.
//
// Поэтому разбор запроса (ограничение значений, отбраковка мусора, момент
// расчёта) и сборка ответа (даты строками, ограничение вариантов, честный
// счётчик `variantsTotal`) живут здесь и проверяются отдельно.

import { parseRouteDeadline } from "./deadline"
import type { PlanResult, RoutePlan } from "./types"
import type { OptimizerOutput } from "./service"

/** Сколько грузов максимум берём из накопительной базы за один расчёт. */
export const POOL_LIMIT_MAX = 200
export const POOL_LIMIT_DEFAULT = 120
/** Горизонт планирования: от часа до двух недель. */
export const HORIZON_MAX_HOURS = 24 * 14
export const HORIZON_DEFAULT_HOURS = 72
/** Сколько идентификаторов принимаем в exclude/keep — защита от «запроса на мегабайт». */
export const IDS_MAX = 300
/** Сколько вариантов на машину отдаём экрану (он показывает не больше трёх). */
export const VARIANTS_PER_VEHICLE = 3
/**
 * Насколько «в прошлое» можно попросить расчёт. Дальше суток назад план
 * бессмыслен: машины уже не там, окна прошли.
 */
export const NOW_PAST_LIMIT_MS = 86_400_000

export type CandidateScope = "SELECTED_ONLY" | "ORG_CACHE_DISCOVERY"

export interface PlanRequest {
  /** Explicit scope; omitted preserves the legacy request contract. */
  candidateScope?: CandidateScope
  poolLimit: number
  horizonHours: number
  returnBy?: Date
  source: "ati" | "orders" | "both"
  now: Date
  excludeIds?: string[]
  keepIds?: string[]
  agreedPrices?: Array<{ id: string; amount: number }>
  vehicleId?: string
  selectedIds?: string[]
  contactableOnly?: boolean
  bodyOverrideIds?: string[]
  start?: { city: string; point: { lat: number; lng: number } }
  destination?: { city: string; point: { lat: number; lng: number } }
  startRadiusKm?: number
  detourKm?: number
  allowOneWay?: boolean
}

/**
 * Тело запроса → параметры расчёта.
 *
 * Правило одно: ни одно поле не может подменить данные. «Чьи грузы» и «чей
 * автопарк» берутся из сессии, а не из тела, поэтому здесь только размеры и
 * фильтры по СВОИМ данным. Всё, что не проходит проверку, заменяется
 * значением по умолчанию — молча, но предсказуемо: отказ на «poolLimit: -5» не
 * помогает логисту, а «взять 120» — помогает.
 */
export function parsePlanRequest(body: unknown, now: Date = new Date()): PlanRequest {
  const raw = body && typeof body === "object" ? (body as Record<string, unknown>) : {}

  const number = (value: unknown, fallback: number, min: number, max: number): number => {
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return fallback
    return Math.min(Math.max(Math.round(parsed), min), max)
  }

  const source: PlanRequest["source"] =
    raw.source === "ati" || raw.source === "orders" || raw.source === "both" ? raw.source : "both"

  // Момент расчёта передаётся для воспроизводимости (тесты, разбор случая).
  // «Позавчера» и «через год» — не воспроизводимость, а способ сломать план.
  let moment = now
  if (typeof raw.now === "string") {
    const parsed = new Date(raw.now)
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() >= now.getTime() - NOW_PAST_LIMIT_MS) {
      moment = parsed
    }
  }

  const idList = (value: unknown): string[] | undefined => {
    if (!Array.isArray(value)) return undefined
    return value.filter((item): item is string => typeof item === "string" && item.length > 0).slice(0, IDS_MAX)
  }

  // A malformed explicit selection must never become an unrestricted pool,
  // even when this parser is called outside the HTTP handler.
  const hasSelection = Object.prototype.hasOwnProperty.call(raw, "selectedIds")
  const validSelection =
    Array.isArray(raw.selectedIds) &&
    raw.selectedIds.every((item: unknown) => typeof item === "string" && item.trim().length > 0)
  const selectedIds = hasSelection ? (validSelection ? idList(raw.selectedIds) : []) : undefined

  const keepIds = idList(raw.keepIds)
  const kept = new Set(keepIds ?? [])
  const agreedPrices = Array.isArray(raw.agreedPrices)
    ? raw.agreedPrices.slice(0, IDS_MAX).flatMap((item: unknown) => {
        if (!item || typeof item !== "object") return []
        const value = item as Record<string, unknown>
        return typeof value.id === "string" &&
          kept.has(value.id) &&
          typeof value.amount === "number" &&
          Number.isSafeInteger(value.amount) &&
          value.amount > 0 &&
          value.amount <= 2147483647
          ? [{ id: value.id, amount: value.amount }]
          : []
      })
    : undefined

  const parsePlace = (value: unknown) => {
    const place = value && typeof value === "object" ? (value as Record<string, unknown>) : null
    const coords = place?.point && typeof place.point === "object" ? (place.point as Record<string, unknown>) : null
    const lat = coords?.lat,
      lng = coords?.lng
    return typeof place?.city === "string" &&
      place.city.trim() &&
      place.city.length <= 200 &&
      typeof lat === "number" &&
      Number.isFinite(lat) &&
      Math.abs(lat) <= 90 &&
      typeof lng === "number" &&
      Number.isFinite(lng) &&
      Math.abs(lng) <= 180 &&
      (lat !== 0 || lng !== 0)
      ? { city: place.city.trim(), point: { lat, lng } }
      : undefined
  }
  const start = parsePlace(raw.start)
  const destination = parsePlace(raw.destination)
  const optionalRadius = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 5000 ? v : undefined
  return {
    candidateScope:
      raw.candidateScope === "SELECTED_ONLY" || raw.candidateScope === "ORG_CACHE_DISCOVERY"
        ? raw.candidateScope
        : undefined,
    selectedIds,
    contactableOnly: raw.contactableOnly === true,
    bodyOverrideIds: idList(raw.bodyOverrideIds),
    start,
    destination,
    returnBy: parseRouteDeadline(raw.returnBy) ?? undefined,
    startRadiusKm: optionalRadius(raw.startRadiusKm),
    detourKm: optionalRadius(raw.detourKm),
    allowOneWay: typeof raw.allowOneWay === "boolean" ? raw.allowOneWay : undefined,
    poolLimit: number(raw.poolLimit, POOL_LIMIT_DEFAULT, 1, POOL_LIMIT_MAX),
    horizonHours: number(raw.horizonHours, HORIZON_DEFAULT_HOURS, 1, HORIZON_MAX_HOURS),
    source,
    now: moment,
    excludeIds: idList(raw.excludeIds),
    keepIds,
    agreedPrices,
    vehicleId: typeof raw.vehicleId === "string" && raw.vehicleId.length > 0 ? raw.vehicleId : undefined,
  }
}

/**
 * План → JSON.
 *
 * Даты уходят строками ISO: браузер не должен догадываться, в каком поясе
 * пришло «2026-11-02T05:00:00.000Z», и не должен получать объект `Date`,
 * который в JSON молча станет строкой без явного формата.
 */
export function serializePlan(plan: RoutePlan) {
  return {
    ...plan,
    schedule: {
      ...plan.schedule,
      startAt: plan.schedule.startAt.toISOString(),
      endAt: plan.schedule.endAt.toISOString(),
      events: plan.schedule.events.map((event) => ({
        ...event,
        at: event.at.toISOString(),
      })),
    },
    stops: plan.stops.map((stop) => ({
      ...stop,
      arriveAt: stop.arriveAt.toISOString(),
      startAt: stop.startAt.toISOString(),
      endAt: stop.endAt.toISOString(),
    })),
  }
}

/** Одна машина в ответе: рекомендация, варианты для экрана и счёт найденного. */
export function serializeVehiclePlan(
  item: PlanResult,
  strategy?: import("./economic-strategy").EconomicStrategy,
  legacyStats = false
) {
  // The insertion search is unchanged. Keep its diagnostic available as an
  // additive field, without inserting a new element into the legacy array.
  const beam = legacyStats
    ? (item.stats.truncations?.filter((message) => message.startsWith("вставки beam:")) ?? [])
    : []
  const stats = beam.length
    ? {
        ...item.stats,
        truncations: item.stats.truncations.filter((message) => !message.startsWith("вставки beam:")),
        insertionBeamDiagnostic: beam.join("\n"),
      }
    : item.stats
  return {
    vehicleId: item.vehicleId,
    ...(strategy ? { economicStrategy: strategy } : {}),
    organisationId: item.organisationId,
    recommended: item.recommended ? serializePlan(item.recommended) : null,
    variants: item.variants.slice(0, VARIANTS_PER_VEHICLE).map(serializePlan),
    // Сколько вариантов нашлось ВСЕГО. Без этого числа «показали три» читается
    // как «нашли три», и логист не знает, что поиск был шире.
    variantsTotal: item.variants.length,
    rejected: item.rejected,
    /**
     * Грузы без цены и без оценки: они подходят машине, но денег по ним нет.
     * Без этого списка логист видел только «грузов нет», хотя груз есть — и
     * по нему надо позвонить. В расчёт маршрута они не попадают: 0 ₽ — это
     * не бесплатная перевозка, а неизвестная.
     */
    unpriced: item.unpriced,
    stats,
  }
}

/**
 * Результат расчёта → тело ответа.
 *
 * Два случая, и оба честные:
 *  · плана нет — отдаём причину первым блокером и полный список блокеров;
 *  · план есть — отдаём машины, проверку независимым валидатором и сводку.
 * Пустого ответа «200 и ничего» не бывает: если маршрута нет, сказано почему.
 */
/** The additional strategy metadata is opt-in on the HTTP boundary. */
export function wantsModernStrategy(body: unknown): boolean {
  const flags = [
    "ATI_BOARDS_OBSERVATIONS",
    "ROUTE_MANUAL_ORDER_CONTACTS",
    "ROUTE_MANUAL_IMPORT",
    "ROUTE_MANUAL_IMPORT_STORE",
    "ROUTE_ORG_CACHE_DISCOVERY",
    "ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY",
    "ROUTE_PRELIMINARY_MODE",
    "ROUTE_COMMERCIAL_MODE",
    "ROUTE_RATE_ESTIMATE",
    "ROUTE_LABOUR_ADVISORY",
    "ROUTE_LABOUR_ENFORCE",
    "ROUTE_LEG_RECALC",
    "ROUTE_LOGIST_ACTIONS",
  ]
  if (flags.some((flag) => process.env[flag] === "1")) return true
  if (!body || typeof body !== "object") return false
  const request = body as Record<string, unknown>
  return (
    request.preliminaryMode === true ||
    request.commercialMode === true ||
    request.candidateScope === "ORG_CACHE_DISCOVERY" ||
    Array.isArray(request.manualImportLoads) ||
    Array.isArray(request.confirmedPickupIds)
  )
}
export function planResponse(result: OptimizerOutput, options: { includeEconomicStrategy?: boolean } = {}) {
  const base = {
    readiness: result.readiness,
    ...(result.reasons ? { reasons: result.reasons } : {}),
    ...(result.contactPhones ? { contactPhones: result.contactPhones } : {}),
    ...(result.commercial ? { commercial: result.commercial } : {}),
    ...(process.env.ROUTE_LOGIST_ACTIONS === "1" ? { actions: result.actions ?? [] } : {}),
    ...(process.env.ROUTE_LEG_RECALC === "1" ? { legRecalcEnabled: true } : {}),
    ...(process.env.ROUTE_LEG_RECALC === "1" && typeof result.summary.now === "string"
      ? { planStartAt: result.summary.now }
      : {}),
    ...(result.discoveredLoads ? { discoveredLoads: result.discoveredLoads } : {}),
    summary: result.summary,
  }
  if (!result.plan) {
    return {
      ...base,
      ok: false as const,
      message: result.readiness.blockers[0] ?? "маршрут не построен",
    }
  }
  return {
    ...base,
    ok: true as const,
    organisationId: result.plan.organisationId,
    stats: result.plan.stats,
    perVehicle: result.plan.perVehicle.map((item) =>
      serializeVehiclePlan(
        item,
        options.includeEconomicStrategy === false ? undefined : result.economicStrategies?.[item.vehicleId],
        options.includeEconomicStrategy === false
      )
    ),
    // Проверка независимым валидатором — в ответе, а не «в логах»: если правило
    // нарушено, это видно и API, и экрану.
    validations: result.plan.validations.map((entry) => ({
      planId: entry.planId,
      ok: entry.result.ok,
      issues: entry.result.issues,
    })),
  }
}
