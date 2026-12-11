import { beforeEach, describe, expect, it } from "vitest"
import sharp from "sharp"
import { randomBytes } from "node:crypto"
import { NextRequest } from "next/server"
import { GET as getReceipt } from "@/app/api/vehicle-receipt/file/route"
import { POST as staffPost, GET as staffGet } from "@/app/api/fleet/vehicle-expenses/route"
import { POST as driverPost } from "@/app/api/m/vehicle-expenses/route"
import { memoryDb } from "../__mocks__/prisma-memory"
import { jsonOf, makeRequest, seedWorld, sessionCookie, type World } from "./helpers"
let world: World, staff: string, otherStaff: string, driver: string, otherDriver: string
let png: Buffer
const expense = {
  clientId: "12345678-1234-4123-8123-123456789abc",
  type: "materials",
  amount: 500,
  spentAt: "2026-11-29",
  note: "чек",
}
const url = () => `/api/fleet/vehicle-expenses?vehicleId=${world.vehicleA}`
const read = (id: string, cookie?: string) =>
  getReceipt(makeRequest("GET", `/api/vehicle-receipt/file?id=${id}`, { cookie }))
beforeEach(async () => {
  world = seedWorld()
  staff = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
  otherStaff = await sessionCookie({ userId: world.adminB, role: "admin", kind: "staff" })
  driver = await sessionCookie({ userId: world.driverUserA, role: "driver", kind: "driver", driverId: world.driverA })
  otherDriver = await sessionCookie({
    userId: world.driverUserB,
    role: "driver",
    kind: "driver",
    driverId: world.driverB,
  })
  png = await sharp({ create: { width: 20, height: 20, channels: 3, background: "white" } })
    .png()
    .withMetadata({ exif: { IFD0: { Artist: "private-info" } } })
    .toBuffer()
})
describe("прикреплённый чек", () => {
  it("атомарно сохраняет фото с расходом, удаляет EXIF и разрешает только своей организации и автору-водителю", async () => {
    const body = {
      ...expense,
      expectedVehicleId: world.vehicleA,
      receipt: { mime: "image/png", data: png.toString("base64") },
    }
    const req = () => makeRequest("POST", "/api/m/vehicle-expenses", { cookie: driver, body })
    const createdResponse = await driverPost(req())
    expect(createdResponse.status).toBe(201)
    const created = await jsonOf(createdResponse)
    expect(created.expense.hasReceipt).toBe(true)
    expect(JSON.stringify(created)).not.toContain("receiptBytes")
    expect((await driverPost(req())).status).toBe(201)
    expect(memoryDb.rows("vehicleExpense")).toHaveLength(1)
    expect(
      (
        await driverPost(
          makeRequest("POST", "/api/m/vehicle-expenses", { cookie: driver, body: { ...body, receipt: null } })
        )
      ).status
    ).toBe(409)
    const id = created.expense.id
    const file = await read(id, driver)
    expect(file.status).toBe(200)
    expect(file.headers.get("cache-control")).toBe("private, no-store")
    const meta = await sharp(Buffer.from(await file.arrayBuffer())).metadata()
    expect(meta.format).toBe("jpeg")
    expect(meta.exif).toBeUndefined()
    expect((await read(id, staff)).status).toBe(200)
    expect((await read(id, otherStaff)).status).toBe(404)
    expect((await read(id, otherDriver)).status).toBe(404)
    expect((await read(id)).status).toBe(401)
    const list = await jsonOf(await staffGet(makeRequest("GET", url(), { cookie: staff })))
    expect(list.expenses[0].hasReceipt).toBe(true)
    expect(JSON.stringify(list)).not.toContain("receiptBytes")
    expect(JSON.stringify(list)).not.toContain("receiptHash")
  })
  it("водитель не может открыть чек сотрудника своей организации", async () => {
    const response = await staffPost(
      makeRequest("POST", url(), {
        cookie: staff,
        body: { ...expense, receipt: { mime: "image/png", data: png.toString("base64") } },
      })
    )
    const created = await jsonOf(response)
    expect(response.status).toBe(201)
    expect((await read(created.expense.id, driver)).status).toBe(404)
  })
  it("отклоняет поддельные, слишком большие и испорченные изображения без сохранения расхода", async () => {
    for (const receipt of [
      { mime: "image/jpeg", data: png.toString("base64") },
      { mime: "image/png", data: Buffer.from("not an image").toString("base64") },
      { mime: "image/png", data: "!!!" },
      { mime: "image/png", data: Buffer.alloc(2 * 1024 * 1024 + 1).toString("base64") },
    ]) {
      expect(
        (await staffPost(makeRequest("POST", url(), { cookie: staff, body: { ...expense, receipt } }))).status
      ).toBe(400)
    }
    const oversized = new NextRequest(`http://localhost${url()}`, {
      method: "POST",
      headers: { cookie: staff },
      body: " ".repeat(3 * 1024 * 1024 + 1),
    })
    expect((await staffPost(oversized)).status).toBe(413)
    expect(memoryDb.rows("vehicleExpense")).toHaveLength(0)
  })
  it("принимает корректный снимок близко к пределу 2 МБ", async () => {
    const source = await sharp(randomBytes(800 * 800 * 3), { raw: { width: 800, height: 800, channels: 3 } })
      .png()
      .toBuffer()
    expect(source.length).toBeGreaterThan(1_800_000)
    expect(source.length).toBeLessThanOrEqual(2 * 1024 * 1024)
    const response = await staffPost(
      makeRequest("POST", url(), {
        cookie: staff,
        body: { ...expense, receipt: { mime: "image/png", data: source.toString("base64") } },
      })
    )
    expect(response.status).toBe(201)
    const data = await jsonOf(response)
    expect(data.expense.hasReceipt).toBe(true)
    expect((await read(data.expense.id, staff)).status).toBe(200)
  })
})
