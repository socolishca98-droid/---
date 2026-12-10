import { afterEach, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { POST } from "@/app/api/photos/upload/route"
import { memoryDb, prisma } from "../__mocks__/prisma-memory"
import { seedWorld, sessionCookie } from "./helpers"

const previous = process.env.STORAGE_DRIVER
afterEach(() => {
  vi.restoreAllMocks()
  if (previous === undefined) delete process.env.STORAGE_DRIVER
  else process.env.STORAGE_DRIVER = previous
})

it("повтор и одновременная загрузка с одним ключом создают одну фотографию", async () => {
  process.env.STORAGE_DRIVER = "db"
  const world = seedWorld()
  const cookie = await sessionCookie({
    userId: world.driverUserA,
    role: "driver",
    kind: "driver",
    driverId: world.driverA,
  })
  // Заглушка не моделирует уникальность первичного ключа: добавляем её для гонки.
  const delegate = prisma.photo
  const create = delegate.create.bind(delegate)
  vi.spyOn(delegate, "create").mockImplementation(async (input: unknown) => {
    const args = input as { data: { id: string } }
    if (memoryDb.find("photo", args.data.id)) throw Object.assign(new Error("duplicate"), { code: "P2002" })
    return create(args)
  })
  const upload = () => {
    const form = new FormData()
    form.set("file", new File([new Uint8Array([255, 216, 255])], "photo.jpg", { type: "image/jpeg" }))
    form.set("type", "cargo_before")
    form.set("orderId", world.orderA)
    form.set("clientEventId", "photo-event-123")
    return POST(
      new NextRequest("http://localhost/api/photos/upload", { method: "POST", headers: { cookie }, body: form })
    )
  }
  const responses = await Promise.all([upload(), upload()])
  const payloads = await Promise.all(responses.map((response) => response.json()))
  expect(responses.map((response) => response.status)).toEqual([200, 200])
  expect(payloads[0].photo.id).toBe(payloads[1].photo.id)
  expect(payloads.filter((payload) => payload.duplicate)).toHaveLength(1)
  expect(memoryDb.rows("photo").filter((row) => row.id === payloads[0].photo.id)).toHaveLength(1)
  expect(memoryDb.rows("notification").filter((row) => row.photoId === payloads[0].photo.id)).toHaveLength(1)
  const retry = await upload()
  expect((await retry.json()).duplicate).toBe(true)
})

it("ошибка уведомления после сохранения не выдаёт загрузку за неуспешную", async () => {
  process.env.STORAGE_DRIVER = "db"
  const world = seedWorld()
  const cookie = await sessionCookie({
    userId: world.driverUserA,
    role: "driver",
    kind: "driver",
    driverId: world.driverA,
  })
  vi.spyOn(prisma.notification, "create").mockRejectedValueOnce(new Error("notification unavailable"))
  const form = new FormData()
  form.set("file", new File([new Uint8Array([255, 216, 255])], "photo.jpg", { type: "image/jpeg" }))
  form.set("type", "cargo_before")
  form.set("clientEventId", "photo-failure-123")
  const response = await POST(
    new NextRequest("http://localhost/api/photos/upload", { method: "POST", headers: { cookie }, body: form })
  )
  const payload = await response.json()
  expect(response.status).toBe(200)
  expect(payload.success).toBe(true)
  expect(payload.warnings.join(" ")).toContain("уведомление не создано")
  expect(memoryDb.find("photo", payload.photo.id)).toBeTruthy()
})
