import { hoursUntilDeadline } from "./deadline"
import type { CandidateScope } from "./api"
import { discoverCandidates, requireDiscoveryScope, DiscoveryError, type DiscoveryScope } from "./candidate-discovery"
import type { BuilderLoad } from "../logist-mobile/route-builder"
import { manualImportPool } from "./manual-import-pool"
import { logistActions, type LogistAction } from "./logist-actions"
// lib/routing/service.ts
//
// Серверный слой: собрать данные организации и посчитать план.
//
// Здесь — единственное место, где ядро встречается с базой. Всё остальное
// (lib/routing/types.ts … builder.ts) чистые функции, поэтому расчёт можно
// повторить в тестах без базы и получить тот же ответ.
//
// Правила:
//   · организация берётся из проверенной сессии, а не из тела запроса;
//   · координаты городов — из общего справочника (ATI/геокодер), отсутствие
//     координат не заменяется «нулём», а попадает в причины;
//   · расчёт идёт на сервере: экран только показывает результат.

import { prisma } from "@/lib/prisma"
import { scopedWhere } from "@/lib/org"
import { geocodeRoutePlaces } from "./geo/route-geocoder"
import { atiOrderPlaces } from "./geo/ati-points"
import { resolveRoutePhones } from "./contactable"
import { preliminaryCache } from "./preliminary-availability"
import { rateStatus } from "../pricing/status"
import { labourAdvisory } from "./labour-advisory"
import { commercialOpportunities, type CommercialCandidate, type CommercialReport } from "./commercial"

import {
  baseFromSettings,
  orderFromAtiRow,
  orderFromOrderRow,
  readiness,
  regionsFromRows,
  settingsFromOrg,
  vehicleFromRow,
  type AtiLoadRow,
  type FleetSettingsRow,
  type OrderRow,
  type Readiness,
} from "./adapter"
import { planFleet, type FleetPlan, type PlanInput, type CommercialSeedResults } from "./index"
import { loadPlaces as loadPlacesGeo, regionOfCity as regionOfCityFromSource, type GeoSource } from "./geo/places"
import type { DistanceCacheStore, DistanceEngine } from "./distance"
import { cityKey, cityLookupKey, parseAddress } from "./geo/address"
import type { LoadOrder, Place, RoutePlan, Vehicle } from "./types"

import { serverEconomicStrategy, type EconomicStrategy } from "./economic-strategy"
import { districtForRegion, FUEL_PRICE_DATE } from "../fleet/fuel-price"

import { emptyReasons, type EmptyReasons } from "./empty-reasons"

import { estimateRate, type RateSample } from "./rate-estimate"

export interface OptimizerInput {
  organisationId: string
  /** Discovery is test-only until its end-to-end and security checks pass. */
  candidateScope?: CandidateScope
  /** Сколько грузов максимум брать из накопительной базы */
  poolLimit?: number
  /** Горизонт планирования, часы */
  horizonHours?: number
  returnBy?: Date
  /** Текущий момент; по умолчанию системный */
  now?: Date
  /** Источник пула: накопительная база ATI, взятые в работу заказы, оба */
  source?: "ati" | "orders" | "both"
  /**
   * Дозаполнить координаты городов геокодером (с постоянным кэшем).
   * По умолчанию да: без координат маршрут не построить. Но не больше
   * MAX_GEOCODE_CITIES адресов за расчёт — планировщик не должен висеть.
   */
  geocodeMissing?: boolean
  /**
   * Грузы, которые логист снял с рассмотрения (отказ фрахтователя, уже в
   * работе, скрытые). Это фильтр ПО СВОИМ данным организации: чужие грузы
   * сюда не подсунуть — пул всё равно берётся только по организации.
   */
  excludeIds?: string[]
  /**
   * Грузы, по которым логист уже договорился: они не должны исчезнуть при
   * пересборке. Ядро не умеет «обязательных», поэтому если такой груз не
   * вошёл в план — это честно сказано в предупреждениях, а не спрятано.
   */
  keepIds?: string[]
  /** Ставки этого черновика, не сохраняются в заказ или ATI. */
  agreedPrices?: Array<{ id: string; amount: number }>
  /** Считать только под эту машину (выбор логиста). Чужая машина игнорируется. */
  vehicleId?: string
  selectedIds?: string[]
  confirmedPickupIds?: string[]
  /** Internal, transient request-scoped CSV data; not wired to the public API. */
  manualImportLoads?: unknown
  contactableOnly?: boolean
  bodyOverrideIds?: string[]
  start?: { city: string; point: { lat: number; lng: number } }
  destination?: { city: string; point: { lat: number; lng: number } }
  startRadiusKm?: number
  detourKm?: number
  allowOneWay?: boolean
  /** Internal flag only: the API must apply the server-side feature gate. */
  commercialMode?: boolean
  /** Internal-only transient callbacks; never populated by request parsing. */
  onPreparedPlanInput?: (input: PlanInput) => void
  onRecalcDistanceReady?: (vehicleId: string, distance: DistanceEngine) => void
}

export interface OptimizerOutput {
  reasons?: EmptyReasons
  economicStrategies?: Record<string, EconomicStrategy>
  actions?: LogistAction[]
  discoveredLoads?: BuilderLoad[]
  commercial?: CommercialReport
  contactPhones?: Array<{ id: string; phone: string }>
  readiness: Readiness
  plan: FleetPlan | null
  /** Что именно посчитано: сколько грузов, машин, за какой горизонт */
  summary: {
    incomplete?: boolean
    ordersInPool: number
    ordersUsable: number
    /** Сколько грузов логист снял с рассмотрения в этом расчёте */
    ordersExcluded: number
    skipped: Array<{ id: string; problems: string[] }>
    /**
     * Грузы, по которым нет ни цены, ни оценки: они не пошли в расчёт.
     * Отдельным списком — чтобы логист видел, что делать (звонить), а не
     * только «грузов нет».
     */
    unpriced: Array<{ id: string; status: string; reason: string }>
    /** Города, координаты которых пришлось получить в этом расчёте */
    geocoded: string[]
    vehicles: number
    horizonHours: number
    now: string
    elapsedMs: number
  }
}

/**
 * Координаты и регионы мест пула.
 *
 * Порядок источников зафиксирован в `geo/places.ts`:
 *   1. справочник ATI (AtiCity) — 128 079 пунктов с регионом;
 *   2. GeoCache — только записи со статусом `verified`;
 *   3. геокодер — только по явному разрешению вызывающего.
 *
 * Что изменилось: раньше город искался ТОЧНЫМ совпадением всей строки
 * («Ярославль, Ярославская область» против «Ярославль» в справочнике), поэтому
 * справочник не находился почти никогда и всё зависело от геокодера. Замер: из
 * 671 уникального места пула без сети не разрешалось 518.
 *
 * Сеть в этом расчёте по умолчанию НЕ вызывается: планировщик не должен ни
 * ждать геокодер, ни писать в общий кэш во время чтения (прежняя версия делала
 * и то, и другое: внешние запросы с ограничением времени и upsert в GeoCache).
 */
// До двух адресов на каждый из 200 выбранных грузов; общий срок геокодера ограничен.
const MAX_GEOCODE_CITIES = 400

/**
 * Источник данных для geo/places.ts — обёртка над Prisma.
 *
 * Поиск идёт по `AtiCity.nameKey` — ключу названия без типа, района, регистра и
 * ё. Искать по `name` целиком нельзя: в справочнике лежит «Энгельс,
 * Саратовская область», а в грузе — «Энгельс», и точное совпадение не
 * срабатывало никогда. Ключ считается той же функцией, что и в расчёте, поэтому
 * база и память дают одинаковое разбиение.
 */
export const geoSource: GeoSource = {
  cities: async (names) => {
    const keys = [...new Set(names.map((name) => cityLookupKey(name)).filter(Boolean))]
    if (keys.length === 0) return []
    return prisma.atiCity.findMany({
      where: { nameKey: { in: keys } },
      select: { name: true, region: true, lat: true, lon: true },
    })
  },
  cache: async (addresses) => {
    const unique = [...new Set(addresses.map((address) => address.trim().toLowerCase()).filter(Boolean))]
    if (unique.length === 0) return []
    return prisma.geoCache.findMany({
      where: { address: { in: unique } },
      select: { address: true, lat: true, lng: true, region: true, status: true },
    })
  },
}

/**
 * Геокодер как последний источник. Включается флагом, а не по умолчанию.
 *
 * Ответ сохраняется со статусом `unverified`: он ещё не проверен по региону, а
 * значит для маршрута не годится (именно так в кэш когда-то попало Шарапово из
 * Тверской области). Проверенные точки ставит человек или сверка со
 * справочником (`scripts/verify-geocache.mjs`).
 */
async function geocodeMissingPlaces(cities: string[]): Promise<Map<string, { lat: number; lng: number }>> {
  const result = new Map<string, { lat: number; lng: number }>()
  try {
    const found = await geocodeRoutePlaces(cities)
    for (const [city, point] of found) {
      if (!point) continue
      result.set(city, point)
      try {
        await prisma.geoCache.upsert({
          where: { address: city.trim().toLowerCase() },
          create: {
            address: city.trim().toLowerCase(),
            lat: point.lat,
            lng: point.lng,
            source: "geocoder",
            status: "unverified",
            checkedAt: new Date(),
          },
          update: { lat: point.lat, lng: point.lng, checkedAt: new Date() },
        })
      } catch {
        // кэш не критичен: координаты уже получены
      }
    }
  } catch {
    // геокодер недоступен — места останутся без координат, и это будет сказано
  }
  return result
}

/**
 * Регион населённого пункта по справочнику — для базы организации.
 *
 * Само правило живёт в geo/places.ts (regionOfCity), здесь только источник
 * данных: одна и та же логика должна работать и в расчёте, и в проверках.
 */
export async function regionOfCity(city: string | null): Promise<string | null> {
  try {
    return await regionOfCityFromSource(geoSource, city)
  } catch {
    return null
  }
}

/** Машины организации, доступные для назначения в новый рейс. */
async function loadVehicles(
  organisationId: string,
  base: Place,
  settingsRow: FleetSettingsRow | null
): Promise<Vehicle[]> {
  const rows = await prisma.vehicle.findMany({
    where: { ...scopedWhere(organisationId), archivedAt: null, status: "available" },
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
  })
  interface VehicleQueryRow {
    id: string
    organizationId: string | null
    plate: string
    type: string
    capacity: number
    volume: number | null
    fuelConsumptionPer100: number | null
    operatingCostPerKm: number | null
    status: string | null
  }
  return (rows as VehicleQueryRow[])
    .filter((row) => row.organizationId)
    .map((row) => {
      const vehicle = vehicleFromRow(
        {
          id: row.id,
          organisationId: row.organizationId as string,
          plate: row.plate,
          type: row.type,
          capacity: row.capacity,
          volume: row.volume,
          fuelConsumptionPer100: row.fuelConsumptionPer100,
          operatingCostPerKm: row.operatingCostPerKm,
          status: row.status,
        },
        // У машины своей базы в базе нет — маршрут начинается от базы
        // организации. Это ограничение схемы, а не ядра: контракт Vehicle
        // поддерживает отдельную базу, и когда она появится в карточке,
        // изменится только эта строка.
        base,
        settingsRow,
        base.region
      )
      const district = districtForRegion(base.region)
      vehicle.strategySources = {
        driver: settingsRow?.driverPayKind ? "правило организации" : "умолчание: водитель в единой ставке",
        operating:
          row.operatingCostPerKm != null
            ? "настройка машины"
            : settingsRow?.operatingCostPerKm != null
              ? "настройка организации"
              : "не задано; в остатке ноль",
        fuel: `${district ? `региональная цена ${district}` : "средняя по РФ (регион не распознан)"}, срез ${FUEL_PRICE_DATE}`,
      }
      return vehicle
    })
}

interface LoadedPool {
  discoveredLoads: BuilderLoad[]
  discovery?: { read: number; initial: number; continuation: number }
  contactPhones: Array<{ id: string; phone: string }>
  withoutPhone: number
  withoutPhoneIds: string[]
  beforeAccountingIds: string[]
  observedAtById: Map<string, Date>
  incomplete: boolean
  orders: LoadOrder[]
  identities: Map<string, { identity: CommercialCandidate["identity"]; expiresAt: Date | null }>
  atiPointOrderIds: string[]
  skipped: Array<{ id: string; problems: string[] }>
  cities: string[]
  /** Какие города пришлось геокодировать в этом расчёте */
  geocoded: string[]
  /** Для каких городов координат так и нет — из-за них грузы отброшены */
  missingCoordinates: string[]
  /** По каждой неразрешённой строке — статус и причина словами */
  unresolved: Array<{ raw: string; status: string; note: string | null }>
  /** Откуда взялись точки: справочник / кэш / геокодер / нет */
  geoStats: {
    total: number
    fromReference: number
    fromCache: number
    fromGeocoder: number
    ambiguous: number
    noCoordinates: number
    missing: number
  }
}

/**
 * Пул грузов организации: накопительная база ATI и/или взятые в работу заказы.
 * Только «свежие»: просроченные по дате загрузки не предлагаются.
 */
async function loadPool(
  organisationId: string,
  source: NonNullable<OptimizerInput["source"]>,
  horizonHours: number,
  now: Date,
  geocodeMissing: boolean,
  preferredRegion: string | null,
  selectedIds?: string[],
  contactableOnly = false,
  availabilityNow: Date = new Date(),
  excludedIds: readonly string[] = [],
  discoveryScope?: DiscoveryScope,
  discoveryDetourKm = 150
): Promise<LoadedPool> {
  const orders: LoadOrder[] = []
  const identities = new Map<string, { identity: CommercialCandidate["identity"]; expiresAt: Date | null }>()
  const observedAtById = new Map<string, Date>()
  const skipped: Array<{ id: string; problems: string[] }> = []
  const cities: string[] = []
  const horizonEnd = new Date(now.getTime() + horizonHours * 3600000)
  const excluded = new Set(excludedIds)
  // Bounded keyset scans: never claim exhaustion if the scan budget is hit.
  const PAGE_SIZE = 200
  const SCAN_BUDGET = 4000
  let incomplete = false
  const discoveredLoads: BuilderLoad[] = []
  let discovery: Awaited<ReturnType<typeof discoverCandidates>> | undefined
  let atiRows: Array<{
    id: string
    status: string
    scannedAt: Date | null
    expiresAt: Date | null
    atiLoadId: string
    firmId: string | null
    firmName: string | null
    contactPhone: string | null
    rawJson: string | null
    organizationId: string | null
    routeFrom: string
    routeTo: string
    distance: number | null
    weight: number | null
    volume: number | null
    truckType: string | null
    price: number | null
    priceType: string | null
    priceStatus: string | null
    priceRaw: string | null
    loadingDate: Date | null
    unloadingDate: Date | null
  }> = []
  let orderRows: Array<{
    id: string
    source: string
    atiCacheId: string | null
    clientId: string | null
    clientName: string | null
    clientContact: string
    organizationId: string | null
    status: string
    routeFrom: string
    routeTo: string
    distance: number
    weight: number
    volume: number | null
    price: number | null
    agreedPrice: number | null
    priceStatus: string | null
    loadingType: string | null
    deadline: Date | null
    createdAt: Date
  }> = []

  if (discoveryScope) {
    discovery = await discoverCandidates(
      discoveryScope,
      selectedIds ?? [],
      [...excluded],
      availabilityNow,
      discoveryDetourKm,
      horizonEnd
    )
    if ("reason" in discovery && discovery.reason) throw new DiscoveryError(discovery.reason)
    incomplete = discovery.incomplete
    for (const snapshot of discovery.observations) {
      if (!snapshot.routeFrom || !snapshot.routeTo || (snapshot.loadingDate && snapshot.loadingDate > horizonEnd))
        continue
      const decision = preliminaryCache(
        {
          id: snapshot.cacheId,
          atiLoadId: snapshot.externalId,
          status: "new",
          loadingDate: snapshot.loadingDate,
          scannedAt: snapshot.observedAt,
          expiresAt: snapshot.expiresAt,
        },
        availabilityNow,
        { sourceStatus: "unknown" }
      )
      if (!decision.canCalculate || decision.assessment.retention !== "VALID") continue
      atiRows.push({
        id: snapshot.cacheId,
        atiLoadId: snapshot.externalId,
        organizationId: organisationId,
        status: "new",
        scannedAt: snapshot.observedAt,
        expiresAt: snapshot.expiresAt,
        routeFrom: snapshot.routeFrom,
        routeTo: snapshot.routeTo,
        distance: snapshot.distance,
        weight: snapshot.weight,
        volume: snapshot.volume,
        truckType: snapshot.truckType,
        price: snapshot.price,
        priceType: null,
        priceStatus: snapshot.priceStatus,
        priceRaw: null,
        loadingDate: snapshot.loadingDate,
        unloadingDate: null,
        firmId: null,
        firmName: null,
        contactPhone: null,
        rawJson: JSON.stringify({
          fromPoint:
            snapshot.fromLat === null || snapshot.fromLng === null
              ? null
              : { lat: snapshot.fromLat, lng: snapshot.fromLng },
          toPoint:
            snapshot.toLat === null || snapshot.toLng === null ? null : { lat: snapshot.toLat, lng: snapshot.toLng },
        }),
      })
    }
  } else if (source === "ati" || source === "both") {
    let scanned = 0
    let cursor: { scannedAt: Date; id: string } | undefined
    while (atiRows.length < 400 && scanned < SCAN_BUDGET) {
      const take = Math.min(PAGE_SIZE, SCAN_BUDGET - scanned)
      const page: typeof atiRows = await prisma.atiCache.findMany({
        where: {
          ...scopedWhere(organisationId),
          status: { in: ["new"], notIn: ["rejected", "taken", "expired", "imported", "archived", "withdrawn"] },
          expiresAt: { gt: availabilityNow },
          ...(selectedIds || excluded.size
            ? {
                atiLoadId: {
                  ...(selectedIds ? { in: selectedIds } : {}),
                  ...(excluded.size ? { notIn: [...excluded] } : {}),
                },
              }
            : {}),
          OR: [{ loadingDate: null }, { loadingDate: { lte: horizonEnd } }],
          ...(cursor
            ? {
                AND: [
                  {
                    OR: [
                      { scannedAt: { lt: cursor.scannedAt } },
                      { scannedAt: cursor.scannedAt, id: { lt: cursor.id } },
                    ],
                  },
                ],
              }
            : {}),
        },
        orderBy: [{ scannedAt: "desc" }, { id: "desc" }],
        take,
        select: {
          id: true,
          status: true,
          scannedAt: true,
          expiresAt: true,
          atiLoadId: true,
          firmId: true,
          firmName: true,
          contactPhone: true,
          rawJson: true,
          organizationId: true,
          routeFrom: true,
          routeTo: true,
          distance: true,
          weight: true,
          volume: true,
          truckType: true,
          price: true,
          priceType: true,
          priceStatus: true,
          priceRaw: true,
          loadingDate: true,
          unloadingDate: true,
        },
      })
      if (page.length === 0) break
      scanned += page.length
      const cacheIds = page.map((row) => row.id)
      const linked: Array<{ atiCacheId: string | null }> = await prisma.order.findMany({
        where: { organizationId: organisationId, atiCacheId: { in: cacheIds } },
        select: { atiCacheId: true },
      })
      const linkedIds = new Set(linked.map((row) => row.atiCacheId).filter((id): id is string => Boolean(id)))
      // The old protocol identifies a candidate with a bare string. A collision
      // must be checked against *all* tenant orders, not merely the chosen page.
      const matchingOrders: Array<{ id: string }> =
        source === "both"
          ? await prisma.order.findMany({
              where: { organizationId: organisationId, id: { in: page.map((row) => row.atiLoadId) } },
              select: { id: true },
            })
          : []
      const collisions = new Set(matchingOrders.map((row) => row.id))
      for (const row of page) {
        if (excluded.has(row.atiLoadId) || row.status !== "new") continue
        if (linkedIds.has(row.id)) {
          skipped.push({ id: row.atiLoadId, problems: ["объявление связано с заказом — повторно не используется"] })
          continue
        }
        if (collisions.has(row.atiLoadId)) {
          skipped.push({
            id: row.atiLoadId,
            problems: ["неоднозначный идентификатор груза и заказа — требуется уточнение"],
          })
          continue
        }
        const decision = preliminaryCache(
          {
            id: row.id,
            atiLoadId: row.atiLoadId,
            status: row.status,
            loadingDate: row.loadingDate,
            scannedAt: row.scannedAt,
            expiresAt: row.expiresAt,
          },
          availabilityNow,
          { sourceStatus: "unknown" }
        )
        const retention = decision.assessment.retention
        if (!decision.canCalculate || retention !== "VALID") {
          const reason =
            decision.state === "REQUIRES_REFRESH"
              ? "срок хранения кеша истёк — требуется обновление"
              : retention === "AT_BOUNDARY"
                ? "срок хранения кеша на границе — требуется проверка"
                : retention === "UNKNOWN"
                  ? "срок хранения кеша неизвестен — требуется обновление"
                  : decision.state === "INVALID"
                    ? "некорректные данные доступности груза"
                    : "груз исключён по состоянию доступности"
          skipped.push({ id: row.atiLoadId, problems: [reason] })
          continue
        }
        atiRows.push(row)
        if (atiRows.length === 400) break
      }
      if (atiRows.length >= 400 || page.length < take) break
      const last = page[page.length - 1]
      if (!(last.scannedAt instanceof Date) || !Number.isFinite(last.scannedAt.getTime())) {
        incomplete = true
        break
      }
      cursor = { scannedAt: last.scannedAt, id: last.id }
      if (scanned >= SCAN_BUDGET) incomplete = true
    }
    // When a specific selection expired, preserve a useful refresh reason
    // even though the DB filtered it before the limited candidate scan.
    if (selectedIds && selectedIds.length > 0) {
      const stale: Array<{ atiLoadId: string; expiresAt: Date | null }> = await prisma.atiCache.findMany({
        where: { ...scopedWhere(organisationId), atiLoadId: { in: selectedIds }, expiresAt: { lte: availabilityNow } },
        take: selectedIds.length,
        select: { atiLoadId: true, expiresAt: true },
      })
      for (const row of stale) {
        if (excluded.has(row.atiLoadId) || !row.expiresAt || row.expiresAt.getTime() > availabilityNow.getTime())
          continue
        skipped.push({
          id: row.atiLoadId,
          problems: ["срок хранения кеша истёк или на границе — требуется обновление"],
        })
      }
    }
  }

  if (source === "orders" || source === "both") {
    let scanned = 0
    let cursor: { createdAt: Date; id: string } | undefined
    while (orderRows.length < 200 && scanned < SCAN_BUDGET) {
      const take = Math.min(PAGE_SIZE, SCAN_BUDGET - scanned)
      const page: typeof orderRows = await prisma.order.findMany({
        where: {
          ...scopedWhere(organisationId),
          archivedAt: null,
          routeId: null,
          assignedDriverId: null,
          assignedVehicleId: null,
          ...(selectedIds || excluded.size
            ? {
                id: {
                  ...(selectedIds ? { in: selectedIds } : {}),
                  ...(excluded.size ? { notIn: [...excluded] } : {}),
                },
              }
            : {}),
          status: {
            in: [
              "search",
              "negotiation",
              "agreed",
              "new",
              "processing",
              "needs_clarification",
              "proposed",
              "confirmed",
            ],
            notIn: [
              "delivered",
              "cancelled",
              "rejected",
              "expired",
              "completed",
              "in_route",
              "documents",
              "assigned",
              "control",
              "loading",
              "unloading",
              "in_transit",
            ],
          },
          ...(cursor
            ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] }
            : {}),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take,
        select: {
          id: true,
          source: true,
          createdAt: true,
          atiCacheId: true,
          clientId: true,
          clientName: true,
          clientContact: true,
          status: true,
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
        },
      })
      if (page.length === 0) break
      scanned += page.length
      const matchingCaches: Array<{ atiLoadId: string }> =
        source === "both"
          ? await prisma.atiCache.findMany({
              where: { ...scopedWhere(organisationId), atiLoadId: { in: page.map((row) => row.id) } },
              select: { atiLoadId: true },
            })
          : []
      const collisions = new Set(matchingCaches.map((row) => row.atiLoadId))
      for (const row of page) {
        if (
          excluded.has(row.id) ||
          ![
            "search",
            "negotiation",
            "agreed",
            "new",
            "processing",
            "needs_clarification",
            "proposed",
            "confirmed",
          ].includes(row.status)
        )
          continue
        if (collisions.has(row.id)) {
          skipped.push({ id: row.id, problems: ["неоднозначный идентификатор груза и заказа — требуется уточнение"] })
          continue
        }
        orderRows.push(row)
        if (orderRows.length === 200) break
      }
      if (orderRows.length >= 200 || page.length < take) break
      const last = page[page.length - 1]
      if (!(last.createdAt instanceof Date) || !Number.isFinite(last.createdAt.getTime())) {
        incomplete = true
        break
      }
      cursor = { createdAt: last.createdAt, id: last.id }
      if (scanned >= SCAN_BUDGET) incomplete = true
    }
  }
  if (discoveryScope && orderRows.length) incomplete = true // Own-order destinations are not searched yet.
  cities.length = 0
  for (const row of [...atiRows, ...orderRows]) cities.push(row.routeFrom, row.routeTo)

  const cacheIds = [...new Set(orderRows.map((row) => row.atiCacheId).filter((id): id is string => Boolean(id)))]
  const linkedCaches = cacheIds.length
    ? await prisma.atiCache.findMany({
        where: scopedWhere(organisationId, { id: { in: cacheIds } }),
        select: {
          id: true,
          organizationId: true,
          routeFrom: true,
          routeTo: true,
          rawJson: true,
          firmId: true,
          contactPhone: true,
        },
      })
    : []
  const cacheById = new Map(linkedCaches.map((row) => [row.id, row]))
  const phones = contactableOnly
    ? await resolveRoutePhones(organisationId, atiRows, orderRows, linkedCaches)
    : new Map<string, string>()
  const withoutPhone = contactableOnly
    ? atiRows.length +
      orderRows.length -
      atiRows.filter((row) => phones.has(row.atiLoadId)).length -
      orderRows.filter((row) => phones.has(row.id)).length
    : 0
  const withoutPhoneIds = contactableOnly
    ? [
        ...atiRows.filter((row) => !phones.has(row.atiLoadId)).map((row) => row.atiLoadId),
        ...orderRows.filter((row) => !phones.has(row.id)).map((row) => row.id),
      ]
    : []
  if (contactableOnly) {
    atiRows = atiRows.filter((row) => phones.has(row.atiLoadId))
    orderRows = orderRows.filter((row) => phones.has(row.id))
    // Do not geocode excluded companies or let them consume the geocoder budget.
    cities.length = 0
    for (const row of [...atiRows, ...orderRows]) cities.push(row.routeFrom, row.routeTo)
  }
  // Геокодер нужен только тем адресам, у которых нет координат ATI.
  const geocodeNeeded = new Set<string>()
  for (const row of atiRows) {
    const specific = atiOrderPlaces(row, row, new Map())
    if (!specific.pickup) geocodeNeeded.add(row.routeFrom)
    if (!specific.delivery) geocodeNeeded.add(row.routeTo)
  }
  for (const row of orderRows) {
    const specific = atiOrderPlaces(row, row.atiCacheId ? cacheById.get(row.atiCacheId) : null, new Map())
    if (!specific.pickup) geocodeNeeded.add(row.routeFrom)
    if (!specific.delivery) geocodeNeeded.add(row.routeTo)
  }
  const located = await loadPlacesGeo(cities, geoSource, {
    geocode: geocodeMissing
      ? (batch) => geocodeMissingPlaces(batch.filter((address) => geocodeNeeded.has(address)))
      : undefined,
    geocodeLimit: MAX_GEOCODE_CITIES,
    preciseAddresses: true,
    preferredRegion,
  })
  const places = located.places
  const unresolved = located.unresolved
  // Статусы резолва идут дальше в сборку заказов: «город неоднозначен» и
  // «нет координат» — разные причины пропуска, и логист должен видеть
  // настоящую, а не универсальное «нет координат точки …».
  const statuses = located.statuses

  const needsFallback = new Set<string>()
  const atiPointOrderIds: string[] = []
  const problemsOf: Array<{ id: string; problems: string[] }> = skipped
  for (const row of atiRows) {
    if (!row.organizationId) continue
    const specific = atiOrderPlaces(row, row, places)
    if (!specific.pickup) needsFallback.add(row.routeFrom)
    if (!specific.delivery) needsFallback.add(row.routeTo)
    const built = orderFromAtiRow(
      { ...row, organisationId: row.organizationId } as AtiLoadRow,
      places,
      statuses,
      specific
    )
    if (built.order) {
      built.order.availabilityExpiresAt = row.expiresAt
      orders.push(built.order)
      identities.set(built.order.id, { identity: { kind: "cache", internalId: row.id }, expiresAt: row.expiresAt })
      if (row.scannedAt instanceof Date && Number.isFinite(row.scannedAt.getTime()))
        observedAtById.set(built.order.id, row.scannedAt)
      const snapshot = discovery?.observations.find((item) => item.externalId === row.atiLoadId)
      if (snapshot)
        discoveredLoads.push({
          id: row.id,
          loadId: row.atiLoadId,
          organizationId: organisationId,
          availabilityOrigin: "external",
          fromCity: row.routeFrom,
          toCity: row.routeTo,
          fromPoint: specific.pickup?.point ?? null,
          toPoint: specific.delivery?.point ?? null,
          weightKg: row.weight,
          volumeM3: row.volume,
          cargoType: snapshot.cargoType,
          truckType: row.truckType,
          priceRub: row.price,
          priceStatus: rateStatus(built.order.rate),
          priceWithNds: null,
          distanceKm: row.distance,
          firmName: null,
          firmUrl: null,
          contactPhone: null,
          loadingDate: row.loadingDate?.toISOString() ?? null,
          scannedAt: row.scannedAt?.toISOString() ?? null,
          expiresAt: row.expiresAt?.toISOString() ?? null,
          status: row.status,
          serverDiscovered: !(selectedIds ?? []).includes(row.atiLoadId),
        })
      if (specific.pickup || specific.delivery) atiPointOrderIds.push(built.order.id)
    } else problemsOf.push({ id: row.atiLoadId, problems: built.problems })
  }
  for (const row of orderRows) {
    const specific = atiOrderPlaces(row, row.atiCacheId ? cacheById.get(row.atiCacheId) : null, places)
    if (!specific.pickup) needsFallback.add(row.routeFrom)
    if (!specific.delivery) needsFallback.add(row.routeTo)
    const built = orderFromOrderRow(
      { ...row, organisationId: row.organizationId } as OrderRow,
      places,
      organisationId,
      statuses,
      specific
    )
    if (built.order) {
      orders.push(built.order)
      identities.set(built.order.id, { identity: { kind: "order", internalId: row.id }, expiresAt: null })
      if (specific.pickup || specific.delivery) atiPointOrderIds.push(built.order.id)
    } else problemsOf.push({ id: row.id, problems: built.problems })
  }
  const missing = unresolved.filter((item) => needsFallback.has(item.raw))

  return {
    discoveredLoads,
    ...(discovery
      ? { discovery: { read: discovery.read, initial: discovery.initial, continuation: discovery.continuation } }
      : {}),
    contactPhones: [...phones].map(([id, phone]) => ({ id, phone })),
    withoutPhone,
    withoutPhoneIds,
    beforeAccountingIds: discovery?.beforeAccountingIds ?? [],
    observedAtById,
    incomplete,
    orders,
    identities,
    atiPointOrderIds,
    skipped: problemsOf,
    cities,
    geocoded: located.geocoded,
    missingCoordinates: missing.map((item) => item.raw),
    unresolved: missing,
    geoStats: located.stats,
  }
}

/**
 * Точки входа маршрутизатора, которые подключаются БЕЗ настройки.
 *
 * Решение: если своего OSRM не задано, километры берутся у публичного демо-
 * сервера OSM. Почему не «оставить оценку»: замер на 10 парах
 * (`scripts/router-compare.mjs`) показал, что «прямая × 1,2» ошибается от −30 %
 * (Краснодар → Сочи, горный серпантин) до +13 % (Ярославль → Москва), а
 * экономика рейса считается именно по километрам.
 *
 * Платные сервисы сюда не подставляются НИКОГДА: их включает владелец явно
 * (`OSRM_FALLBACK_URLS`), потому что это его деньги.
 *
 * Отключить публичный источник можно одной переменной: `OSRM_PUBLIC=off`.
 */
export function routerFallbacks(): Array<{ name: string; url: string }> {
  const endpoints: Array<{ name: string; url: string }> = []
  const configured = (process.env.OSRM_FALLBACK_URLS ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
  for (const [index, url] of configured.entries()) {
    endpoints.push({ name: `osrm-fallback-${index + 1}`, url })
  }
  const allowPublic = (process.env.OSRM_PUBLIC ?? "on").toLowerCase() !== "off"
  if (allowPublic && !process.env.OSRM_URL) {
    endpoints.push({ name: "osrm-public", url: "https://router.project-osrm.org" })
  }
  return endpoints
}

/**
 * Постоянный кэш расстояний в базе.
 *
 * Источник и дата измерения хранятся вместе с километрами: без них нельзя
 * отличить измерение от догадки, а ТЗ требует именно этого.
 */
export const distanceStore: DistanceCacheStore = {
  load: async (keys) => {
    if (keys.length === 0) return []
    const rows = await prisma.routeDistance.findMany({
      where: {
        OR: keys.map((key) => ({ fromId: key.from, toId: key.to, mode: key.mode })),
      },
      select: { fromId: true, toId: true, mode: true, km: true, source: true, provider: true, measuredAt: true },
    })
    interface DistanceStoreRow {
      fromId: string
      toId: string
      mode: string
      km: number
      source: string
      provider: string | null
      measuredAt: Date
    }
    return (rows as DistanceStoreRow[]).map((row) => ({
      from: row.fromId,
      to: row.toId,
      mode: row.mode,
      km: row.km,
      source: row.source,
      provider: row.provider,
      measuredAt: row.measuredAt,
    }))
  },
  save: async (rows) => {
    if (rows.length === 0) return
    // Пакетная запись «вставить или обновить»: один запрос на пачку вместо
    // upsert на каждую пару (их бывают сотни).
    const values = rows.map((row) => [
      row.from,
      row.to,
      row.mode,
      row.km,
      row.source,
      row.provider,
      row.measuredAt.toISOString(),
    ])
    try {
      await prisma.$executeRaw`
        INSERT INTO "RouteDistance" ("id", "fromId", "toId", "mode", "km", "source", "provider", "measuredAt")
        SELECT gen_random_uuid()::text, v."fromId", v."toId", v."mode", v.km, v.source, v.provider, v."measuredAt"::timestamptz
        FROM unnest(
          ${values.map((row) => row[0])}::text[],
          ${values.map((row) => row[1])}::text[],
          ${values.map((row) => row[2])}::text[],
          ${values.map((row) => row[3])}::float8[],
          ${values.map((row) => row[4])}::text[],
          ${values.map((row) => row[5])}::text[],
          ${values.map((row) => row[6])}::text[]
        ) AS v("fromId", "toId", "mode", km, source, provider, "measuredAt")
        ON CONFLICT ("fromId", "toId", "mode") DO UPDATE
          SET km = EXCLUDED.km, provider = EXCLUDED.provider, "measuredAt" = EXCLUDED."measuredAt"
      `
    } catch {
      // Кэш не критичен: расстояния этого расчёта уже в памяти.
    }
  },
}

/**
 * Посчитать план для организации.
 *
 * Возвращает либо готовый план, либо причины, по которым его нельзя построить.
 * Пустой план без объяснения не возвращается никогда.
 */
export async function planForOrganisation(input: OptimizerInput): Promise<OptimizerOutput> {
  // scopedWhere intentionally accepts a missing tenant elsewhere. The optimizer
  // must fail before any query instead of accidentally reading an unscoped pool.
  if (typeof input.organisationId !== "string" || input.organisationId.trim().length === 0) {
    throw new Error("Для расчёта маршрута необходима организация")
  }
  if (
    input.candidateScope !== undefined &&
    input.candidateScope !== "SELECTED_ONLY" &&
    input.candidateScope !== "ORG_CACHE_DISCOVERY"
  ) {
    throw new Error("Расширенный поиск по кешу недоступен: область доступа не подтверждена")
  }
  if (input.candidateScope !== undefined && input.selectedIds === undefined) {
    throw new Error("Для выбранной области необходим список грузов")
  }
  if (
    input.selectedIds !== undefined &&
    (!Array.isArray(input.selectedIds) ||
      !input.selectedIds.every((id) => typeof id === "string" && id.trim().length > 0))
  ) {
    throw new Error("Некорректный список грузов")
  }
  const startedAt = Date.now()
  const now = input.now ?? new Date()
  const horizonHours = input.horizonHours ?? 72
  const source = input.source ?? "both"
  if (input.candidateScope === "ORG_CACHE_DISCOVERY" && (source !== "both" || input.contactableOnly))
    throw new DiscoveryError("candidate_scope_unsupported")
  const discoveryScope =
    input.candidateScope === "ORG_CACHE_DISCOVERY"
      ? await requireDiscoveryScope(input.organisationId, new Date(startedAt))
      : undefined

  const settingsRowRaw = await prisma.fleetSettings.findFirst({
    where: { organizationId: input.organisationId },
  })
  const settingsRow = settingsRowRaw as FleetSettingsRow | null
  // Регион базы: карточка организации → справочник ATI по городу из адреса.
  // Без региона не определяется часовой пояс базы, а вместе с ним все окна.
  let baseRegionHint: string | null = null
  if (settingsRow && !settingsRow.baseRegion) {
    baseRegionHint = await regionOfCity(parseAddress(settingsRow.baseAddress).city)
  }
  const configuredBase = baseFromSettings(settingsRow, { region: baseRegionHint })
  let base = configuredBase
  if (input.start) {
    const lookup = await loadPlacesGeo([input.start.city], geoSource)
    const known = lookup.places.get(cityKey(input.start.city))
    base = {
      id: `point:${input.start.point.lat.toFixed(6)},${input.start.point.lng.toFixed(6)}`,
      city: input.start.city,
      point: input.start.point,
      region: known?.region ?? null,
      timeZone: known?.timeZone ?? null,
    }
  }

  const pool = await loadPool(
    input.organisationId,
    source,
    horizonHours,
    now,
    discoveryScope ? false : (input.geocodeMissing ?? false),
    baseRegionHint,
    input.selectedIds,
    input.contactableOnly,
    new Date(startedAt),
    input.excludeIds ?? [],
    discoveryScope,
    input.detourKm ?? 150
  )
  // Manual data competes in the same selected pool and 120/200 cap; never supplies contacts.
  const existingIds = new Set(pool.orders.map((order) => order.id))
  const manual = manualImportPool(
    input.manualImportLoads,
    input.organisationId,
    input.selectedIds,
    new Set(input.excludeIds ?? []),
    new Date(startedAt),
    input.contactableOnly === true,
    existingIds
  )
  if (input.contactableOnly && process.env.ROUTE_MANUAL_IMPORT === "1") {
    // Count only otherwise-valid imported rows; imported contacts are never trusted.
    const noContactManual = manualImportPool(
      input.manualImportLoads,
      input.organisationId,
      input.selectedIds,
      new Set(input.excludeIds ?? []),
      new Date(startedAt),
      false,
      existingIds
    )
    pool.withoutPhoneIds.push(...noContactManual.map((order) => order.id))
    pool.withoutPhone += noContactManual.length
  }
  // A collision is ambiguous under the existing bare-ID selection contract:
  // reject both rather than silently substituting a different source.
  if (
    process.env.ROUTE_MANUAL_IMPORT === "1" &&
    !input.contactableOnly &&
    Array.isArray(input.manualImportLoads) &&
    input.manualImportLoads.length <= 200 &&
    input.selectedIds
  ) {
    const selected = new Set(input.selectedIds)
    const conflicts = new Set(
      input.manualImportLoads.flatMap((value: unknown) => {
        if (!value || typeof value !== "object") return []
        const x = value as { id?: unknown; source?: unknown; organizationId?: unknown }
        return typeof x.id === "string" &&
          x.source === "manual_import" &&
          x.organizationId === input.organisationId &&
          selected.has(x.id) &&
          existingIds.has(x.id)
          ? [x.id]
          : []
      })
    )
    if (conflicts.size) {
      pool.orders = pool.orders.filter((order) => !conflicts.has(order.id))
      for (const id of conflicts) {
        pool.identities.delete(id)
        pool.skipped.push({ id, problems: ["неоднозначный идентификатор источника — требуется уточнение"] })
      }
    }
  }
  pool.orders.push(...manual)
  for (const order of manual)
    pool.identities.set(order.id, {
      identity: { kind: "manual_import", internalId: order.id },
      expiresAt: order.availabilityExpiresAt ?? null,
    })
  if (process.env.ROUTE_RATE_ESTIMATE === "1" && Array.isArray(input.manualImportLoads)) {
    for (const order of manual) {
      const source = input.manualImportLoads.find(
        (value: unknown) => !!value && typeof value === "object" && (value as { id?: unknown }).id === order.id
      ) as { scannedAt?: unknown } | undefined
      const time = typeof source?.scannedAt === "string" ? new Date(source.scannedAt) : null
      if (time && Number.isFinite(time.getTime())) pool.observedAtById.set(order.id, time)
    }
  }
  let vehicles = base ? await loadVehicles(input.organisationId, base, settingsRow) : []
  if (input.destination) {
    const lookup = await loadPlacesGeo([input.destination.city], geoSource)
    const known = lookup.places.get(cityKey(input.destination.city))
    const destination = {
      id: `point:${input.destination.point.lat.toFixed(6)},${input.destination.point.lng.toFixed(6)}`,
      city: input.destination.city,
      point: input.destination.point,
      region: known?.region ?? null,
      timeZone: known?.timeZone ?? null,
    }
    vehicles = vehicles.map((vehicle) => ({ ...vehicle, returnBase: destination }))
  }
  if (input.vehicleId) {
    const chosen = vehicles.filter((vehicle) => vehicle.id === input.vehicleId)
    // Не подменять выбранную машину другой.
    vehicles = chosen
  }

  const excludeIds = new Set((input.excludeIds ?? []).filter((id) => typeof id === "string"))
  const keepIds = new Set((input.keepIds ?? []).filter((id) => typeof id === "string"))
  const overrideIds = new Set(input.bodyOverrideIds ?? [])
  const agreedPrices = new Map(
    (input.agreedPrices ?? [])
      .filter(({ id, amount }) => keepIds.has(id) && Number.isSafeInteger(amount) && amount > 0 && amount <= 2147483647)
      .map(({ id, amount }) => [id, amount])
  )
  // A pre-filtered discovery identity may also have a usable own/manual row.
  // Do not report it as excluded if that later source remained in the pool.
  const beforeAccountingIds = pool.beforeAccountingIds.filter((id) => !pool.orders.some((order) => order.id === id))
  const usableOrders = pool.orders
    .filter((order) => !excludeIds.has(order.id))
    .map((order) => {
      const amount = agreedPrices.get(order.id)
      return {
        ...order,
        ...(overrideIds.has(order.id) ? { bodyRequired: null } : {}),
        ...(amount !== undefined
          ? {
              rate: {
                ...order.rate,
                amount,
                basis: "perTrip" as const,
                status: "CONFIRMED" as const,
                source: "user_entered" as const,
                estimate: null,
              },
            }
          : {}),
      }
    })

  // Только ставка из объявления или явно согласованная сумма участвует в подборе.
  const ordersWithPrices = usableOrders
  // Identities come only from this tenant-scoped pool, never from the client.
  // Until the legacy cross-source identity contract is complete, require both
  // sources so the tenant-scoped collision checks have actually run.
  const commercialCandidates: CommercialCandidate[] =
    input.commercialMode && source === "both"
      ? usableOrders.flatMap((order) => {
          const status = rateStatus(order.rate)
          const entry = pool.identities.get(order.id)
          return entry &&
            (status === "ESTIMATED" ||
              (order.rate.amount === 0 && (status === "UNKNOWN" || status === "NEGOTIATION_REQUIRED")))
            ? [{ order, ...entry }]
            : []
        })
      : []
  const unavailableCommercial = (reason: string): CommercialReport | undefined =>
    input.commercialMode
      ? {
          candidates: commercialCandidates.length,
          shortlisted: 0,
          checked: 0,
          attempts: 0,
          elapsedMs: 0,
          incomplete: pool.incomplete || commercialCandidates.length > 24,
          reason,
          available: commercialCandidates
            .filter((c) => c.identity.kind === "order" || (c.expiresAt !== null && c.expiresAt.getTime() > Date.now()))
            .slice(0, 24)
            .map((c) => ({
              identity: c.identity,
              loadId: c.order.id,
              from: c.order.pickup.city,
              to: c.order.delivery.city,
            })),
          opportunities: [],
        }
      : undefined

  const orderProblems = pool.skipped.flatMap((item) => item.problems)
  if (pool.missingCoordinates.length > 0) {
    orderProblems.push(
      `координаты не найдены: ${pool.missingCoordinates.slice(0, 5).join(", ")}` +
        (pool.missingCoordinates.length > 5 ? ` и ещё ${pool.missingCoordinates.length - 5}` : "")
    )
  }
  const check = readiness({
    base,
    vehicles,
    orders: ordersWithPrices,
    orderProblems,
  })

  if (pool.incomplete) {
    const message = "Выборка неполная: достигнут защитный лимит просмотра грузов; сузьте поиск или повторите расчёт."
    check.warnings.unshift(message)
    if (!check.ok) check.blockers.unshift(message)
  }

  if (input.contactableOnly && pool.withoutPhone > 0 && pool.orders.length === 0) {
    check.blockers.unshift(
      "Нет грузов с подтверждённым доступным телефоном. Доступность контактов не подтверждена; откройте контакт груза или отключите фильтр для рассмотрения."
    )
    check.ok = false
  }
  const contactPhones = input.contactableOnly ? pool.contactPhones : undefined

  const summary = {
    incomplete: pool.incomplete,
    ...(pool.discovery ? { discovery: pool.discovery } : {}),
    ordersInPool: pool.orders.length + pool.skipped.length,
    ordersUsable: usableOrders.length,
    ordersExcluded: pool.orders.length - usableOrders.length,
    skipped: pool.skipped.filter((item) => item.problems.length > 0),
    unpriced: [] as Array<{ id: string; status: string; reason: string }>,
    geocoded: pool.geocoded,
    geoStats: pool.geoStats,
    vehicles: vehicles.length,
    horizonHours,
    now: now.toISOString(),
    elapsedMs: 0,
    /** Куда ходили за километрами и сколько участков осталось оценкой */
    router: null as null | {
      providers: Array<{ name: string; requests: number; failures: number }>
      measuredSegments: number
      estimatedSegments: number
    },
  }

  if (!check.ok || !base) {
    return {
      contactPhones,
      readiness: check,
      plan: null,
      reasons: emptyReasons({
        beforeAccounting: beforeAccountingIds,
        withoutContact: pool.withoutPhoneIds,
        skipped: pool.skipped,
        rejected: [],
        incomplete: true,
      }),
      summary: { ...summary, elapsedMs: Date.now() - startedAt },
      ...(input.commercialMode
        ? { commercial: unavailableCommercial("Нет допустимого базового маршрута: сравнение невозможно.") }
        : {}),
    }
  }

  const baseSettings = settingsFromOrg(settingsRow)
  const deadlineHours = input.returnBy ? hoursUntilDeadline(input.returnBy, now, baseSettings.preparationHours) : null
  if (deadlineHours !== null && deadlineHours <= 0) {
    return {
      contactPhones,
      readiness: {
        ...check,
        ok: false,
        blockers: [...check.blockers, "До указанного срока не хватает даже времени на подготовку машины."],
      },
      plan: null,
      reasons: emptyReasons({
        beforeAccounting: beforeAccountingIds,
        withoutContact: pool.withoutPhoneIds,
        skipped: pool.skipped,
        rejected: [],
        incomplete: true,
      }),
      summary: { ...summary, elapsedMs: Date.now() - startedAt },
      ...(input.commercialMode
        ? { commercial: unavailableCommercial("Нет допустимого базового маршрута: сравнение невозможно.") }
        : {}),
    }
  }
  const settings = {
    ...baseSettings,
    maxRouteHours: deadlineHours === null ? horizonHours : Math.min(horizonHours, deadlineHours),
    ...(input.startRadiusKm !== undefined ? { startRadiusKm: input.startRadiusKm } : {}),
    ...(input.detourKm !== undefined ? { pickupDetourKm: input.detourKm } : {}),
    ...(input.allowOneWay !== undefined ? { minContributionPerKm: input.allowOneWay ? 0 : 12 } : {}),
  }
  const regions = regionsFromRows([
    base.region,
    ...pool.orders.flatMap((order) => [order.pickup.region, order.delivery.region]),
  ])

  const commercialDistances = new Map<string, DistanceEngine>()
  const commercialSeeds = new Map<string, CommercialSeedResults>()
  const planInput: PlanInput = {
    ...(process.env.ROUTE_LABOUR_ENFORCE === "1" ? { labourEnforce: true } : {}),
    ...(input.commercialMode && source === "both"
      ? {
          commercialSeedCandidates: commercialCandidates,
          commercialAvailabilityNow: () => Date.now(),
          onCommercialSeedResults: (vehicleId: string, result: CommercialSeedResults) => {
            commercialSeeds.set(vehicleId, result)
          },
        }
      : {}),
    ...(input.commercialMode || input.onRecalcDistanceReady
      ? {
          onDistanceReady: (vehicleId: string, distance: DistanceEngine) => {
            if (input.commercialMode) commercialDistances.set(vehicleId, distance)
            input.onRecalcDistanceReady?.(vehicleId, distance)
          },
        }
      : {}),
    orders: [...ordersWithPrices]
      .sort((a, b) => Number(keepIds.has(b.id)) - Number(keepIds.has(a.id)))
      .slice(0, input.poolLimit ?? 120),
    requiredIds: [...keepIds],
    vehicles,
    settings,
    regions,
    now,
    osrmUrl: process.env.OSRM_URL ?? null,
    fallbackEndpoints: routerFallbacks(),
    store: input.start ? null : distanceStore,
    requestBudget: Number(process.env.OSRM_REQUEST_BUDGET ?? 200) || 200,
  }

  input.onPreparedPlanInput?.(planInput)
  const baseStarted = performance.now()
  const plan = await planFleet(planInput)
  const baseElapsedMs = performance.now() - baseStarted

  // Согласованные грузы. Ядро строит цепочки по выгоде и не знает, что логист
  // уже договорился по телефону. Поэтому после расчёта проверяем: если такой
  // груз не попал ни в один вариант — предупреждение с причиной отказа ядра.
  if (keepIds.size > 0) {
    for (const item of plan.perVehicle) {
      const used = new Set(item.variants.flatMap((variant) => variant.orderIds))
      for (const id of keepIds) {
        if (used.has(id)) continue
        const rejection = item.rejected.find((entry) => entry.orderId === id)
        const reason =
          rejection?.reason ??
          (usableOrders.some((order) => order.id === id) ? "в пул не попадает" : "заказа нет в пуле организации")
        const text = `согласованный груз ${id} не вошёл в цепочку: ${reason}`
        if (!item.recommended) continue
        if (!item.recommended.warnings.includes(text)) item.recommended.warnings.push(text)
      }
    }
  }

  const atiPointIds = new Set(pool.atiPointOrderIds)
  for (const item of plan.perVehicle) {
    for (const variant of item.variants) {
      if (variant.orderIds.some((id) => atiPointIds.has(id))) {
        variant.warnings.push(
          "Координаты из объявления ATI предварительные — уточните склады у отправителя и получателя."
        )
      }
    }
  }

  // Never publish a plan rejected by the independent validator or one which
  // loses an agreed order. Selection must happen before API truncation.
  const invalidPlans = new Set(plan.validations.filter((item) => !item.result.ok).map((item) => item.planId))
  for (const item of plan.perVehicle) {
    item.variants = item.variants.filter(
      (variant) => !invalidPlans.has(variant.id) && [...keepIds].every((id) => variant.orderIds.includes(id))
    )
    if (!item.recommended || !item.variants.some((variant) => variant.id === item.recommended?.id)) {
      item.recommended = item.variants.find((variant) => variant.economics.netCommittedRub > 0) ?? null
    }
  }

  // Optional explanatory projection only: selection and validation have already
  // finished. Never treat reconstruction as a legal or scheduling verdict.
  if (process.env.ROUTE_LABOUR_ADVISORY === "1") {
    for (const item of plan.perVehicle) {
      const zone = vehicles.find((vehicle) => vehicle.id === item.vehicleId)?.homeBase.timeZone ?? "UTC"
      for (const variant of item.variants) variant.advisory = labourAdvisory(variant, settings, zone)
      if (item.recommended && !item.recommended.advisory)
        item.recommended.advisory = labourAdvisory(item.recommended, settings, zone)
    }
  }

  // Куда ходили за километрами — в сводку, а не только в логи: экран обязан
  // сказать, измерены плечи или оценены.
  const perVehicle = plan.perVehicle.map((item) => item.recommended).filter(Boolean)
  if (perVehicle.length > 0) {
    const merged = new Map<string, { name: string; requests: number; failures: number }>()
    let measured = 0
    let estimated = 0
    for (const vehiclePlan of plan.perVehicle) {
      const router = vehiclePlan.stats?.router
      if (!router) continue
      measured += router.measuredSegments
      estimated += router.estimatedSegments
      for (const provider of router.providers) {
        const existing = merged.get(provider.name)
        if (existing) {
          existing.requests += provider.requests
          existing.failures += provider.failures
        } else {
          merged.set(provider.name, { ...provider })
        }
      }
    }
    summary.router = {
      providers: [...merged.values()],
      measuredSegments: measured,
      estimatedSegments: estimated,
    }
  }

  // Грузы без цены: собрать их по машинам в один список — одно и то же
  // сообщение на каждую машину логисту не нужно.
  const unpricedById = new Map<string, { id: string; status: string; reason: string }>()
  for (const vehiclePlan of plan.perVehicle) {
    for (const item of vehiclePlan.unpriced ?? []) {
      if (!unpricedById.has(item.orderId)) {
        unpricedById.set(item.orderId, { id: item.orderId, status: item.status, reason: item.reason })
      }
    }
  }
  summary.unpriced = [...unpricedById.values()]

  let commercial: CommercialReport | undefined
  if (input.commercialMode) {
    try {
      const chosen = plan.perVehicle.find((item) => item.recommended)
      const chosenVehicle = vehicles.find((vehicle) => vehicle.id === chosen?.vehicleId)
      commercial =
        source !== "both"
          ? unavailableCommercial("Для безопасной проверки идентичности нужны оба источника.")
          : chosenVehicle
            ? commercialOpportunities({
                base: chosen?.recommended ?? null,
                orders: usableOrders,
                candidates: commercialCandidates,
                vehicle: chosenVehicle,
                settings,
                regions,
                now,
                distance: commercialDistances.get(chosenVehicle.id),
                availabilityNow: () => Date.now(),
                seedPlans: commercialSeeds.get(chosenVehicle.id)?.plans,
              })
            : unavailableCommercial("Нет допустимого базового маршрута: сравнение невозможно.")
      if (commercial && process.env.ROUTE_RATE_ESTIMATE === "1") {
        const samples: RateSample[] = pool.orders.flatMap((order) => {
          const source = pool.identities.get(order.id)?.identity.kind,
            observedAt = pool.observedAtById.get(order.id)
          return observedAt && (source === "cache" || source === "manual_import") ? [{ order, observedAt, source }] : []
        })
        const byId = new Map(usableOrders.map((order) => [order.id, order]))
        commercial.opportunities = commercial.opportunities.map((item) => {
          const target = byId.get(item.loadId)
          return target && ["UNKNOWN", "NEGOTIATION_REQUIRED"].includes(rateStatus(target.rate))
            ? { ...item, rateEstimate: estimateRate(target, samples, new Date(startedAt)) }
            : item
        })
      }
      if (commercial) {
        const seedResult = chosenVehicle ? commercialSeeds.get(chosenVehicle.id) : undefined
        if (seedResult)
          commercial.seedBudget = {
            ordinaryByPass: seedResult.ordinaryByPass,
            seedUsed: seedResult.seedUsed,
            totalPerPass: seedResult.totalPerPass,
            selected: seedResult.selected,
            checked: seedResult.checked,
            consolidatedOrdinaryByPass: seedResult.consolidatedOrdinaryByPass,
            consolidatedSeedUsed: seedResult.consolidatedSeedUsed,
            seedCap: seedResult.seedCap,
            consolidatedSeedCap: seedResult.consolidatedSeedCap,
            consolidatedTotalPerPass: seedResult.consolidatedTotalPerPass,
            ...(seedResult.commercialSeedsSkipped ? { commercialSeedsSkipped: seedResult.commercialSeedsSkipped } : {}),
          }
        if (seedResult?.commercialSeedsSkipped?.length) {
          commercial.incomplete = true
          commercial.reason = "Бюджет исчерпан обычным поиском; часть коммерческих затравок не проверена."
        }
        if (seedResult?.seedFailed) {
          commercial.incomplete = true
          commercial.reason = "Часть коммерческих вариантов не удалось проверить; основной маршрут сохранён."
          commercial.commercialSeedError = {
            code: "commercial_seed_failed",
            message: "Не удалось проверить коммерческие затравки.",
          }
        }
        commercial.baseElapsedMs = Math.round(baseElapsedMs * 10) / 10
        if (pool.incomplete || (input.selectedIds?.length ?? 0) >= 200) commercial.incomplete = true
      }
    } catch {
      // A failed optional comparison must never hide a valid ordinary route.
      commercial = unavailableCommercial("Коммерческую оценку выполнить не удалось; основной маршрут сохранён.")
    }
  }
  summary.elapsedMs = Date.now() - startedAt
  if (discoveryScope) {
    const current = await requireDiscoveryScope(input.organisationId, new Date())
    if (current.generation !== discoveryScope.generation || current.scopeId !== discoveryScope.scopeId)
      throw new DiscoveryError("candidate_scope_changed")
  }
  const visibleIds = new Set(
    plan.perVehicle.flatMap((item) =>
      [item.recommended, ...item.variants.slice(0, 3)].flatMap((variant) => variant?.orderIds ?? [])
    )
  )
  const actions =
    process.env.ROUTE_LOGIST_ACTIONS === "1"
      ? plan.perVehicle.flatMap((item) => {
          const visible = [item.recommended, ...item.variants.slice(0, 3)].filter((p): p is RoutePlan => !!p)
          const unique = [...new Map(visible.map((p) => [p.id, p])).values()]
          return unique.flatMap((chosen) =>
            logistActions({
              plan: chosen,
              alternatives: item.variants,
              orders: usableOrders,
              agreedIds: [...keepIds],
              confirmedPickupIds: input.confirmedPickupIds,
              contactableIds: pool.contactPhones.map((value) => value.id),
              unpricedIds: [
                ...new Set([
                  ...summary.unpriced.map((value) => value.id),
                  ...(commercial?.available.map((value) => value.loadId) ?? []),
                ]),
              ],
              rejectedIds: item.rejected.map((value) => value.orderId),
              now,
            })
          )
        })
      : undefined
  const noPlan = !plan.perVehicle.some((item) => item.variants.length > 0)
  const reasons = noPlan
    ? emptyReasons({
        beforeAccounting: beforeAccountingIds,
        withoutContact: pool.withoutPhoneIds,
        skipped: pool.skipped,
        rejected: plan.perVehicle.flatMap((item) => [
          ...item.rejected,
          ...item.unpriced.map((x) => ({ orderId: x.orderId, reason: x.reason })),
        ]),
        incomplete: true,
      })
    : undefined
  const economicStrategies = Object.fromEntries(
    vehicles.map((vehicle) => [
      vehicle.id,
      serverEconomicStrategy(
        vehicle.cost,
        settings.minContributionPerKm,
        input.allowOneWay === undefined ? "умолчание сервера" : "выбор логиста (allowOneWay)",
        vehicle.strategySources ?? {
          operating: "источник неизвестен",
          fuel: "источник неизвестен",
          driver: "источник неизвестен",
        }
      ),
    ])
  )
  return {
    contactPhones,
    readiness: check,
    plan,
    summary,
    economicStrategies,
    ...(reasons ? { reasons } : {}),
    ...(actions ? { actions } : {}),
    ...(discoveryScope ? { discoveredLoads: pool.discoveredLoads.filter((load) => visibleIds.has(load.loadId)) } : {}),
    ...(commercial ? { commercial } : {}),
  }
}

/** Tenant-scoped snapshot reconstructed using the exact ordinary service pool
 * and vehicle loader. No client plan or client-provided timestamps are used. */
export async function loadRecalculationSnapshot(input: OptimizerInput) {
  let prepared: PlanInput | undefined
  const distances = new Map<string, DistanceEngine>()
  await planForOrganisation({
    ...input,
    commercialMode: false,
    onPreparedPlanInput: (value) => {
      prepared = value
    },
    onRecalcDistanceReady: (id, distance) => {
      distances.set(id, distance.forkLocal())
    },
  })
  return prepared ? { input: prepared, distances } : null
}
