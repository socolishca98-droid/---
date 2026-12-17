import { beforeEach, expect, it } from "vitest"
import { memoryDb } from "../__mocks__/prisma-memory"
import { cid, jsonOf, makeRequest, seedWorld, sessionCookie, type World } from "./helpers"
import { POST } from "@/app/api/logist/routing/draft-loads/route"
let world: World
let cookie: string
let own: string
let foreign: string
beforeEach(async () => {
  world = seedWorld()
  cookie = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
  own = cid("draftOwn")
  foreign = cid("draftForeign")
  memoryDb.find("order", world.orderA)!.routeId = null
  memoryDb.find("order", world.orderA)!.archivedAt = null
  memoryDb.find("order", world.orderB)!.routeId = null
  memoryDb.find("order", world.orderB)!.archivedAt = null
  for (const [id, organizationId] of [
    [own, world.orgA],
    [foreign, world.orgB],
  ]) {
    memoryDb.insert("atiCache", {
      id,
      organizationId,
      atiLoadId: id,
      routeFrom: "Ярославль",
      routeTo: "Москва",
      status: "new",
      contactPhone: "+79161234567",
      scannedAt: new Date(),
      expiresAt: new Date(Date.now() + 86400000),
      rawJson: JSON.stringify({
        fromPoint: { lat: 57.6, lng: 39.8 },
        toPoint: { lat: "bad", lng: 30 },
        source: "exchange",
      }),
    })
  }
})
const req = (body: unknown, session?: string) =>
  makeRequest("POST", "/api/logist/routing/draft-loads", { cookie: session, body })
it("перечитывает только свои грузы и заказы, не выдаёт чужие и очищает некорректные координаты", async () => {
  const response = await POST(req({ ids: [own, foreign, world.orderA, world.orderB] }, cookie))
  expect(response.status).toBe(200)
  const loads = (await jsonOf(response)).loads
  expect(loads.map((row: { id: string }) => row.id)).toEqual(expect.arrayContaining([own, world.orderA]))
  expect(loads.map((row: { id: string }) => row.id)).not.toContain(foreign)
  expect(loads.map((row: { id: string }) => row.id)).not.toContain(world.orderB)
  expect(loads.find((row: { id: string }) => row.id === own)).toMatchObject({
    fromPoint: { lat: 57.6, lng: 39.8 },
    toPoint: null,
    source: "exchange",
  })
})
it("не возвращает занятый заказ и отклоняет некорректное тело", async () => {
  memoryDb.find("order", world.orderA)!.routeId = world.routeA
  expect((await jsonOf(await POST(req({ ids: [world.orderA] }, cookie)))).loads).toEqual([])
  expect((await POST(req({ ids: new Array(201).fill(own) }, cookie))).status).toBe(400)
  expect((await POST(req({ ids: [own] }))).status).toBe(401)
})
