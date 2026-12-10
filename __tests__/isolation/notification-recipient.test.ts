import { expect, it } from "vitest"
import { GET, POST } from "@/app/api/notifications/route"
import { memoryDb } from "../__mocks__/prisma-memory"
import { cid, makeRequest, seedWorld, sessionCookie } from "./helpers"

it("персональное уведомление нельзя читать или менять другому сотруднику той же роли", async () => {
  const world = seedWorld()
  const otherId = cid("secondadmin")
  memoryDb.insert("user", {
    id: otherId,
    organizationId: world.orgA,
    name: "Другой админ",
    email: "second-admin@example.test",
    passwordHash: "x",
    passwordSalt: "x",
    role: "admin",
    status: "active",
  })
  const broadcast = cid("broadcast")
  memoryDb.insert("notification", {
    id: broadcast,
    organizationId: world.orgA,
    userId: "all_logists",
    userRole: "logist",
    type: "test",
    title: "Общее",
    message: "Для штаба",
  })
  const alreadyRead = cid("otherread")
  memoryDb.insert("notification", {
    id: alreadyRead,
    organizationId: world.orgA,
    userId: world.adminA,
    userRole: "admin",
    type: "test",
    title: "Прочитанное",
    message: "Личное",
    isRead: true,
  })
  const cookie = await sessionCookie({ userId: otherId, role: "admin", kind: "staff" })
  const list = await GET(makeRequest("GET", "/api/notifications", { cookie }))
  const body = await list.json()
  const ids = body.notifications.map((notification: { id: string }) => notification.id)
  expect(ids).toContain(broadcast)
  expect(ids).not.toContain(alreadyRead)
  expect(ids).not.toContain(world.notificationA)
  expect(ids).not.toContain(world.notificationB)

  const read = await POST(
    makeRequest("POST", "/api/notifications", {
      cookie,
      body: { action: "read", id: world.notificationA },
    })
  )
  expect(read.status).toBe(404)
  await POST(makeRequest("POST", "/api/notifications", { cookie, body: { action: "readAll" } }))
  expect(memoryDb.rows("notification").find((row) => row.id === world.notificationA)?.isRead).toBe(false)
  expect(memoryDb.rows("notification").find((row) => row.id === broadcast)?.isRead).toBe(true)
  await POST(makeRequest("POST", "/api/notifications", { cookie, body: { action: "clear" } }))
  expect(memoryDb.rows("notification").some((row) => row.id === world.notificationA)).toBe(true)
  expect(memoryDb.rows("notification").some((row) => row.id === alreadyRead)).toBe(true)
})
