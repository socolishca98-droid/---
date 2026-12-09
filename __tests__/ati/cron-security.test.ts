import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  duty: vi.fn(),
  scan: vi.fn(),
  clean: vi.fn(),
  capture: vi.fn(),
}))
vi.mock("@/lib/prisma", () => ({ prisma: { atiConnection: { findMany: mocks.findMany } } }))
vi.mock("@/lib/logist-mobile/duty-service", () => ({ runDuty: mocks.duty }))
vi.mock("@/lib/ati-client", () => ({ scanAtiLoads: mocks.scan, cleanExpiredCache: mocks.clean }))
vi.mock("@/lib/ati/connection", () => ({ getActiveAtiToken: vi.fn() }))
vi.mock("@/lib/ati/scan-schedule", () => ({
  getDueScanProfiles: vi.fn(),
  markProfileScanned: vi.fn(),
  scanParamsForProfile: vi.fn(),
}))
vi.mock("@/lib/password-reset", () => ({ cleanupPasswordResetTokens: vi.fn() }))
vi.mock("@/lib/sentry", () => ({ captureRouteError: mocks.capture }))
import { GET } from "@/app/api/ati/cron/route"

describe("глобальный ATI cron", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.CRON_SECRET = "test-only-secret"
    mocks.findMany.mockResolvedValue([{ organizationId: "org-a" }, { organizationId: "org-b" }])
    mocks.duty.mockResolvedValueOnce({ ran: true }).mockResolvedValueOnce({ ran: false })
  })
  it("не принимает cookie сотрудника или секрет в URL", async () => {
    const cookie = new NextRequest("http://example.test/api/ati/cron?action=duty", {
      headers: { cookie: "staff=anything" },
    })
    expect((await GET(cookie)).status).toBe(401)
    const query = new NextRequest("http://example.test/api/ati/cron?action=duty&secret=test-only-secret")
    expect((await GET(query)).status).toBe(401)
    expect(mocks.findMany).not.toHaveBeenCalled()
  })
  it("по секрету вызывает именно дежурного каждой организации", async () => {
    const request = new NextRequest("http://example.test/api/ati/cron?action=duty", {
      headers: { authorization: "Bearer test-only-secret" },
    })
    const response = await GET(request)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ action: "duty", duty: { ran: 1, skipped: 1, failed: 0 } })
    expect(mocks.duty.mock.calls.map(([id]) => id)).toEqual(["org-a", "org-b"])
    expect(mocks.clean).not.toHaveBeenCalled()
    expect(mocks.scan).not.toHaveBeenCalled()
  })
  it("сообщает об ошибке, если дежурный одной из организаций упал", async () => {
    mocks.duty.mockReset().mockRejectedValueOnce(new Error("failed")).mockResolvedValueOnce({ ran: true })
    const request = new NextRequest("http://example.test/api/ati/cron?action=duty", {
      headers: { authorization: "Bearer test-only-secret" },
    })
    expect((await GET(request)).status).toBe(500)
    expect(mocks.duty).toHaveBeenCalledTimes(2)
  })
  it("считает ошибку биржи ошибкой расписания даже при сохранённой ленте", async () => {
    mocks.duty.mockReset().mockResolvedValueOnce({ ran: true, scanFailed: true }).mockResolvedValueOnce({ ran: false })
    const request = new NextRequest("http://example.test/api/ati/cron?action=duty", {
      headers: { authorization: "Bearer test-only-secret" },
    })
    expect((await GET(request)).status).toBe(500)
  })
  it("неизвестное действие не превращается в глобальный скан", async () => {
    const request = new NextRequest("http://example.test/api/ati/cron?action=unknown", {
      headers: { authorization: "Bearer test-only-secret" },
    })
    expect((await GET(request)).status).toBe(400)
    expect(mocks.findMany).not.toHaveBeenCalled()
  })
})
