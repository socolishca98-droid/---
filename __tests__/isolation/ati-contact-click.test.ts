import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { memoryDb } from "../__mocks__/prisma-memory"
import { cid, jsonOf, makeRequest, seedWorld, sessionCookie, type World } from "./helpers"
import { POST as showContact } from "@/app/api/ati/loads/contacts/route"
import { resolveRoutePhones } from "@/lib/routing/contactable"

vi.mock("@/lib/ati/connection", () => ({ getActiveAtiToken: vi.fn(async () => ({ ok: true, token: "test-token" })) }))

let world: World
let cookie: string
let fetchMock: ReturnType<typeof vi.fn>
let cacheId: string
beforeEach(async () => {
  world = seedWorld()
  cookie = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
  cacheId = cid("oneClickContact")
  memoryDb.insert("atiCache", {
    id: cacheId,
    atiLoadId: "one-click",
    organizationId: world.orgA,
    firmId: "firm-test",
    firmName: "ООО Контакт",
    contactPhone: null,
    contactName: null,
    rawJson: JSON.stringify({ contactId: 7 }),
    routeFrom: "Ярославль",
    routeTo: "Москва",
    status: "new",
    scannedAt: new Date(),
    expiresAt: new Date(Date.now() + 86400000),
  })
  fetchMock = vi.fn(
    async () =>
      new Response(
        JSON.stringify({ ati_id: "firm-test", contact_id: 7, name: "Логист", phone: "+7 (916) 123-45-67" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
  )
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const request = (cookie: string, id: string) =>
  makeRequest("POST", "/api/ati/loads/contacts", { cookie, body: { cacheId: id } })

it("не запрашивает ATI при фильтрации; одно нажатие открывает один контакт, повтор показывает кэш", async () => {
  const resolved = await resolveRoutePhones(
    world.orgA,
    [{ atiLoadId: "one-click", firmId: "firm-test", firmName: "ООО Контакт", contactPhone: null }],
    [],
    []
  )
  expect(resolved.size).toBe(0)
  expect(fetchMock).not.toHaveBeenCalled()
  const response = await showContact(request(cookie, cacheId))
  const data = await jsonOf(response)
  expect(response.status).toBe(200)
  expect(data.phone).toBe("+7 (916) 123-45-67")
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(String(fetchMock.mock.calls[0][0])).toContain("/firms/firm-test/contacts/7/summary")
  expect(memoryDb.find("atiCache", cacheId)?.contactPhone).toBe("+7 (916) 123-45-67")
  const repeat = await showContact(request(cookie, cacheId))
  expect((await jsonOf(repeat)).cached).toBe(true)
  expect(fetchMock).toHaveBeenCalledTimes(1)
  const foreignCookie = await sessionCookie({ userId: world.adminB, role: "admin", kind: "staff" })
  const forbidden = await showContact(request(foreignCookie, cacheId))
  expect(forbidden.status).toBe(404)
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it("при ограничении ATI не повторяет запрос за спиной логиста", async () => {
  fetchMock.mockImplementation(async () => new Response("", { status: 429 }))
  const response = await showContact(request(cookie, cacheId))
  expect(response.status).toBe(429)
  expect((await jsonOf(response)).code).toBe("ati_rate_limit")
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(memoryDb.find("atiCache", cacheId)?.contactPhone).toBeNull()
})

it("без идентификатора контакта не запрашивает все контакты фирмы", async () => {
  memoryDb.find("atiCache", cacheId)!.rawJson = "{}"
  const response = await showContact(request(cookie, cacheId))
  expect(response.status).toBe(422)
  expect((await jsonOf(response)).code).toBe("contact_id_missing")
  expect(fetchMock).not.toHaveBeenCalled()
})

it("без корректного телефона не считает плечо доступным для звонка", async () => {
  fetchMock.mockImplementation(
    async () => new Response(JSON.stringify({ contact_id: 7, email: "x@example.com" }), { status: 200 })
  )
  const response = await showContact(request(cookie, cacheId))
  expect(response.status).toBe(422)
  expect((await jsonOf(response)).code).toBe("phone_unavailable")
  expect(memoryDb.find("atiCache", cacheId)?.contactPhone).toBeNull()
})

it("логист может вручную внести номер для конкретного груза без запроса в ATI", async () => {
  const response = await showContact(
    makeRequest("POST", "/api/ati/loads/contacts", {
      cookie,
      body: { cacheId, manualPhone: "+7 (916) 111-22-33" },
    })
  )
  expect(response.status).toBe(200)
  expect((await jsonOf(response)).phone).toBe("+79161112233")
  expect(fetchMock).not.toHaveBeenCalled()
  expect(memoryDb.find("atiCache", cacheId)?.contactPhone).toBe("+79161112233")
  const foreign = await sessionCookie({ userId: world.adminB, role: "admin", kind: "staff" })
  const denied = await showContact(
    makeRequest("POST", "/api/ati/loads/contacts", {
      cookie: foreign,
      body: { cacheId, manualPhone: "+7 (916) 222-33-44" },
    })
  )
  expect(denied.status).toBe(404)
  expect(memoryDb.find("atiCache", cacheId)?.contactPhone).toBe("+79161112233")
})

it("не сохраняет номер, если ATI вернула другой контакт", async () => {
  fetchMock.mockImplementation(
    async () => new Response(JSON.stringify({ contact_id: 8, phone: "+79161112233" }), { status: 200 })
  )
  const response = await showContact(request(cookie, cacheId))
  expect(response.status).toBe(502)
  expect(memoryDb.find("atiCache", cacheId)?.contactPhone).toBeNull()
})
