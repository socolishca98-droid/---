import { afterEach, expect, it } from "vitest"
import { NextRequest } from "next/server"
import { GET } from "@/app/api/photos/file/route"
import { POST } from "@/app/api/photos/upload/route"
import { memoryDb } from "../__mocks__/prisma-memory"
import { cid, seedWorld, sessionCookie } from "./helpers"

const original = process.env.STORAGE_DRIVER
afterEach(() => {
  if (original === undefined) delete process.env.STORAGE_DRIVER
  else process.env.STORAGE_DRIVER = original
})

it("водитель не читает чужое фото и не прикрепляет к чужому заказу и рейсу своей организации", async () => {
  process.env.STORAGE_DRIVER = "db"
  const w = seedWorld()
  const cookie = await sessionCookie({ userId: w.driverUserA, role: "driver", kind: "driver", driverId: w.driverA })
  const other = cid("otherdriver"),
    order = cid("otherorder"),
    route = cid("otherroute")
  memoryDb.insert("driver", { id: other, organizationId: w.orgA, name: "Другой" })
  memoryDb.insert("route", { id: route, organizationId: w.orgA, driverId: other })
  memoryDb.insert("order", { id: order, organizationId: w.orgA, assignedDriverId: other, routeId: route })
  for (const [id, driver] of [
    ["own", w.driverA],
    ["other", other],
  ]) {
    const key = `${w.orgA}/2026-11-30/${id}.jpg`
    memoryDb.insert("photo", {
      id: cid(id),
      organizationId: w.orgA,
      url: `/uploads/${key}`,
      storageKey: key,
      driverId: driver,
      bytes: Buffer.from([255, 216, 255]),
      type: "cargo_before",
    })
  }
  const get = (name: string) =>
    GET(
      new NextRequest(
        `http://localhost/api/photos/file?path=${encodeURIComponent(`/uploads/${w.orgA}/2026-11-30/${name}.jpg`)}`,
        { headers: { cookie } }
      )
    )
  expect((await get("own")).status).toBe(200)
  expect((await get("other")).status).toBe(404)
  const upload = (orderId: string | null, routeId: string | null) => {
    const body = new FormData()
    body.set("file", new File([new Uint8Array([255, 216, 255])], "test.jpg", { type: "image/jpeg" }))
    body.set("type", "cargo_before")
    if (orderId) body.set("orderId", orderId)
    if (routeId) body.set("routeId", routeId)
    return POST(new NextRequest("http://localhost/api/photos/upload", { method: "POST", headers: { cookie }, body }))
  }
  expect((await upload(order, null)).status).toBe(404)
  expect((await upload(null, route)).status).toBe(404)
  expect((await upload(w.orderA, w.routeA)).status).toBe(200)
})
