import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { memoryDb } from "../__mocks__/prisma-memory"
import { cid, jsonOf, makeRequest, seedWorld, sessionCookie, type World } from "./helpers"
import { POST as planPost } from "@/app/api/logist/routing/plan/route"

process.env.OSRM_PUBLIC = "off"
delete process.env.OSRM_URL
delete process.env.OSRM_FALLBACK_URLS

let world: World
let cookie: string
beforeEach(async () => {
  world = seedWorld()
  cookie = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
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
  const settings = memoryDb.find("fleetSettings", world.settingsA)!
  Object.assign(settings, {
    baseAddress: "Ярославль",
    baseRegion: "Ярославская область",
    baseLat: 57.626,
    baseLng: 39.894,
    operatingCostPerKm: 20,
  })
  Object.assign(memoryDb.find("vehicle", world.vehicleA)!, {
    capacity: 20000,
    volume: 80,
    status: "available",
    fuelConsumptionPer100: 28,
  })
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("", { status: 503 }))
  )
})
afterEach(() => vi.unstubAllGlobals())

function order(slug: string, organisationId = world.orgA, overrides: Record<string, unknown> = {}) {
  const id = cid(slug)
  memoryDb.insert("order", {
    id,
    organizationId: organisationId,
    routeId: null,
    archivedAt: null,
    status: "agreed",
    routeFrom: "Ярославль",
    routeTo: "Москва",
    weight: 3000,
    volume: 10,
    distance: 280,
    price: 130000,
    agreedPrice: 130000,
    priceStatus: "CONFIRMED",
    loadingType: null,
    deadline: new Date(Date.now() + 7 * 86400000),
    ...overrides,
  })
  return id
}

async function call(body: unknown) {
  const response = await planPost(makeRequest("POST", "/api/logist/routing/plan", { cookie, body }))
  return { status: response.status, data: await jsonOf(response) }
}
const start = { city: "Ярославль", point: { lat: 57.626, lng: 39.894 } }

describe("автоматический помощник: серверный контракт", () => {
  it("рассчитывает только выбранные заказы организации и сохраняет выбранный старт", async () => {
    const selected = order("selected")
    const other = order("other")
    const foreign = order("foreign", world.orgB)
    const result = await call({
      source: "both",
      selectedIds: [selected, foreign],
      poolLimit: 200,
      horizonHours: 72,
      vehicleId: world.vehicleA,
      start,
      startRadiusKm: 20,
      detourKm: 100,
      allowOneWay: true,
    })
    expect(result.status).toBe(200)
    expect(result.data.ok).toBe(true)
    const plans = result.data.perVehicle.flatMap((entry: any) => entry.variants)
    expect(plans.length).toBeGreaterThan(0)
    expect(plans.every((plan: any) => plan.orderIds.length === 1 && plan.orderIds[0] === selected)).toBe(true)
    expect(JSON.stringify(plans)).not.toContain(other)
    expect(JSON.stringify(plans)).not.toContain(foreign)
    expect(plans[0].segments[0].from.point).toMatchObject(start.point)
  })

  it("не подменяет выбранную чужую машину другой", async () => {
    const selected = order("own")
    const result = await call({ selectedIds: [selected], vehicleId: world.vehicleB, start })
    expect(result.status).toBe(200)
    expect(result.data.ok).toBe(false)
    expect(result.data.summary.vehicles).toBe(0)
  })

  it("использует радиус и не заменяет некорректный старт базой", async () => {
    const selected = order("radius")
    const outside = await call({
      selectedIds: [selected],
      vehicleId: world.vehicleA,
      start: { city: "Москва", point: { lat: 55.7558, lng: 37.6173 } },
      startRadiusKm: 0,
      allowOneWay: true,
    })
    expect(outside.data.perVehicle?.flatMap((entry: any) => entry.variants) ?? []).toHaveLength(0)
    const invalid = await call({
      selectedIds: [selected],
      vehicleId: world.vehicleA,
      start: { city: "Москва", point: { lat: 900, lng: 37 } },
    })
    expect(invalid.status).toBe(400)
  })

  it("не выдаёт центр города за адрес погрузки при недоступном геокодере", async () => {
    const selected = order("address", world.orgA, { routeFrom: "Ярославль, ул. Ленина, д. 12" })
    const result = await call({ selectedIds: [selected], vehicleId: world.vehicleA, start, allowOneWay: true })
    expect(result.data.perVehicle?.flatMap((entry: any) => entry.variants) ?? []).toHaveLength(0)
    expect(result.data.summary.skipped.length).toBeGreaterThan(0)
  })
})

describe("геокодирование адреса старта", () => {
  it("допускает только сотрудников и не подменяет дом центром города", async () => {
    const { POST } = await import("@/app/api/logist/routing/start-point/route")
    const address = "Ярославль, улица Докучалова, дом 12"
    const invoke = (body: unknown, session?: string) =>
      POST(makeRequest("POST", "/api/logist/routing/start-point", { cookie: session, body }))
    expect((await invoke({ address })).status).toBe(401)
    expect((await invoke({ address: "Ярославль" }, cookie)).status).toBe(400)
    expect((await invoke({ address }, cookie)).status).toBe(422)
  })

  it("возвращает точные координаты проверенного дома от геокодера", async () => {
    const { POST } = await import("@/app/api/logist/routing/start-point/route")
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              features: [
                {
                  properties: {
                    city: "Ярославль",
                    street: "Докучалова",
                    housenumber: "17",
                    state: "Ярославская область",
                  },
                  geometry: { coordinates: [39.9, 57.6] },
                },
              ],
            }),
            { status: 200 }
          )
      )
    )
    const response = await POST(
      makeRequest("POST", "/api/logist/routing/start-point", {
        cookie,
        body: { address: "Ярославль, улица Докучалова, дом 17" },
      })
    )
    expect(response.status).toBe(200)
    expect((await jsonOf(response)).point).toEqual({ lat: 57.6, lng: 39.9 })
  })
})

describe("геокодирование выбранного пула", () => {
  it("не ограничивается первыми двенадцатью адресами выбранных грузов", async () => {
    const ids = Array.from({ length: 15 }, (_, i) =>
      order(`poolGeo${i}`, world.orgA, {
        routeFrom: `Ярославль, улица Тестовая, дом ${i + 101}`,
        routeTo: "Москва",
      })
    )
    const calls: number[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: URL | string) => {
        const url = new URL(String(input))
        if (url.hostname !== "photon.komoot.io") return new Response("", { status: 503 })
        const house = (url.searchParams.get("q") ?? "").match(/дом\s+(\d+)/i)?.[1]
        if (!house) return new Response(JSON.stringify({ features: [] }), { status: 200 })
        calls.push(Number(house))
        return new Response(
          JSON.stringify({
            features: [
              {
                properties: {
                  city: "Ярославль",
                  street: "улица Тестовая",
                  housenumber: house,
                  state: "Ярославская область",
                },
                geometry: { coordinates: [39.8 + Number(house) / 100000, 57.6] },
              },
            ],
          }),
          { status: 200 }
        )
      })
    )
    const result = await call({ selectedIds: ids, vehicleId: world.vehicleA, start, allowOneWay: true, poolLimit: 200 })
    expect(result.status).toBe(200)
    expect(new Set(calls).size).toBe(15)
    expect(result.data.summary.geocoded).toHaveLength(15)
  })

  it("адрес старта с корпусом проходит проверку и получает точку провайдера", async () => {
    const { POST } = await import("@/app/api/logist/routing/start-point/route")
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              features: [
                {
                  properties: {
                    city: "Ярославль",
                    street: "улица Тестовая",
                    housenumber: "17к2",
                    state: "Ярославская область",
                  },
                  geometry: { coordinates: [39.9, 57.6] },
                },
              ],
            }),
            { status: 200 }
          )
      )
    )
    const response = await POST(
      makeRequest("POST", "/api/logist/routing/start-point", {
        cookie,
        body: { address: "Ярославль, улица Тестовая, дом 17, корпус 2" },
      })
    )
    expect(response.status).toBe(200)
    expect((await jsonOf(response)).point).toEqual({ lat: 57.6, lng: 39.9 })
  })
})

describe("адрес без слова улица", () => {
  it("сам определяет адрес старта и не подставляет центр города", async () => {
    const { POST } = await import("@/app/api/logist/routing/start-point/route")
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              features: [
                {
                  properties: {
                    city: "Ярославль",
                    street: "улица Сосновая",
                    housenumber: "28",
                    state: "Ярославская область",
                  },
                  geometry: { coordinates: [39.81, 57.61] },
                },
              ],
            }),
            { status: 200 }
          )
      )
    )
    const response = await POST(
      makeRequest("POST", "/api/logist/routing/start-point", {
        cookie,
        body: { address: "Ярославль Сосновая 28" },
      })
    )
    expect(response.status).toBe(200)
    expect((await jsonOf(response)).point).toEqual({ lat: 57.61, lng: 39.81 })
  })
})
