import { expect, it } from "vitest"
import { POST } from "@/app/api/m/sos/route"
import { memoryDb } from "../__mocks__/prisma-memory"
import { seedWorld, sessionCookie, makeRequest } from "./helpers"

it("повтор SOS с тем же ключом не создаёт повторный сигнал и уведомление", async () => {
  const world = seedWorld()
  const cookie = await sessionCookie({
    userId: world.driverUserA,
    role: "driver",
    kind: "driver",
    driverId: world.driverA,
  })
  const send = () =>
    POST(
      makeRequest("POST", "/api/m/sos", {
        cookie,
        body: {
          type: "breakdown",
          latitude: 56,
          longitude: 40,
          sosClientId: "event-stable-123",
        },
      })
    )
  const first = await send()
  const second = await send()
  const one = await first.json(),
    two = await second.json()
  expect(first.status).toBe(200)
  expect(second.status).toBe(200)
  expect(two.duplicate).toBe(true)
  expect(two.sosId).toBe(one.sosId)
  expect(memoryDb.rows("sosAlert").filter((row) => row.sosClientId === "event-stable-123")).toHaveLength(1)
  expect(memoryDb.rows("notification").filter((row) => row.sosId === one.sosId)).toHaveLength(1)
  expect(memoryDb.rows("chatMessage").filter((row) => String(row.content).includes("SOS:"))).toHaveLength(1)
})
