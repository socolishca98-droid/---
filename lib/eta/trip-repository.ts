// lib/eta/trip-repository.ts
//
// Серверная сборка прогноза рейса из базы.
//
// Разделение: lib/eta/trip.ts — чистая математика шкалы этапов (её можно
// тестировать без базы), этот файл — загрузка данных и их приведение к той
// форме. Сети здесь нет: геокодирование делает lib/geo/geocode.ts, погоду —
// lib/eta/weather/client.ts, оба с кэшем.
//
// Источник истины об ИСПОЛНЕНИИ этапа — существующая модель RouteStage
// (prisma/schema.prisma): type, status, sequence, plannedStartAt/plannedEndAt,
// startedAt/endedAt. Она была в проекте и раньше, но почти не использовалась:
// демо-сиды писали в неё, а читал только мобильный API. Параллельной модели
// этапов здесь не заводится.
//
// Изоляция организаций: organizationId передаётся обязательным параметром и
// стоит в КАЖДОМ условии запроса. Фильтр в интерфейсе ничего не решает.

import "server-only"

import { prisma } from "@/lib/prisma"
import {
  parseManualRouteSnapshot,
  reconcileManualOperations,
  snapshotMatches,
  type ManualRouteSnapshot,
} from "@/lib/routing/manual-operations"
import { geocodeAddressesWithSource } from "@/lib/geo/geocode"
import { loadPlaces } from "@/lib/routing/geo/places"
import { geocodeRoutePlaces } from "@/lib/routing/geo/route-geocoder"
import { cityKey } from "@/lib/routing/geo/address"
import { geoSource } from "@/lib/routing/service"
import { fetchOSRMRoute } from "./osrm-client"
import {
  buildRouteStages,
  calculateTripEta,
  type TripEtaOptions,
  type TripEtaResult,
  type TripStageInput,
} from "./trip"
import type { Coordinates } from "./types"
import type { VehicleInput } from "./vehicle-profile"
import type { RestRules } from "./driver-rest"
import type { StopRequest } from "./stops"

/** Максимум заказов в одном рейсе: защита от переполнения запроса. */
export const MAX_ROUTE_ORDERS = 50

export interface RouteTripSource {
  routeId: string
  organizationId: string
  /** Обновлять строки RouteStage, которых ещё нет */
  ensureStages?: boolean
  /** Возврат на базу в конце рейса (по умолчанию — из настроек организации) */
  returnToBase?: boolean
  /**
   * Диагностика: если передать объект, функция запишет в него время по шагам
   * («загрузка рейса», «сборка этапов», «расчёт»). Нужна, чтобы медленный
   * экран разбирать числами, а не догадками. В обычных вызовах не задаётся.
   */
  timings?: Record<string, number>
}

interface LoadedRoute {
  route: {
    id: string
    status: string
    driverId: string | null
    vehicleId: string | null
    startedAt: Date | null
  }
  orders: Array<{
    id: string
    routeFrom: string
    routeTo: string
    routeSequence: number | null
    distance: number
    weight: number | null
    volume: number | null
    overloadApproved: boolean
    status: string
    createdAt: Date
  }>
  vehicle: VehicleInput | null
  manualPlan: ManualRouteSnapshot | null
  manualPlanRaw: string | null
  settings: {
    baseLat: number | null
    baseLng: number | null
    baseAddress: string | null
    restDriveLimitMin: number
    restMinBreakMin: number
  }
  stages: Array<{
    id: string
    orderId: string | null
    type: string
    sequence: number | null
    startedAt: Date | null
    endedAt: Date | null
  }>
}

/** Вид RouteStage.type → вид остановки движка. */
const STAGE_TYPE_TO_STOP: Record<string, StopRequest["kind"]> = {
  loading: "loading",
  unloading: "unloading",
  rest: "other",
  other: "other",
}

/** Обратное соответствие: вид остановки → RouteStage.type. */
const STOP_TO_STAGE_TYPE: Record<StopRequest["kind"], string> = {
  loading: "loading",
  unloading: "unloading",
  documents: "other",
  waiting: "other",
  extra_point: "other",
  other: "other",
}

/**
 * Загружает рейс и всё, что нужно для прогноза. Только в рамках организации.
 *
 * Три запроса (рейс с заказами, настройки парка, этапы рейса) независимы и
 * идут параллельно. По очереди они складывались в 3–4 секунды: у удалённой
 * базы каждое обращение — отдельный сетевой круг, и на экране водителя это
 * была самая долгая часть ответа.
 */
async function loadRoute(source: RouteTripSource): Promise<LoadedRoute | null> {
  const [route, settings, manualRow, stages] = await Promise.all([
    prisma.route.findFirst({
      where: { id: source.routeId, organizationId: source.organizationId },
      select: {
        id: true,
        status: true,
        driverId: true,
        vehicleId: true,
        startedAt: true,
        orders: {
          select: {
            id: true,
            routeFrom: true,
            routeTo: true,
            routeSequence: true,
            distance: true,
            weight: true,
            volume: true,
            overloadApproved: true,
            status: true,
            createdAt: true,
          },
          orderBy: [{ routeSequence: "asc" }, { createdAt: "asc" }],
          take: MAX_ROUTE_ORDERS,
        },
        vehicle: {
          select: {
            type: true,
            capacity: true,
            volume: true,
            length: true,
            width: true,
            height: true,
          },
        },
      },
    }),
    prisma.fleetSettings.findFirst({
      where: { organizationId: source.organizationId },
      select: {
        baseLat: true,
        baseLng: true,
        baseAddress: true,
        restDriveLimitMin: true,
        restMinBreakMin: true,
      },
    }),
    // Separate table keeps legacy routes operational before the migration.
    prisma.manualRoutePlan
      .findFirst({
        where: { routeId: source.routeId, organizationId: source.organizationId },
        select: { payload: true },
      })
      .catch((error: unknown) => {
        if ((error as { code?: string })?.code === "P2021") return null
        throw error
      }),
    prisma.routeStage.findMany({
      where: { routeId: source.routeId, organizationId: source.organizationId },
      select: {
        id: true,
        orderId: true,
        type: true,
        sequence: true,
        startedAt: true,
        endedAt: true,
      },
      orderBy: [{ sequence: "asc" }, { createdAt: "asc" }],
    }),
  ])

  if (!route) return null
  const manualPlan = parseManualRouteSnapshot(manualRow?.payload)
  if (manualRow && !manualPlan) throw new Error("Сохранённый план рейса повреждён")

  return {
    route: {
      id: route.id,
      status: route.status,
      driverId: route.driverId,
      vehicleId: route.vehicleId,
      startedAt: route.startedAt,
    },
    orders: route.orders,
    manualPlan,
    manualPlanRaw: manualRow?.payload ?? null,
    vehicle: route.vehicle
      ? {
          type: route.vehicle.type ?? undefined,
          capacity: route.vehicle.capacity ?? undefined,
          volume: route.vehicle.volume ?? undefined,
          length: route.vehicle.length ?? undefined,
          width: route.vehicle.width ?? undefined,
          height: route.vehicle.height ?? undefined,
        }
      : null,
    settings: {
      baseLat: settings?.baseLat ?? null,
      baseLng: settings?.baseLng ?? null,
      baseAddress: settings?.baseAddress ?? null,
      restDriveLimitMin: settings?.restDriveLimitMin ?? 270,
      restMinBreakMin: settings?.restMinBreakMin ?? 45,
    },
    stages,
  }
}

/** Координаты точек рейса: кэш GeoCache + геокодер (Nominatim), с паузами. */
async function resolvePoints(
  loaded: LoadedRoute
): Promise<{ byOrder: Map<string, { from?: Coordinates; to?: Coordinates }>; origin?: Coordinates }> {
  const snapshots = new Map((loaded.manualPlan?.orders ?? []).map((order) => [order.id, order]))
  const needsGeocode = loaded.orders.filter((order) => {
    const saved = snapshots.get(order.id)
    return !saved || saved.from !== order.routeFrom || saved.to !== order.routeTo
  })
  const names = needsGeocode.flatMap((order) => [order.routeFrom, order.routeTo])
  let coords: Map<string, Coordinates> = new Map()
  if (names.length && loaded.manualPlan) {
    const located = await loadPlaces(names, geoSource, {
      preciseAddresses: true,
      geocode: geocodeRoutePlaces,
      geocodeLimit: 100,
    })
    coords = new Map(
      names.flatMap((name) => {
        const point = located.places.get(cityKey(name))?.point
        return point ? [[name.trim(), point] as [string, Coordinates]] : []
      })
    )
  } else if (names.length) {
    const found = (await geocodeAddressesWithSource(names)).coords
    coords = new Map([...found].flatMap(([name, point]) => (point ? [[name, point] as [string, Coordinates]] : [])))
  }
  const byOrder = new Map<string, { from?: Coordinates; to?: Coordinates }>()
  for (const order of loaded.orders) {
    const saved = snapshots.get(order.id)
    const matches = saved && saved.from === order.routeFrom && saved.to === order.routeTo
    byOrder.set(
      order.id,
      matches
        ? { from: saved.fromPoint, to: saved.toPoint }
        : {
            from: coords.get(order.routeFrom.trim()) ?? undefined,
            to: coords.get(order.routeTo.trim()) ?? undefined,
          }
    )
  }

  let origin: Coordinates | undefined
  if (loaded.settings.baseLat != null && loaded.settings.baseLng != null) {
    origin = { lat: loaded.settings.baseLat, lng: loaded.settings.baseLng }
  }

  return { byOrder, origin }
}

/** Фактические времена этапов из RouteStage. */
function actualsFromStages(loaded: LoadedRoute): Map<string, { startAt?: Date | null; endAt?: Date | null }> {
  const map = new Map<string, { startAt?: Date | null; endAt?: Date | null }>()

  for (const stage of loaded.stages) {
    // Движение и возврат на базу: у заказа может быть несколько плеч, поэтому
    // в ключ входит номер этапа. Иначе отметка «начал движение» на втором
    // плече ушла бы на первое.
    if (stage.type === "driving" || stage.type === "return_to_base") {
      const key = `${stage.orderId ?? "route"}:driving:${stage.sequence ?? 0}`
      const existing = map.get(key)
      map.set(key, {
        startAt:
          existing?.startAt && stage.startedAt
            ? new Date(Math.min(existing.startAt.getTime(), stage.startedAt.getTime()))
            : (stage.startedAt ?? existing?.startAt ?? null),
        endAt:
          existing?.endAt && stage.endedAt
            ? new Date(Math.max(existing.endAt.getTime(), stage.endedAt.getTime()))
            : (stage.endedAt ?? existing?.endAt ?? null),
      })
      continue
    }

    if (!stage.orderId) continue
    const stopKind = STAGE_TYPE_TO_STOP[stage.type] ?? "other"
    const key = `${stage.orderId}:${stopKind}`
    const existing = map.get(key)
    // Берём самое раннее начало и самое позднее окончание: этап мог быть
    // прерван и возобновлён, и длительность не должна потеряться.
    map.set(key, {
      startAt:
        existing?.startAt && stage.startedAt
          ? new Date(Math.min(existing.startAt.getTime(), stage.startedAt.getTime()))
          : (stage.startedAt ?? existing?.startAt ?? null),
      endAt:
        existing?.endAt && stage.endedAt
          ? new Date(Math.max(existing.endAt.getTime(), stage.endedAt.getTime()))
          : (stage.endedAt ?? existing?.endAt ?? null),
    })
  }

  return map
}

/**
 * Создаёт отсутствующие строки RouteStage для рейса.
 *
 * Идемпотентно: существующие этапы не перезаписываются, поэтому повторный
 * вызов ничего не ломает и не дублирует операции. Расхождение в количестве
 * этапов (заказы добавили) тоже обрабатывается — доберём только новые.
 */
export async function ensureRouteStages(
  source: RouteTripSource,
  // Уже загруженный рейс: getRouteTripEta грузит его сам, и второй такой же
  // запрос в базу только удваивал время ответа (см. замеры /api/m/route)
  preloaded?: LoadedRoute
): Promise<number> {
  const loaded = preloaded ?? (await loadRoute(source))
  if (!loaded) return 0

  const built = await buildStagesForRoute(loaded, { ...source, returnToBase: undefined })
  return syncRouteStages(loaded, built, source)
}

/**
 * Приводит строки RouteStage в соответствие с уже построенными этапами.
 *
 * Отдельная функция нужна, чтобы getRouteTripEta не строил этапы дважды:
 * сборка этапов — самая дорогая часть прогноза (геокодер + маршрутизатор),
 * а раньше она выполнялась и в ensureRouteStages, и сразу после неё.
 */
async function syncRouteStages(
  loaded: LoadedRoute,
  built: Awaited<ReturnType<typeof buildStagesForRoute>>,
  source: RouteTripSource
): Promise<number> {
  // Pickup and delivery are unique per order in a manual plan. Their identity
  // is the operation, not the transient position in the route. Reuse the
  // original row (especially one with a driver's fact) when stops move.
  const unused = new Set(loaded.stages.map((stage) => stage.id))
  const resequenced: Array<{ id: string; sequence: number }> = []
  const missing: TripStageInput[] = []
  for (const stage of built.stages) {
    const type = routeStageType(stage)
    const stableStop = Boolean(loaded.manualPlan && stage.orderId && (type === "loading" || type === "unloading"))
    const candidates = loaded.stages.filter(
      (row) =>
        unused.has(row.id) &&
        (stableStop ? row.orderId === stage.orderId && row.type === type : routeStageKey(row) === routeStageKey(stage))
    )
    // If an earlier sync left a duplicate, prefer the row with the actual fact.
    candidates.sort((a, b) => Number(Boolean(b.startedAt || b.endedAt)) - Number(Boolean(a.startedAt || a.endedAt)))
    const match = candidates[0]
    if (!match) {
      missing.push(stage)
      continue
    }
    unused.delete(match.id)
    if (stableStop && match.sequence !== stage.sequence) resequenced.push({ id: match.id, sequence: stage.sequence })
  }

  // Unused, unmarked rows are obsolete, but historical facts are never deleted.
  const stale = loaded.stages.filter(
    (stage) => unused.has(stage.id) && stage.startedAt == null && stage.endedAt == null
  )
  // Save geometry alongside the stage rows, atomically. A future route edit
  // must be able to reconstruct the exact plan against which facts were made.
  const persistedStages = built.stages.map((stage): TripStageInput => ({
    kind: stage.kind,
    sequence: stage.sequence,
    orderId: stage.orderId ?? null,
    ...(stage.address ? { address: stage.address } : {}),
    ...(stage.from ? { from: stage.from } : {}),
    ...(stage.to ? { to: stage.to } : {}),
    ...(stage.point ? { point: stage.point } : {}),
    ...(stage.leg ? { leg: stage.leg } : {}),
    ...(stage.stop ? { stop: { kind: stage.stop.kind } } : {}),
  }))
  const planPayload = loaded.manualPlan && JSON.stringify({ ...loaded.manualPlan, executionStages: persistedStages })
  const planChanged = Boolean(planPayload && planPayload !== loaded.manualPlanRaw)
  if (!stale.length && !resequenced.length && !missing.length && !planChanged) return 0
  await prisma.$transaction(async (tx) => {
    if (planChanged && planPayload && loaded.manualPlanRaw) {
      const updated = await tx.manualRoutePlan.updateMany({
        where: { routeId: source.routeId, organizationId: source.organizationId, payload: loaded.manualPlanRaw },
        data: { payload: planPayload },
      })
      if (updated.count !== 1) throw new Error("План рейса изменился одновременно. Повторите действие")
    }
    if (stale.length > 0) {
      await tx.routeStage.deleteMany({
        where: {
          routeId: source.routeId,
          organizationId: source.organizationId,
          id: { in: stale.map((stage) => stage.id) },
          startedAt: null,
          endedAt: null,
        },
      })
    }
    for (const stage of resequenced) {
      await tx.routeStage.updateMany({
        where: { id: stage.id, routeId: source.routeId, organizationId: source.organizationId },
        data: { sequence: stage.sequence },
      })
    }
    for (const stage of missing) {
      await tx.routeStage.create({
        data: {
          organizationId: source.organizationId,
          routeId: source.routeId,
          orderId: stage.orderId ?? null,
          type: routeStageType(stage),
          status: "planned",
          sequence: stage.sequence,
        },
      })
    }
  })
  return missing.length
}

/**
 * Ключ фактических отметок этапа. Должен совпадать с тем, что пишет
 * actualsFromStages, иначе отметка водителя не попадёт в прогноз.
 */
function stageKey(stage: TripStageInput): string {
  if (stage.kind === "driving" || stage.kind === "return_to_base") {
    return `${stage.orderId ?? "route"}:driving:${stage.sequence}`
  }
  return `${stage.orderId ?? "route"}:${stage.stop?.kind ?? "other"}`
}

/** Вид этапа в модели RouteStage. */
function routeStageType(stage: TripStageInput): string {
  if (stage.kind === "driving") return "driving"
  if (stage.kind === "return_to_base") return "return_to_base"
  return STOP_TO_STAGE_TYPE[stage.stop?.kind ?? "other"]
}

/** Ключ этапа: по нему этап рейса сопоставляется со строкой RouteStage. */
function routeStageKey(stage: {
  type?: string
  kind?: TripStageInput["kind"]
  stop?: TripStageInput["stop"]
  orderId?: string | null
  sequence?: number | null
}): string {
  const type =
    stage.type ??
    (stage.kind === "driving"
      ? "driving"
      : stage.kind === "return_to_base"
        ? "return_to_base"
        : STOP_TO_STAGE_TYPE[stage.stop?.kind ?? "other"])
  return `${type}:${stage.orderId ?? "route"}:${stage.sequence ?? 0}`
}

/**
 * Гарантирует наличие строк RouteStage и возвращает их id в ТОМ ЖЕ порядке,
 * что и этапы рейса (индекс этапа → id строки).
 *
 * Нужно, чтобы команда водителя («завершил погрузку») попала именно в тот
 * этап, который показан ему на экране, а не в похожий соседний.
 */
export async function listRouteStageIds(source: RouteTripSource): Promise<Array<string | null> | null> {
  const loaded = await loadRoute(source)
  if (!loaded) return null

  await ensureRouteStages(source)

  const rows = await prisma.routeStage.findMany({
    where: { routeId: source.routeId, organizationId: source.organizationId },
    select: { id: true, orderId: true, type: true, sequence: true, createdAt: true },
    orderBy: [{ sequence: "asc" }, { createdAt: "asc" }],
  })

  const built = await buildStagesForRoute(loaded, source)

  const byKey = new Map<string, string>()
  for (const row of rows) {
    byKey.set(`${row.type}:${row.orderId ?? "route"}:${row.sequence ?? 0}`, row.id)
  }

  return built.stages.map((stage) => byKey.get(routeStageKey(stage)) ?? null)
}

/**
 * Строит этапы рейса из заказов. ЕДИНАЯ точка для ensureRouteStages,
 * listRouteStageIds и getRouteTripEta: раньше ensure строил без базы и без
 * возврата на базу, поэтому этап «возвращение на базу» не имел строки
 * RouteStage — команда водителя на нём отвечала «Этап рейса не найден».
 */
async function buildStagesForRoute(loaded: LoadedRoute, source: RouteTripSource) {
  const { byOrder } = await resolvePoints(loaded)
  // Заказы, у которых не нашлись координаты: без них не строится ни один
  // этап, и движок должен сказать об этом прямо, перечислив адреса, а не
  // молча выбросить их из маршрута.
  const unlocatedOrders = loaded.orders
    .filter((order) => !byOrder.get(order.id)?.from || !byOrder.get(order.id)?.to)
    .map((order) => `${order.routeFrom} → ${order.routeTo}`)
  const snapshot = loaded.manualPlan
  const operations = snapshot
    ? reconcileManualOperations(
        snapshot,
        loaded.orders.map((order) => order.id)
      )
    : undefined

  const routeOrders = loaded.orders.map((order) => ({
    id: order.id,
    routeFrom: order.routeFrom,
    routeTo: order.routeTo,
    from: byOrder.get(order.id)?.from,
    to: byOrder.get(order.id)?.to,
    routeSequence: order.routeSequence,
  }))
  const origin = snapshot
    ? snapshot.start.kind === "driver" &&
      (snapshot.driverId !== loaded.route.driverId || snapshot.vehicleId !== loaded.route.vehicleId)
      ? null
      : { point: snapshot.start, address: snapshot.start.label }
    : originPoint(loaded)
  const returnToBase =
    source.returnToBase === false
      ? null
      : snapshot
        ? snapshot.returnBase
          ? { point: snapshot.returnBase, address: snapshot.returnBase.label }
          : null
        : originPoint(loaded)

  // A marked stage is a historical fact tied to the geometry shown at the
  // time, not to the current address or a reused sequence number. Keep the
  // whole executed prefix and rebuild only the unstarted suffix from its end.
  let prefix: TripStageInput[] = []
  if (snapshot) {
    const previous =
      snapshot.executionStages ??
      buildRouteStages(
        snapshot.orders.map((order, index) => ({
          id: order.id,
          routeFrom: order.from,
          routeTo: order.to,
          from: order.fromPoint,
          to: order.toPoint,
          routeSequence: index + 1,
        })),
        {
          origin: { point: snapshot.start, address: snapshot.start.label },
          operations: snapshot.operations,
          returnToBase: snapshot.returnBase ? { point: snapshot.returnBase, address: snapshot.returnBase.label } : null,
        }
      )
    const marked = loaded.stages.filter((stage) => stage.startedAt || stage.endedAt)
    const oldKeys = new Set(previous.map(routeStageKey))
    if (marked.some((stage) => !oldKeys.has(routeStageKey(stage))))
      throw new Error("История этапов рейса не совпадает с сохранённым планом; требуется сверка логистом")
    const markedKeys = new Set(marked.map(routeStageKey))
    const lastMarked = previous.reduce(
      (last, stage, index) => (markedKeys.has(routeStageKey(stage)) ? index : last),
      -1
    )
    if (lastMarked >= 0) prefix = previous.slice(0, lastMarked + 1)
  }

  const completedOperations = new Set(
    prefix.flatMap((stage) =>
      stage.orderId && (stage.kind === "loading" || stage.kind === "unloading")
        ? [`${stage.kind}:${stage.orderId}`]
        : []
    )
  )
  const remaining = operations?.filter(
    (operation) =>
      !completedOperations.has(`${operation.kind === "load" ? "loading" : "unloading"}:${operation.orderId}`)
  )
  const last = prefix.at(-1)
  const lastPoint = last && (last.kind === "driving" || last.kind === "return_to_base" ? last.to : last.point)
  const lastAddress =
    last?.kind === "driving" || last?.kind === "return_to_base" ? last.address?.split(" → ").at(-1) : last?.address
  const tail = buildRouteStages(routeOrders, {
    origin: lastPoint ? { point: lastPoint, address: lastAddress } : origin,
    operations: prefix.length ? remaining : operations,
    operationsAreRemaining: Boolean(prefix.length),
    sequenceOffset: prefix.length,
    stopAtMissingPoint: Boolean(snapshot),
    returnToBase,
  })
  return { stages: [...prefix, ...tail], unlocatedOrders }
}

/** Точка базы организации или null, если база не задана в настройках. */
function originPoint(loaded: LoadedRoute) {
  if (loaded.settings.baseLat == null || loaded.settings.baseLng == null) return null
  return {
    point: { lat: loaded.settings.baseLat, lng: loaded.settings.baseLng },
    address: loaded.settings.baseAddress ?? "база",
  }
}

/**
 * Дорожные расстояния плеч рейса из OSRM: карта «индекс этапа → метры».
 *
 * Один запрос на весь рейс: начало первого плеча, конец последнего и начала
 * всех остальных плеч как путевые точки. Плечо i начинается в точке i,
 * поэтому в «путевые» идут начала ВСЕХ плеч, кроме первого.
 *
 * Ответ разбирается по плечам: если их число не совпало с числом этапов,
 * расстояния не применяются — лучше честная оценка по прямой, чем
 * расстояние чужого плеча.
 *
 * Любая ошибка (сеть, таймаут, пустой ответ) → null: вызывающий код
 * остаётся на прежней оценке, а движок помечает плечо приблизительным.
 */
async function osrmLegDistances(stages: readonly TripStageInput[]): Promise<Map<number, number> | null> {
  const legIndexes: number[] = []
  const legPoints: Array<{ from: Coordinates; to: Coordinates }> = []

  stages.forEach((stage, index) => {
    if (stage.kind !== "driving" && stage.kind !== "return_to_base") return
    if (!stage.from || !stage.to) return
    legIndexes.push(index)
    legPoints.push({ from: stage.from, to: stage.to })
  })

  if (legPoints.length === 0) return null

  try {
    const osrm = await fetchOSRMRoute(
      legPoints[0].from,
      legPoints[legPoints.length - 1].to,
      legPoints.slice(1).map((leg) => ({ lat: leg.from.lat, lng: leg.from.lng }))
    )
    const osrmLegs = osrm.routes[0]?.legs ?? []
    if (osrmLegs.length !== legPoints.length) return null

    const distances = new Map<number, number>()
    legIndexes.forEach((stageIndex, legIndex) => {
      const distance = osrmLegs[legIndex]?.distance ?? 0
      // Нулевое расстояние не применяем: это ответ без данных по плечу
      if (distance > 0) distances.set(stageIndex, distance)
    })
    return distances.size > 0 ? distances : null
  } catch {
    // Маршрутизатор недоступен — оценка по прямой остаётся
    return null
  }
}

/**
 * Кэш прогноза рейса.
 *
 * Зачем: getRouteTripEta ходит в геокодер и в OSRM — это секунды сетевого
 * времени. Приложение водителя опрашивает /api/m/route каждые 30 секунд, и
 * каждый опрос заново геокодировал те же адреса: эндпоинт отвечал 7–12 с на
 * тёплом сервере. Приёмка это и показала.
 *
 * Портим кэш сразу, как только меняются отметки водителя: подпись считается по
 * фактическим временам этапов и статусам заказов. Пять минут — предел, после
 * которого прогноз пересчитывается в любом случае (время идёт).
 */
const TRIP_ETA_TTL_MS = 5 * 60_000
const TRIP_ETA_CACHE_LIMIT = 200
const tripEtaCache = new Map<string, { at: number; signature: string; synced: boolean; value: TripEtaResult }>()

/** Подпись состояния рейса: всё, что влияет на прогноз. */
function tripEtaSignature(
  loaded: LoadedRoute,
  actuals: Map<string, { startAt?: Date | null; endAt?: Date | null }>
): string {
  const stages = loaded.stages
    .map((stage) => `${stage.type}:${stage.orderId ?? "route"}:${stage.sequence ?? 0}`)
    .join(",")
  const marks = [...actuals.entries()]
    .map(([key, value]) => `${key}@${value.startAt?.getTime() ?? ""}-${value.endAt?.getTime() ?? ""}`)
    .sort()
    .join(";")
  // Порядок точек (routeSequence) влияет на маршрут и пробег — без него в
  // подписи перестановка заказов внутри рейса до 5 минут отдавала старый
  // прогноз из tripEtaCache.
  // Address, assignment and settings changes matter even when the sequence is
  // unchanged. Use structured serialization to avoid delimiter collisions.
  return JSON.stringify({
    route: loaded.route,
    orders: loaded.orders,
    vehicle: loaded.vehicle,
    settings: loaded.settings,
    manualPlan: loaded.manualPlan,
    stages,
    marks,
  })
}

/**
 * Прогноз по рейсу: единый механизм для кабинета водителя, карты логиста,
 * помощника сборки и оптимизатора.
 *
 * Возвращает null, если рейс не принадлежит организации — вызывающий код
 * обязан отдать 404, а не «пустой прогноз».
 */
export async function getRouteTripEta(source: RouteTripSource): Promise<TripEtaResult | null> {
  const timings = source.timings
  let mark = Date.now()
  const lap = (name: string) => {
    if (!timings) return
    const now = Date.now()
    timings[name] = (timings[name] ?? 0) + (now - mark)
    mark = now
  }
  if (timings) mark = Date.now()

  const loaded = await loadRoute(source)
  lap("loadRoute")
  if (!loaded) return null

  const actuals = actualsFromStages(loaded)

  // Свежий прогноз при том же состоянии рейса — из памяти, без сети
  const signature = `${tripEtaSignature(loaded, actuals)}|return:${source.returnToBase === false ? "no" : "default"}`
  const cached = tripEtaCache.get(source.routeId)
  // Кэш годится, только если этапы рейса уже были записаны тем вызовом, что
  // его наполнил: иначе пропустим создание строк RouteStage, и водителю будет
  // некуда писать отметки.
  if (
    cached &&
    cached.signature === signature &&
    (!source.ensureStages || cached.synced) &&
    Date.now() - cached.at < TRIP_ETA_TTL_MS
  ) {
    return cached.value
  }

  const built = await buildStagesForRoute(loaded, source)
  lap("buildStages")

  // Этапы должны существовать строками, иначе некуда писать отметки водителя.
  // Синхронизируем по уже построенным этапам — без второй сборки.
  if (source.ensureStages) {
    // A what-if forecast without return must not rewrite the real itinerary.
    const canonical =
      source.returnToBase === false ? await buildStagesForRoute(loaded, { ...source, returnToBase: undefined }) : built
    await syncRouteStages(loaded, canonical, source)
    lap("syncStages")
  }

  const unlocatedOrders = built.unlocatedOrders
  const stages: TripStageInput[] = built.stages
    .map((stage) => ({
      ...stage,
      actualStartAt: actuals.get(stageKey(stage))?.startAt ?? stage.actualStartAt ?? null,
      actualEndAt: actuals.get(stageKey(stage))?.endAt ?? stage.actualEndAt ?? null,
    }))
    .map((stage) => ({
      ...stage,
      // Расстояние берём из заказа ТОЛЬКО у плеча «погрузка → выгрузка»:
      // поле Order.distance считает именно его. Раньше оно проставлялось
      // каждому плечу заказа, и плечо ДО склада получало то же расстояние —
      // длина рейса удваивалась.
      distanceM:
        !loaded.manualPlan && stage.kind === "driving" && stage.leg === "to_dropoff" && stage.orderId
          ? (loaded.orders.find((order) => order.id === stage.orderId)?.distance ?? 0) * 1000
          : null,
    }))

  // ── Дорожные расстояния плеч по OSRM ──
  //
  // Раньше движок рейса не обращался к маршрутизатору вовсе: плечо до
  // склада и возврат на базу считались по прямой ×1.3, а плечо
  // «погрузка → выгрузка» подставляло Order.distance — километры, которые
  // вносит логист вручную. Из-за этого прогноз водителя и оптимизатор
  // расходились на одном и том же рейсе, а «дорогие» км заказа выглядели
  // как измерение дороги.
  //
  // Теперь по цепочке плеч делается ОДИН запрос OSRM — тот же приём, что в
  // оптимизаторе (app/api/routes/optimizer/route.ts). Маршрутизатор
  // недоступен → остаётся прежняя оценка по прямой, и dataQuality честно
  // пишет, у скольких плеч расстояние приблизительное.
  const snapshot = loaded.manualPlan
  const movements = stages
    .map((stage, index) => ({ stage, index }))
    .filter(({ stage }) => (stage.kind === "driving" || stage.kind === "return_to_base") && stage.from && stage.to)
  const samePoint = (a: Coordinates, b: Coordinates) =>
    Math.abs(a.lat - b.lat) < 0.000001 && Math.abs(a.lng - b.lng) < 0.000001
  const useSaved =
    snapshot &&
    snapshotMatches(snapshot, loaded.orders, loaded.route.driverId, loaded.route.vehicleId) &&
    movements.length === snapshot.legs.length &&
    movements.every(
      ({ stage }, index) =>
        samePoint(stage.from!, snapshot.legs[index].from) && samePoint(stage.to!, snapshot.legs[index].to)
    )
  const osrmDistances = useSaved ? null : await osrmLegDistances(stages)
  if (useSaved && snapshot) {
    movements.forEach(({ index }, i) => {
      stages[index] = { ...stages[index], distanceM: snapshot.legs[i].km * 1000 }
    })
  } else if (osrmDistances) {
    for (const [index, distanceM] of osrmDistances) stages[index] = { ...stages[index], distanceM }
  }

  const restRules: Partial<RestRules> = {
    maxDrivingMinutes: loaded.settings.restDriveLimitMin,
    breakMinutes: loaded.settings.restMinBreakMin,
    jurisdiction: "RU (настройки организации)",
  }

  const options: TripEtaOptions = {
    now: new Date(),
    vehicle: loaded.vehicle ?? undefined,
    restRules,
    // Ограничения маршрута в проекте не хранятся структурно (см. отчёт):
    // передаём пустой список, а не выдуманные.
    restrictions: [],
    // Источник расстояний плеч — только если маршрутизатор реально ответил
    routingSource:
      osrmDistances || (useSaved && snapshot?.legs.every((leg) => leg.source !== "estimate")) ? "osrm" : "fallback",
    unlocatedOrders,
    totalOrders: loaded.orders.length,
  }

  const result = calculateTripEta(stages, options)
  if (snapshot) {
    const orders = new Map(loaded.orders.map((order) => [order.id, order]))
    const carried = new Set<string>()
    for (const stage of result.stages) {
      if (!stage.orderId) continue
      if (stage.kind === "unloading") carried.delete(stage.orderId)
      if (stage.kind !== "loading") continue
      carried.add(stage.orderId)
      const weight = [...carried].reduce((sum, id) => sum + (orders.get(id)?.weight ?? 0), 0)
      const volume = [...carried].reduce((sum, id) => sum + (orders.get(id)?.volume ?? 0), 0)
      const capacity = loaded.vehicle?.capacity ?? 0
      const maxVolume = loaded.vehicle?.volume ?? 0
      const unverified =
        carried.size > 1 &&
        (!(capacity > 0) ||
          !(maxVolume > 0) ||
          [...carried].some((id) => {
            const cargo = orders.get(id)
            return (
              !cargo ||
              !(Number.isFinite(cargo.weight) && (cargo.weight ?? 0) > 0) ||
              !(Number.isFinite(cargo.volume) && (cargo.volume ?? 0) > 0)
            )
          }))
      const overload =
        !orders.get(stage.orderId)?.overloadApproved &&
        ((capacity > 0 && weight > capacity) || (maxVolume > 0 && volume > maxVolume))
      if (!stage.completed && !stage.actualStartAt && (unverified || overload)) {
        stage.loadingBlockReason = unverified
          ? "Совместную загрузку нельзя проверить без веса и объёма всех грузов и вместимости машины. Обратитесь к логисту."
          : "Погрузка превысит вместимость машины. Логисту нужно изменить порядок грузов или согласовать перегруз"
        if (!result.dataQuality.warnings.includes(stage.loadingBlockReason))
          result.dataQuality.warnings.push(stage.loadingBlockReason)
        result.reliable = false
        result.reliabilityNote = stage.loadingBlockReason
      }
    }
  }
  lap("calculate")

  if (tripEtaCache.size >= TRIP_ETA_CACHE_LIMIT) {
    // Простейшая уборка: удаляем самый старый прогноз
    const oldest = [...tripEtaCache.entries()].sort((a, b) => a[1].at - b[1].at)[0]
    if (oldest) tripEtaCache.delete(oldest[0])
  }
  tripEtaCache.set(source.routeId, {
    at: Date.now(),
    signature,
    synced: Boolean(source.ensureStages),
    value: result,
  })

  return result
}

/** Правила отдыха организации — для кабинета водителя и объяснений. */
export async function getRestRules(organizationId: string): Promise<Partial<RestRules>> {
  const settings = await prisma.fleetSettings.findFirst({
    where: { organizationId },
    select: { restDriveLimitMin: true, restMinBreakMin: true },
  })

  return {
    maxDrivingMinutes: settings?.restDriveLimitMin ?? 270,
    breakMinutes: settings?.restMinBreakMin ?? 45,
    jurisdiction: "RU (настройки организации)",
  }
}
