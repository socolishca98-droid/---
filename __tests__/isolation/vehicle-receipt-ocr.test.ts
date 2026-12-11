import { beforeEach, describe, expect, it, vi } from "vitest"
import sharp from "sharp"
import { NextRequest } from "next/server"
import { POST } from "@/app/api/vehicle-receipt/recognize/route"
import { memoryDb } from "../__mocks__/prisma-memory"
import { seedWorld, sessionCookie, type World } from "./helpers"

const ocr = vi.hoisted(() => ({ recognize: vi.fn() }))
vi.mock("@/lib/ocr/recognize", () => ({ recognizeImage: ocr.recognize }))
let world: World
let staff: string
let driver: string
let image: Buffer
beforeEach(async () => {
  world = seedWorld()
  staff = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
  driver = await sessionCookie({ userId: world.driverUserA, role: "driver", kind: "driver", driverId: world.driverA })
  image = await sharp({ create: { width: 10, height: 10, channels: 3, background: "white" } })
    .png()
    .toBuffer()
  ocr.recognize.mockReset().mockResolvedValue({
    text: "КАССОВЫЙ ЧЕК\nИТОГО К ОПЛАТЕ 1250.00\n12.11.2026",
    confidence: 90,
    provider: "tesseract",
    languages: ["rus"],
    durationMs: 1,
  })
})
function request(
  cookie: string,
  body: Uint8Array,
  contentType = "image/png",
  extraHeaders: Record<string, string> = {}
) {
  return new NextRequest("http://localhost/api/vehicle-receipt/recognize", {
    method: "POST",
    headers: { ...(cookie ? { cookie } : {}), "content-type": contentType, ...extraHeaders },
    body: new Uint8Array(body),
  })
}
describe("распознавание чека для расходов машины", () => {
  it("сотрудник и водитель получают только предложенные данные, без сохранения расхода или фото", async () => {
    for (const cookie of [staff, driver]) {
      const response = await POST(request(cookie, image))
      const data = await response.json()
      expect(response.status).toBe(200)
      expect(data.receipt.total).toBe(1250)
      expect(data.receipt.date).toBe("2026-11-12")
      expect(JSON.stringify(data)).not.toContain("КАССОВЫЙ ЧЕК")
      expect(data.message).toContain("Фото не сохраняется")
    }
    expect(memoryDb.rows("vehicleExpense")).toHaveLength(0)
    expect(ocr.recognize).toHaveBeenCalledTimes(2)
  })
  it("требует авторизацию и не пропускает неверный формат, поддельную картинку и большой файл", async () => {
    expect((await POST(request("", image))).status).toBe(401)
    expect((await POST(request(staff, image, "application/pdf"))).status).toBe(415)
    expect((await POST(request(staff, image, "image/jpeg"))).status).toBe(400)
    expect((await POST(request(staff, image, "image/png", { "content-length": String(5 * 1024 * 1024) }))).status).toBe(
      413
    )
    expect((await POST(request(staff, Buffer.alloc(4 * 1024 * 1024 + 1)))).status).toBe(413)
    expect(ocr.recognize).not.toHaveBeenCalled()
  })
  it("сбой распознавания не создаёт расходы и предлагает ручной ввод", async () => {
    ocr.recognize.mockResolvedValueOnce({ failed: true, text: "", error: "offline" })
    const response = await POST(request(driver, image))
    expect(response.status).toBe(503)
    expect((await response.json()).error).toContain("вручную")
    expect(memoryDb.rows("vehicleExpense")).toHaveLength(0)
  })
})
