import { beforeEach, expect, it } from "vitest"
import { DELETE, GET, PUT } from "@/app/api/logist/routing/draft/route"
import { jsonOf, makeRequest, seedWorld, sessionCookie, type World } from "./helpers"
let world: World
let adminA: string, adminB: string, logistA: string
const draft = {
  version: 1,
  savedAt: "2026-11-30T10:00:00Z",
  startCity: "Ярославль",
  vehicleId: "vehicle",
  maxHours: 72,
  detourKm: 150,
  startRadiusKm: 300,
  keepIds: ["cargo"],
  excludeIds: [],
  prices: { cargo: 45000 },
  dispatchUncertain: false,
}
const req = (method: "GET" | "PUT" | "DELETE", cookie?: string, body?: unknown) =>
  makeRequest(method, "/api/logist/routing/draft", { cookie, body })
beforeEach(async () => {
  world = seedWorld()
  adminA = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
  adminB = await sessionCookie({ userId: world.adminB, role: "admin", kind: "staff" })
  logistA = await sessionCookie({ userId: world.logistA, role: "logist", kind: "staff" })
})
it("создаёт и восстанавливает только свой черновик, не смешивая ни фирмы, ни сотрудников", async () => {
  const created = await jsonOf(await PUT(req("PUT", adminA, { revision: null, draft })))
  expect(created.revision).toEqual(expect.any(String))
  expect(await jsonOf(await GET(req("GET", adminA)))).toMatchObject({ revision: created.revision, draft })
  expect(await jsonOf(await GET(req("GET", adminB)))).toMatchObject({ revision: null, draft: null })
  expect(await jsonOf(await GET(req("GET", logistA)))).toMatchObject({ revision: null, draft: null })
  expect((await GET(req("GET"))).status).toBe(401)
})
it("старое окно не перезаписывает и не удаляет более новую версию, даже после удаления и создания", async () => {
  const first = await jsonOf(await PUT(req("PUT", adminA, { revision: null, draft })))
  const secondDraft = { ...draft, prices: { cargo: 60000 } }
  const second = await jsonOf(await PUT(req("PUT", adminA, { revision: first.revision, draft: secondDraft })))
  expect(second.revision).not.toBe(first.revision)
  expect((await PUT(req("PUT", adminA, { revision: first.revision, draft }))).status).toBe(409)
  expect((await PUT(req("PUT", adminA, { revision: null, draft }))).status).toBe(409)
  expect((await DELETE(req("DELETE", adminA, { revision: first.revision }))).status).toBe(409)
  expect(await jsonOf(await GET(req("GET", adminA)))).toMatchObject({ revision: second.revision, draft: secondDraft })
  expect((await DELETE(req("DELETE", adminA, { revision: second.revision }))).status).toBe(200)
  const recreated = await jsonOf(await PUT(req("PUT", adminA, { revision: null, draft })))
  expect(recreated.revision).not.toBe(first.revision)
  expect((await PUT(req("PUT", adminA, { revision: first.revision, draft }))).status).toBe(409)
})
it("не принимает неожиданные поля с контактами и повреждённые ставки", async () => {
  expect((await PUT(req("PUT", adminA, { revision: null, draft: { ...draft, phone: "+79160000000" } }))).status).toBe(
    400
  )
  expect((await PUT(req("PUT", adminA, { revision: null, draft: { ...draft, prices: { cargo: -10 } } }))).status).toBe(
    400
  )
  expect(await jsonOf(await GET(req("GET", adminA)))).toMatchObject({ revision: null, draft: null })
})
