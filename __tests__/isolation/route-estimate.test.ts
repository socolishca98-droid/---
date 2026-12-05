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
import { cid, jsonOf, makeRequest, seedWorld, sessionCookie, type World } from "./helpers"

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
    expect(result.data.baseIncluded).toBe(true)
    expect(result.data.returnIncluded).toBe(true)
    expect(result.data.vehicle.plate).toBe("А001АА77")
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
})
