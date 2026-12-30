import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { memoryDb, prisma } from "../__mocks__/prisma-memory"
import { cid, jsonOf, makeRequest, routeContext, seedWorld, sessionCookie, type World } from "./helpers"
import { GET as mobileRouteGet } from "@/app/api/m/route/route"
import { POST as fromCachePost } from "@/app/api/orders/from-cache/route"
import { PATCH as orderPatch } from "@/app/api/orders/[id]/route"
import { POST as routesPost } from "@/app/api/routes/route"
import { POST as estimatePost } from "@/app/api/routes/estimate/route"
import { expectedQuote } from "@/lib/routing/expected-quote"
import { getRouteTripEta } from "@/lib/eta/trip-repository"
import { variantsFromServer } from "@/lib/routing/view"
import { assistantExpectedPoints, assistantOperations } from "@/lib/routing/assistant-send"
import { POST as planPost } from "@/app/api/logist/routing/plan/route"

process.env.OSRM_PUBLIC = "off"
delete process.env.OSRM_URL
delete process.env.OSRM_FALLBACK_URLS

let world: World
let cookie: string
beforeEach(async () => {
  world = seedWorld()
  memoryDb.find("route", world.routeA)!.status = "completed"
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

  it("срок учитывает подготовку и не пропускает опоздавший маршрут", async () => {
    const selected = order("deadlinePlan")
    const base = { selectedIds: [selected], vehicleId: world.vehicleA, start, horizonHours: 72 }
    const deadline = new Date(Date.now() + 72 * 3600000).toISOString()
    const valid = await call({ ...base, returnBy: deadline })
    const plan = valid.data.perVehicle[0].recommended
    expect(plan).toBeTruthy()
    expect(Date.parse(plan.schedule.endAt)).toBeLessThanOrEqual(Date.parse(deadline))
    const tooSoon = await call({ ...base, returnBy: new Date(Date.now() + 3 * 3600000).toISOString() })
    expect(tooSoon.data.perVehicle?.flatMap((entry: any) => entry.variants) ?? []).toHaveLength(0)
    const past = await call({ ...base, returnBy: new Date(Date.now() - 1000).toISOString() })
    expect(past.data.ok).toBe(false)
    expect(past.data.readiness.blockers.join(" ")).toMatch(/срока/)
    expect((await call({ ...base, returnBy: "2026-02-30T12:00:00Z" })).status).toBe(400)
    expect((await call({ ...base, returnBy: "2026-12-01T12:00" })).status).toBe(400)
  })

  it("использует отдельную точку возврата, а некорректную не подменяет стартом", async () => {
    const selected = order("separateFinish")
    const destination = { city: "Москва", point: { lat: 55.7558, lng: 37.6173 } }
    const result = await call({
      selectedIds: [selected],
      vehicleId: world.vehicleA,
      start,
      destination,
      horizonHours: 72,
    })
    expect(result.status).toBe(200)
    const plan = result.data.perVehicle[0].recommended
    expect(plan).toBeTruthy()
    expect(plan.stops.at(-1).place.point).toEqual(destination.point)
    expect(plan.returned.kind).toBe("loaded")
    const invalid = await call({
      selectedIds: [selected],
      vehicleId: world.vehicleA,
      start,
      destination: { city: "Москва", point: { lat: 900, lng: 37 } },
    })
    expect(invalid.status).toBe(400)
  })

  it("пересчитывает круг по согласованной ставке, не меняя исходный заказ", async () => {
    const id = order("draftPrice", world.orgA, { price: 130000, agreedPrice: 130000 })
    const input = {
      source: "orders",
      selectedIds: [id],
      keepIds: [id],
      agreedPrices: [{ id, amount: 76000 }],
      vehicleId: world.vehicleA,
      start,
      startRadiusKm: 100,
      detourKm: 150,
      allowOneWay: true,
    }
    const result = await call(input)
    expect(result.data.ok).toBe(true)
    const plans = result.data.perVehicle.flatMap((entry: any) => entry.variants)
    expect(plans.length).toBeGreaterThan(0)
    expect(plans.every((plan: any) => plan.economics.revenue === 76000)).toBe(true)
    expect(memoryDb.find("order", id)?.agreedPrice).toBe(130000)
    const ignored = await call({ ...input, keepIds: [] })
    const otherPlans = ignored.data.perVehicle.flatMap((entry: any) => entry.variants)
    expect(otherPlans.length).toBeGreaterThan(0)
    expect(otherPlans.every((plan: any) => plan.economics.revenue === 130000)).toBe(true)
  })

  it("автоподбор использует телефон своего клиента и не предлагает грузы без телефона", async () => {
    const clientId = cid("phoneClient")
    memoryDb.insert("client", {
      id: clientId,
      organizationId: world.orgA,
      name: "ООО Контакт",
      nameKey: "контакт",
      phone: "+7 (916) 123-45-67",
      phones: null,
    })
    const withPhone = order("withPhone", world.orgA, { clientId, clientName: "ООО Контакт", clientContact: "" })
    const withoutPhone = order("withoutPhone", world.orgA, {
      clientName: "ООО Неизвестный",
      clientContact: "Почта test@example.com",
    })
    const result = await call({
      source: "orders",
      contactableOnly: true,
      selectedIds: [withPhone, withoutPhone],
      vehicleId: world.vehicleA,
      start,
      allowOneWay: true,
    })
    expect(result.data.ok).toBe(true)
    const plans = result.data.perVehicle.flatMap((entry: any) => entry.variants)
    expect(plans.length).toBeGreaterThan(0)
    expect(plans.every((plan: any) => plan.orderIds.includes(withPhone) && !plan.orderIds.includes(withoutPhone))).toBe(
      true
    )
    expect(result.data.contactPhones).toEqual([{ id: withPhone, phone: "+79161234567" }])
  })

  it("не использует чужие телефоны и не выдумывает контакт по совпадению правовых форм", async () => {
    memoryDb.insert("client", {
      id: cid("foreignPhone"),
      organizationId: world.orgB,
      name: "ООО Чужой",
      nameKey: "чужой",
      phone: "+79161234567",
      phones: null,
    })
    memoryDb.insert("client", {
      id: cid("otherLegal"),
      organizationId: world.orgA,
      name: "ИП Контакт",
      nameKey: "контакт",
      phone: "+79161234567",
      phones: null,
    })
    const first = order("noPhoneForeign", world.orgA, { clientName: "ООО Чужой", clientContact: "" })
    const second = order("noPhoneLegal", world.orgA, { clientName: "ООО Контакт", clientContact: "" })
    const result = await call({
      source: "orders",
      contactableOnly: true,
      selectedIds: [first, second],
      vehicleId: world.vehicleA,
      start,
      allowOneWay: true,
    })
    expect(result.data.ok).toBe(false)
    expect(result.data.message).toContain("телефоном")
    expect(result.data.contactPhones).toEqual([])
  })

  it("не подставляет телефон другой компании только по совпадению названия", async () => {
    memoryDb.insert("client", {
      id: cid("sameNameClient"),
      organizationId: world.orgA,
      name: "ООО Ромашка",
      nameKey: "ромашка",
      phone: "+79161234567",
      phones: null,
    })
    const id = order("sameNameNoLink", world.orgA, { clientName: "ООО Ромашка", clientContact: "" })
    const result = await call({
      source: "orders",
      contactableOnly: true,
      selectedIds: [id],
      vehicleId: world.vehicleA,
      start,
      allowOneWay: true,
    })
    expect(result.data.ok).toBe(false)
    expect(result.data.contactPhones).toEqual([])
  })

  it("скрывает исторический телефон ATI без доказательства открытия и предлагает открыть контакт", async () => {
    const makeCache = (slug: string, org: string, firmId: string, phone: string | null) => {
      const id = cid(slug)
      memoryDb.insert("atiCache", {
        id,
        atiLoadId: slug,
        organizationId: org,
        firmId,
        firmName: "Фрахтователь",
        contactPhone: phone,
        routeFrom: "Ярославль",
        routeTo: "Москва",
        status: "new",
        rawJson: null,
        scannedAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000),
        weight: 3000,
        volume: 10,
        price: 130000,
        priceStatus: "CONFIRMED",
        distance: 280,
      })
      return id
    }
    makeCache("selectedphone", world.orgA, "firm-one", null)
    makeCache("earlierphone", world.orgA, "firm-one", "+7 (916) 123-45-67")
    makeCache("selectedforeign", world.orgA, "firm-two", null)
    makeCache("otherorg", world.orgB, "firm-two", "+7 (999) 123-45-67")
    const result = await call({
      source: "ati",
      contactableOnly: true,
      selectedIds: ["selectedphone", "selectedforeign"],
      vehicleId: world.vehicleA,
      start,
      allowOneWay: true,
    })
    expect(result.data.ok).toBe(false)
    expect(result.data.contactPhones).toEqual([])
    expect(result.data.message).toMatch(/контактов не подтверждена/)
    expect(result.data.message).toMatch(/откройте контакт/)
    expect(JSON.stringify(result.data)).not.toMatch(/916\D*123\D*45\D*67|999\D*123\D*45\D*67/)
    expect(result.data.perVehicle ?? []).toEqual([])
  })

  it("включает согласованный заказ до ограничения пула серверного расчёта", async () => {
    const first = order("priorityHighOne", world.orgA, { price: 200000, agreedPrice: 200000 })
    const second = order("priorityHighTwo", world.orgA, { price: 210000, agreedPrice: 210000 })
    const required = order("priorityRequired", world.orgA, { price: 20000, agreedPrice: 20000 })
    const result = await call({
      source: "orders",
      selectedIds: [first, second, required],
      keepIds: [required],
      poolLimit: 2,
      vehicleId: world.vehicleA,
      start,
      startRadiusKm: 100,
      detourKm: 150,
      allowOneWay: true,
    })
    expect(result.status).toBe(200)
    const plans = result.data.perVehicle.flatMap((entry: any) => entry.variants)
    expect(plans.length).toBeGreaterThan(0)
    expect(plans.every((plan: any) => plan.orderIds.includes(required))).toBe(true)
  })

  it("не использует чужой груз ATI и не позволяет взять его в работу", async () => {
    const foreign = cid("foreignAtiCache")
    memoryDb.insert("atiCache", {
      id: foreign,
      atiLoadId: "foreign-ati",
      organizationId: world.orgB,
      routeFrom: "Ярославль",
      routeTo: "Москва",
      status: "new",
      rawJson: JSON.stringify({ fromPoint: { lat: 57.6, lng: 39.8 }, toPoint: { lat: 55.7, lng: 37.6 } }),
      scannedAt: new Date(),
      expiresAt: new Date(Date.now() + 86400000),
      weight: 3000,
      volume: 10,
      price: 130000,
      priceStatus: "CONFIRMED",
      distance: 280,
    })
    const taken = await fromCachePost(
      makeRequest("POST", "/api/orders/from-cache", { cookie, body: { cacheId: foreign } })
    )
    expect(taken.status).toBe(404)
    expect(memoryDb.rows("order").some((row) => row.atiCacheId === foreign)).toBe(false)
    const result = await call({
      source: "ati",
      selectedIds: ["foreign-ati"],
      vehicleId: world.vehicleA,
      start,
      allowOneWay: true,
    })
    expect(JSON.stringify(result.data)).not.toContain("foreign-ati")
    expect(JSON.stringify(result.data)).not.toContain("39.8")
  })

  it("собирает два груза и обратку, сохраняет операции для этапов водителя", async () => {
    memoryDb.insert("atiCity", {
      cityId: 78,
      name: "Нижний Новгород",
      region: "Нижегородская область",
      lat: 56.3269,
      lon: 44.0059,
      nameKey: "нижний новгород",
    })
    memoryDb.insert("atiCity", {
      cityId: 79,
      name: "Казань",
      region: "Республика Татарстан",
      lat: 55.7963,
      lon: 49.1088,
      nameKey: "казань",
    })
    Object.assign(memoryDb.find("vehicle", world.vehicleA)!, { capacity: 10000, volume: 40 })
    // Legacy Order.clientContact has no provenance. Link these three own orders
    // to an independently maintained client instead of trusting that field.
    const chainClient = cid("chainClient")
    memoryDb.insert("client", {
      id: chainClient,
      organizationId: world.orgA,
      name: "Клиент цепочки",
      nameKey: "клиент цепочки",
      phone: "+79161234567",
      phones: null,
    })
    const a = order("chainNn", world.orgA, {
      routeTo: "Нижний Новгород",
      weight: 4000,
      volume: 15,
      distance: 500,
      price: 70000,
      agreedPrice: 70000,
      clientId: chainClient,
      clientContact: "+79161234567",
    })
    const b = order("chainKazan", world.orgA, {
      routeTo: "Казань",
      weight: 5000,
      volume: 20,
      distance: 1100,
      price: 110000,
      agreedPrice: 110000,
      clientId: chainClient,
      clientContact: "+79161234567",
    })
    const c = order("chainReturn", world.orgA, {
      routeFrom: "Казань",
      routeTo: "Ярославль",
      weight: 8000,
      volume: 30,
      distance: 1100,
      price: 120000,
      agreedPrice: 120000,
      clientId: chainClient,
      clientContact: "+79161234567",
    })
    const noPhone = order("chainNoPhone", world.orgA, {
      routeTo: "Казань",
      price: 900000,
      agreedPrice: 900000,
      clientContact: "",
    })
    const result = await call({
      selectedIds: [a, b, c, noPhone],
      source: "orders",
      contactableOnly: true,
      poolLimit: 4,
      horizonHours: 180,
      vehicleId: world.vehicleA,
      start,
      startRadiusKm: 100,
      detourKm: 150,
    })
    expect(result.status).toBe(200)
    expect(result.data.ok).toBe(true)
    expect(result.data.contactPhones).toHaveLength(3)
    const plans = result.data.perVehicle.flatMap((entry: any) => entry.variants)
    expect(plans.every((p: any) => !p.orderIds.includes(noPhone))).toBe(true)
    const plan = plans.find(
      (p: any) =>
        p.capacity.some((section: any) => section.items.includes(a) && section.items.includes(b)) &&
        p.orderIds.includes(c)
    )
    expect(plan, JSON.stringify(plans.map((p: any) => p.orderIds))).toBeTruthy()
    const expected = plan.stops.filter((stop: any) => stop.orderId).map((stop: any) => `${stop.kind}:${stop.orderId}`)
    // Обе погрузки в одном городе: их порядок равнозначен.
    expect(new Set(expected.slice(0, 2))).toEqual(new Set([`load:${a}`, `load:${b}`]))
    expect(expected.slice(2)).toEqual([`unload:${a}`, `unload:${b}`, `load:${c}`, `unload:${c}`])
    const loads = [a, b, c].map((id) => {
      const row = memoryDb.find("order", id)!
      return {
        id,
        loadId: id,
        isOwnOrder: true,
        fromCity: row.routeFrom,
        toCity: row.routeTo,
        weightKg: row.weight,
        volumeM3: row.volume,
        priceRub: row.price,
        priceWithNds: null,
        distanceKm: row.distance,
        cargoType: null,
        firmName: null,
        firmUrl: null,
        contactPhone: null,
        loadingDate: null,
        status: "new",
      }
    })
    const variants = variantsFromServer(
      { perVehicle: [{ ...result.data.perVehicle[0], recommended: plan, variants: [plan] }] },
      {
        loads,
        vehicles: [{ id: world.vehicleA, plate: "ТЕСТ", capacity: 10000, volume: 40 }],
        startCity: start.city,
        startPoint: start.point,
        maxHours: 180,
      }
    )
    const route = variants[0].route
    expect(route.operations?.map((op) => `${op.kind}:${op.loadId}`)).toEqual(expected)
    const operations = assistantOperations(
      route,
      route.legs.map((leg) => leg.load.id)
    )
    expect(operations?.map((op) => `${op.kind}:${op.orderId}`)).toEqual(expected)
    const expectedPoints = assistantExpectedPoints(
      route,
      route.legs.map((leg) => leg.load.id)
    )
    expect(expectedPoints).toHaveLength(6)
    const response = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie,
        body: {
          orderIds: route.legs.map((leg) => leg.load.id),
          vehicleId: world.vehicleA,
          manualRoute: {
            operations,
            expectedPoints,
            returnToBase: true,
            maxHours: 180,
            start: { label: start.city, point: start.point },
          },
        },
      })
    )
    const savedResponse = await jsonOf(response)
    expect(response.status, JSON.stringify(savedResponse)).toBe(200)
    const snapshot = JSON.parse(
      memoryDb.rows("manualRoutePlan").find((row) => row.routeId === savedResponse.route.id)!.payload
    )
    expect(snapshot.operations).toEqual(operations)
    const trip = await getRouteTripEta({
      routeId: savedResponse.route.id,
      organizationId: world.orgA,
      ensureStages: true,
    })
    expect(
      trip!.stages
        .filter((s) => s.kind === "loading" || s.kind === "unloading")
        .map((s) => `${s.kind === "loading" ? "load" : "unload"}:${s.orderId}`)
    ).toEqual(expected)
  })

  it("сохраняет разные точки складов ATI одного города до этапов водителя", async () => {
    const cacheA = cid("warehouseCacheA"),
      cacheB = cid("warehouseCacheB")
    const loads = [
      {
        id: cacheA,
        atiLoadId: "ati-warehouse-a",
        fromPoint: { lat: 57.62, lng: 39.85 },
        toPoint: { lat: 55.75, lng: 37.55 },
      },
      {
        id: cacheB,
        atiLoadId: "ati-warehouse-b",
        fromPoint: { lat: 57.65, lng: 39.92 },
        toPoint: { lat: 55.78, lng: 37.68 },
      },
    ]
    for (const load of loads)
      memoryDb.insert("atiCache", {
        id: load.id,
        atiLoadId: load.atiLoadId,
        organizationId: world.orgA,
        routeFrom: "Ярославль",
        routeTo: "Москва",
        rawJson: JSON.stringify({ fromPoint: load.fromPoint, toPoint: load.toPoint }),
        status: "new",
        scannedAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000),
        loadingDate: null,
        unloadingDate: null,
        weight: 3000,
        volume: 10,
        price: 130000,
        priceRaw: "130000",
        priceStatus: "CONFIRMED",
        distance: 280,
      })
    const result = await call({
      selectedIds: loads.map((l) => l.atiLoadId),
      source: "ati",
      poolLimit: 2,
      horizonHours: 120,
      vehicleId: world.vehicleA,
      start,
      startRadiusKm: 100,
      detourKm: 150,
    })
    expect(result.data.ok).toBe(true)
    const plans = result.data.perVehicle.flatMap((entry: any) => entry.variants)
    const plan = plans.find(
      (p: any) => p.orderIds.length === 2 && p.capacity.some((section: any) => section.items.length === 2)
    )
    expect(plan).toBeTruthy()
    for (const load of loads) {
      expect(plan.stops.find((s: any) => s.kind === "load" && s.orderId === load.atiLoadId).place.point).toEqual(
        load.fromPoint
      )
      expect(plan.stops.find((s: any) => s.kind === "unload" && s.orderId === load.atiLoadId).place.point).toEqual(
        load.toPoint
      )
    }
    expect(plan.warnings.join(" ")).toContain("Координаты из объявления ATI")
    const displayLoads = loads.map((load) => ({
      ...load,
      loadId: load.atiLoadId,
      fromCity: "Ярославль",
      toCity: "Москва",
      weightKg: 3000,
      volumeM3: 10,
      cargoType: null,
      priceRub: 130000,
      priceWithNds: null,
      distanceKm: 280,
      firmName: null,
      firmUrl: null,
      contactPhone: null,
      loadingDate: null,
      status: "new",
    }))
    const route = variantsFromServer(
      { perVehicle: [{ ...result.data.perVehicle[0], recommended: plan, variants: [plan] }] },
      {
        loads: displayLoads,
        vehicles: [{ id: world.vehicleA, plate: "ТЕСТ" }],
        startCity: start.city,
        startPoint: start.point,
        maxHours: 120,
      }
    )[0].route
    const orderIds: string[] = []
    for (const leg of route.legs) {
      const res = await fromCachePost(
        makeRequest("POST", "/api/orders/from-cache", { cookie, body: { cacheId: leg.load.id } })
      )
      const taken = await jsonOf(res)
      expect(res.status, JSON.stringify(taken)).toBe(200)
      const id = taken.order.id
      const agreed = await orderPatch(
        makeRequest("PATCH", `/api/orders/${id}`, {
          cookie,
          body: { negotiationStatus: "agreed", agreedPrice: 130000 },
        }),
        routeContext({ id })
      )
      expect(agreed.status).toBe(200)
      orderIds.push(id)
    }
    const operations = assistantOperations(route, orderIds)
    const expectedPoints = assistantExpectedPoints(route, orderIds)
    const response = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie,
        body: {
          orderIds,
          vehicleId: world.vehicleA,
          driverId: world.driverA,
          manualRoute: {
            operations,
            expectedPoints,
            returnToBase: false,
            maxHours: 120,
            start: { label: start.city, point: start.point },
          },
        },
      })
    )
    const created = await jsonOf(response)
    expect(response.status, JSON.stringify(created)).toBe(200)
    const snapshot = JSON.parse(
      memoryDb.rows("manualRoutePlan").find((row) => row.routeId === created.route.id)!.payload
    )
    for (const [index, id] of orderIds.entries()) {
      const load = loads.find((item) => item.id === route.legs[index].load.id)!
      const saved = snapshot.orders.find((item: any) => item.id === id)
      expect(saved.fromPoint).toEqual(load.fromPoint)
      expect(saved.toPoint).toEqual(load.toPoint)
    }
    const trip = await getRouteTripEta({ routeId: created.route.id, organizationId: world.orgA, ensureStages: true })
    for (const [index, id] of orderIds.entries()) {
      const load = loads.find((item) => item.id === route.legs[index].load.id)!
      expect(trip!.stages.find((stage) => stage.kind === "loading" && stage.orderId === id)?.point).toMatchObject(
        load.fromPoint
      )
      expect(trip!.stages.find((stage) => stage.kind === "unloading" && stage.orderId === id)?.point).toMatchObject(
        load.toPoint
      )
    }
    const cookieDriver = await sessionCookie({
      userId: world.driverUserA,
      role: "driver",
      kind: "driver",
      driverId: world.driverA,
    })
    const mobile = await mobileRouteGet(makeRequest("GET", "/api/m/route", { cookie: cookieDriver }))
    const data = await jsonOf(mobile)
    expect(mobile.status).toBe(200)
    for (const load of loads) {
      expect(
        data.trip.stages.some(
          (stage: { kind: string; point: unknown }) =>
            stage.kind === "loading" && JSON.stringify(stage.point) === JSON.stringify(load.fromPoint)
        )
      ).toBe(true)
      expect(
        data.trip.stages.some(
          (stage: { kind: string; point: unknown }) =>
            stage.kind === "unloading" && JSON.stringify(stage.point) === JSON.stringify(load.toPoint)
        )
      ).toBe(true)
    }
    // После изменения характеристик повторная проверка не разрешает вторую
    // погрузку с неизвестным объёмом, даже если рейс уже сохранён.
    memoryDb.find("order", orderIds[0])!.volume = null
    const changedTrip = await getRouteTripEta({
      routeId: created.route.id,
      organizationId: world.orgA,
      ensureStages: true,
    })
    const secondLoading = changedTrip!.stages.filter((stage) => stage.kind === "loading")[1]
    expect(secondLoading.loadingBlockReason).toContain("нельзя проверить")
  })

  it("не сохраняет непроверенную или превышающую вес и объём совместную загрузку", async () => {
    const vehicle = memoryDb.find("vehicle", world.vehicleA)!
    Object.assign(vehicle, { capacity: 10000, volume: 40 })
    const a = order("blockedA", world.orgA, { weight: 4000, volume: 15 })
    const b = order("blockedB", world.orgA, { weight: 5000, volume: 20 })
    const operations = [
      { kind: "load", orderId: a },
      { kind: "load", orderId: b },
      { kind: "unload", orderId: a },
      { kind: "unload", orderId: b },
    ]
    const row = memoryDb.find("order", b)!
    for (const [weight, volume] of [
      [7000, 20],
      [5000, 30],
      [5000, null],
    ]) {
      row.weight = weight
      row.volume = volume
      const response = await routesPost(
        makeRequest("POST", "/api/routes", {
          cookie,
          body: {
            orderIds: [a, b],
            vehicleId: world.vehicleA,
            manualRoute: { operations, returnToBase: false, start: { label: start.city, point: start.point } },
          },
        })
      )
      expect(response.status).toBe(422)
      expect(row.routeId).toBeNull()
    }
  })

  it("не строит на занятой машине и не назначает водителя занятого другим рейсом", async () => {
    const id = order("reserved")
    const operations = [
      { kind: "load", orderId: id },
      { kind: "unload", orderId: id },
    ]
    const body = {
      orderIds: [id],
      vehicleId: world.vehicleA,
      manualRoute: { operations, returnToBase: false, start: { label: start.city, point: start.point } },
    }
    memoryDb.find("vehicle", world.vehicleA)!.status = "in_use"
    const busy = await routesPost(makeRequest("POST", "/api/routes", { cookie, body }))
    expect(busy.status).toBe(409)
    expect((await jsonOf(busy)).code).toBe("vehicle_busy_or_changed")
    expect(memoryDb.find("order", id)?.routeId).toBeNull()
    const planned = await call({ selectedIds: [id], vehicleId: world.vehicleA, start })
    expect(planned.data.ok).toBe(false)
    memoryDb.find("vehicle", world.vehicleA)!.status = "available"
    memoryDb.find("route", world.routeA)!.status = "active"
    const usedDriver = await routesPost(
      makeRequest("POST", "/api/routes", { cookie, body: { ...body, driverId: world.driverA } })
    )
    expect(usedDriver.status).toBe(409)
    expect((await jsonOf(usedDriver)).code).toBe("driver_busy")
    expect(memoryDb.find("order", id)?.routeId).toBeNull()
    const staleStatus = await routesPost(makeRequest("POST", "/api/routes", { cookie, body }))
    expect(staleStatus.status).toBe(409)
    expect((await jsonOf(staleStatus)).code).toBe("vehicle_busy_or_changed")
  })

  it("при изменении параметров груза после расчёта отклоняет устаревший план", async () => {
    const id = order("modifiedCargo")
    const row = memoryDb.find("order", id)!
    const operations = [
      { kind: "load", orderId: id },
      { kind: "unload", orderId: id },
    ]
    const update = prisma.order.updateMany.bind(prisma.order)
    const spy = vi.spyOn(prisma.order, "updateMany").mockImplementationOnce(async (args) => {
      row.weight = 18000
      return update(args)
    })
    try {
      const response = await routesPost(
        makeRequest("POST", "/api/routes", {
          cookie,
          body: {
            orderIds: [id],
            vehicleId: world.vehicleA,
            manualRoute: { operations, returnToBase: false, start: { label: start.city, point: start.point } },
          },
        })
      )
      expect(response.status).toBe(409)
      expect(memoryDb.find("order", id)?.routeId).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it("перед отправкой пересчитывает согласованную ставку и отклоняет изменившиеся суммы", async () => {
    const id = order("confirmedQuote", world.orgA, { price: 130000, agreedPrice: 120000 })
    const operations = [
      { kind: "load", orderId: id },
      { kind: "unload", orderId: id },
    ]
    const request = {
      orderIds: [id],
      vehicleId: world.vehicleA,
      driverId: world.driverA,
      operations,
      returnToBase: false,
      maxHours: 120,
      start: { label: start.city, point: start.point },
    }
    const preview = await estimatePost(makeRequest("POST", "/api/routes/estimate", { cookie, body: request }))
    const estimate = await jsonOf(preview)
    expect(preview.status, JSON.stringify(estimate)).toBe(200)
    expect(estimate.success).toBe(true)
    expect(estimate.plan.economics.revenue).toBe(120000)
    const quote = expectedQuote(estimate.plan.economics)
    memoryDb.find("order", id)!.agreedPrice = 110000
    const changed = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie,
        body: {
          orderIds: request.orderIds,
          vehicleId: request.vehicleId,
          driverId: request.driverId,
          manualRoute: { operations, returnToBase: false, maxHours: 120, start: request.start, expectedQuote: quote },
        },
      })
    )
    expect(changed.status).toBe(409)
    expect((await jsonOf(changed)).code).toBe("route_quote_changed")
    expect(memoryDb.find("order", id)?.routeId).toBeNull()
    expect(memoryDb.find("vehicle", world.vehicleA)?.status).toBe("available")
  })

  it("предупреждает, если исходное объявление заказа ATI исчезло", async () => {
    const id = order("missingCache", world.orgA, { atiCacheId: cid("missing") })
    const body = {
      orderIds: [id],
      vehicleId: world.vehicleA,
      returnToBase: false,
      start: { label: start.city, point: start.point },
    }
    const response = await estimatePost(makeRequest("POST", "/api/routes/estimate", { cookie, body }))
    const result = await jsonOf(response)
    expect(result.success).toBe(true)
    expect(result.plan.warnings.join(" ")).toContain("Не найдены исходные объявления ATI")
  })

  it("повторный расчёт сохраняет окно погрузки из объявления ATI", async () => {
    const cacheId = cid("timecache")
    const loadingDate = new Date(Date.now() + 36 * 60 * 60 * 1000)
    memoryDb.insert("atiCache", {
      id: cacheId,
      organizationId: world.orgA,
      atiLoadId: "time-test",
      routeFrom: "Ярославль",
      routeTo: "Москва",
      status: "new",
      rawJson: null,
      loadingDate,
      unloadingDate: null,
    })
    const id = order("timeOrder", world.orgA, { atiCacheId: cacheId })
    const body = {
      orderIds: [id],
      vehicleId: world.vehicleA,
      returnToBase: false,
      maxHours: 120,
      start: { label: start.city, point: start.point },
    }
    const response = await estimatePost(makeRequest("POST", "/api/routes/estimate", { cookie, body }))
    const result = await jsonOf(response)
    expect(result.success).toBe(true)
    expect(result.plan.schedule.waitingHours).toBeGreaterThan(20)
  })

  it("не теряет требование кузова ATI и требует подтвердить изменившиеся предупреждения", async () => {
    const cacheId = cid("bodycache")
    memoryDb.insert("atiCache", {
      id: cacheId,
      organizationId: world.orgA,
      atiLoadId: "body-test",
      routeFrom: "Ярославль",
      routeTo: "Москва",
      truckType: "тент",
      status: "new",
      rawJson: null,
    })
    const id = order("bodyOrder", world.orgA, { atiCacheId: cacheId, loadingType: "pallets" })
    memoryDb.find("vehicle", world.vehicleA)!.type = "тент"
    const operations = [
      { kind: "load", orderId: id },
      { kind: "unload", orderId: id },
    ]
    const request = {
      orderIds: [id],
      vehicleId: world.vehicleA,
      driverId: world.driverA,
      operations,
      returnToBase: false,
      start: { label: start.city, point: start.point },
    }
    const preview = await estimatePost(makeRequest("POST", "/api/routes/estimate", { cookie, body: request }))
    const estimate = await jsonOf(preview)
    expect(estimate.success).toBe(true)
    expect(estimate.plan.warnings.join(" ")).not.toContain("нужен кузов")
    expect(estimate.sourceCaches).toBeUndefined()
    memoryDb.find("atiCache", cacheId)!.truckType = "рефрижератор"
    const changedPreview = await estimatePost(makeRequest("POST", "/api/routes/estimate", { cookie, body: request }))
    expect((await jsonOf(changedPreview)).plan.warnings.join(" ")).toContain("рефрижератор")
    const response = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie,
        body: {
          orderIds: [id],
          vehicleId: world.vehicleA,
          driverId: world.driverA,
          manualRoute: {
            operations,
            returnToBase: false,
            start: request.start,
            expectedWarnings: estimate.plan.warnings,
          },
        },
      })
    )
    expect(response.status).toBe(409)
    expect((await jsonOf(response)).code).toBe("route_warnings_changed")
    expect(memoryDb.find("order", id)?.routeId).toBeNull()
  })

  it("отклоняет изменение данных ATI между повторным расчётом и фиксацией рейса", async () => {
    const cacheId = cid("cacheRace")
    memoryDb.insert("atiCache", {
      id: cacheId,
      organizationId: world.orgA,
      atiLoadId: "race-test",
      routeFrom: "Ярославль",
      routeTo: "Москва",
      truckType: "тент",
      status: "new",
      rawJson: null,
    })
    const id = order("raceOrder", world.orgA, { atiCacheId: cacheId })
    const operations = [
      { kind: "load", orderId: id },
      { kind: "unload", orderId: id },
    ]
    const update = prisma.atiCache.updateMany.bind(prisma.atiCache)
    const spy = vi.spyOn(prisma.atiCache, "updateMany").mockImplementationOnce(async (args) => {
      memoryDb.find("atiCache", cacheId)!.truckType = "рефрижератор"
      return update(args)
    })
    try {
      const response = await routesPost(
        makeRequest("POST", "/api/routes", {
          cookie,
          body: {
            orderIds: [id],
            vehicleId: world.vehicleA,
            manualRoute: { operations, returnToBase: false, start: { label: start.city, point: start.point } },
          },
        })
      )
      expect(response.status).toBe(409)
      expect((await jsonOf(response)).code).toBe("order_changed")
      expect(memoryDb.find("order", id)?.routeId).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it("не сохраняет рейс, если повторно рассчитанные точки отличаются от показанных", async () => {
    const id = order("pointChanged")
    const operations = [
      { kind: "load", orderId: id },
      { kind: "unload", orderId: id },
    ]
    const expectedPoints = [
      { ...operations[0], point: { lat: 57.626, lng: 39.894 } },
      { ...operations[1], point: { lat: 55.9, lng: 37.6173 } },
    ]
    const response = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie,
        body: {
          orderIds: [id],
          vehicleId: world.vehicleA,
          manualRoute: {
            operations,
            expectedPoints,
            returnToBase: false,
            start: { label: start.city, point: start.point },
          },
        },
      })
    )
    expect(response.status).toBe(409)
    expect((await jsonOf(response)).code).toBe("route_points_changed")
    expect(memoryDb.find("order", id)?.routeId).toBeNull()
    expect(memoryDb.find("vehicle", world.vehicleA)?.status).toBe("available")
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
