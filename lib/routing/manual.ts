import { hoursUntilDeadline, parseRouteDeadline } from "./deadline"
// lib/routing/manual.ts
//
// Серверный расчёт ручного маршрута.
//
// Ручной режим отличается от помощника только тем, что порядок плеч выбрал
// логист: точку отправки, точку доставки и точку следующего плеча никто не
// «оптимизирует» по деньгам. Совпадает с серверным помощником всё остальное:
// километры считает тот же DistanceEngine, топливо — тот же расход машины,
// расходы — тот же economics engine, а не «примерно 30 ₽/км и 24 ₽/км» из
// браузера.

import { prisma } from "@/lib/prisma"
import { scopedWhere } from "@/lib/org"
import { fuelPriceNote } from "@/lib/fleet/fuel-price"
import { isOrderRouteable, orderStatusLabel } from "@/lib/orders/stages"
import { isDriverOnline } from "@/lib/fleet/presence"
import { sequentialOperations, validateManualOperations, type ManualOperation } from "./manual-operations"
import { cityKey, parseAddress } from "./geo/address"
import { geocodeRoutePlaces } from "./geo/route-geocoder"
import { loadPlaces as loadPlacesGeo } from "./geo/places"
import { atiOrderPlaces } from "./geo/ati-points"
import {
  baseFromSettings,
  orderFromOrderRow,
  regionsFromRows,
  settingsFromOrg,
  vehicleFromRow,
  type FleetSettingsRow,
  type OrderRow,
  type VehicleRow,
} from "./adapter"
import { materialize } from "./builder"
import { bodyClass, compatible } from "./compatibility"
import { DistanceEngine } from "./distance"
import type { CapacityMove } from "./capacity"
import type { Place, RoutePlan } from "./types"
import { geoSource, regionOfCity, routerFallbacks } from "./service"

export interface ManualEstimateRequest {
  organizationId: string
  orderIds: string[]
  vehicleId?: string | null
  driverId?: string | null
  returnToBase?: boolean
  operations?: unknown
  userPoints?: unknown
  maxHours?: number
  returnBy?: string
  start?: { label: string; point: { lat: number; lng: number } }
  destination?: { label: string; point: { lat: number; lng: number } }
  now?: Date
}

type FailureCode =
  | "invalid_user_points"
  | "invalid_start"
  | "invalid_deadline"
  | "invalid_max_hours"
  | "invalid_order_ids"
  | "invalid_operations"
  | "orders_not_found"
  | "orders_not_routeable"
  | "vehicle_required"
  | "vehicle_not_found"
  | "driver_not_found"
  | "base_required"
  | "route_not_ready"
  | "infeasible"

export type ManualEstimateFailure = {
  ok: false
  code: FailureCode
  error: string
  /** Заказы, которые не дали собрать рейс: id и причина словами. */
  blockers?: string[]
  notReady?: Array<{ id: string; problem: string }>
  unresolved?: Array<{ raw: string; status: string; note: string | null; hint: { lat: number; lng: number } | null }>
}

export type SerializedManualPlan = {
  id: string
  model: RoutePlan["model"]
  orderIds: string[]
  confidence: RoutePlan["confidence"]
  exact: boolean
  schedule: RoutePlan["schedule"]
  economics: RoutePlan["economics"]
  capacity: RoutePlan["capacity"]
  returned: RoutePlan["returned"]
  assumptions: string[]
  warnings: string[]
  reasons: string[]
  segments: Array<{
    kind: RoutePlan["segments"][number]["kind"]
    from: string
    to: string
    fromPoint: { lat: number; lng: number }
    toPoint: { lat: number; lng: number }
    km: number
    hours: number
    source: RoutePlan["segments"][number]["source"]
  }>
  stopsCount: number
}

export type ManualEstimateSuccess = {
  ok: true
  plan: SerializedManualPlan
  /** false — база не задана: считаем цепь между точками, без выезда и возврата. */
  baseIncluded: boolean
  /** Возврат на базу включён в пробег и остаток, если база задана. */
  returnIncluded: boolean
  operations: ManualOperation[]
  /** Серверный снимок входа для проверки изменений перед сохранением рейса. */
  sourceOrders: Array<OrderRow & { status: string; atiCacheId: string | null }>
  sourceVehicle: VehicleRow
  sourceCaches: Array<{
    id: string
    routeFrom: string
    routeTo: string
    rawJson: string | null
    truckType: string | null
    status: string
    loadingDate: Date | null
    unloadingDate: Date | null
  }>
  start: {
    kind: "driver" | "pickup" | "selected"
    point: { lat: number; lng: number }
    label: string
    gpsUpdatedAt: string | null
  }
  endBase: { lat: number; lng: number } | null
  endLabel: string | null
  places: Record<string, { lat: number; lng: number }>
  orderPlaces: Record<string, { fromPoint: { lat: number; lng: number }; toPoint: { lat: number; lng: number } }>
  vehicle: {
    id: string
    plate: string
    capacityKg: number
    consumptionLPer100: number | null
    consumptionEstimated: boolean
    fuelPricePerL: number
    fuelPriceNote: string
  }
  /** Количество заказов, по которым не всё гладко, но рейс посчитан. */
  warnings: string[]
  unpriced: Array<{ id: string; reason: string }>
  router: {
    providers: Array<{ name: string; requests: number; failures: number }>
    storeHits: number
    measuredSegments: number
    estimatedSegments: number
  } | null
}

export type ManualEstimateResult = ManualEstimateSuccess | ManualEstimateFailure

function uniqueIds(orderIds: unknown): string[] | null {
  if (!Array.isArray(orderIds)) return null
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of orderIds) {
    if (typeof item !== "string" || item.trim().length === 0) return null
    const id = item.trim()
    if (seen.has(id)) return null
    seen.add(id)
    out.push(id)
  }
  return out
}

/** Пары, которые заведомо понадобятся ручной цепочке (не «все со всеми»). */
function chainPairs(start: Place, moves: CapacityMove[], returnBase: Place | null) {
  const pairs: Array<{ a: Place; b: Place; mode: "loaded" | "deadhead" }> = []
  let current = start
  let carried = 0
  for (const move of moves) {
    const target = move.kind === "load" ? move.order.pickup : move.order.delivery
    if (current.id !== target.id) pairs.push({ a: current, b: target, mode: carried > 0 ? "loaded" : "deadhead" })
    current = target
    carried += move.kind === "load" ? 1 : -1
  }
  if (returnBase && current.id !== returnBase.id) pairs.push({ a: current, b: returnBase, mode: "deadhead" })
  return pairs
}

function measuredStats(plan: RoutePlan, engine: DistanceEngine) {
  const measured = plan.segments.filter((segment) => segment.source !== "estimate").length
  const estimated = plan.segments.filter((segment) => segment.source === "estimate").length
  return {
    providers: engine.routerStats,
    storeHits: engine.storeHits,
    measuredSegments: measured,
    estimatedSegments: estimated,
  }
}

export async function estimateManualRoute(input: ManualEstimateRequest): Promise<ManualEstimateResult> {
  const now = input.now ?? new Date()
  const returnBy = input.returnBy === undefined ? null : parseRouteDeadline(input.returnBy)
  if (input.returnBy !== undefined && !returnBy)
    return { ok: false, code: "invalid_deadline", error: "Некорректный срок завершения маршрута" }
  if (
    input.maxHours !== undefined &&
    (typeof input.maxHours !== "number" ||
      !Number.isFinite(input.maxHours) ||
      input.maxHours < 1 ||
      input.maxHours > 336)
  ) {
    return { ok: false, code: "invalid_max_hours", error: "Лимит рейса должен быть от 1 до 336 часов" }
  }
  const validSelectedPoint = (value: ManualEstimateRequest["start"]) =>
    value !== undefined &&
    value !== null &&
    typeof value.label === "string" &&
    Boolean(value.label.trim()) &&
    value.label.length <= 200 &&
    value.point &&
    typeof value.point.lat === "number" &&
    Number.isFinite(value.point.lat) &&
    Math.abs(value.point.lat) <= 90 &&
    typeof value.point.lng === "number" &&
    Number.isFinite(value.point.lng) &&
    Math.abs(value.point.lng) <= 180 &&
    (value.point.lat !== 0 || value.point.lng !== 0)
  const selectedStart = input.start
  if (selectedStart !== undefined && !validSelectedPoint(selectedStart))
    return { ok: false, code: "invalid_start", error: "Не удалось определить выбранную точку старта" }
  if (input.destination !== undefined && !validSelectedPoint(input.destination))
    return { ok: false, code: "invalid_start", error: "Не удалось определить выбранную точку возврата" }
  const orderIds = uniqueIds(input.orderIds)
  if (!orderIds || orderIds.length === 0 || orderIds.length > 50) {
    return { ok: false, code: "invalid_order_ids", error: "Передайте от 1 до 50 уникальных заказов" }
  }
  const operations =
    input.operations === undefined
      ? sequentialOperations(orderIds)
      : validateManualOperations(input.operations, orderIds)
  if (!operations)
    return {
      ok: false,
      code: "invalid_operations",
      error: "Проверьте порядок: у каждого заказа одна погрузка до выгрузки",
    }
  if (!input.vehicleId) {
    return { ok: false, code: "vehicle_required", error: "Выберите машину — иначе нечего считать расход" }
  }

  type SelectedOrderRow = OrderRow & {
    organizationId: string | null
    atiCacheId: string | null
    status: string
    routeId: string | null
  }
  const rows = (await prisma.order.findMany({
    where: scopedWhere(input.organizationId, { id: { in: orderIds } }),
    select: {
      id: true,
      organizationId: true,
      atiCacheId: true,
      routeFrom: true,
      routeTo: true,
      distance: true,
      weight: true,
      volume: true,
      price: true,
      agreedPrice: true,
      priceStatus: true,
      loadingType: true,
      deadline: true,
      status: true,
      routeId: true,
    },
  })) as SelectedOrderRow[]
  const byId = new Map(rows.map((row) => [row.id, row]))
  const ordered = orderIds.map((id) => byId.get(id))
  const absent = orderIds.filter((id) => !byId.has(id))
  if (absent.length > 0) {
    return { ok: false, code: "orders_not_found", error: `Заказы не найдены: ${absent.join(", ")}` }
  }

  // Ручной режим — не способ обойти правило «в рейс идут согласованные
  // заказы без рейса». Сообщаем причину до расчёта, а не 409 в кнопке позже.
  const notRouteable = ordered.flatMap((row) => {
    if (!row) return []
    if (row.routeId) return [{ id: row.id, problem: "уже включён в другой рейс" }]
    if (!isOrderRouteable(row.status)) {
      return [{ id: row.id, problem: `статус «${orderStatusLabel(row.status) ?? row.status}» — в рейс не берём` }]
    }
    return []
  })
  if (notRouteable.length > 0) {
    return {
      ok: false,
      code: "orders_not_routeable",
      error: "В рейс можно брать только согласованные заказы без рейса",
      notReady: notRouteable,
    }
  }

  const settingsRow = (await prisma.fleetSettings.findFirst({
    where: scopedWhere(input.organizationId),
  })) as FleetSettingsRow | null
  let baseRegionHint: string | null = null
  if (settingsRow && !settingsRow.baseRegion) {
    baseRegionHint = await regionOfCity(parseAddress(settingsRow.baseAddress).city)
  }
  const base = baseFromSettings(settingsRow, { region: baseRegionHint })

  const vehicleRow = (await prisma.vehicle.findFirst({
    where: scopedWhere(input.organizationId, { id: input.vehicleId }),
    select: {
      id: true,
      organizationId: true,
      plate: true,
      type: true,
      capacity: true,
      volume: true,
      fuelConsumptionPer100: true,
      operatingCostPerKm: true,
      status: true,
    },
  })) as VehicleRow | null
  if (!vehicleRow) {
    return { ok: false, code: "vehicle_not_found", error: "Машина не найдена" }
  }
  const vehicleOrg: VehicleRow = { ...vehicleRow, organisationId: input.organizationId }
  if (input.returnToBase && !base && !selectedStart && !input.destination) {
    return { ok: false, code: "base_required", error: "Для возврата укажите координаты базы в настройках" }
  }
  const driver = input.driverId
    ? await prisma.driver.findFirst({
        where: scopedWhere(input.organizationId, { id: input.driverId, archivedAt: null }),
        select: { id: true, name: true, vehicleId: true, latitude: true, longitude: true, lastGpsUpdate: true },
      })
    : null
  if (input.driverId && !driver) return { ok: false, code: "driver_not_found", error: "Водитель не найден" }

  const cities = ordered.flatMap((row) => (row ? [row.routeFrom, row.routeTo] : []))
  // A map pin belongs only to an address in these scoped orders. Never write
  // dispatcher-selected points to the platform-wide geocoding cache.
  const userPoints = new Map<string, { lat: number; lng: number }>()
  const userPointAddresses: string[] = []
  if (input.userPoints !== undefined) {
    const allowed = new Set(cities.map((value) => value.trim()))
    if (!Array.isArray(input.userPoints) || input.userPoints.length > 100) {
      return { ok: false, code: "invalid_user_points", error: "Проверьте выбранные на карте точки" }
    }
    for (const item of input.userPoints) {
      const address = typeof item?.address === "string" ? item.address.trim() : ""
      const point = item?.point
      if (
        !address ||
        !allowed.has(address) ||
        userPoints.has(cityKey(address)) ||
        !point ||
        typeof point.lat !== "number" ||
        !Number.isFinite(point.lat) ||
        Math.abs(point.lat) > 90 ||
        typeof point.lng !== "number" ||
        !Number.isFinite(point.lng) ||
        Math.abs(point.lng) > 180 ||
        (point.lat === 0 && point.lng === 0)
      ) {
        return { ok: false, code: "invalid_user_points", error: "Проверьте выбранные на карте точки и адреса заказов" }
      }
      userPoints.set(cityKey(address), { lat: point.lat, lng: point.lng })
      userPointAddresses.push(address)
    }
  }
  const cacheIds = [...new Set(rows.map((row) => row.atiCacheId).filter((id): id is string => Boolean(id)))]
  const linkedCaches = cacheIds.length
    ? await prisma.atiCache.findMany({
        where: scopedWhere(input.organizationId, { id: { in: cacheIds } }),
        select: {
          id: true,
          routeFrom: true,
          routeTo: true,
          rawJson: true,
          truckType: true,
          status: true,
          loadingDate: true,
          unloadingDate: true,
        },
      })
    : []
  const cacheById = new Map(linkedCaches.map((row) => [row.id, row]))
  const geocodeNeeded = new Set<string>()
  for (const row of rows) {
    const specific = atiOrderPlaces(row, row.atiCacheId ? cacheById.get(row.atiCacheId) : null, new Map())
    if (!specific.pickup && !userPoints.has(cityKey(row.routeFrom))) geocodeNeeded.add(row.routeFrom)
    if (!specific.delivery && !userPoints.has(cityKey(row.routeTo))) geocodeNeeded.add(row.routeTo)
  }
  const located = await loadPlacesGeo(cities, geoSource, {
    preferredRegion: baseRegionHint,
    // Если справочник и проверенный кэш не знают точку, ищем её по имени
    // и региону. Ответ геокодера остаётся предварительным, а не verified.
    geocode: (batch) => geocodeRoutePlaces(batch.filter((address) => geocodeNeeded.has(address))),
    geocodeLimit: 100,
    preciseAddresses: true,
    userPoints,
  })
  const specificById = new Map(
    rows.map((row) => {
      const specific = atiOrderPlaces(row, row.atiCacheId ? cacheById.get(row.atiCacheId) : null, located.places)
      // Явно выбранная логистом точка важнее координаты из объявления.
      if (userPoints.has(cityKey(row.routeFrom))) specific.pickup = undefined
      if (userPoints.has(cityKey(row.routeTo))) specific.delivery = undefined
      return [row.id, specific] as const
    })
  )
  const requiredFallback = new Set<string>()
  for (const row of rows) {
    const specific = specificById.get(row.id)
    if (!specific?.pickup) requiredFallback.add(row.routeFrom)
    if (!specific?.delivery) requiredFallback.add(row.routeTo)
  }
  const unresolved = located.unresolved.filter((item) => requiredFallback.has(item.raw))
  if (unresolved.length > 0) {
    // A city centre is only an initial map viewport, never a selected address.
    const hints = unresolved.map(({ raw }) => {
      const parsed = parseAddress(raw)
      return parsed.city ? [parsed.city, parsed.region].filter(Boolean).join(", ") : ""
    })
    const cityHints = await loadPlacesGeo(hints, geoSource, { preferredRegion: baseRegionHint })
    return {
      ok: false,
      code: "route_not_ready",
      error: "Не удалось определить координаты части точек — маршрут не посчитан",
      unresolved: unresolved.map((item, index) => ({
        raw: item.raw,
        status: item.status,
        note: item.note ?? null,
        hint: cityHints.places.get(cityKey(hints[index]))?.point ?? null,
      })),
    }
  }

  // На этом шаге undefined быть не должно (проверили выше), но фильтруем явно
  const adaptRows = ordered.flatMap((row) => (row ? [{ ...row, organisationId: input.organizationId }] : []))
  const orderProblems: string[] = []
  const builtOrders = [] as NonNullable<ReturnType<typeof orderFromOrderRow>["order"]>[]
  const unpriced: Array<{ id: string; reason: string }> = []
  for (const row of adaptRows) {
    const built = orderFromOrderRow(
      row,
      located.places,
      input.organizationId,
      located.statuses,
      specificById.get(row.id)
    )
    if (!built.order) {
      orderProblems.push(...built.problems.map((problem) => `${row.id}: ${problem}`))
      continue
    }
    // Тип кузова в объявлении ATI не является типом погрузки заказа.
    // Не теряем его при переносе груза в заказ и повторном расчёте.
    const cache = row.atiCacheId ? cacheById.get(row.atiCacheId) : null
    if (cache?.truckType) built.order.bodyRequired = [bodyClass(cache.truckType)]
    if (cache?.loadingDate)
      built.order.window.pickup = { ...built.order.window.pickup, from: cache.loadingDate.toISOString() }
    if (cache?.unloadingDate)
      built.order.window.delivery = { ...built.order.window.delivery, from: cache.unloadingDate.toISOString() }
    // This screen measures the selected addresses, not a potentially stale
    // city-to-city kilometre value saved with the order.
    built.order.exchangeKm = null
    builtOrders.push(built.order)
    if (built.problems.length > 0) {
      for (const problem of built.problems) {
        if (/ставк|цена/i.test(problem)) unpriced.push({ id: row.id, reason: problem })
        else orderProblems.push(`${row.id}: ${problem}`)
      }
    }
  }
  if (builtOrders.length !== adaptRows.length) {
    return {
      ok: false,
      code: "route_not_ready",
      error: "Не все заказы готовы к расчёту",
      blockers: orderProblems,
    }
  }

  // Location belongs to the selected driver only when that driver is
  // actually linked to this vehicle and the GPS fix is recent.
  const lat = driver?.latitude
  const lng = driver?.longitude
  const hasDriverLocation = Boolean(
    driver &&
    driver.vehicleId === vehicleRow.id &&
    isDriverOnline(driver.lastGpsUpdate, now) &&
    typeof lat === "number" &&
    Number.isFinite(lat) &&
    Math.abs(lat) <= 90 &&
    typeof lng === "number" &&
    Number.isFinite(lng) &&
    Math.abs(lng) <= 180 &&
    (lat !== 0 || lng !== 0)
  )
  const byOrderId = new Map(builtOrders.map((order) => [order.id, order]))
  const moves: CapacityMove[] = operations.map((operation) => ({
    kind: operation.kind,
    order: byOrderId.get(operation.orderId)!,
  }))
  const firstPickup = moves[0].order.pickup
  const selectedLookup = selectedStart ? await loadPlacesGeo([selectedStart.label], geoSource) : null
  const selectedPlace = selectedStart ? selectedLookup?.places.get(cityKey(selectedStart.label)) : null
  const start: Place = selectedStart
    ? {
        id: `point:${selectedStart.point.lat.toFixed(6)},${selectedStart.point.lng.toFixed(6)}`,
        city: selectedStart.label,
        region: selectedPlace?.region ?? null,
        point: selectedStart.point,
        timeZone: selectedPlace?.timeZone ?? null,
      }
    : hasDriverLocation
      ? {
          id: `point:${(lat as number).toFixed(6)},${(lng as number).toFixed(6)}`,
          city: `Местоположение водителя ${driver?.name ?? ""}`.trim(),
          region: firstPickup.region,
          point: { lat: lat as number, lng: lng as number },
          timeZone: firstPickup.timeZone,
        }
      : firstPickup
  const vehicle = vehicleFromRow(vehicleOrg, start, settingsRow, base?.region ?? baseRegionHint)
  const baseSettings = settingsFromOrg(settingsRow)
  const deadlineHours = returnBy ? hoursUntilDeadline(returnBy, now, baseSettings.preparationHours) : null
  if (deadlineHours !== null && deadlineHours <= 0)
    return { ok: false, code: "infeasible", error: "До указанного срока не хватает времени на подготовку машины." }
  const settings = {
    ...baseSettings,
    returnMode: "free" as const,
    maxRouteHours: Math.min(input.maxHours ?? baseSettings.maxRouteHours, deadlineHours ?? Infinity),
  }
  let returnPlace: Place | null = selectedStart ? start : base
  if (input.destination) {
    const dest = input.destination
    const destinationLookup = await loadPlacesGeo([dest.label], geoSource)
    const known = destinationLookup.places.get(cityKey(dest.label))
    returnPlace = {
      id: `point:${dest.point.lat.toFixed(6)},${dest.point.lng.toFixed(6)}`,
      city: dest.label,
      point: dest.point,
      region: known?.region ?? null,
      timeZone: known?.timeZone ?? null,
    }
  }
  const includeReturn = Boolean(input.returnToBase && returnPlace)

  const regions = regionsFromRows([
    start.region,
    returnPlace?.region,
    ...builtOrders.flatMap((order) => [order.pickup.region, order.delivery.region]),
  ])
  const distance = new DistanceEngine({
    osrmUrl: process.env.OSRM_URL ?? null,
    fallbackEndpoints: routerFallbacks(),
    // A live GPS point changes continuously: don't put its coordinates into
    // the shared, permanent city-distance cache.
    store: null,
    requestBudget: Number(process.env.OSRM_REQUEST_BUDGET ?? 200) || 200,
    regions,
  })
  await distance.prefetch(chainPairs(start, moves, includeReturn ? returnPlace : null))

  const compatibilityWarnings: string[] = []
  for (const order of builtOrders) {
    const check = compatible(order, vehicle)
    if (!check.fits) {
      compatibilityWarnings.push(`${order.id}: ${check.reasons.join("; ")}`)
    }
    for (const note of check.unknown) compatibilityWarnings.push(`${order.id}: ${note}`)
  }

  const result = materialize(
    {
      orders: builtOrders,
      vehicle,
      settings,
      distance,
      now,
      stats: {
        consideredStates: 0,
        prunedStates: 0,
        distanceCalls: 0,
        distanceCacheHits: 0,
        elapsedMs: 0,
        exact: true,
        exactSequential: true,
        exactConsolidated: true,
        exactLimit: builtOrders.length,
        truncations: [],
      },
    },
    moves,
    {
      model: operations.some(
        (op, index) =>
          index > 0 &&
          op.kind === "load" &&
          operations.slice(0, index).filter((x) => x.kind === "load").length >
            operations.slice(0, index).filter((x) => x.kind === "unload").length
      )
        ? "consolidated"
        : "sequential",
      includeReturn,
      exact: true,
      returnPlace: returnPlace ?? start,
      openRouteNoReturnCommitment: !includeReturn,
    }
  )
  if (!result.plan) {
    return {
      ok: false,
      code: "infeasible",
      error: result.infeasible ?? "маршрут не влезает в ограничения организации",
    }
  }

  const plan = result.plan
  if (returnBy && plan.schedule.endAt.getTime() > returnBy.getTime())
    return { ok: false, code: "infeasible", error: "Маршрут не успевает завершиться к указанному сроку." }
  const economics = {
    ...plan.economics,
    status:
      (located.geocoded.length ||
        userPoints.size ||
        [...specificById.values()].some((item) => item.pickup || item.delivery)) &&
      plan.economics.status === "complete"
        ? ("preliminary" as const)
        : plan.economics.status,
  }
  const atiPointsUsed = [...specificById.values()].some((item) => item.pickup || item.delivery)
  const warnings = [
    ...(cacheIds.some((id) => !cacheById.has(id))
      ? [
          "Не найдены исходные объявления ATI некоторых заказов: проверьте даты, требования кузова и адреса у фрахтователя.",
        ]
      : []),
    ...(atiPointsUsed
      ? ["Координаты из объявления ATI предварительные — уточните склады у отправителя и получателя."]
      : []),
    ...(userPoints.size
      ? [`Точки выбраны логистом на карте: ${userPointAddresses.join(", ")}. Проверьте их точность.`]
      : []),
    ...(located.geocoded.length
      ? [`Координаты найдены геокодером: ${located.geocoded.join(", ")}. Расчёт предварительный.`]
      : []),
    ...(!selectedStart && !hasDriverLocation
      ? ["Свежая геопозиция водителя с выбранной машиной недоступна — подъезд к погрузке не включён в расчёт"]
      : []),
    ...plan.warnings,
    ...compatibilityWarnings,
    ...orderProblems,
  ]

  return {
    ok: true,
    plan: {
      id: plan.id,
      model: plan.model,
      orderIds: plan.orderIds,
      confidence: plan.confidence,
      exact: plan.exact,
      schedule: plan.schedule,
      economics,
      capacity: plan.capacity,
      returned: plan.returned,
      assumptions: plan.assumptions,
      warnings,
      reasons: plan.reasons,
      segments: plan.segments.map((segment) => ({
        kind: segment.kind,
        from: segment.from.city,
        to: segment.to.city,
        fromPoint: segment.from.point!,
        toPoint: segment.to.point!,
        km: segment.km,
        hours: segment.hours,
        source: segment.source,
      })),
      stopsCount: plan.stops.length,
    },
    operations,
    sourceOrders: adaptRows,
    sourceVehicle: vehicleOrg,
    sourceCaches: linkedCaches,
    baseIncluded: false,
    returnIncluded: includeReturn,
    start: {
      kind: selectedStart ? "selected" : hasDriverLocation ? "driver" : "pickup",
      point: start.point!,
      label: start.city,
      gpsUpdatedAt:
        !selectedStart && hasDriverLocation && driver?.lastGpsUpdate
          ? new Date(driver.lastGpsUpdate).toISOString()
          : null,
    },
    endBase: includeReturn && returnPlace?.point ? returnPlace.point : null,
    endLabel: includeReturn && returnPlace ? returnPlace.city : null,
    places: Object.fromEntries(
      cities.flatMap((raw) => {
        const place = located.places.get(cityKey(raw))
        return place ? [[raw, place.point]] : []
      })
    ),
    orderPlaces: Object.fromEntries(
      builtOrders.map((order) => [order.id, { fromPoint: order.pickup.point!, toPoint: order.delivery.point! }])
    ),
    vehicle: {
      id: vehicle.id,
      plate: vehicle.plate,
      capacityKg: vehicle.capacityKg,
      consumptionLPer100: vehicle.consumptionLPer100,
      consumptionEstimated: vehicle.consumptionEstimated,
      fuelPricePerL: vehicle.cost.fuelPricePerL,
      fuelPriceNote: fuelPriceNote(base?.region ?? baseRegionHint),
    },
    warnings,
    unpriced,
    router: measuredStats(plan, distance),
  }
}
