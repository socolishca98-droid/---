import { fallbackEconomicStrategy } from "./economic-strategy"
import { DEFAULT_OPERATING_COST_PER_KM } from "../logist-mobile/route-builder"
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
  isFresh,
  type BuildRouteOptions,
  type BuilderLoad,
  type RouteVariant,
} from "../logist-mobile/route-builder"
import { preliminaryPool } from "./preliminary-pool"
import { prioritizeSelectedLoads } from "./selection-priority"
import type { CommercialOpportunity, CommercialReport } from "./commercial"
import { parseAddress } from "./geo/address"
import { extractPhones } from "../clients/normalize"
import { hasExplicitHouse } from "./geo/house"
import { variantsFromServer, type ServerVehiclePlan } from "./view"
import { emptyReasonHeadline } from "./empty-reasons"
import { diagnosticRecord, isAvailabilityShadowEnabled } from "./availability-diagnostics"

export interface ServerPlanOutcome {
  variants: RouteVariant[]
  /** Кто посчитал: сервер (точный перебор) или браузер (упрощённо) */
  origin: "server" | "local"
  /** Что сказать логисту про происхождение цифр */
  note: string
  commercial?: CommercialReport
  actions?: import("./logist-actions").LogistAction[]
  reasons?: import("./empty-reasons").EmptyReasons
  selection?: { eligible: number; selected: number }
}

interface ServerPlanResponse {
  ok: boolean
  message?: string
  readiness?: { ok: boolean; blockers?: string[]; warnings?: string[] }
  perVehicle?: ServerVehiclePlan[]
  contactPhones?: Array<{ id: string; phone: string }>
  preliminaryMode?: boolean
  legRecalcEnabled?: boolean
  planStartAt?: string
  preliminaryOrganizationId?: string
  preliminaryUserId?: string
  commercial?: CommercialReport
  discoveredLoads?: BuilderLoad[]
  actions?: import("./logist-actions").LogistAction[]
  reasons?: import("./empty-reasons").EmptyReasons
}

// A network outage cannot establish that the server has enabled this mode.
// Retain only an in-memory handshake; it is not authorization.
const preliminarySessionVerified = new WeakMap<object, { organizationId: string; userId: string }>()

const SERVER_NOTE = "план посчитан на сервере по правилам организации; точность поиска указана у варианта"

/** Optional comparison is never allowed to break the already validated route. */
function safeCommercial(value: CommercialReport | undefined): CommercialReport | undefined {
  if (!value || !Array.isArray(value.opportunities) || !Array.isArray(value.available)) return undefined
  const validSnapshot = (snapshot: CommercialOpportunity["base"]) =>
    !!snapshot &&
    [
      snapshot.revenue,
      snapshot.knownCost,
      snapshot.netCommitted,
      snapshot.commitment,
      snapshot.returnKm,
      snapshot.distanceKm,
      snapshot.loadedKm,
      snapshot.emptyKm,
      snapshot.durationHours,
      snapshot.waitingHours,
    ].every(Number.isFinite) &&
    (snapshot.returnKind === "loaded" || snapshot.returnKind === "empty" || snapshot.returnKind === "none") &&
    !!snapshot.segmentSources &&
    [snapshot.segmentSources.osrm, snapshot.segmentSources.exchange, snapshot.segmentSources.estimate].every(
      (count) => Number.isSafeInteger(count) && count >= 0
    )
  const opportunities = value.opportunities.filter(
    (item) =>
      item &&
      item.identity &&
      (item.identity.kind === "cache" || item.identity.kind === "order" || item.identity.kind === "manual_import") &&
      typeof item.identity.internalId === "string" &&
      typeof item.loadId === "string" &&
      typeof item.basePlanId === "string" &&
      typeof item.from === "string" &&
      typeof item.to === "string" &&
      typeof item.reason === "string" &&
      typeof item.insertionAfter === "string" &&
      (item.weightKg === null || Number.isFinite(item.weightKg)) &&
      (item.volumeM3 === null || Number.isFinite(item.volumeM3)) &&
      (item.exchangeKm === null || Number.isFinite(item.exchangeKm)) &&
      (item.thresholdReason === null || typeof item.thresholdReason === "string") &&
      validSnapshot(item.base) &&
      validSnapshot(item.potential) &&
      item.thresholds &&
      Number.isSafeInteger(item.thresholds.trip) &&
      (item.thresholds.perKm === null || Number.isSafeInteger(item.thresholds.perKm)) &&
      (item.thresholds.perHour === null || Number.isSafeInteger(item.thresholds.perHour)) &&
      Array.isArray(item.requirements) &&
      item.requirements.every((reason) => typeof reason === "string")
  )
  const safeOpportunities = opportunities.map((item) => {
    const estimate = item.rateEstimate
    if (estimate === undefined) return item
    const valid =
      estimate &&
      typeof estimate.message === "string" &&
      Number.isSafeInteger(estimate.count) &&
      estimate.count >= 0 &&
      (estimate.status === "insufficient" ||
        (estimate.status === "estimated" &&
          Number.isFinite(estimate.lowPerKm) &&
          Number.isFinite(estimate.highPerKm) &&
          estimate.lowPerKm >= 0 &&
          estimate.highPerKm >= estimate.lowPerKm))
    if (valid) return item
    const { rateEstimate: _discard, ...rest } = item
    return rest
  })
  const available = value.available.filter(
    (item) =>
      item &&
      item.identity &&
      (item.identity.kind === "cache" || item.identity.kind === "order" || item.identity.kind === "manual_import") &&
      typeof item.identity.internalId === "string" &&
      typeof item.loadId === "string" &&
      typeof item.from === "string" &&
      typeof item.to === "string"
  )
  const count = (n: number) => (Number.isFinite(n) && n >= 0 ? n : 0)
  return {
    candidates: count(value.candidates),
    shortlisted: count(value.shortlisted),
    checked: count(value.checked),
    attempts: count(value.attempts),
    elapsedMs: count(value.elapsedMs),
    ...(typeof value.baseElapsedMs === "number" && Number.isFinite(value.baseElapsedMs)
      ? { baseElapsedMs: value.baseElapsedMs }
      : {}),
    ...(value.commercialSeedError?.code === "commercial_seed_failed"
      ? {
          commercialSeedError: {
            code: "commercial_seed_failed" as const,
            message: "Не удалось проверить коммерческие затравки.",
          },
        }
      : {}),
    incomplete:
      value.incomplete === true ||
      opportunities.length !== value.opportunities.length ||
      available.length !== value.available.length,
    reason: typeof value.reason === "string" ? value.reason : null,
    opportunities: safeOpportunities,
    available,
  }
}

/**
 * Серверный план → варианты для экрана.
 *
 * `options` — тот же вход, что был у браузерного сборщика: он нужен и как
 * источник объектов грузов для подписей, и как аварийный путь.
 */
export interface SelectionShadowStats {
  beforeLimit: number
  selectedCount: number
  uniqueSelectedIds: number
  removedBySelectionLimit: number
  crossKindIdCollisions: number
  crossKindObjects: number
  legacyWouldRejectButSelected: number
}
export async function requestServerPlan(
  options: BuildRouteOptions & { vehicleId?: string | null },
  fetchImpl: typeof fetch = fetch,
  shadow?: { now: Date; sink: (summary: SelectionShadowStats) => void }
): Promise<ServerPlanOutcome> {
  const eligibleLoads = options.preliminaryMode
    ? preliminaryPool(
        options.loads.filter(
          (load) => !!options.preliminaryOrganizationId && load.organizationId === options.preliminaryOrganizationId
        ),
        options.now ?? new Date(),
        new Set(options.excludeIds ?? [])
      )
    : options.loads
  const fallback = (reason: string): ServerPlanOutcome => {
    if (options.manualImportLoads?.length)
      return {
        variants: [],
        origin: "local",
        note: "Импортированные заявки требуют серверного расчёта; повторите при восстановлении связи.",
      }
    if (options.candidateScope === "ORG_CACHE_DISCOVERY")
      return { variants: [], origin: "local", note: "Расширенный поиск недоступен без сервера; повторите запрос." }
    if (options.contactableOnly)
      return {
        variants: [],
        origin: "local",
        note: `${reason}. Нельзя подтвердить доступность контактов локально; отключите фильтр или повторите серверный запрос.`,
      }
    const verified = options.preliminarySession ? preliminarySessionVerified.get(options.preliminarySession) : undefined
    if (
      options.preliminaryMode &&
      (!verified ||
        verified.organizationId !== options.preliminaryOrganizationId ||
        verified.userId !== options.preliminaryUserId)
    )
      return {
        variants: [],
        origin: "local",
        note: "Не удалось проверить предварительный режим текущей сессии на сервере. Повторите при восстановлении связи.",
      }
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
    const safeLoads = (options.preliminaryMode ? orderedLoads : eligibleLoads)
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
    const built = buildRouteVariants({ ...options, loads: safeLoads }).filter(
      (variant) =>
        (options.keepIds ?? []).every((id) => variant.route.legs.some((leg) => leg.load.id === id)) &&
        // In preliminary mode, retention must cover the estimated pickup, not
        // merely the moment the local pool was assembled. This remains an
        // estimate and does not confirm that the offer is still available.
        (!options.preliminaryMode ||
          variant.route.legs.every((leg) => {
            if (leg.load.availabilityOrigin !== "external") return true
            const expiry = leg.load.expiresAt == null ? NaN : new Date(leg.load.expiresAt).getTime()
            const arrival = new Date(leg.etaAt).getTime()
            const ready = leg.loadsAt == null ? arrival : new Date(leg.loadsAt).getTime()
            return (
              Number.isFinite(expiry) &&
              Number.isFinite(arrival) &&
              Number.isFinite(ready) &&
              Math.max(arrival, ready) < expiry
            )
          }))
    )
    for (const variant of built) {
      const vehicle = options.vehicles.find((item) => item.id === variant.route.vehicle?.id)
      variant.route.economicStrategy = fallbackEconomicStrategy({
        fuelPrice: options.fuelPriceRubPerL,
        rate: vehicle?.operatingCostPerKm ?? options.operatingCostPerKmRub ?? DEFAULT_OPERATING_COST_PER_KM,
        rateSource:
          vehicle?.operatingCostPerKm != null
            ? "настройка машины"
            : options.operatingCostPerKmRub != null
              ? "настройка организации"
              : "умолчание fallback",
        threshold: options.minProfitPerKm ?? 25,
        thresholdSource: options.minProfitPerKm != null ? "опция клиента" : "умолчание fallback",
      })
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
    const load = options.loads.find(
      (item) =>
        item.id === id && (!options.preliminaryMode || item.organizationId === options.preliminaryOrganizationId)
    )
    return load?.loadId || id
  }

  if (
    options.preliminaryMode &&
    (!options.preliminaryOrganizationId || !options.preliminaryUserId || !options.preliminarySession)
  ) {
    return { variants: [], origin: "local", note: "Неизвестна организация — предварительный маршрут не построен" }
  }
  if (!options.startPoint) {
    return { variants: [], origin: "local", note: "Нет координат выбранного старта — маршрут не построен" }
  }
  if (options.vehicleId && !options.vehicles.some((vehicle) => vehicle.id === options.vehicleId)) {
    return { variants: [], origin: "local", note: "Выбранная машина недоступна — выберите машину заново" }
  }
  // At most 200 scoped IDs: do not silently replace the chosen set with a
  // different database pool. Prioritise the agreed loads when truncating.
  const sortedLoads = prioritizeSelectedLoads(eligibleLoads, options)
  const mayBeUnpriced = (load: BuilderLoad) => load.priceStatus === "ESTIMATED" || loadPrice(load) <= 0
  const orderedLoads = sortedLoads.slice(0, 200)
  if (options.preliminaryMode && options.commercialMode && sortedLoads.length > 200) {
    // Reserve up to the commercial engine's existing 24-candidate bound. Never
    // displace a kept load; ordinary selection is untouched when mode is off.
    const present = new Set(orderedLoads)
    const desired = Math.min(24, sortedLoads.filter(mayBeUnpriced).length)
    let count = orderedLoads.filter(mayBeUnpriced).length
    for (const load of sortedLoads) {
      if (count >= desired) break
      if (!mayBeUnpriced(load) || present.has(load)) continue
      let index = orderedLoads.length - 1
      while (
        index >= 0 &&
        (mayBeUnpriced(orderedLoads[index]) || (options.keepIds ?? []).includes(orderedLoads[index].id))
      )
        index--
      if (index < 0) break
      present.delete(orderedLoads[index])
      orderedLoads[index] = load
      present.add(load)
      count++
    }
  }
  const body = {
    ...(options.preliminaryMode
      ? {
          candidateScope:
            options.candidateScope === "ORG_CACHE_DISCOVERY"
              ? ("ORG_CACHE_DISCOVERY" as const)
              : ("SELECTED_ONLY" as const),
          preliminaryMode: true,
        }
      : {}),
    ...(options.confirmedPickupIds?.length ? { confirmedPickupIds: options.confirmedPickupIds } : {}),
    ...(options.preliminaryMode && options.commercialMode ? { commercialMode: true } : {}),
    contactableOnly: options.contactableOnly === true,
    ...(options.manualImportLoads?.length
      ? {
          manualImportLoads: options.manualImportLoads.filter((item) =>
            orderedLoads.some((load) => load.id === item.id)
          ),
        }
      : {}),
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
    poolLimit: Math.min(
      Math.max(options.loads.length, options.candidateScope === "ORG_CACHE_DISCOVERY" ? 120 : 1),
      200
    ),
    horizonHours: Math.min(Math.max(Math.round(options.maxHours ?? 72), 1), 24 * 14),
    excludeIds: (options.excludeIds ?? []).map(externalId),
    keepIds: (options.keepIds ?? []).map(externalId),
    agreedPrices: (options.keepIds ?? []).flatMap((id) => {
      const amount = options.agreedPrices?.[id]
      return Number.isSafeInteger(amount) && amount! > 0 && amount! <= 2147483647
        ? [{ id: externalId(id), amount: amount! }]
        : []
    }),
    vehicleId: options.vehicleId ?? null,
  }

  // Optional aggregate-only observation of the already selected objects; never
  // give the sink the request body, individual loads, or identifiers.
  if (shadow && isAvailabilityShadowEnabled()) {
    try {
      const byId = new Map<string, { kinds: number; knownCount: number }>()
      let legacyWouldRejectButSelected = 0
      for (const load of orderedLoads) {
        const id = load.loadId || load.id
        const kind = diagnosticRecord(load)?.kind
        const bit = kind === "cache" ? 1 : kind === "order" ? 2 : 0
        const entry = byId.get(id) ?? { kinds: 0, knownCount: 0 }
        entry.kinds |= bit
        if (bit) entry.knownCount++
        byId.set(id, entry)
        if (!isFresh(load, shadow.now)) legacyWouldRejectButSelected++
      }
      let crossKindIdCollisions = 0,
        crossKindObjects = 0
      for (const entry of byId.values())
        if (entry.kinds === 3) {
          crossKindIdCollisions++
          crossKindObjects += entry.knownCount
        }
      shadow.sink({
        beforeLimit: options.loads.length,
        selectedCount: body.selectedIds.length,
        uniqueSelectedIds: byId.size,
        removedBySelectionLimit: options.loads.length - orderedLoads.length,
        crossKindIdCollisions,
        crossKindObjects,
        legacyWouldRejectButSelected,
      })
    } catch {
      /* Diagnostics cannot affect the request or fallback. */
    }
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

  // Any reachable response replaces the previous mode handshake. A refusal
  // or server-side disable must never leave a stale fallback permission.
  if (options.preliminarySession) preliminarySessionVerified.delete(options.preliminarySession)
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

  if (
    options.preliminaryMode &&
    (payload.preliminaryMode !== true ||
      payload.preliminaryOrganizationId !== options.preliminaryOrganizationId ||
      payload.preliminaryUserId !== options.preliminaryUserId)
  ) {
    return {
      variants: [],
      origin: "server",
      note: "Предварительный режим не подтверждён сервером — маршрут не построен",
    }
  }

  if (
    options.preliminaryMode &&
    options.preliminaryOrganizationId &&
    options.preliminaryUserId &&
    options.preliminarySession
  )
    preliminarySessionVerified.set(options.preliminarySession, {
      organizationId: options.preliminaryOrganizationId,
      userId: options.preliminaryUserId,
    })

  const commercial = safeCommercial(payload.commercial)
  if (commercial) {
    commercial.clientSelection = {
      eligible: eligibleLoads.length,
      unpriced: eligibleLoads.filter(mayBeUnpriced).length,
      selected: orderedLoads.length,
      selectedUnpriced: orderedLoads.filter(mayBeUnpriced).length,
    }
    if (orderedLoads.length < eligibleLoads.length) commercial.incomplete = true
  }
  if (!payload.ok) {
    const blockers = payload.readiness?.blockers ?? []
    const reason = blockers[0] ?? payload.message ?? "сервер не смог построить план по данным организации"
    // A server refusal is not a network outage. Falling back here could
    // silently bypass a missing vehicle, address, or a failed validation.
    return {
      variants: [],
      origin: "server",
      note: reason,
      selection: { eligible: eligibleLoads.length, selected: orderedLoads.length },
      ...(payload.reasons ? { reasons: payload.reasons } : {}),
      ...(commercial ? { commercial } : {}),
    }
  }

  const phones = new Map(
    (payload.contactPhones ?? []).flatMap(({ id, phone }) => {
      const valid = extractPhones(phone)[0]
      return valid && typeof id === "string" ? [[id, valid] as const] : []
    })
  )
  const serverLoads =
    options.candidateScope === "ORG_CACHE_DISCOVERY" &&
    options.preliminaryMode &&
    Array.isArray(payload.discoveredLoads)
      ? payload.discoveredLoads.filter(
          (load) =>
            load &&
            load.organizationId === options.preliminaryOrganizationId &&
            typeof load.id === "string" &&
            typeof load.loadId === "string"
        )
      : []
  const serverIds = new Set(serverLoads.map((load) => load.loadId))
  const combinedLoads =
    options.candidateScope === "ORG_CACHE_DISCOVERY"
      ? [
          ...options.loads.filter((load) => load.availabilityOrigin === "own" && !serverIds.has(load.loadId)),
          ...serverLoads,
        ]
      : options.loads
  const visibleLoads = options.contactableOnly
    ? options.loads.flatMap((load) => {
        const phone = phones.get(load.loadId || load.id)
        return phone ? [{ ...load, contactPhone: phone }] : []
      })
    : combinedLoads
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
    return {
      variants: [],
      origin: "server",
      selection: { eligible: eligibleLoads.length, selected: orderedLoads.length },
      note: payload.reasons
        ? `На сервере цепочка не собралась. ${emptyReasonHeadline(
            payload.reasons,
            (payload.perVehicle ?? []).flatMap((item) => item.rejected)
          )}`
        : "На сервере цепочка не собралась. Проверьте согласованные грузы, даты и ограничения.",
      ...(commercial ? { commercial } : {}),
      ...(payload.reasons ? { reasons: payload.reasons } : {}),
    }
  }

  // Происхождение цифр — на видном месте в «Почему собрал так».
  for (const variant of variants) {
    variant.route.economicStrategy = payload.perVehicle?.find(
      (item) => item.vehicleId === variant.route.vehicle?.id
    )?.economicStrategy
    if (commercial)
      variant.route.commercial = {
        ...commercial,
        opportunities: commercial.opportunities.filter((item) => item.basePlanId === variant.route.id),
      }
    if (
      payload.legRecalcEnabled === true &&
      typeof payload.planStartAt === "string" &&
      Number.isFinite(Date.parse(payload.planStartAt))
    ) {
      const vehiclePlan = payload.perVehicle?.find((item) => item.vehicleId === variant.route.vehicle?.id)
      const source = [vehiclePlan?.recommended, ...(vehiclePlan?.variants ?? [])].find(
        (plan) => plan?.id === variant.route.id
      )
      if (source) {
        const operations = source.stops.flatMap((stop) =>
          (stop.kind === "load" || stop.kind === "unload") &&
          stop.orderId &&
          typeof stop.startAt === "string" &&
          typeof stop.endAt === "string"
            ? [{ kind: stop.kind, orderId: stop.orderId, startAt: stop.startAt, endAt: stop.endAt }]
            : []
        )
        if (operations.length === source.stops.filter((stop) => stop.kind !== "return").length)
          variant.route.recalculation = {
            planStartAt: payload.planStartAt,
            ...(body.agreedPrices.length ? { keepIds: body.keepIds, agreedPrices: body.agreedPrices } : {}),
            planOptions: {
              source: body.source,
              poolLimit: body.poolLimit,
              horizonHours: body.horizonHours,
              start: body.start,
              destination: body.destination,
              returnBy: body.returnBy,
              startRadiusKm: body.startRadiusKm,
              detourKm: body.detourKm,
              allowOneWay: body.allowOneWay,
              contactableOnly: body.contactableOnly,
              bodyOverrideIds: body.bodyOverrideIds,
            },
            vehicleId: source.vehicleId,
            selectedIds: body.selectedIds,
            includeReturn: source.returned.kind !== "none",
            operations,
          }
      }
    }
    if (options.preliminaryMode) {
      variant.route.preliminary = true
      variant.route.reasons.unshift("Предварительный маршрут — необходимо подтвердить возможность погрузки")
    }
    // Предупреждения готовности (например, отсутствующий объём кузова) так же
    // важны, как предупреждения конкретного варианта.
    variant.route.warnings = [...new Set([...(payload.readiness?.warnings ?? []), ...(variant.route.warnings ?? [])])]
    if (!variant.route.reasons.includes(SERVER_NOTE)) variant.route.reasons.push(SERVER_NOTE)
    if (options.loads.length > orderedLoads.length)
      variant.route.reasons.push(
        `Для серверного расчёта взято ${orderedLoads.length} из ${options.loads.length} грузов`
      )
  }
  return {
    variants,
    origin: "server",
    note: SERVER_NOTE,
    selection: { eligible: eligibleLoads.length, selected: orderedLoads.length },
    ...(commercial ? { commercial } : {}),
    ...(Array.isArray(payload.actions) ? { actions: payload.actions } : {}),
  }
}
