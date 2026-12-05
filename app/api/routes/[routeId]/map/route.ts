// app/api/routes/[routeId]/map/route.ts
//
// Линия рейса на карте: один маршрут — цветные сегменты по заказам.
//
// Зачем отдельный эндпоинт: геометрия дороги спрашивается у OSRM
// (router.project-osrm.org), а координаты городов — у Nominatim, и всё это
// кэшируется. Держать такие запросы в браузере нельзя: они медленные и
// лимитированные, поэтому карта запрашивает готовые сегменты отсюда и только
// когда её действительно открыли.
//
// Что возвращается:
//   segments[] — по одному на заказ: откуда/куда, сколько км, статус,
//                colorIndex (цвет сегмента выбирает интерфейс), geometry
//                (массив [lat, lng]) и source: "osrm" (дорога) или "line"
//                (прямая — если OSRM недоступен);
//   bounds     — рамка для карты;
//   problems[] — города, координаты которых определить не удалось (карта
//                честно покажет это списком, а не выдуманной точкой).
//
// Организация — из проверенной сессии: чужой рейс даёт 404.

import { NextRequest, NextResponse } from "next/server"

import { prisma } from "@/lib/prisma"
import { requireStaff } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { geocodeAddresses, type Coordinates } from "@/lib/geo/geocode"
import { decodePolyline, fetchOSRMRoute } from "@/lib/eta/osrm-client"
import { normalizeOrderStatus, orderStatusLabel } from "@/lib/orders/stages"
import { getRouteTripEta } from "@/lib/eta/trip-repository"
import { parseManualRouteSnapshot } from "@/lib/routing/manual-operations"

export const dynamic = "force-dynamic"
export const maxDuration = 60

type RouteParams = { params: Promise<{ routeId: string }> }

type Segment = {
  orderId: string | null
  sequence: number
  from: string
  to: string
  status: string
  statusLabel: string
  colorIndex: number
  isAdditionalLoad: boolean
  distanceKm: number | null
  durationMin: number | null
  geometry: [number, number][]
  source: "osrm" | "line" | "none"
}

const toLatLng = (point: Coordinates): [number, number] => [point.lat, point.lng]

export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response

  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  const { routeId } = await params
  if (!routeId) {
    return NextResponse.json({ success: false, error: "Не указан рейс" }, { status: 400 })
  }

  try {
    const route = await prisma.route.findFirst({
      where: scopedWhere(org.organizationId, { id: routeId }),
      select: { id: true, name: true, status: true },
    })
    if (!route) {
      return NextResponse.json({ success: false, error: "Рейс не найден" }, { status: 404 })
    }

    // Точки рейса — заказы, привязанные к нему, в порядке объезда
    const orders = (await prisma.order.findMany({
      where: scopedWhere(org.organizationId, { routeId: route.id }),
      orderBy: [{ routeSequence: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        routeSequence: true,
        routeFrom: true,
        routeTo: true,
        status: true,
        distance: true,
        isAdditionalLoad: true,
        deadline: true,
      },
    })) as {
      id: string
      routeSequence: number | null
      routeFrom: string
      routeTo: string
      status: string
      distance: number | null
      isAdditionalLoad: boolean
      deadline: Date | null
    }[]

    if (orders.length === 0) {
      return NextResponse.json({
        success: true,
        route: { id: route.id, name: route.name, status: route.status },
        segments: [],
        bounds: null,
        problems: [],
        message: "В рейсе нет точек",
      })
    }

    const manualRow = await prisma.manualRoutePlan
      .findFirst({ where: { routeId: route.id, organizationId: org.organizationId }, select: { payload: true } })
      .catch((error: unknown) => {
        if ((error as { code?: string })?.code === "P2021") return null
        throw error
      })
    if (manualRow) {
      if (!parseManualRouteSnapshot(manualRow.payload)) throw new Error("Сохранённый план рейса повреждён")
      const trip = await getRouteTripEta({ routeId: route.id, organizationId: org.organizationId })
      if (!trip) throw new Error("Рейс не найден")
      const movements = trip.stages.filter(
        (stage) => (stage.kind === "driving" || stage.kind === "return_to_base") && stage.from && stage.to
      )
      const segments: Segment[] = await Promise.all(
        movements.map(async (stage, index) => {
          const order = orders.find((item) => item.id === stage.orderId)
          const [from, to] = (stage.address ?? "").split(" → ")
          let geometry: [number, number][] = [toLatLng(stage.from!), toLatLng(stage.to!)]
          let source: Segment["source"] = "line"
          try {
            const osrm = await fetchOSRMRoute(stage.from!, stage.to!, [], { overview: "full" })
            const road = decodePolyline(osrm.routes[0].geometry).map(toLatLng)
            if (road.length >= 2) {
              geometry = road
              source = "osrm"
            }
          } catch {
            /* Show the true endpoints with a dashed line if the router fails. */
          }
          const status = order ? (normalizeOrderStatus(order.status) ?? "search") : "in_route"
          return {
            orderId: order?.id ?? null,
            sequence: index + 1,
            from: from || "Текущая точка",
            to: to || "Следующая точка",
            status,
            statusLabel: order ? orderStatusLabel(order.status) : "Возврат",
            colorIndex: index,
            isAdditionalLoad: Boolean(order?.isAdditionalLoad),
            distanceKm: stage.distanceM != null ? Math.round(stage.distanceM / 100) / 10 : null,
            durationMin: stage.durationSec != null ? Math.round(stage.durationSec / 60) : null,
            geometry,
            source,
          }
        })
      )
      const allPoints = segments.flatMap((segment) => segment.geometry)
      const bounds = allPoints.length
        ? [
            [Math.min(...allPoints.map((p) => p[0])), Math.min(...allPoints.map((p) => p[1]))],
            [Math.max(...allPoints.map((p) => p[0])), Math.max(...allPoints.map((p) => p[1]))],
          ]
        : null
      return NextResponse.json({
        success: true,
        route: { id: route.id, name: route.name, status: route.status },
        segments,
        bounds,
        eta: null,
        problems: trip.dataQuality.unlocatedOrders ?? [],
        message: segments.length ? undefined : "Нет участков с координатами",
      })
    }

    // Координаты городов: сначала постоянный кэш, потом Nominatim
    const coords = await geocodeAddresses(orders.flatMap((order) => [order.routeFrom, order.routeTo]))

    const problems: string[] = []
    const segments: Segment[] = []
    const allPoints: [number, number][] = []

    for (let index = 0; index < orders.length; index += 1) {
      const order = orders[index]
      const from = coords.get(order.routeFrom) ?? null
      const to = coords.get(order.routeTo) ?? null
      const status = normalizeOrderStatus(order.status) ?? "search"

      if (!from) problems.push(order.routeFrom)
      if (!to) problems.push(order.routeTo)

      let geometry: [number, number][] = []
      let source: Segment["source"] = "none"
      let distanceKm: number | null = order.distance ?? null
      let durationMin: number | null = null

      if (from && to) {
        try {
          // Живая дорога: OSRM возвращает полилинию, которую нужно раскодировать
          const osrm = await fetchOSRMRoute(from, to, [], { overview: "full" })
          const osrmRoute = osrm.routes[0]
          const points = decodePolyline(osrmRoute.geometry).map(toLatLng)

          if (points.length >= 2) {
            geometry = points
            source = "osrm"
            distanceKm = Math.round((osrmRoute.distance / 1000) * 10) / 10
            durationMin = Math.round(osrmRoute.duration / 60)
          } else {
            geometry = [toLatLng(from), toLatLng(to)]
            source = "line"
          }
        } catch (error) {
          // OSRM недоступен — рисуем прямую, но честно помечаем источник
          console.error("[routes/map] OSRM недоступен:", error)
          geometry = [toLatLng(from), toLatLng(to)]
          source = "line"
        }
      }

      allPoints.push(...geometry)

      segments.push({
        orderId: order.id,
        sequence: order.routeSequence ?? index + 1,
        from: order.routeFrom,
        to: order.routeTo,
        status,
        statusLabel: orderStatusLabel(order.status),
        // цвет выбирает интерфейс: сервер отдаёт только номер в палитре
        colorIndex: index,
        isAdditionalLoad: Boolean(order.isAdditionalLoad),
        distanceKm,
        durationMin,
        geometry,
        source,
      })
    }

    const bounds =
      allPoints.length > 0
        ? ([
            [Math.min(...allPoints.map((p) => p[0])), Math.min(...allPoints.map((p) => p[1]))],
            [Math.max(...allPoints.map((p) => p[0])), Math.max(...allPoints.map((p) => p[1]))],
          ] as [[number, number], [number, number]])
        : null

    // Ближайший дедлайн невыполненных заказов: карта показывает живой таймер
    // «сколько ещё машине в рейсе» — до выгрузки, которой ещё не было.
    const OPEN_STATUSES = new Set(["search", "negotiation", "agreed", "in_route", "documents", "assigned", "control"])
    const upcoming = orders
      .filter((order) => order.deadline && OPEN_STATUSES.has(order.status))
      .map((order) => ({ deadline: order.deadline as Date, city: order.routeTo }))
      .sort((a, b) => a.deadline.getTime() - b.deadline.getTime())
    const next = upcoming[0] ?? null

    return NextResponse.json({
      success: true,
      route: { id: route.id, name: route.name, status: route.status },
      segments,
      bounds,
      // Таймеру нужны дедлайн и город — считает их клиент каждую минуту.
      eta: next ? { deadline: next.deadline.toISOString(), city: next.city } : null,
      problems: Array.from(new Set(problems)),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "route map error"
    console.error("[routes/map] GET error:", message)
    return NextResponse.json({ success: false, error: "Не удалось построить маршрут на карте" }, { status: 500 })
  }
}
