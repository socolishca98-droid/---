// app/api/dashboard/routes/route.ts
//
// Рейсы для карты дашборда: нитки маршрутов, точки погрузки/выгрузки, база.
//
// Как устроено и почему так:
//  — координаты городов берём через lib/geo/geocode (постоянный кэш в таблице
//    GeoCache + пауза между запросами к Nominatim). Раньше эндпоинт ходил в
//    Nominatim сам на каждом опросе карты (раз в 15 секунд): сервис начинал
//    отвечать 403, точки пропадали и карта оставалась пустой;
//  — геометрию дороги берём через lib/geo/route-geometry (кэш в памяти +
//    склейка одновременных запросов), при недоступности OSRM — плавная кривая
//    с пометкой source: "line";
//  — адреса, которые определить не удалось, возвращаем списком problems:
//    карта честно говорит «город не найден», а не рисует точку в Москве;
//  — организация — из проверенной сессии, чужие рейсы не отдаются.

import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization, scopedWhere } from "@/lib/org"
import { NOT_ARCHIVED } from "@/lib/archive/filters"
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { OCCUPYING_ORDER_STATUSES, isOrderMoving } from "@/lib/orders/stages"
import { geocodeAddresses, type Coordinates } from "@/lib/geo/geocode"
import { estimateDurationMin, getRouteGeometry } from "@/lib/geo/route-geometry"
import { buildRoutePoints, sortOrdersByRouteSequence } from "@/lib/routes/route-points"
import { getRouteTripEta, ensureRouteStages } from "@/lib/eta/trip-repository"
import { gpsAgeSeconds } from "@/lib/fleet/presence"

export const dynamic = "force-dynamic"
export const maxDuration = 60

/** Дефолтные координаты (Москва) — только как последний запасной вариант. */
const DEFAULT_BASE_COORDS: [number, number] = [55.7558, 37.6173]

/** Палитра ниток рейсов: цвета не повторяются, пока рейсов меньше восьми. */
const ROUTE_COLORS = [
  "#FF6B35",
  "#00D4FF",
  "#7B61FF",
  "#00FFA3",
  "#FFD93D",
  "#4ECDC4",
  "#F093FB",
  "#4FACFE",
]

type Waypoint = {
  type: "driver" | "loading" | "unloading" | "base"
  label: string
  address: string
  position: [number, number] | null
}

/**
 * Прогноз рейса для карты — из ЕДИНОГО механизма (lib/eta/trip.ts), того же,
 * что использует кабинет водителя. Раньше карта считала время своей формулой
 * (OSRM-длительность или distance/60), и цифры на карте расходились с
 * кабинетом водителя на одном и том же рейсе.
 */
type RouteTripPayload = {
  currentStageIndex: number | null
  currentStageLabel: string | null
  /**
   * Статус показываемого этапа. "active" — этап идёт прямо сейчас, "pending" —
   * рейс начат, но этап ещё не открывали (водитель едет или готовится).
   * Различать обязательно: иначе панель писала бы «Рейс не начат» на рейсе,
   * который уже в пути.
   */
  currentStageStatus: "active" | "pending" | null
  /** Рейс начат (есть отметка отправления или хоть один фактический этап) */
  tripStarted: boolean
  /** Рейс завершён: все этапы закрыты */
  finished: boolean
  nextPoint: {
    address: string
    operation: string
    distanceM: number | null
    drivingSec: number
    arrivalAt: string
  } | null
  remaining: {
    drivingSec: number
    stopsSec: number
    restSec: number
    totalSec: number
    arrivalAt: string
  }
  returnToBase: { address: string; drivingSec: number; arrivalAt: string } | null
  /** Обязательные перерывы: когда именно наступают (сумма — в remaining.restSec) */
  restPlan: {
    breaks: Array<{
      afterStageIndex: number
      minutes: number
      kind: string
      reason: string
      startAt: string
      endAt: string
    }>
    totalMinutes: number
    priorDrivingUnknown: boolean
    warning: string | null
  }
  completionAt: string
  confidence: { level: string; score: number; reasons: string[] }
  dataQuality: string[]
  reliable: boolean
  /** Реальные GPS-координаты водителя есть? */
  gpsKnown: boolean
  /**
   * Возраст последней GPS-точки в секундах; null — точки не было.
   * Нужен, чтобы отличить «водитель здесь» от «водитель был здесь вчера»:
   * координаты в базе не устаревают сами, и без этого панель показывала бы
   * старое место как текущее.
   */
  gpsAgeSec: number | null
  /** Расчётное время (калькулятор), если GPS нет — явно помечено */
  calculatedAt: string
}

type BasePayload = {
  name: string
  address: string
  coordinates: [number, number]
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"

function toCoordinates(point: [number, number]): Coordinates {
  return { lat: point[0], lng: point[1] }
}

export async function GET(request: NextRequest) {
  const auth = await requireStaffAuth(request)
  if (auth.error) return auth.error

  const org = requireStaffOrganization(auth.user)
  if (!org.ok) return org.response

  try {
    // ========== БАЗА АВТОПАРКА ==========
    const settings = await prisma.fleetSettings.findFirst({
      where: scopedWhere(org.organizationId),
    })

    let base: BasePayload
    let warning: string | null = null

    if (
      settings?.baseLat != null &&
      settings?.baseLng != null &&
      Number.isFinite(settings.baseLat) &&
      Number.isFinite(settings.baseLng) &&
      Math.abs(settings.baseLat) <= 90 &&
      Math.abs(settings.baseLng) <= 180
    ) {
      base = {
        name: settings.parkName || "Автопарк",
        address: settings.baseAddress || "База",
        coordinates: [settings.baseLat, settings.baseLng],
      }
    } else if (settings?.baseAddress) {
      // Адрес базы геокодируется отдельно и первым: он нужен всегда,
      // а общий список адресов заказов может упереться в лимит запросов
      const baseCoords = await geocodeAddresses([settings.baseAddress])
      const resolved = baseCoords.get(settings.baseAddress) ?? null
      if (resolved) {
        base = {
          name: settings.parkName || "Автопарк",
          address: settings.baseAddress,
          coordinates: [resolved.lat, resolved.lng],
        }
        warning = "Координаты базы определены по адресу"
      } else {
        base = {
          name: settings.parkName || "Автопарк",
          address: settings.baseAddress,
          coordinates: DEFAULT_BASE_COORDS,
        }
        warning = `Не удалось определить координаты базы («${settings.baseAddress}»). Показана Москва.`
      }
    } else {
      base = {
        name: "Автопарк",
        address: "Настройте адрес в настройках",
        coordinates: DEFAULT_BASE_COORDS,
      }
      warning = "База не настроена. Откройте Настройки → раздел «Автопарк и база»."
    }

    // ========== ЗАКАЗЫ В РАБОТЕ ==========
    const activeOrders = await prisma.order.findMany({
      where: scopedWhere(org.organizationId, {
        ...NOT_ARCHIVED,
        status: { in: [...OCCUPYING_ORDER_STATUSES] },
        assignedDriverId: { not: null },
      }),
      orderBy: { createdAt: "asc" },
    })

    if (activeOrders.length === 0) {
      return NextResponse.json({ success: true, base, warning, routes: [], problems: [] })
    }

    // ========== ГРУППИРОВКА ПО РЕЙСАМ ==========
    type Group = { driverId: string; orders: typeof activeOrders }
    const groups = new Map<string, Group>()

    for (const order of activeOrders) {
      const key = order.routeId || `solo-${order.id}`
      const driverId = order.assignedDriverId as string

      const existing = groups.get(key)
      if (!existing) {
        groups.set(key, { driverId, orders: [order] })
      } else if (existing.driverId === driverId) {
        existing.orders.push(order)
      } else {
        // Один рейс не может принадлежать двум водителям — разделяем группы,
        // чтобы на карте не появилось «две машины на одной нитке»
        const altKey = `${key}-${driverId}`
        const alt = groups.get(altKey)
        if (!alt) groups.set(altKey, { driverId, orders: [order] })
        else alt.orders.push(order)
      }
    }

    const driverIds = [...new Set([...groups.values()].map((group) => group.driverId))]
    const drivers = await prisma.driver.findMany({
      where: scopedWhere(org.organizationId, {
        id: { in: driverIds },
      }),
      select: {
        id: true,
        name: true,
        latitude: true,
        longitude: true,
        vehiclePlate: true,
        lastGpsUpdate: true,
      },
    })

    // ========== КОДИНГОРДИНАТЫ АДРЕСОВ (один пакетный запрос) ==========
    const addresses = Array.from(
      new Set(
        activeOrders.flatMap((order) => [order.routeFrom, order.routeTo]).filter(Boolean),
      ),
    )
    const coordsByAddress = addresses.length > 0 ? await geocodeAddresses(addresses) : new Map()

    const problems = new Set<string>()
    const pointOf = (address: string | null): Coordinates | null => {
      if (!address) return null
      const point = coordsByAddress.get(address) ?? null
      if (!point) problems.add(address)
      return point
    }

    // ========== СБОРКА РЕЙСОВ ==========
    const basePoint = toCoordinates(base.coordinates)

    const built = await Promise.all(
      [...groups.entries()].map(async ([routeKey, group]) => {
        const driver = drivers.find((item) => item.id === group.driverId)
        const hasDriverGps = driver?.latitude != null && driver?.longitude != null

        // GPS может отсутствовать — тогда маршрут строится от первой точки
        // погрузки, а водителя на карте не показываем. Раньше рейс в этом
        // случае вообще пропадал с карты, и логист не видел ни точек, ни прогноза.
        const driverPoint: Coordinates | null =
          hasDriverGps && driver
            ? { lat: driver.latitude as number, lng: driver.longitude as number }
            : null
        // Порядок объезда — routeSequence (номер точки рейса). Раньше стоял
        // порядок по дате создания: заказы, оформленные в разное время,
        // складывались в зигзаг, машина на карте ехала назад, а пробег
        // завышался в разы.
        const ordersSorted = sortOrdersByRouteSequence(group.orders)

        const waypoints: Waypoint[] = driverPoint
          ? [
              {
                type: "driver",
                label: "🚚",
                address: "Текущая позиция",
                position: [driverPoint.lat, driverPoint.lng],
              },
            ]
          : []

        let waypointIndex = 0
        for (const order of ordersSorted) {
          const from = pointOf(order.routeFrom)
          if (from) {
            waypoints.push({
              type: "loading",
              label: LETTERS[waypointIndex++] || "•",
              address: order.routeFrom,
              position: [from.lat, from.lng],
            })
          }

          const to = pointOf(order.routeTo)
          if (to) {
            waypoints.push({
              type: "unloading",
              label: LETTERS[waypointIndex++] || "•",
              address: order.routeTo,
              position: [to.lat, to.lng],
            })
          }
        }

        // Точки маршрута: водитель → погрузки/выгрузки по порядку объезда →
        // база. Повторы подряд убираются (общий модуль lib/routes/route-points),
        // иначе OSRM строит петли на месте и пробег завышается в разы.
        const points = buildRoutePoints({
          orders: ordersSorted,
          driverPoint,
          basePoint,
          pointOf,
        })

        // Рейс без единой геокодируемой точки показать нечем
        if (points.length < 2) return null

        const geometry = await getRouteGeometry(points)
        const totalPrice = ordersSorted.reduce((sum, order) => sum + (order.price || 0), 0)
        // Пробег: из OSRM — настоящий, иначе — сумма плеч из заказов
        // (их вносили логисты, это точнее прямой между городами).
        const distanceKm =
          geometry.source === "osrm"
            ? geometry.distanceKm
            : ordersSorted.reduce((sum, order) => sum + (order.distance || 0), 0)
        // Время в пути: измерение OSRM или честная оценка (geometrySource: "line")
        const durationMin =
          geometry.source === "osrm" ? geometry.durationMin : estimateDurationMin(distanceKm)

        // Прогноз рейса — единый механизм, но только если рейс существует
        // строкой Route (иначе некуда цеплять этапы). Для «solo-» групп
        // (заказы без рейса) прогноза нет, и карта об этом скажет.
        const realRouteId = group.orders[0]?.routeId ?? null
        let trip: RouteTripPayload | null = null
        if (realRouteId) {
          try {
            await ensureRouteStages({
              routeId: realRouteId,
              organizationId: org.organizationId,
            })
            const tripEta = await getRouteTripEta({
              routeId: realRouteId,
              organizationId: org.organizationId,
            })
            if (tripEta) {
              // Текущий этап: идущий сейчас. Если рейс начат, но ни один этап
              // не открыт (водитель едет или ещё не нажал «начать»), показываем
              // ближайший незакрытый — тот же индекс, что видит водитель.
              const hasActuals = tripEta.stages.some(
                (stage) => stage.actualStartAt != null,
              )
              // Команда «начать рейс» открывает первый этап, поэтому наличия
              // фактической отметки достаточно: отдельный запрос за startedAt
              // рейса не нужен.
              const tripStarted = hasActuals
              const finished =
                tripEta.stages.length > 0 &&
                tripEta.stages.every((stage) => stage.actualEndAt != null)

              const currentIndex =
                tripEta.currentStageIndex ?? (tripStarted ? tripEta.nextStageIndex : null)
              const currentStage =
                currentIndex == null ? null : tripEta.stages[currentIndex] ?? null
              trip = {
                currentStageIndex: currentIndex,
                currentStageLabel: currentStage?.label ?? null,
                currentStageStatus:
                  currentStage == null
                    ? null
                    : currentStage.actualStartAt && !currentStage.actualEndAt
                      ? "active"
                      : "pending",
                tripStarted,
                finished,
                nextPoint: tripEta.nextPoint
                  ? {
                      address: tripEta.nextPoint.address ?? "точка без адреса",
                      operation: String(tripEta.nextPoint.operation),
                      distanceM: tripEta.nextPoint.distanceM ?? null,
                      drivingSec: Math.round(tripEta.nextPoint.drivingSec),
                      arrivalAt: tripEta.nextPoint.arrivalAt.toISOString(),
                    }
                  : null,
                remaining: {
                  drivingSec: Math.round(tripEta.remaining.drivingSec),
                  stopsSec: Math.round(tripEta.remaining.stopsSec),
                  restSec: Math.round(tripEta.remaining.restSec),
                  totalSec: Math.round(tripEta.remaining.totalSec),
                  arrivalAt: tripEta.remaining.arrivalAt.toISOString(),
                },
                returnToBase: tripEta.returnToBase
                  ? {
                      address: tripEta.returnToBase.address ?? "база",
                      drivingSec: Math.round(tripEta.returnToBase.drivingSec),
                      arrivalAt: tripEta.returnToBase.arrivalAt.toISOString(),
                    }
                  : null,
                restPlan: {
                  breaks: tripEta.restPlan.breaks.map((rest) => ({
                    afterStageIndex: rest.afterStageIndex,
                    minutes: rest.minutes,
                    kind: rest.kind,
                    reason: rest.reason,
                    startAt: rest.startAt.toISOString(),
                    endAt: rest.endAt.toISOString(),
                  })),
                  totalMinutes: tripEta.restPlan.totalMinutes,
                  priorDrivingUnknown: tripEta.restPlan.priorDrivingUnknown,
                  warning: tripEta.restPlan.warning ?? null,
                },
                completionAt: tripEta.completionAt.toISOString(),
                confidence: {
                  level: tripEta.confidence.level,
                  score: tripEta.confidence.score,
                  reasons: tripEta.confidence.reasons,
                },
                dataQuality: tripEta.dataQuality.warnings,
                reliable: tripEta.reliable,
                // GPS есть, если у водителя заполнены координаты: это реальная
                // точка, а не вычисленная. Без неё карта обязана сказать честно.
                // Раньше здесь было зашито `true`, и интерфейс заявлял о
                // GeolocationAPI даже когда координат у водителя нет.
                gpsKnown: hasDriverGps,
                gpsAgeSec: hasDriverGps
                  ? gpsAgeSeconds(driver!.lastGpsUpdate, new Date())
                  : null,
                calculatedAt: tripEta.calculatedAt.toISOString(),
              }
            }
          } catch (tripError) {
            // Прогноз не должен ломать карту: нитки, точки и водители
            // отдаются независимо от него
            console.error("[dashboard/routes] trip eta failed:", tripError)
          }
        }

        return {
          id: routeKey,
          driverId: group.driverId,
          driverName: driver?.name ?? "Водитель не найден",
          vehiclePlate: driver?.vehiclePlate ?? undefined,
          driverPos: driverPoint ? ([driverPoint.lat, driverPoint.lng] as [number, number]) : null,
          routeFrom: ordersSorted[0].routeFrom,
          routeTo: ordersSorted[ordersSorted.length - 1].routeTo,
          status: ordersSorted.some((order) => isOrderMoving(order.status))
            ? "in_transit"
            : "confirmed",
          cargoType: ordersSorted[0].cargoType,
          totalPrice,
          totalDistance: distanceKm,
          duration: durationMin,
          coordinates: geometry.coordinates,
          geometrySource: geometry.source,
          trip,
          waypoints,
          orders: ordersSorted.map((order) => ({
            id: order.id,
            from: order.routeFrom,
            to: order.routeTo,
            status: order.status,
            cargo: order.cargoType,
            price: order.price,
          })),
        }
      }),
    )

    const routes = built
      .filter((route): route is NonNullable<typeof route> => route !== null)
      .map((route, index) => ({
        ...route,
        color: ROUTE_COLORS[index % ROUTE_COLORS.length],
      }))

    return NextResponse.json({
      success: true,
      base,
      warning,
      routes,
      problems: [...problems],
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Неизвестная ошибка"
    console.warn("[Dashboard Routes API] запасной ответ из-за:", message)
    return NextResponse.json(
      {
        success: false,
        error: "Внутренняя ошибка сервера",
        base: {
          name: "Автопарк",
          address: "Москва",
          coordinates: DEFAULT_BASE_COORDS,
        },
        routes: [],
        problems: [],
      },
      { status: 200 },
    )
  }
}
