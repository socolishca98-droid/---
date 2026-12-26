// __tests__/isolation/route-estimate.test.ts
//
// POST /api/routes/estimate — серверный расчёт ручного маршрута.
//
// Проверяем то же, что и у печатных документов: чужой заказ не рассчитать и
// не подсмотреть, а организация в расчёте — та, что в проверенной сессии.
// Плюс правила холста: в рейс берём только согласованные заказы без рейса,
// легас-статус «confirmed» читаем как «согласован», а невалидное тело — 400.
//
// Геокодер и публичный OSRM в тестах отключены: координаты берём из
// справочника городов (atiCity), километры — из оценки ядра (OSRM_PUBLIC=off).
//
// Запуск: npm run test:isolation

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { memoryDb } from "../__mocks__/prisma-memory"
import { cid, jsonOf, makeRequest, routeContext, seedWorld, sessionCookie, type World } from "./helpers"

import { POST as routesPost } from "@/app/api/routes/route"
import { GET as routeGet, PATCH as routePatch } from "@/app/api/routes/[routeId]/route"
import { GET as mapGet } from "@/app/api/routes/[routeId]/map/route"
import { PATCH as orderPatch } from "@/app/api/orders/[id]/route"
import { POST as stagePost } from "@/app/api/m/route/stage/route"
import { completeRoute } from "@/lib/routes/complete-route"
import { applyMark, markDeliveredOrders } from "@/lib/routes/stage-service"
import { availableTripActions, checkTripCommand } from "@/lib/eta/trip-actions"
import { getRouteTripEta, listRouteStageIds } from "@/lib/eta/trip-repository"
import { POST as estimatePost } from "@/app/api/routes/estimate/route"

process.env.OSRM_PUBLIC = "off"
delete process.env.OSRM_URL
delete process.env.OSRM_FALLBACK_URLS

let world: World
let cookieA: string
let cookieDriverA: string

/** Справочник городов: без координат расчёту не от чего отталкиваться. */
function seedCityReference() {
  memoryDb.insert("atiCity", {
    cityId: 76,
    name: "Ярославль",
    region: "Ярославская область",
    lat: 57.626,
    lon: 39.894,
    nameKey: "ярославль",
  })
  memoryDb.insert("atiCity", {
    cityId: 77,
    name: "Москва",
    region: "Москва",
    lat: 55.7558,
    lon: 37.6173,
    nameKey: "москва",
  })
}

/** Базовые реквизиты/координаты базы организации А. */
function seedBaseAndVehicle() {
  const settings = memoryDb.find("fleetSettings", world.settingsA)
  if (settings) {
    settings.baseAddress = "Ярославль"
    settings.baseRegion = "Ярославская область"
    settings.baseLat = 57.626
    settings.baseLng = 39.894
    settings.operatingCostPerKm = 25
  }
  const vehicle = memoryDb.find("vehicle", world.vehicleA)
  if (vehicle) {
    vehicle.capacity = 20000
    vehicle.volume = 60
    vehicle.fuelConsumptionPer100 = 28
    vehicle.operatingCostPerKm = 25
  }
}

function seedOrder(slug: string, overrides: Record<string, unknown> = {}) {
  const id = cid(slug)
  memoryDb.insert("order", {
    id,
    organizationId: world.orgA,
    routeId: null,
    assignedDriverId: null,
    assignedVehicleId: null,
    source: "manual",
    routeFrom: "Ярославль",
    routeTo: "Москва",
    distance: 280,
    weight: 12000,
    volume: 40,
    cargoType: "Продукты",
    clientName: "ООО Ромашка",
    clientContact: "+7 495 000-00-00",
    paymentType: "bank",
    vatType: "vat20",
    deferredDays: 0,
    price: 60000,
    agreedPrice: 60000,
    priceStatus: "CONFIRMED",
    status: "agreed",
    routeSequence: null,
    deadline: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    ...overrides,
  })
  return id
}

async function callEstimate(body: unknown, cookie?: string) {
  const response = await estimatePost(makeRequest("POST", "/api/routes/estimate", { cookie, body }))
  return { response, data: await jsonOf(response) }
}

beforeEach(async () => {
  world = seedWorld()
  // Машина и водитель свободны, когда тест создаёт новый рейс.
  memoryDb.find("route", world.routeA)!.status = "completed"
  // заказы seedWorld уже привязаны к рейсам: каждый тест решает сам
  for (const id of [world.orderA, world.orderB]) {
    const row = memoryDb.find("order", id)
    if (row) {
      row.routeId = null
      row.routeSequence = null
    }
  }
  cookieA = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
  cookieDriverA = await sessionCookie({
    userId: world.driverUserA,
    role: "driver",
    kind: "driver",
    driverId: world.driverA,
  })
  seedCityReference()
  seedBaseAndVehicle()
})

afterEach(() => vi.unstubAllGlobals())

describe("расчёт ручного маршрута (POST /api/routes/estimate)", () => {
  it("не оценивает и не создаёт ручной рейс с превышением числа одновременных грузов", async () => {
    const ids = [0, 1, 2, 3].map((index) => seedOrder(`jointLimit${index}`, { weight: 2000, volume: 5 }))
    const operations = [
      ...ids.map((orderId) => ({ kind: "load", orderId })),
      ...ids.map((orderId) => ({ kind: "unload", orderId })),
    ]
    // По весу и объёму четыре груза помещаются, но лимит модели — три одновременно.
    const estimate = await callEstimate({ orderIds: ids, vehicleId: world.vehicleA, operations }, cookieA)
    expect(estimate.data.success).toBe(false)
    expect(estimate.data.code).toBe("infeasible")
    expect(estimate.data.error).toContain("одновременно")

    const before = memoryDb.rows("route").length
    const response = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: {
          orderIds: ids,
          vehicleId: world.vehicleA,
          manualRoute: { operations, returnToBase: false },
        },
      })
    )
    const data = await jsonOf(response)
    expect(response.status).toBe(422)
    expect(data.code).toBe("infeasible")
    expect(memoryDb.rows("route")).toHaveLength(before)
    for (const id of ids) expect(memoryDb.find("order", id)?.routeId).toBeNull()

    const sequential = ids.flatMap((orderId) => [
      { kind: "load", orderId },
      { kind: "unload", orderId },
    ])
    const allowed = await callEstimate(
      { orderIds: ids, vehicleId: world.vehicleA, operations: sequential, maxHours: 240 },
      cookieA
    )
    expect(allowed.data.success).toBe(true)
  })

  it("сам находит отсутствующую точку и рассчитывает маршрут, даже если карта закешировала непроверенную точку", async () => {
    const destination = "Алабуга, Республика Татарстан"
    memoryDb.insert("geoCache", {
      address: destination.toLowerCase(),
      lat: 42,
      lng: 43,
      status: "unverified",
      region: null,
    })
    const orderId = seedOrder("estGeocoded", { routeTo: destination, price: 100000, agreedPrice: 100000 })
    const calls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL | string) => {
        const target = new URL(String(url))
        calls.push(target.hostname)
        if (target.hostname === "photon.komoot.io")
          return new Response(
            JSON.stringify({
              features: [
                {
                  properties: { name: "Алабуга", state: "Республика Татарстан", osm_value: "town" },
                  geometry: { coordinates: [52.08, 55.84] },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          )
        return new Response("[]", { status: 200 })
      })
    )
    const result = await callEstimate({ orderIds: [orderId], vehicleId: world.vehicleA }, cookieA)
    expect(result.data.success).toBe(true)
    expect(calls).toContain("photon.komoot.io")
    expect(result.data.places[destination]).toEqual({ lat: 55.84, lng: 52.08 })
    expect(result.data.plan.economics.revenue).toBe(100000)
    expect(result.data.plan.economics.totalKm).toBeGreaterThan(0)
    expect(result.data.plan.economics.fuelRub).toBeGreaterThan(0)
    expect(Number.isFinite(result.data.plan.economics.netCommittedRub)).toBe(true)
    expect(result.data.plan.economics.status).not.toBe("complete")
    expect(result.data.warnings.join(" ")).toContain("геокодером")
    expect(memoryDb.find("geoCache", (item) => item.address === destination.toLowerCase())?.status).toBe("unverified")
  })

  it("не считает маршрут, если геокодер вернул одноимённый пункт в другом регионе", async () => {
    const destination = "Несовпадово, Московская область"
    const orderId = seedOrder("estWrongRegion", { routeTo: destination })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL | string) => {
        const target = new URL(String(url))
        if (target.hostname === "photon.komoot.io")
          return new Response(
            JSON.stringify({
              features: [
                {
                  properties: { name: "Несовпадово", state: "Тверская область", osm_value: "village" },
                  geometry: { coordinates: [33, 56] },
                },
              ],
            }),
            { status: 200 }
          )
        return new Response("[]", { status: 200 })
      })
    )
    const result = await callEstimate({ orderIds: [orderId], vehicleId: world.vehicleA }, cookieA)
    expect(result.data.success).toBe(false)
    expect(result.data.code).toBe("route_not_ready")
    expect(result.data.unresolved.map((item: { raw: string }) => item.raw)).toContain(destination)
  })

  it("без сессии — 401, водительская сессия штабной роут не открывает", async () => {
    const anonymous = await estimatePost(
      makeRequest("POST", "/api/routes/estimate", { body: { orderIds: ["x"], vehicleId: "v" } })
    )
    expect(anonymous.status).toBe(401)

    const driver = await callEstimate({ orderIds: ["x"], vehicleId: "v" }, cookieDriverA)
    expect(driver.response.status).toBe(401)
  })

  it("чужой заказ в списке — 404, и он не раскрывается расчёту", async () => {
    const own = seedOrder("estOwn")
    const foreign = world.orderB // организация Б

    const result = await callEstimate({ orderIds: [own, foreign], vehicleId: world.vehicleA }, cookieA)
    expect(result.response.status).toBe(404)
    expect(result.data.success).toBe(false)
    expect(result.data.code).toBe("orders_not_found")
    expect(JSON.stringify(result.data)).not.toContain(world.orgB)
  })

  it("согласованный заказ без рейса считается: километры, топливо, остаток", async () => {
    const orderId = seedOrder("estOk")

    const result = await callEstimate({ orderIds: [orderId], vehicleId: world.vehicleA }, cookieA)
    expect(result.response.status).toBe(200)
    expect(result.data.success).toBe(true)
    expect(result.data.plan.orderIds).toEqual([orderId])
    expect(result.data.plan.economics.totalKm).toBeGreaterThan(0)
    expect(result.data.plan.economics.fuelRub).toBeGreaterThan(0)
    expect(Number.isFinite(result.data.plan.economics.netCommittedRub)).toBe(true)
    expect(result.data.baseIncluded).toBe(false)
    expect(result.data.returnIncluded).toBe(false)
    expect(result.data.start.kind).toBe("pickup")
    expect(result.data.warnings.join(" ")).toContain("подъезд к погрузке не включён")
    expect(result.data.vehicle.plate).toBe("А001АА77")
  })

  it("два адреса одного города: свежий GPS водителя → погрузка → выгрузка, без возврата", async () => {
    const pickup = "Ярославль улица свободы 1"
    const delivery = "Ярославль улица громова 45"
    const orderId = seedOrder("exactSameCity", {
      routeFrom: pickup,
      routeTo: delivery,
      distance: 999,
      price: 15000,
      agreedPrice: 15000,
    })
    const driver = memoryDb.find("driver", world.driverA)!
    driver.latitude = 57.66
    driver.longitude = 39.92
    driver.lastGpsUpdate = new Date()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL | string) => {
        const target = new URL(String(url))
        if (target.hostname !== "photon.komoot.io") return new Response("[]", { status: 200 })
        const query = target.searchParams.get("q") ?? ""
        const first = query.includes("свободы")
        return new Response(
          JSON.stringify({
            features: [
              {
                properties: {
                  name: first ? "1" : "45",
                  city: "Ярославль",
                  state: "Ярославская область",
                  street: first ? "улица Свободы" : "улица Громова",
                  housenumber: first ? "1" : "45",
                  osm_value: "house",
                },
                geometry: { coordinates: first ? [39.8921, 57.6281] : [39.8401, 57.6001] },
              },
            ],
          }),
          { status: 200 }
        )
      })
    )
    const result = await callEstimate(
      { orderIds: [orderId], vehicleId: world.vehicleA, driverId: world.driverA },
      cookieA
    )
    expect(result.data.success).toBe(true)
    expect(result.data.start.kind).toBe("driver")
    expect(result.data.start.point).toEqual({ lat: 57.66, lng: 39.92 })
    expect(result.data.places[pickup]).toEqual({ lat: 57.6281, lng: 39.8921 })
    expect(result.data.places[delivery]).toEqual({ lat: 57.6001, lng: 39.8401 })
    expect(result.data.returnIncluded).toBe(false)
    expect(result.data.plan.segments.map((segment: { kind: string }) => segment.kind)).toEqual(["deadhead", "loaded"])
    expect(result.data.plan.economics.totalKm).toBeGreaterThan(0)
    expect(result.data.plan.economics.totalKm).toBeLessThan(100)
    expect(result.data.plan.economics.netCommittedRub).toBe(result.data.plan.economics.netRub)
    expect(result.data.plan.economics.revenue).toBe(15000)
  })

  it("несколько заказов: карта и расчёт сохраняют порядок последовательных плеч", async () => {
    const first = seedOrder("firstChain")
    const second = seedOrder("secondChain", {
      routeFrom: "Москва",
      routeTo: "Ярославль",
      price: 30000,
      agreedPrice: 30000,
    })
    const driver = memoryDb.find("driver", world.driverA)!
    driver.latitude = 57.7
    driver.longitude = 39.9
    driver.lastGpsUpdate = new Date()
    const { data } = await callEstimate(
      { orderIds: [first, second], vehicleId: world.vehicleA, driverId: world.driverA },
      cookieA
    )
    expect(data.success).toBe(true)
    expect(data.plan.orderIds).toEqual([first, second])
    expect(data.plan.segments.map((segment: { kind: string }) => segment.kind)).toEqual([
      "deadhead",
      "loaded",
      "loaded",
    ])
    expect(data.plan.stopsCount).toBe(4)
    expect(data.plan.economics.revenue).toBe(90000)
  })

  it("возврат на базу включается только по выбору и не подменяет GPS водителя", async () => {
    const orderId = seedOrder("returnChoice")
    const driver = memoryDb.find("driver", world.driverA)!
    driver.latitude = 57.7
    driver.longitude = 39.9
    driver.lastGpsUpdate = new Date()
    const open = await callEstimate(
      { orderIds: [orderId], vehicleId: world.vehicleA, driverId: world.driverA },
      cookieA
    )
    const closed = await callEstimate(
      { orderIds: [orderId], vehicleId: world.vehicleA, driverId: world.driverA, returnToBase: true },
      cookieA
    )
    expect(open.data.success).toBe(true)
    expect(closed.data.success).toBe(true)
    expect(open.data.start.point).toEqual(closed.data.start.point)
    expect(open.data.returnIncluded).toBe(false)
    expect(closed.data.returnIncluded).toBe(true)
    expect(closed.data.endBase).toEqual({ lat: 57.626, lng: 39.894 })
    expect(closed.data.plan.economics.totalKm).toBeGreaterThan(open.data.plan.economics.totalKm)
  })

  it("срок перепроверяется при оценке и создании без изменения заказов при опоздании", async () => {
    const id = seedOrder("deadlineEstimate")
    const start = { label: "Ярославль", point: { lat: 57.626, lng: 39.894 } }
    const operations = [
      { kind: "load", orderId: id },
      { kind: "unload", orderId: id },
    ]
    const base = { orderIds: [id], vehicleId: world.vehicleA, operations, start, returnToBase: true }
    const deadline = new Date(Date.now() + 72 * 3600000).toISOString()
    const valid = await callEstimate({ ...base, returnBy: deadline }, cookieA)
    expect(valid.data.success).toBe(true)
    expect(Date.parse(valid.data.plan.schedule.endAt)).toBeLessThanOrEqual(Date.parse(deadline))
    const early = new Date(Date.now() + 3 * 3600000).toISOString()
    const tooSoon = await callEstimate({ ...base, returnBy: early }, cookieA)
    expect(tooSoon.data.success).toBe(false)
    expect(tooSoon.data.code).toBe("infeasible")
    const invalid = await callEstimate({ ...base, returnBy: "2026-12-01T12:00" }, cookieA)
    expect(invalid.response.status).toBe(400)
    const response = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: {
          orderIds: [id],
          vehicleId: world.vehicleA,
          manualRoute: { operations, start, returnToBase: true, returnBy: early },
        },
      })
    )
    expect(response.status).toBe(422)
    expect(memoryDb.find("order", id)?.routeId).toBeNull()
    expect(memoryDb.find("vehicle", world.vehicleA)?.status).toBe("available")
    const created = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: {
          orderIds: [id],
          vehicleId: world.vehicleA,
          manualRoute: { operations, start, returnToBase: true, returnBy: deadline },
        },
      })
    )
    expect(created.status).toBe(200)
    const data = await jsonOf(created)
    const row = memoryDb.rows("manualRoutePlan").find((item) => item.routeId === data.route.id)!
    expect(JSON.parse(row.payload).returnBy).toBe(deadline)
    const detail = await routeGet(
      makeRequest("GET", `/api/routes/${data.route.id}`, { cookie: cookieA }),
      routeContext({ routeId: data.route.id })
    )
    expect((await jsonOf(detail)).route.manualReturnBy).toBe(deadline)
  })

  it("отдельный возврат совпадает в оценке и сохранённом рейсе", async () => {
    const id = seedOrder("separateDestination")
    const start = { label: "Москва", point: { lat: 55.7558, lng: 37.6173 } }
    const destination = { label: "Ярославль", point: { lat: 57.626, lng: 39.894 } }
    const operations = [
      { kind: "load", orderId: id },
      { kind: "unload", orderId: id },
    ]
    const result = await callEstimate(
      { orderIds: [id], vehicleId: world.vehicleA, start, destination, returnToBase: true, operations },
      cookieA
    )
    expect(result.data.success).toBe(true)
    expect(result.data.start.point).toEqual(start.point)
    expect(result.data.endBase).toEqual(destination.point)
    expect(result.data.endLabel).toBe(destination.label)
    const invalid = await callEstimate(
      {
        orderIds: [id],
        vehicleId: world.vehicleA,
        start,
        destination: { label: "Некорректная", point: { lat: 999, lng: 0 } },
        returnToBase: true,
      },
      cookieA
    )
    expect(invalid.response.status).toBe(400)
    const res = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: {
          orderIds: [id],
          vehicleId: world.vehicleA,
          manualRoute: { operations, start, destination, returnToBase: true },
        },
      })
    )
    const data = await jsonOf(res)
    expect(res.status).toBe(200)
    const row = memoryDb.rows("manualRoutePlan").find((item) => item.routeId === data.route.id)!
    const snapshot = JSON.parse(row.payload)
    expect(snapshot.start).toEqual({ ...start.point, label: start.label, kind: "selected" })
    expect(snapshot.returnBase).toEqual({ ...destination.point, label: destination.label })
  })

  it("созданный рейс сохраняет догруз и выбранный свободный финиш для водителя", async () => {
    const a = seedOrder("savedA", { routeFrom: "Ярославль", routeTo: "Москва", weight: 8000, volume: 20 })
    const b = seedOrder("savedB", { routeFrom: "Ярославль", routeTo: "Москва", weight: 8000, volume: 20 })
    const driver = memoryDb.find("driver", world.driverA)!
    driver.latitude = 57.7
    driver.longitude = 39.9
    driver.lastGpsUpdate = new Date()
    const operations = [
      { kind: "load", orderId: a },
      { kind: "load", orderId: b },
      { kind: "unload", orderId: a },
      { kind: "unload", orderId: b },
    ]
    const estimate = await callEstimate(
      { orderIds: [a, b], vehicleId: world.vehicleA, driverId: world.driverA, operations },
      cookieA
    )
    expect(estimate.data.success).toBe(true)
    expect(estimate.data.plan.model).toBe("consolidated")
    expect(estimate.data.plan.capacity.some((p: { kg: number }) => p.kg === 16000)).toBe(true)
    const response = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: {
          orderIds: [a, b],
          vehicleId: world.vehicleA,
          driverId: world.driverA,
          manualRoute: { operations, returnToBase: false },
        },
      })
    )
    const data = await jsonOf(response)
    expect(response.status).toBe(200)
    const saved = memoryDb.rows("manualRoutePlan").find((row) => row.routeId === data.route.id)
    expect(saved).toBeTruthy()
    expect(JSON.parse(saved!.payload).operations).toEqual(operations)
    const trip = await getRouteTripEta({ routeId: data.route.id, organizationId: world.orgA, ensureStages: true })
    expect(trip).toBeTruthy()
    expect(
      trip!.stages.filter((s) => s.kind === "loading" || s.kind === "unloading").map((s) => [s.kind, s.orderId])
    ).toEqual([
      ["loading", a],
      ["loading", b],
      ["unloading", a],
      ["unloading", b],
    ])
    expect(trip!.stages[0].from).toMatchObject({ lat: 57.7, lng: 39.9, label: "Местоположение водителя Водитель А" })
    expect(trip!.returnToBase).toBeNull()
    const total = trip!.stages.reduce((sum, stage) => sum + (stage.distanceM ?? 0), 0) / 1000
    expect(Math.round(total)).toBe(data.route.totalDistance)
    const details = await routeGet(
      makeRequest("GET", `/api/routes/${data.route.id}`, { cookie: cookieA }),
      routeContext({ routeId: data.route.id })
    )
    const detailData = await jsonOf(details)
    expect(details.status).toBe(200)
    expect(detailData.route.manualWaypoints.map((point: { kind: string }) => point.kind)).toEqual([
      "start",
      "load",
      "load",
      "unload",
      "unload",
    ])
    expect(detailData.route.economics.estimatedCostRub).toBe(estimate.data.plan.economics.knownCostRub)
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 500 }))
    )
    const mapped = await mapGet(
      makeRequest("GET", `/api/routes/${data.route.id}/map`, { cookie: cookieA }),
      routeContext({ routeId: data.route.id })
    )
    const map = await jsonOf(mapped)
    expect(mapped.status).toBe(200)
    expect(map.segments[0].geometry[0]).toEqual([57.7, 39.9])
    expect(map.segments[map.segments.length - 1].geometry.at(-1)).toEqual([55.7558, 37.6173])
    expect(map.segments.length).toBe(2)
    memoryDb.find("order", a)!.price = 90000
    const changed = await routeGet(
      makeRequest("GET", `/api/routes/${data.route.id}`, { cookie: cookieA }),
      routeContext({ routeId: data.route.id })
    )
    const changedData = await jsonOf(changed)
    expect(changedData.route.economics.revenueRub).toBe(150000)
  })

  it("не пропускает негеокодированную изменённую точку и не объявляет груз доставленным", async () => {
    const a = seedOrder("missingAfterEdit")
    const operations = [
      { kind: "load", orderId: a },
      { kind: "unload", orderId: a },
    ]
    const created = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: { orderIds: [a], vehicleId: world.vehicleA, manualRoute: { operations, returnToBase: true } },
      })
    )
    const data = await jsonOf(created)
    expect(created.status).toBe(200)
    await getRouteTripEta({ routeId: data.route.id, organizationId: world.orgA, ensureStages: true })
    const order = memoryDb.find("order", a)!
    order.routeTo = "Такого адреса точно не существует 73192"
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("[]", { status: 200 }))
    )
    const trip = await getRouteTripEta({ routeId: data.route.id, organizationId: world.orgA, ensureStages: true })
    expect(trip?.dataQuality.unlocatedOrders?.join(" ")).toContain(order.routeTo)
    expect(trip?.stages.some((stage) => stage.kind === "return_to_base")).toBe(false)
    const mapped = await mapGet(
      makeRequest("GET", "/api/routes/map", { cookie: cookieA }),
      routeContext({ routeId: data.route.id })
    )
    expect((await jsonOf(mapped)).problems.join(" ")).toContain(order.routeTo)
    const loading = memoryDb.find("routeStage", (row) => row.routeId === data.route.id && row.type === "loading")!
    loading.status = "completed"
    loading.startedAt = new Date()
    loading.endedAt = new Date()
    expect(await markDeliveredOrders(data.route.id, world.orgA, new Date())).toBe(0)
    expect(order.status).not.toBe("delivered")
    const complete = {
      ...trip!,
      stages: trip!.stages.map((stage) => ({ ...stage, completed: true, status: "completed" as const })),
    }
    expect(checkTripCommand(complete, true, "finish_trip").ok).toBe(false)
    expect(availableTripActions(complete, true).finished).toBe(false)
  })

  it("после перестановки сохраняет отметку погрузки и закрывает заказ без дубликата", async () => {
    const a = seedOrder("reorderFactA", { weight: 8000, volume: 20 })
    const b = seedOrder("reorderFactB", { weight: 8000, volume: 20 })
    const operations = [
      { kind: "load", orderId: a },
      { kind: "load", orderId: b },
      { kind: "unload", orderId: a },
      { kind: "unload", orderId: b },
    ]
    const response = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: { orderIds: [a, b], vehicleId: world.vehicleA, manualRoute: { operations, returnToBase: false } },
      })
    )
    const data = await jsonOf(response)
    expect(response.status).toBe(200)
    const source = { routeId: data.route.id, organizationId: world.orgA, ensureStages: true }
    await getRouteTripEta(source)
    const loading = memoryDb.find(
      "routeStage",
      (row) => row.routeId === source.routeId && row.orderId === a && row.type === "loading"
    )!
    const actualTime = new Date("2026-11-01T10:00:00.000Z")
    loading.status = "completed"
    loading.startedAt = actualTime
    loading.endedAt = actualTime
    const reordered = await routePatch(
      makeRequest("PATCH", `/api/routes/${source.routeId}`, {
        cookie: cookieA,
        body: {
          orderSequence: [
            { orderId: b, sequence: 1 },
            { orderId: a, sequence: 2 },
          ],
        },
      }),
      routeContext({ routeId: source.routeId })
    )
    expect(reordered.status).toBe(200)
    let trip = await getRouteTripEta(source)
    const rows = memoryDb
      .rows("routeStage")
      .filter((row) => row.routeId === source.routeId && row.orderId === a && row.type === "loading")
    expect(rows).toHaveLength(1)
    expect(rows[0].id).toBe(loading.id)
    expect(rows[0].endedAt).toEqual(actualTime)
    expect(trip!.stages.find((stage) => stage.orderId === a && stage.kind === "loading")?.completed).toBe(true)
    // Execute each remaining stage and verify all orders really become delivered.
    for (let n = 0; n < 20; n++) {
      trip = await getRouteTripEta(source)
      const index = trip!.stages.findIndex((stage) => !stage.completed)
      if (index < 0) break
      const ids = await listRouteStageIds(source)
      const stage = trip!.stages[index]
      const movement = stage.kind === "driving" || stage.kind === "return_to_base"
      await applyMark(ids![index]!, movement ? "start_driving" : "start_operation", new Date(), world.orgA)
      await applyMark(ids![index]!, movement ? "arrive_point" : "finish_operation", new Date(), world.orgA)
      await markDeliveredOrders(source.routeId, world.orgA, new Date())
    }
    expect(memoryDb.find("order", a)?.status).toBe("delivered")
    expect(memoryDb.find("order", b)?.status).toBe("delivered")
  })

  it("после перестановки учитывает уже погруженный груз и не разрешает перегруз", async () => {
    const a = seedOrder("reorderCapacityA", { weight: 12000, volume: 20 })
    const b = seedOrder("reorderCapacityB", { weight: 12000, volume: 20 })
    const operations = [
      { kind: "load", orderId: a },
      { kind: "unload", orderId: a },
      { kind: "load", orderId: b },
      { kind: "unload", orderId: b },
    ]
    const response = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: { orderIds: [a, b], vehicleId: world.vehicleA, manualRoute: { operations, returnToBase: false } },
      })
    )
    expect(response.status).toBe(200)
    const source = { routeId: (await jsonOf(response)).route.id, organizationId: world.orgA, ensureStages: true }
    await getRouteTripEta(source)
    const loading = memoryDb.find(
      "routeStage",
      (row) => row.routeId === source.routeId && row.orderId === a && row.type === "loading"
    )!
    loading.status = "completed"
    loading.startedAt = new Date()
    loading.endedAt = new Date()
    const reordered = await routePatch(
      makeRequest("PATCH", `/api/routes/${source.routeId}`, {
        cookie: cookieA,
        body: {
          orderSequence: [
            { orderId: b, sequence: 1 },
            { orderId: a, sequence: 2 },
          ],
        },
      }),
      routeContext({ routeId: source.routeId })
    )
    expect(reordered.status).toBe(200)
    const trip = await getRouteTripEta(source)
    expect(trip!.stages.find((stage) => stage.kind === "loading" && stage.orderId === b)?.loadingBlockReason).toContain(
      "вместимость"
    )
    expect(checkTripCommand(trip!, true, "start_operation").ok).toBe(false)
    expect(availableTripActions(trip!, true).blocked.some((action) => action.reason.includes("вместимость"))).toBe(true)
  })

  it("смена адреса в пути сохраняет старое плечо и строит новое после прибытия", async () => {
    const a = seedOrder("movingChangedAddress")
    const driver = memoryDb.find("driver", world.driverA)!
    driver.latitude = 57.7
    driver.longitude = 39.9
    driver.lastGpsUpdate = new Date()
    const operations = [
      { kind: "load", orderId: a },
      { kind: "unload", orderId: a },
    ]
    const response = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: {
          orderIds: [a],
          vehicleId: world.vehicleA,
          driverId: world.driverA,
          manualRoute: { operations, returnToBase: false },
        },
      })
    )
    const data = await jsonOf(response)
    expect(response.status).toBe(200)
    const source = { routeId: data.route.id, organizationId: world.orgA, ensureStages: true }
    const before = await getRouteTripEta(source)
    expect(before!.stages[0].to).toMatchObject({ lat: 57.626, lng: 39.894 })
    const ids = await listRouteStageIds(source)
    const oldId = ids![0]!
    await applyMark(oldId, "start_driving", new Date(), world.orgA)
    const changed = await orderPatch(
      makeRequest("PATCH", `/api/orders/${a}`, { cookie: cookieA, body: { routeFrom: "Москва" } }),
      routeContext({ id: a })
    )
    expect(changed.status).toBe(200)
    let trip = await getRouteTripEta(source)
    expect(trip!.stages[0].actualStartAt).toBeTruthy()
    expect(trip!.stages[0].to).toMatchObject({ lat: 57.626, lng: 39.894 })
    expect(trip!.stages[1].from).toMatchObject({ lat: 57.626, lng: 39.894 })
    expect(trip!.stages[1].to).toMatchObject({ lat: 55.7558, lng: 37.6173 })
    const newIds = await listRouteStageIds(source)
    expect(newIds![0]).toBe(oldId)
    expect(newIds![1]).not.toBe(oldId)
    expect((await getRouteTripEta(source))!.stages[0].to).toMatchObject({ lat: 57.626, lng: 39.894 })
    // The test checks the stored endpoints, independently of the public router
    // (which may snap them to nearby roads or be unavailable in CI).
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 500 }))
    )
    const mapped = await mapGet(
      makeRequest("GET", "/api/routes/map", { cookie: cookieA }),
      routeContext({ routeId: source.routeId })
    )
    const map = await jsonOf(mapped)
    expect(map.segments[0].geometry.at(-1)[0]).toBeCloseTo(57.626, 4)
    expect(map.segments[0].geometry.at(-1)[1]).toBeCloseTo(39.894, 4)
    expect(map.segments[1].geometry.at(-1)[0]).toBeCloseTo(55.7558, 4)
    expect(map.segments[1].geometry.at(-1)[1]).toBeCloseTo(37.6173, 4)
    memoryDb.insert("atiCity", {
      cityId: 78,
      name: "Кострома",
      region: "Костромская область",
      lat: 57.767,
      lon: 40.927,
      nameKey: "кострома",
    })
    const changedAgain = await orderPatch(
      makeRequest("PATCH", `/api/orders/${a}`, { cookie: cookieA, body: { routeFrom: "Кострома" } }),
      routeContext({ id: a })
    )
    expect(changedAgain.status).toBe(200)
    trip = await getRouteTripEta(source)
    expect(trip!.stages[0].to).toMatchObject({ lat: 57.626, lng: 39.894 })
    expect(trip!.stages[1].to).toMatchObject({ lat: 57.767, lng: 40.927 })
    await applyMark(oldId, "arrive_point", new Date(), world.orgA)
    trip = await getRouteTripEta(source)
    expect(trip!.stages[0].completed).toBe(true)
    expect(trip!.stages[1].actualStartAt).toBeNull()
    expect(trip!.stages[1].completed).toBe(false)
    for (let n = 0; n < 15; n++) {
      trip = await getRouteTripEta(source)
      const index = trip!.stages.findIndex((stage) => !stage.completed)
      if (index < 0) break
      const stageIds = await listRouteStageIds(source)
      const movement = trip!.stages[index].kind === "driving"
      await applyMark(stageIds![index]!, movement ? "start_driving" : "start_operation", new Date(), world.orgA)
      await applyMark(stageIds![index]!, movement ? "arrive_point" : "finish_operation", new Date(), world.orgA)
      await markDeliveredOrders(source.routeId, world.orgA, new Date())
    }
    expect(memoryDb.find("order", a)?.status).toBe("delivered")
  })

  it("команды водителя после смены адреса закрывают старое плечо, затем новое", async () => {
    const a = seedOrder("movingDriverCommand")
    const driver = memoryDb.find("driver", world.driverA)!
    driver.latitude = 57.7
    driver.longitude = 39.9
    driver.lastGpsUpdate = new Date()
    const operations = [
      { kind: "load", orderId: a },
      { kind: "unload", orderId: a },
    ]
    const response = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: {
          orderIds: [a],
          vehicleId: world.vehicleA,
          driverId: world.driverA,
          manualRoute: { operations, returnToBase: false },
        },
      })
    )
    const routeId = (await jsonOf(response)).route.id
    const command = async (command: string) =>
      stagePost(makeRequest("POST", "/api/m/route/stage", { cookie: cookieDriverA, body: { routeId, command } }))
    expect((await command("start_trip")).status).toBe(200)
    expect((await command("start_driving")).status).toBe(200)
    const stage = memoryDb.find(
      "routeStage",
      (row) => row.routeId === routeId && row.type === "driving" && row.sequence === 0
    )!
    expect(stage.startedAt).toBeTruthy()
    expect(
      (
        await orderPatch(
          makeRequest("PATCH", `/api/orders/${a}`, { cookie: cookieA, body: { routeFrom: "Москва" } }),
          routeContext({ id: a })
        )
      ).status
    ).toBe(200)
    expect((await command("arrive_point")).status).toBe(200)
    expect(stage.endedAt).toBeTruthy()
    const trip = await getRouteTripEta({ routeId, organizationId: world.orgA, ensureStages: true })
    expect(trip!.stages[0].to).toMatchObject({ lat: 57.626, lng: 39.894 })
    expect(trip!.stages[0].completed).toBe(true)
    expect(trip!.stages[1].to).toMatchObject({ lat: 55.7558, lng: 37.6173 })
    expect(trip!.stages[1].actualStartAt).toBeNull()
    expect((await command("start_driving")).status).toBe(200)
    const newStage = memoryDb.find(
      "routeStage",
      (row) => row.routeId === routeId && row.type === "driving" && row.sequence === 1
    )!
    expect(newStage.id).not.toBe(stage.id)
    expect(newStage.startedAt).toBeTruthy()
    expect(newStage.endedAt).toBeFalsy()
  })

  it("выбранный возврат сохраняется и не позволяет завершить рейс до прибытия", async () => {
    const a = seedOrder("savedReturn")
    const driver = memoryDb.find("driver", world.driverA)!
    driver.latitude = 57.7
    driver.longitude = 39.9
    driver.lastGpsUpdate = new Date()
    const operations = [
      { kind: "load", orderId: a },
      { kind: "unload", orderId: a },
    ]
    const response = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: {
          orderIds: [a],
          vehicleId: world.vehicleA,
          driverId: world.driverA,
          manualRoute: { operations, returnToBase: true },
        },
      })
    )
    const data = await jsonOf(response)
    expect(response.status).toBe(200)
    memoryDb.find("order", a)!.status = "delivered"
    const trip = await getRouteTripEta({ routeId: data.route.id, organizationId: world.orgA, ensureStages: true })
    expect(trip!.returnToBase).not.toBeNull()
    const withoutReturn = await getRouteTripEta({
      routeId: data.route.id,
      organizationId: world.orgA,
      ensureStages: true,
      returnToBase: false,
    })
    expect(withoutReturn!.returnToBase).toBeNull()
    expect(
      memoryDb.rows("routeStage").some((stage) => stage.routeId === data.route.id && stage.type === "return_to_base")
    ).toBe(true)
    const realTrip = await getRouteTripEta({ routeId: data.route.id, organizationId: world.orgA, ensureStages: true })
    expect(realTrip!.returnToBase).not.toBeNull()
    const blocked = await completeRoute({ routeId: data.route.id, organizationId: world.orgA, actorName: "Логист" })
    expect(blocked.ok).toBe(false)
    expect(blocked.error).toContain("возврат на базу")
    const returnStage = memoryDb
      .rows("routeStage")
      .find((stage) => stage.routeId === data.route.id && stage.type === "return_to_base")
    expect(returnStage).toBeTruthy()
    const row = memoryDb.find("routeStage", returnStage!.id)!
    row.startedAt = new Date()
    row.endedAt = new Date()
    const result = await completeRoute({ routeId: data.route.id, organizationId: world.orgA, actorName: "Логист" })
    expect(result.ok).toBe(true)
    expect(memoryDb.find("route", data.route.id)!.status).toBe("completed")
  })

  it("совместный догруз не проходит проверку веса и неверный порядок не принимается", async () => {
    const a = seedOrder("heavyA", { weight: 12000 })
    const b = seedOrder("heavyB", { weight: 12000 })
    const operations = [
      { kind: "load", orderId: a },
      { kind: "load", orderId: b },
      { kind: "unload", orderId: a },
      { kind: "unload", orderId: b },
    ]
    const result = await callEstimate({ orderIds: [a, b], vehicleId: world.vehicleA, operations }, cookieA)
    expect(result.data.success).toBe(false)
    expect(result.data.code).toBe("infeasible")
    const invalid = await callEstimate(
      { orderIds: [a, b], vehicleId: world.vehicleA, operations: [...operations].reverse() },
      cookieA
    )
    expect(invalid.response.status).toBe(400)
    expect(invalid.data.code).toBe("invalid_operations")
  })

  it("устаревшая геопозиция и водитель чужой организации не выдаются за текущую машину", async () => {
    const orderId = seedOrder("staleGps")
    const driver = memoryDb.find("driver", world.driverA)!
    driver.latitude = 57.7
    driver.longitude = 39.9
    driver.lastGpsUpdate = new Date(Date.now() - 86_400_000)
    const stale = await callEstimate(
      { orderIds: [orderId], vehicleId: world.vehicleA, driverId: world.driverA },
      cookieA
    )
    expect(stale.data.start.kind).toBe("pickup")
    expect(stale.data.warnings.join(" ")).toContain("подъезд к погрузке не включён")
    const foreign = await callEstimate(
      { orderIds: [orderId], vehicleId: world.vehicleA, driverId: world.driverB },
      cookieA
    )
    expect(foreign.response.status).toBe(404)
  })

  it("легас-статус «confirmed» читается как «согласован»", async () => {
    const legacy = seedOrder("estLegacy", { status: "confirmed" })

    const result = await callEstimate({ orderIds: [legacy], vehicleId: world.vehicleA }, cookieA)
    expect(result.response.status).toBe(200)
    expect(result.data.success).toBe(true)
  })

  it("заказ не в согласованном статусе — 409 orders_not_routeable", async () => {
    const draft = seedOrder("estDraft", { status: "search" })

    const result = await callEstimate({ orderIds: [draft], vehicleId: world.vehicleA }, cookieA)
    expect(result.response.status).toBe(409)
    expect(result.data.code).toBe("orders_not_routeable")
    expect(result.data.notReady?.[0]?.id).toBe(draft)
  })

  it("заказ уже включён в рейс — 409, а не тихий второй рейс", async () => {
    const linked = seedOrder("estLinked", { routeId: world.routeA })

    const result = await callEstimate({ orderIds: [linked], vehicleId: world.vehicleA }, cookieA)
    expect(result.response.status).toBe(409)
    expect(result.data.code).toBe("orders_not_routeable")
  })

  it("без машины — 400 vehicle_required", async () => {
    const orderId = seedOrder("estNoVehicle")

    const result = await callEstimate({ orderIds: [orderId] }, cookieA)
    expect(result.response.status).toBe(400)
    expect(result.data.code).toBe("vehicle_required")
  })

  it("чужой vehicleId — 404 vehicle_not_found", async () => {
    const orderId = seedOrder("estForeignVehicle")

    const result = await callEstimate({ orderIds: [orderId], vehicleId: world.vehicleB }, cookieA)
    expect(result.response.status).toBe(404)
    expect(result.data.code).toBe("vehicle_not_found")
  })

  it("неизвестное поле в теле — 400, организация из параметра не подменяется", async () => {
    const orderId = seedOrder("estUnknownField")

    const withExtra = await callEstimate(
      { orderIds: [orderId], vehicleId: world.vehicleA, organizationId: world.orgB },
      cookieA
    )
    expect(withExtra.response.status).toBe(400)
  })

  it("старт помощника и сборные операции сохраняются в рейсе и этапах, без подмены GPS или базы", async () => {
    // The selected Moscow start must be within the pickup radius. Keep it
    // distinct from the Yaroslavl base while testing the same shared operations.
    const a = seedOrder("assistantA", { routeFrom: "Москва", routeTo: "Ярославль", weight: 8000, volume: 20 })
    const b = seedOrder("assistantB", { routeFrom: "Москва", routeTo: "Ярославль", weight: 8000, volume: 20 })
    const operations = [
      { kind: "load", orderId: a },
      { kind: "load", orderId: b },
      { kind: "unload", orderId: b },
      { kind: "unload", orderId: a },
    ]
    const start = { label: "Москва", point: { lat: 55.7, lng: 37.6 } }
    const res = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: { orderIds: [a, b], vehicleId: world.vehicleA, manualRoute: { operations, returnToBase: true, start } },
      })
    )
    const data = await jsonOf(res)
    expect(res.status, JSON.stringify(data)).toBe(200)
    const saved = memoryDb.rows("manualRoutePlan").find((row) => row.routeId === data.route.id)!
    const snapshot = JSON.parse(saved.payload)
    expect(snapshot.operations).toEqual(operations)
    expect(snapshot.start).toEqual({ ...start.point, label: start.label, kind: "selected" })
    expect(snapshot.returnBase).toEqual({ ...start.point, label: start.label })
    const trip = await getRouteTripEta({ routeId: data.route.id, organizationId: world.orgA, ensureStages: true })
    expect(
      trip!.stages
        .filter((stage) => stage.kind === "loading" || stage.kind === "unloading")
        .map((stage) => [stage.kind, stage.orderId])
    ).toEqual([
      ["loading", a],
      ["loading", b],
      ["unloading", b],
      ["unloading", a],
    ])
    expect(trip!.stages[0].from).toMatchObject(start.point)
    expect(trip!.stages.find((stage) => stage.kind === "return_to_base")?.to).toMatchObject(start.point)
    const detail = await jsonOf(
      await routeGet(
        makeRequest("GET", `/api/routes/${data.route.id}`, { cookie: cookieA }),
        routeContext({ routeId: data.route.id })
      )
    )
    expect(detail.route.manualWaypoints.map((p: { kind: string }) => p.kind)).toEqual([
      "start",
      "load",
      "load",
      "unload",
      "unload",
      "return",
    ])
  })

  it("помощник не создаёт рейс при некорректном старте или нарушенном порядке", async () => {
    const a = seedOrder("assistantInvalid")
    const operations = [
      { kind: "load", orderId: a },
      { kind: "unload", orderId: a },
    ]
    for (const manualRoute of [
      { operations, returnToBase: false, start: { label: "Москва", point: { lat: 999, lng: 37 } } },
      {
        operations: [...operations].reverse(),
        returnToBase: false,
        start: { label: "Москва", point: { lat: 55.7, lng: 37.6 } },
      },
    ]) {
      const res = await routesPost(
        makeRequest("POST", "/api/routes", {
          cookie: cookieA,
          body: { orderIds: [a], vehicleId: world.vehicleA, manualRoute },
        })
      )
      expect(res.status).toBe(422)
      expect(memoryDb.find("order", a)?.routeId).toBeNull()
    }
  })

  it("создание рейса соблюдает выбранный лимит времени помощника", async () => {
    const a = seedOrder("assistantHours")
    const operations = [
      { kind: "load", orderId: a },
      { kind: "unload", orderId: a },
    ]
    const start = { label: "Ярославль", point: { lat: 57.626, lng: 39.894 } }
    const request = (maxHours: number) =>
      routesPost(
        makeRequest("POST", "/api/routes", {
          cookie: cookieA,
          body: {
            orderIds: [a],
            vehicleId: world.vehicleA,
            manualRoute: { operations, returnToBase: false, start, maxHours },
          },
        })
      )
    expect((await request(1)).status).toBe(422)
    expect(memoryDb.find("order", a)?.routeId).toBeNull()
    expect((await request(337)).status).toBe(422)
    expect(memoryDb.find("order", a)?.routeId).toBeNull()
    expect((await request(168)).status).toBe(200)
  })
})

describe("точные адреса ручного маршрута", () => {
  it("рассчитывает адреса из примера через настроенный Яндекс, не подставляя центр города", async () => {
    vi.stubEnv("YANDEX_GEOCODER_API_KEY", "test-key")
    const from = "Ярославль улица свободы 1, Ярославская область"
    const to = "Ярославль улица громова 45, Ярославская область"
    const orderId = seedOrder("estYandexAddresses", { routeFrom: from, routeTo: to, price: 15000, agreedPrice: 15000 })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: URL | string) => {
        const url = new URL(String(input))
        if (url.hostname !== "geocode-maps.yandex.ru") return new Response("[]", { status: 503 })
        const isFrom = url.searchParams.get("geocode") === from
        const components = [
          { kind: "province", name: "Ярославская область" },
          { kind: "locality", name: "Ярославль" },
          { kind: "street", name: isFrom ? "улица Свободы" : "улица Громова" },
          { kind: "house", name: isFrom ? "1" : "45" },
        ]
        return new Response(
          JSON.stringify({
            response: {
              GeoObjectCollection: {
                featureMember: [
                  {
                    GeoObject: {
                      Point: { pos: isFrom ? "39.89 57.62" : "39.75 57.59" },
                      metaDataProperty: {
                        GeocoderMetaData: { kind: "house", precision: "exact", Address: { Components: components } },
                      },
                    },
                  },
                ],
              },
            },
          }),
          { status: 200 }
        )
      })
    )
    try {
      const result = await callEstimate({ orderIds: [orderId], vehicleId: world.vehicleA }, cookieA)
      expect(result.data.success).toBe(true)
      expect(result.data.places[from]).toEqual({ lat: 57.62, lng: 39.89 })
      expect(result.data.places[to]).toEqual({ lat: 57.59, lng: 39.75 })
      expect(result.data.plan.economics.totalKm).toBeGreaterThan(0)
      expect(result.data.plan.economics.revenue).toBe(15000)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe("резервный выбор точки на карте", () => {
  it("показывает город только как ориентир карты, не подставляя его в расчёт", async () => {
    const address = "Ярославль улица Ненайденная 778"
    const orderId = seedOrder("manualHint", { routeTo: address })
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 503 }))
    )
    const result = await callEstimate({ orderIds: [orderId], vehicleId: world.vehicleA }, cookieA)
    expect(result.data.success).toBe(false)
    expect(result.data.code).toBe("route_not_ready")
    expect(result.data.unresolved[0].raw).toBe(address)
    expect(result.data.unresolved[0].hint).toEqual({ lat: 57.626, lng: 39.894 })
  })

  it("подтверждённая точка участвует в расчёте, сохраняется в рейсе и его этапах, не попадая в общий кэш", async () => {
    const address = "Ярославль улица Неизвестная 943"
    const orderId = seedOrder("manualPin", { routeTo: address })
    const point = { lat: 57.605, lng: 39.81 }
    const userPoints = [{ address, point }]
    const operations = [
      { kind: "load", orderId },
      { kind: "unload", orderId },
    ]
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 503 }))
    )
    const result = await callEstimate(
      { orderIds: [orderId], vehicleId: world.vehicleA, operations, userPoints },
      cookieA
    )
    expect(result.data.success).toBe(true)
    expect(result.data.places[address]).toEqual(point)
    expect(result.data.warnings.join(" ")).toContain("выбраны логистом на карте")
    expect(memoryDb.find("geoCache", (row) => row.address === address.toLowerCase())).toBeFalsy()
    const response = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: {
          orderIds: [orderId],
          vehicleId: world.vehicleA,
          manualRoute: { operations, returnToBase: false, userPoints },
        },
      })
    )
    const data = await jsonOf(response)
    expect(response.status).toBe(200)
    const snapshot = JSON.parse(memoryDb.rows("manualRoutePlan").find((row) => row.routeId === data.route.id)!.payload)
    expect(snapshot.orders[0].toPoint).toEqual(point)
    expect(snapshot.orders[0].toSource).toBe("user-selected")
    const trip = await getRouteTripEta({ routeId: data.route.id, organizationId: world.orgA, ensureStages: true })
    expect(trip!.stages.find((stage) => stage.kind === "driving" && stage.orderId === orderId)?.to).toMatchObject(point)
  })

  it("отклоняет неверные, повторные и не относящиеся к заказу точки", async () => {
    const orderId = seedOrder("manualPinInvalid")
    const address = "Москва"
    const point = { lat: 55.75, lng: 37.61 }
    for (const userPoints of [
      [{ address: "Чужой адрес", point }],
      [{ address, point: { lat: 91, lng: 37 } }],
      [{ address, point: { lat: 0, lng: 0 } }],
      [
        { address, point },
        { address, point },
      ],
      "invalid",
    ]) {
      const result = await callEstimate({ orderIds: [orderId], vehicleId: world.vehicleA, userPoints }, cookieA)
      expect(result.response.status).toBe(400)
      expect(result.data.code).toBe("invalid_user_points")
    }
    const foreign = await callEstimate(
      { orderIds: [world.orderB], vehicleId: world.vehicleA, userPoints: [{ address, point }] },
      cookieA
    )
    expect(foreign.response.status).toBe(404)
  })

  it("адрес изменён — старая отмеченная точка не применяется к новому адресу", async () => {
    const orderId = seedOrder("manualPinStale", { routeTo: "Москва улица Новая 1" })
    const userPoints = [{ address: "Москва улица Старая 1", point: { lat: 55.75, lng: 37.61 } }]
    const result = await callEstimate({ orderIds: [orderId], vehicleId: world.vehicleA, userPoints }, cookieA)
    expect(result.response.status).toBe(400)
    expect(result.data.code).toBe("invalid_user_points")
  })
})
