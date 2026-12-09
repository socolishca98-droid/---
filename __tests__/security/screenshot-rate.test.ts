import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { resetRateLimit } from "@/lib/rate-limiter"

vi.mock("@/lib/api-auth", () => ({ requireStaffAuth: vi.fn().mockResolvedValue({ user: { id: "test-ocr-user" } }) }))
import { POST } from "@/app/api/orders/parse-screenshot/route"

const request = (value: string) =>
  new NextRequest("http://example.test/api/orders/parse-screenshot", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "192.0.2.8" },
    body: JSON.stringify({ imageDataUrl: value }),
  })

describe("ограничение OCR", () => {
  beforeEach(() => {
    delete process.env.OPENAI_API_KEY
    delete process.env.OPENROUTER_API_KEY
    delete process.env.OCR_SPACE_API_KEY
    delete process.env.UPSTASH_REDIS_REST_URL
    delete process.env.UPSTASH_REDIS_REST_TOKEN
    delete process.env.RATE_LIMIT_DRIVER
    resetRateLimit("parse-screenshot:192.0.2.8:test-ocr-user")
  })
  it("учитывает запросы: первый двадцать пропускает, двадцать первый блокирует", async () => {
    for (let i = 0; i < 20; i++) expect((await POST(request("data:image/png;base64,AAAA"))).status).toBe(503)
    const blocked = await POST(request("data:image/png;base64,AAAA"))
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get("X-RateLimit-Limit")).toBe("20")
  })
  it("не принимает крупное тело и неизвестный формат", async () => {
    expect((await POST(request("data:image/png;base64," + "A".repeat(8 * 1024 * 1024)))).status).toBe(413)
    expect((await POST(request("data:image/svg+xml;base64,AAAA"))).status).toBe(400)
  })
})
