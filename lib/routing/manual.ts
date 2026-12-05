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
import { cityKey, parseAddress } from "./geo/address"
import { geocodeRoutePlaces } from "./geo/route-geocoder"
import { loadPlaces as loadPlacesGeo } from "./geo/places"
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
import { compatible } from "./compatibility"
import { DistanceEngine } from "./distance"
import type { CapacityMove } from "./capacity"
import type { Place, RoutePlan } from "./types"
import { distanceStore, geoSource, regionOfCity, routerFallbacks } from "./service"

export interface ManualEstimateRequest {
  organizationId: string
  orderIds: string[]
  vehicleId?: string | null
  now?: Date
}

type FailureCode =
  | "invalid_order_ids"
  | "orders_not_found"
  | "orders_not_routeable"
  | "vehicle_required"
  | "vehicle_not_found"
  | "route_not_ready"
  | "infeasible"

export type ManualEstimateFailure = {
  ok: false
  code: FailureCode
  error: string
  /** Заказы, которые не дали собрать рейс: id и причина словами. */
  blockers?: string[]
  notReady?: Array<{ id: string; problem: string }>
  unresolved?: Array<{ raw: string; status: string; note: string | null }>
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
  places: Record<string, { lat: number; lng: number }>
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
function chainPairs(base: Place, orders: Array<{ pickup: Place; delivery: Place }>, includeReturn: boolean) {
  const pairs: Array<{ a: Place; b: Place; mode: "loaded" | "deadhead" }> = []
  let current = base
  for (const order of orders) {
    // Едем к точке погрузки порожняком (если в кузове уже ничего нет — модель А).
    pairs.push({ a: current, b: order.pickup, mode: "deadhead" })
    // Само плечо груза — по байтам биржи, если километраж указан.
    pairs.push({ a: order.pickup, b: order.delivery, mode: "loaded" })
    current = order.delivery
  }
  if (includeReturn && orders.length > 0) {
    pairs.push({ a: current, b: base, mode: "deadhead" })
  }
  return pairs.filter((pair) => pair.a.id !== pair.b.id)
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
  const orderIds = uniqueIds(input.orderIds)
  if (!orderIds || orderIds.length === 0 || orderIds.length > 50) {
    return { ok: false, code: "invalid_order_ids", error: "Передайте от 1 до 50 уникальных заказов" }
  }
  if (!input.vehicleId) {
    return { ok: false, code: "vehicle_required", error: "Выберите машину — иначе нечего считать расход" }
  }

  type SelectedOrderRow = OrderRow & {
    organizationId: string | null
    status: string
    routeId: string | null
  }
  const rows = (await prisma.order.findMany({
    where: scopedWhere(input.organizationId, { id: { in: orderIds } }),
    select: {
      id: true,
      organizationId: true,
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

  const cities = ordered.flatMap((row) => (row ? [row.routeFrom, row.routeTo] : []))
  const located = await loadPlacesGeo(cities, geoSource, {
    preferredRegion: baseRegionHint,
    // Если справочник и проверенный кэш не знают точку, ищем её по имени
    // и региону. Ответ геокодера остаётся предварительным, а не verified.
    geocode: geocodeRoutePlaces,
    geocodeLimit: 100,
  })
  if (located.unresolved.length > 0) {
    return {
      ok: false,
      code: "route_not_ready",
      error: "Не удалось определить координаты части точек — маршрут не посчитан",
      unresolved: located.unresolved.map((item) => ({
        raw: item.raw,
        status: item.status,
        note: item.note ?? null,
      })),
    }
  }

  // На этом шаге undefined быть не должно (проверили выше), но фильтруем явно
  const adaptRows = ordered.flatMap((row) => (row ? [{ ...row, organisationId: input.organizationId }] : []))
  const orderProblems: string[] = []
  const builtOrders = [] as NonNullable<ReturnType<typeof orderFromOrderRow>["order"]>[]
  const unpriced: Array<{ id: string; reason: string }> = []
  for (const row of adaptRows) {
    const built = orderFromOrderRow(row, located.places, input.organizationId, located.statuses)
    if (!built.order) {
      orderProblems.push(...built.problems.map((problem) => `${row.id}: ${problem}`))
      continue
    }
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

  // Без базы не выдумываем точку старта: считаем только цепь между точками.
  const homeBase = base ?? builtOrders[0].pickup
  const vehicle = vehicleFromRow(vehicleOrg, homeBase, settingsRow, base?.region ?? baseRegionHint)
  const settings = settingsFromOrg(settingsRow)
  const includeReturn = Boolean(base) && settings.returnMode !== "free"

  const regions = regionsFromRows([
    homeBase.region,
    ...builtOrders.flatMap((order) => [order.pickup.region, order.delivery.region]),
  ])
  const distance = new DistanceEngine({
    osrmUrl: process.env.OSRM_URL ?? null,
    fallbackEndpoints: routerFallbacks(),
    store: distanceStore,
    requestBudget: Number(process.env.OSRM_REQUEST_BUDGET ?? 200) || 200,
    regions,
  })
  await distance.prefetch(chainPairs(homeBase, builtOrders, includeReturn))

  const compatibilityWarnings: string[] = []
  for (const order of builtOrders) {
    const check = compatible(order, vehicle)
    if (!check.fits) {
      compatibilityWarnings.push(`${order.id}: ${check.reasons.join("; ")}`)
    }
    for (const note of check.unknown) compatibilityWarnings.push(`${order.id}: ${note}`)
  }

  const moves: CapacityMove[] = builtOrders.flatMap((order) => [
    { kind: "load" as const, order },
    { kind: "unload" as const, order },
  ])
  const result = materialize(
    {
      orders: builtOrders,
      vehicle,
      settings,
      distance,
      now: input.now ?? new Date(),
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
    { model: "sequential", includeReturn, exact: true }
  )
  if (!result.plan) {
    return {
      ok: false,
      code: "infeasible",
      error: result.infeasible ?? "маршрут не влезает в ограничения организации",
    }
  }

  const plan = result.plan
  const economics = {
    ...plan.economics,
    status:
      located.geocoded.length && plan.economics.status === "complete"
        ? ("preliminary" as const)
        : plan.economics.status,
  }
  const warnings = [
    ...(located.geocoded.length
      ? [`Координаты найдены геокодером: ${located.geocoded.join(", ")}. Расчёт предварительный.`]
      : []),
    ...(base ? [] : ["база организации не задана — считается только цепь между точками, без выезда и возврата"]),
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
        km: segment.km,
        hours: segment.hours,
        source: segment.source,
      })),
      stopsCount: plan.stops.length,
    },
    baseIncluded: Boolean(base),
    returnIncluded: includeReturn,
    places: Object.fromEntries(
      cities.flatMap((raw) => {
        const place = located.places.get(cityKey(raw))
        return place ? [[raw, place.point]] : []
      })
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
