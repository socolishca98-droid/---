import { beforeEach, describe, expect, it } from "vitest"
import { memoryDb } from "../__mocks__/prisma-memory"
import { jsonOf, makeRequest, routeContext, seedWorld, sessionCookie, type World } from "./helpers"
import { GET, POST } from "@/app/api/orders/[id]/document-dispatch/route"
import { POST as cancel } from "@/app/api/orders/[id]/document-dispatch/[entryId]/cancel/route"
import { GET as list } from "@/app/api/document-dispatch/route"

let world: World
let staff: string
let other: string
let driver: string
beforeEach(async () => {
  world = seedWorld()
  staff = await sessionCookie({ userId: world.logistA, role: "logist", kind: "staff" })
  other = await sessionCookie({ userId: world.adminB, role: "admin", kind: "staff" })
  driver = await sessionCookie({ userId: world.driverUserA, role: "driver", kind: "driver", driverId: world.driverA })
})

function post(cookie: string, id: string, body: unknown) {
  return POST(makeRequest("POST", `/api/orders/${id}/document-dispatch`, { cookie, body }), routeContext({ id }))
}
function get(cookie: string, id: string) {
  return GET(makeRequest("GET", `/api/orders/${id}/document-dispatch`, { cookie }), routeContext({ id }))
}

describe("история отправки", () => {
  it("ручная отметка сохраняет автора и источник, не выдаёт её за SMTP", async () => {
    const response = await post(staff, world.orderA, {
      document: "act",
      channel: "messenger",
      recipient: "Иван",
      source: "smtp_template",
    })
    expect(response.status).toBe(200)
    const data = await jsonOf(response)
    expect(data.entry).toMatchObject({
      document: "act",
      channel: "messenger",
      recipient: "Иван",
      source: "manual",
      orderId: world.orderA,
    })
    const history = await jsonOf(await get(staff, world.orderA))
    expect(history.entries).toHaveLength(1)
    expect(history.entries[0].id).toBe(data.entry.id)
  })
  it("проверяет документ, канал и получателя", async () => {
    for (const body of [
      { document: "contract", channel: "email", recipient: "Клиент" },
      { document: "invoice", channel: "carrier-pigeon", recipient: "Клиент" },
      { document: "invoice", channel: "paper", recipient: "  " },
      { document: "invoice", channel: "paper", recipient: "a".repeat(201) },
    ])
      expect((await post(staff, world.orderA, body)).status).toBe(400)
    expect(memoryDb.rows("orderNegotiation")).toHaveLength(0)
  })
  it("запрещает чужие заказы и водительский доступ", async () => {
    const valid = { document: "invoice", channel: "paper", recipient: "Клиент" }
    expect((await post(other, world.orderA, valid)).status).toBe(404)
    expect((await get(other, world.orderA)).status).toBe(404)
    expect((await post(driver, world.orderA, valid)).status).toBe(401)
    expect((await get(driver, world.orderA)).status).toBe(401)
    expect((await list(makeRequest("GET", "/api/document-dispatch", { cookie: driver }))).status).toBe(401)
  })
  it("ошибочная ручная отметка отменяется с сохранением истории и не видна чужой организации", async () => {
    const created = await jsonOf(
      await post(staff, world.orderA, { document: "act", channel: "paper", recipient: "Иван" })
    )
    const entryId = created.entry.id
    const cancelRequest = (cookie: string, id: string, entry: string) =>
      cancel(
        makeRequest("POST", `/api/orders/${id}/document-dispatch/${entry}/cancel`, { cookie, body: {} }),
        routeContext({ id, entryId: entry })
      )
    expect((await cancelRequest(other, world.orderA, entryId)).status).toBe(404)
    expect((await cancelRequest(driver, world.orderA, entryId)).status).toBe(401)
    expect((await cancelRequest(staff, world.orderA, entryId)).status).toBe(200)
    const history = await jsonOf(await get(staff, world.orderA))
    expect(history.entries).toHaveLength(1)
    expect(history.entries[0].cancelled).toBeTruthy()
    expect(memoryDb.rows("orderNegotiation")).toHaveLength(2)
    memoryDb.find("route", (r: any) => r.id === world.routeA)!.status = "completed"
    const listResponse = await jsonOf(await list(makeRequest("GET", "/api/document-dispatch", { cookie: staff })))
    expect(listResponse.entries[0].cancelled).toBeTruthy()
  })
  it("нельзя отменить автоматическую SMTP-запись", async () => {
    memoryDb.insert("orderNegotiation", {
      id: "automatic",
      organizationId: world.orgA,
      orderId: world.orderA,
      kind: "document_dispatch",
      text: JSON.stringify({
        version: 1,
        document: "invoice",
        source: "smtp_template",
        channel: "email",
        recipient: "a@example.ru",
      }),
      createdAt: new Date(),
    })
    const res = await cancel(
      makeRequest("POST", "/api/x", { cookie: staff, body: {} }),
      routeContext({ id: world.orderA, entryId: "automatic" })
    )
    expect(res.status).toBe(400)
  })
  it("список имеет страницы и не считает отсутствие записи неотправленным документом", async () => {
    for (let i = 0; i < 23; i++)
      memoryDb.insert("route", {
        id: `extra-${i}`,
        organizationId: world.orgA,
        status: "completed",
        createdAt: new Date(2026, 0, i + 1),
      })
    const first = await jsonOf(await list(makeRequest("GET", "/api/document-dispatch?offset=0", { cookie: staff })))
    const second = await jsonOf(await list(makeRequest("GET", "/api/document-dispatch?offset=20", { cookie: staff })))
    expect(first.routes).toHaveLength(20)
    expect(first.hasMore).toBe(true)
    expect(second.routes).toHaveLength(3)
    expect(second.hasMore).toBe(false)
    expect(new Set([...first.routes, ...second.routes].map((r: any) => r.id)).size).toBe(23)
    expect(first.entries).toEqual([])
    expect((await list(makeRequest("GET", "/api/document-dispatch?offset=-1", { cookie: staff }))).status).toBe(400)
  })
  it("список завершённых рейсов и записей изолирован по организации", async () => {
    memoryDb.find("route", (r: any) => r.id === world.routeA)!.status = "completed"
    memoryDb.find("route", (r: any) => r.id === world.routeB)!.status = "completed"
    await post(staff, world.orderA, { document: "invoice", channel: "paper", recipient: "Клиент А" })
    await post(other, world.orderB, { document: "act", channel: "email", recipient: "Клиент Б" })
    const response = await list(makeRequest("GET", "/api/document-dispatch", { cookie: staff }))
    expect(response.status).toBe(200)
    const data = await jsonOf(response)
    expect(data.routes.map((r: any) => r.id)).toContain(world.routeA)
    expect(JSON.stringify(data)).not.toContain(world.routeB)
    expect(JSON.stringify(data)).not.toContain("Клиент Б")
    expect(data.entries.some((entry: any) => entry.orderId === world.orderA)).toBe(true)
  })
})
