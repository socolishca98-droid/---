import { expect, it } from "vitest"
import { GET as dashboard } from "@/app/api/dashboard/stats/route"
import { GET as locations } from "@/app/api/drivers/locations/route"
import { memoryDb } from "../__mocks__/prisma-memory"
import { cid, makeRequest, seedWorld, sessionCookie } from "./helpers"

it("дашборд и карта учитывают согласованную цену, включая ноль, и не считают отмены или чужую организацию", async () => {
  const w = seedWorld()
  const cookie = await sessionCookie({ userId: w.adminA, role: "admin", kind: "staff" })
  const existing = memoryDb.find("order", w.orderA)!
  existing.status = "delivered"
  existing.price = 100_000
  existing.agreedPrice = 180_000
  for (const [name, status, price, agreed] of [
    ["zero", "delivered", 50000, 0],
    ["quoted", "delivered", 70000, null],
    ["cancel", "cancelled", 90000, 90000],
  ] as const) {
    memoryDb.insert("order", { id: cid(name), organizationId: w.orgA, status, price, agreedPrice: agreed })
  }
  const first = await dashboard(makeRequest("GET", "/api/dashboard/stats", { cookie }))
  const second = await locations(makeRequest("GET", "/api/drivers/locations", { cookie }))
  expect(first.status).toBe(200)
  expect(second.status).toBe(200)
  expect((await first.json()).stats.revenue).toBe(250_000)
  expect((await second.json()).stats.revenue).toBe(250_000)
})
