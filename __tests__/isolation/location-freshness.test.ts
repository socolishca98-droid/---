import { expect, it } from "vitest"
import { POST } from "@/app/api/m/location/route"
import { memoryDb } from "../__mocks__/prisma-memory"
import { seedWorld, sessionCookie, makeRequest } from "./helpers"

it("старая или равная GPS-точка не заменяет новую; следующая свежая принимается", async () => {
  const world = seedWorld()
  const cookie = await sessionCookie({
    userId: world.driverUserA,
    role: "driver",
    kind: "driver",
    driverId: world.driverA,
  })
  const now = Date.now()
  const send = async (time: number, lat: number) =>
    POST(
      makeRequest("POST", "/api/m/location", {
        cookie,
        body: { points: [{ latitude: lat, longitude: 40, capturedAt: new Date(time).toISOString() }] },
      })
    )
  expect((await send(now - 1000, 56)).status).toBe(200)
  expect((await send(now - 3600000, 50)).status).toBe(200)
  expect((await send(now - 1000, 51)).status).toBe(200)
  expect(memoryDb.find("driver", world.driverA)?.latitude).toBe(56)
  expect((await send(now, 57)).status).toBe(200)
  expect(memoryDb.find("driver", world.driverA)?.latitude).toBe(57)
})
