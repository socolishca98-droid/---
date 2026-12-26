import { beforeEach, describe, expect, it } from "vitest"
import { memoryDb } from "../__mocks__/prisma-memory"
import { cid, jsonOf, makeRequest, seedWorld, sessionCookie, type World } from "./helpers"
import { POST } from "@/app/api/routes/prepare/route"

let world: World
let cookie: string
beforeEach(async () => {
  world = seedWorld()
  cookie = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
})
function cache(organizationId: string) {
  const id = cid("prepareCache")
  memoryDb.insert("atiCache", {
    id,
    organizationId,
    atiLoadId: id,
    routeFrom: "Ярославль",
    routeTo: "Казань",
    distance: 700,
    weight: 4000,
    volume: 15,
    price: 50000,
    priceStatus: "ESTIMATED",
    status: "new",
    firmName: null,
    expiresAt: new Date(Date.now() + 86400000),
  })
  return id
}
const expectedCargo = {
  routeFrom: "Ярославль",
  routeTo: "Казань",
  weight: 4000,
  volume: 15,
  truckType: null,
  loadingDate: null,
}
async function post(items: unknown) {
  return POST(makeRequest("POST", "/api/routes/prepare", { cookie, body: { items } }))
}
describe("пакетная подготовка заказов для помощника", () => {
  it("создаёт заказ со ставкой логиста, сохраняет историю и повторяет запрос без дубля", async () => {
    const id = cache(world.orgA)
    const payload = [{ source: "cache", id, agreedPrice: 62000, expectedCargo }]
    const first = await post(payload)
    expect(first.status).toBe(200)
    const data = await jsonOf(first)
    const orderId = data.orders[0].id
    const saved = memoryDb.find("order", orderId)!
    expect(saved).toMatchObject({
      organizationId: world.orgA,
      atiCacheId: id,
      price: 50000,
      priceStatus: "ESTIMATED",
      agreedPrice: 62000,
      status: "agreed",
    })
    expect(memoryDb.rows("orderNegotiation").filter((row) => row.orderId === orderId)).toHaveLength(2)
    expect(memoryDb.rows("auditLog").filter((row) => row.targetId === orderId)).toHaveLength(1)
    const again = await post(payload)
    expect(again.status).toBe(200)
    expect((await jsonOf(again)).orders[0].id).toBe(orderId)
    expect(memoryDb.rows("orderNegotiation").filter((row) => row.orderId === orderId)).toHaveLength(2)
    const edited = await post([
      { source: "cache", id, agreedPrice: 72000, expectedCargo, expectedOrderId: orderId, previousAgreedPrice: 62000 },
    ])
    expect(edited.status).toBe(200)
    expect(memoryDb.find("order", orderId)!.agreedPrice).toBe(72000)
    const stale = await post([
      { source: "cache", id, agreedPrice: 90000, expectedCargo, expectedOrderId: orderId, previousAgreedPrice: 62000 },
    ])
    expect(stale.status).toBe(409)
    expect(memoryDb.find("order", orderId)!.agreedPrice).toBe(72000)
  })
  it("не принимает чужой груз, невалидную ставку и подмену версии", async () => {
    const foreign = cache(world.orgB)
    expect((await post([{ source: "cache", id: foreign, agreedPrice: 50000, expectedCargo }])).status).toBe(409)
    expect(memoryDb.rows("order").some((row) => row.atiCacheId === foreign)).toBe(false)
    const own = cache(world.orgA)
    for (const bad of [0, -1, 2.5, 2147483648, "50000"]) {
      expect((await post([{ source: "cache", id: own, agreedPrice: bad, expectedCargo }])).status).toBe(400)
    }
    expect(
      (await post([{ source: "cache", id: own, agreedPrice: 50000, expectedOrderId: "x", expectedCargo }])).status
    ).toBe(400)
  })
  it("не переносит в заказ изменившиеся массу, объём, адрес или тип кузова", async () => {
    for (const [field, value] of [
      ["weight", 5000],
      ["volume", 22],
      ["routeTo", "Пермь"],
      ["truckType", "рефрижератор"],
    ] as const) {
      const id = cache(world.orgA)
      memoryDb.find("atiCache", id)![field] = value
      const response = await post([{ source: "cache", id, agreedPrice: 60000, expectedCargo }])
      expect(response.status).toBe(409)
      expect((await jsonOf(response)).code).toBe("load_changed")
      expect(memoryDb.rows("order").some((row) => row.atiCacheId === id)).toBe(false)
    }
    const id = cache(world.orgA)
    expect((await post([{ source: "cache", id, agreedPrice: 60000 }])).status).toBe(400)
  })

  it("не принимает ставку из кеша вместо явной, а изменение груза имеет приоритет", async () => {
    const id = cache(world.orgA)
    const missing = await post([{ source: "cache", id, expectedCargo }])
    expect(missing.status).toBe(409)
    expect((await jsonOf(missing)).code).toBe("confirmation_required")
    expect(memoryDb.rows("order").some((row) => row.atiCacheId === id)).toBe(false)
    memoryDb.find("atiCache", id)!.weight = 5000
    const changed = await post([{ source: "cache", id, expectedCargo }])
    expect(changed.status).toBe(409)
    expect((await jsonOf(changed)).code).toBe("load_changed")
    expect(memoryDb.rows("order").some((row) => row.atiCacheId === id)).toBe(false)
  })
  it("не подготавливает истёкший cache даже с явной ставкой", async () => {
    const id = cache(world.orgA)
    memoryDb.find("atiCache", id)!.expiresAt = new Date(Date.now() - 1)
    const response = await post([{ source: "cache", id, expectedCargo, agreedPrice: 62000 }])
    expect(response.status).toBe(409)
    expect((await jsonOf(response)).code).toBe("load_refresh_required")
    expect(memoryDb.rows("order").some((row) => row.atiCacheId === id)).toBe(false)
  })

  it("проверяет версию существующего заказа и не меняет назначенные", async () => {
    const id = cid("prepareOwn")
    const updatedAt = new Date("2026-01-01T12:00:00.000Z")
    memoryDb.insert("order", {
      id,
      organizationId: world.orgA,
      status: "search",
      negotiationStatus: "new",
      agreedPrice: null,
      routeId: null,
      assignedDriverId: null,
      assignedVehicleId: null,
      archivedAt: null,
      updatedAt,
      clientContact: "",
    })
    const item = { source: "order", id, agreedPrice: 70000, expectedUpdatedAt: updatedAt.toISOString() }
    const first = await post([item])
    expect(first.status).toBe(200)
    const newVersion = (await jsonOf(first)).orders[0].updatedAt
    expect(memoryDb.find("order", id)!.agreedPrice).toBe(70000)
    expect((await post([{ ...item, agreedPrice: 80000 }])).status).toBe(409)
    memoryDb.find("order", id)!.assignedDriverId = world.driverA
    expect((await post([{ ...item, expectedUpdatedAt: newVersion }])).status).toBe(409)
    expect(memoryDb.find("order", id)!.agreedPrice).toBe(70000)
  })
})
