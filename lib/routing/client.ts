// lib/routing/client.ts
//
// Вызов серверного расчёта из экрана помощника.
//
// Экран больше не считает маршрут сам: он спрашивает POST /api/logist/routing/plan
// и показывает ответ. Причина простая — расчёт стал строгим (точный перебор
// цепочек, кеш расстояний, независимая проверка), и вторая его копия в браузере
// неизбежно разойдётся с серверной. Два разных ответа на один вопрос хуже, чем
// один медленный.
//
// Старый браузерный сборщик остаётся в проекте и работает как аварийный путь:
// только если сервер недоступен, экран честно пишет «собрано упрощённо».
// Отказ сервера по данным нельзя обходить локальным расчётом.

import {
  buildRouteVariants,
  loadPrice,
  type BuildRouteOptions,
  type RouteVariant,
} from "../logist-mobile/route-builder"
import { parseAddress } from "./geo/address"
import { extractPhones } from "../clients/normalize"
import { hasExplicitHouse } from "./geo/house"
import { serverFailureReason, variantsFromServer, type ServerVehiclePlan } from "./view"

export interface ServerPlanOutcome {
  variants: RouteVariant[]
  /** Кто посчитал: сервер (точный перебор) или браузер (упрощённо) */
  origin: "server" | "local"
  /** Что сказать логисту про происхождение цифр */
  note: string
}

interface ServerPlanResponse {
  ok: boolean
  message?: string
  readiness?: { ok: boolean; blockers?: string[]; warnings?: string[] }
  perVehicle?: ServerVehiclePlan[]
  contactPhones?: Array<{ id: string; phone: string }>
}

const SERVER_NOTE = "план посчитан на сервере по правилам организации; точность поиска указана у варианта"

/**
 * Серверный план → варианты для экрана.
 *
 * `options` — тот же вход, что был у браузерного сборщика: он нужен и как
 * источник объектов грузов для подписей, и как аварийный путь.
 */
export async function requestServerPlan(
  options: BuildRouteOptions & { vehicleId?: string | null },
  fetchImpl: typeof fetch = fetch
): Promise<ServerPlanOutcome> {
  const fallback = (reason: string): ServerPlanOutcome => {
    // The legacy browser planner only supports returning to the departure point.
    // Never silently calculate a different destination when the server fails.
    if (options.returnBy)
      return {
        variants: [],
        origin: "local",
        note: "Серверный расчёт недоступен. Маршрут с указанным сроком не построен; повторите попытку.",
      }
    if (
      options.returnPoint &&
      options.startPoint &&
      (options.returnPoint.lat !== options.startPoint.lat || options.returnPoint.lng !== options.startPoint.lng)
    )
      return {
        variants: [],
        origin: "local",
        note: "Серверный расчёт недоступен. Маршрут с другой точкой возврата не построен; повторите попытку.",
      }
    const validPoint = (point: { lat: number; lng: number } | null | undefined) =>
      !!point &&
      Number.isFinite(point.lat) &&
      Number.isFinite(point.lng) &&
      Math.abs(point.lat) <= 90 &&
      Math.abs(point.lng) <= 180 &&
      (point.lat !== 0 || point.lng !== 0)
    const safeLoads = options.loads
      .map((load) => {
        const price = options.keepIds?.includes(load.id) ? options.agreedPrices?.[load.id] : undefined
        const phone = options.contactableOnly ? extractPhones(load.contactPhone)[0] : undefined
        return {
          ...load,
          ...(phone ? { contactPhone: phone } : {}),
          ...(Number.isSafeInteger(price) && price! > 0 && price! <= 2147483647
            ? { priceRub: price!, priceWithNds: null, priceStatus: "CONFIRMED" as const }
            : {}),
        }
      })
      .filter(
        (load) =>
          !parseAddress(load.fromCity).street &&
          !hasExplicitHouse(load.fromCity) &&
          !parseAddress(load.toCity).street &&
          !hasExplicitHouse(load.toCity) &&
          validPoint(load.fromPoint) &&
          validPoint(load.toPoint) &&
          (!options.contactableOnly || extractPhones(load.contactPhone)[0] !== undefined)
      )
    const built = buildRouteVariants({ ...options, loads: safeLoads }).filter((variant) =>
      (options.keepIds ?? []).every((id) => variant.route.legs.some((leg) => leg.load.id === id))
    )
    for (const variant of built) {
      variant.route.reasons.unshift(reason)
      if (safeLoads.length < options.loads.length)
        variant.route.reasons.push(
          `Без точных координат или известного телефона исключено грузов: ${options.loads.length - safeLoads.length}`
        )
    }
    const noPhones =
      options.contactableOnly && !options.loads.some((load) => extractPhones(load.contactPhone).length > 0)
    return {
      variants: built,
      origin: "local",
      note: noPhones ? `${reason}. Нет грузов с известным телефоном в загруженных данных.` : reason,
    }
  }

  // Идентификаторы грузов на экране — строки нашей базы (cuid), а ядро
  // называет груз биржевым номером. Переводим здесь, иначе «убрать этот груз»
  // и «оставить согласованный» до сервера не доедут.
  const externalId = (id: string): string => {
    const load = options.loads.find((item) => item.id === id)
    return load?.loadId || id
  }

  if (!options.startPoint) {
    return { variants: [], origin: "local", note: "Нет координат выбранного старта — маршрут не построен" }
  }
  if (options.vehicleId && !options.vehicles.some((vehicle) => vehicle.id === options.vehicleId)) {
    return { variants: [], origin: "local", note: "Выбранная машина недоступна — выберите машину заново" }
  }
  // At most 200 scoped IDs: do not silently replace the chosen set with a
  // different database pool. Prioritise the agreed loads when truncating.
  const preferredRank = new Map((options.preferredIds ?? []).map((id, index) => [id, index]))
  const orderedLoads = [...options.loads]
    .sort((a, b) => {
      const priority =
        Number((options.keepIds ?? []).includes(b.id)) * 8 +
        Number(options.contactableOnly === true && extractPhones(b.contactPhone).length > 0) * 4 +
        Number(preferredRank.has(b.id)) * 2 +
        Number(b.isOwnOrder === true) -
        (Number((options.keepIds ?? []).includes(a.id)) * 8 +
          Number(options.contactableOnly === true && extractPhones(a.contactPhone).length > 0) * 4 +
          Number(preferredRank.has(a.id)) * 2 +
          Number(a.isOwnOrder === true))
      return (
        priority ||
        Number(loadPrice(b) > 0) - Number(loadPrice(a) > 0) ||
        (preferredRank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (preferredRank.get(b.id) ?? Number.MAX_SAFE_INTEGER)
      )
    })
    .slice(0, 200)
  const body = {
    contactableOnly: options.contactableOnly === true,
    selectedIds: orderedLoads.map((load) => load.loadId || load.id),
    bodyOverrideIds: orderedLoads.filter((load) => load.bodyOverride).map((load) => load.loadId || load.id),
    start: { city: options.startCity, point: options.startPoint },
    ...(options.returnCity && options.returnPoint
      ? { destination: { city: options.returnCity, point: options.returnPoint } }
      : {}),
    ...(options.returnBy ? { returnBy: options.returnBy } : {}),
    startRadiusKm: options.startRadiusKm ?? 300,
    detourKm: options.detourKm ?? 150,
    allowOneWay: options.allowOneWay === true,
    source: "both" as const,
    poolLimit: Math.min(Math.max(options.loads.length, 1), 200),
    horizonHours: Math.min(Math.max(Math.round(options.maxHours ?? 72), 1), 24 * 14),
    excludeIds: (options.excludeIds ?? []).map(externalId),
    keepIds: (options.keepIds ?? []).map(externalId),
    agreedPrices: (options.keepIds ?? []).flatMap((id) => {
      const amount = options.agreedPrices?.[id]
      return Number.isSafeInteger(amount) && amount! > 0 && amount! <= 2147483647
        ? [{ id: externalId(id), amount }]
        : []
    }),
    vehicleId: options.vehicleId ?? null,
  }

  let response: Response
  try {
    response = await fetchImpl("/api/logist/routing/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(60000),
      body: JSON.stringify(body),
    })
  } catch {
    return fallback("серверный расчёт недоступен (нет связи) — цепочка собрана упрощённо в браузере")
  }

  if (!response.ok) {
    if (response.status >= 500) {
      return fallback(`серверный расчёт ответил ошибкой ${response.status} — цепочка собрана упрощённо в браузере`)
    }
    const failure = (await response.json().catch(() => null)) as { message?: string; error?: string } | null
    return {
      variants: [],
      origin: "server",
      note: failure?.message ?? failure?.error ?? `Расчёт отклонён сервером (${response.status})`,
    }
  }

  const payload = (await response.json().catch(() => null)) as ServerPlanResponse | null
  if (!payload) {
    return fallback("серверный расчёт ответил непонятно — цепочка собрана упрощённо в браузере")
  }

  if (!payload.ok) {
    const blockers = payload.readiness?.blockers ?? []
    const reason = blockers[0] ?? payload.message ?? "сервер не смог построить план по данным организации"
    // A server refusal is not a network outage. Falling back here could
    // silently bypass a missing vehicle, address, or a failed validation.
    return { variants: [], origin: "server", note: reason }
  }

  const phones = new Map(
    (payload.contactPhones ?? []).flatMap(({ id, phone }) => {
      const valid = extractPhones(phone)[0]
      return valid && typeof id === "string" ? [[id, valid] as const] : []
    })
  )
  const visibleLoads = options.contactableOnly
    ? options.loads.flatMap((load) => {
        const phone = phones.get(load.loadId || load.id)
        return phone ? [{ ...load, contactPhone: phone }] : []
      })
    : options.loads
  const vehicles = options.vehicles.map((vehicle) => vehicle)
  const variants = variantsFromServer(
    { perVehicle: payload.perVehicle ?? [] },
    {
      loads: visibleLoads,
      vehicles,
      startCity: options.startCity,
      startPoint: options.startPoint ?? null,
      returnCity: options.returnCity,
      returnPoint: options.returnPoint,
      returnBy: options.returnBy,
      maxHours: options.maxHours ?? 72,
    }
  ).filter((variant) => (options.keepIds ?? []).every((id) => variant.route.legs.some((leg) => leg.load.id === id)))

  if (variants.length === 0) {
    const reason = serverFailureReason(payload.perVehicle ?? [])
    return {
      variants: [],
      origin: "server",
      note: `На сервере цепочка не собралась${reason ? ` (${reason})` : ""}. Проверьте согласованные грузы и ограничения.`,
    }
  }

  // Происхождение цифр — на видном месте в «Почему собрал так».
  for (const variant of variants) {
    // Предупреждения готовности (например, отсутствующий объём кузова) так же
    // важны, как предупреждения конкретного варианта.
    variant.route.warnings = [...new Set([...(payload.readiness?.warnings ?? []), ...(variant.route.warnings ?? [])])]
    if (!variant.route.reasons.includes(SERVER_NOTE)) variant.route.reasons.push(SERVER_NOTE)
    if (options.loads.length > orderedLoads.length)
      variant.route.reasons.push(
        `Для серверного расчёта взято ${orderedLoads.length} из ${options.loads.length} грузов`
      )
  }
  return { variants, origin: "server", note: SERVER_NOTE }
}
