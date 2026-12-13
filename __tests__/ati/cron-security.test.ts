import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  duty: vi.fn(),
  scan: vi.fn(),
  clean: vi.fn(),
  capture: vi.fn(),
  token: vi.fn(),
  profiles: vi.fn(),
  mark: vi.fn(),
  params: vi.fn(),
  base: vi.fn(),
  region: vi.fn(),
}))
vi.mock("@/lib/prisma", () => ({
  prisma: { atiConnection: { findMany: mocks.findMany }, fleetSettings: { findFirst: mocks.base } },
}))
vi.mock("@/lib/logist-mobile/duty-service", () => ({ runDuty: mocks.duty }))
vi.mock("@/lib/ati-client", () => ({ scanAtiLoads: mocks.scan, cleanExpiredCache: mocks.clean }))
vi.mock("@/lib/ati/connection", () => ({ getActiveAtiToken: mocks.token }))
vi.mock("@/lib/ati/scan-schedule", () => ({
  getDueScanProfiles: mocks.profiles,
  markProfileScanned: mocks.mark,
  scanParamsForProfile: mocks.params,
}))
vi.mock("@/lib/ati/base-region", () => ({ regionOfBaseAddress: mocks.region }))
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
  it("плановый сбор не отмечает ошибку как успех и не скрывает её", async () => {
    mocks.findMany.mockResolvedValue([{ organizationId: "org-a" }])
    mocks.token.mockResolvedValue({ ok: true, token: "mock" })
    mocks.profiles.mockResolvedValue({ active: [{ id: "p", name: "профиль" }], due: [{ id: "p", name: "профиль" }] })
    mocks.params.mockReturnValue({ cityIds: [88] })
    mocks.scan.mockResolvedValue({ success: true, partial: true })
    const response = await GET(
      new NextRequest("http://example.test/api/ati/cron?action=scan", {
        headers: { authorization: "Bearer test-only-secret" },
      })
    )
    expect(response.status).toBe(500)
    expect(mocks.mark).not.toHaveBeenCalled()
  })
  it("для пустого профиля использует регион базы своей организации", async () => {
    mocks.findMany.mockResolvedValue([{ organizationId: "org-a" }])
    mocks.token.mockResolvedValue({ ok: true, token: "mock" })
    mocks.profiles.mockResolvedValue({ active: [{ id: "p" }], due: [{ id: "p" }] })
    mocks.params.mockReturnValue({ cityIds: [] })
    mocks.base.mockResolvedValue({ baseAddress: "Ярославль" })
    mocks.region.mockResolvedValue({ id: 88 })
    mocks.scan.mockResolvedValue({ success: true, partial: false })
    const response = await GET(
      new NextRequest("http://example.test/api/ati/cron?action=scan", {
        headers: { authorization: "Bearer test-only-secret" },
      })
    )
    expect(response.status).toBe(200)
    expect(mocks.base).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org-a" } }))
    expect(mocks.scan).toHaveBeenCalledWith(expect.objectContaining({ cityIds: [88], organizationId: "org-a" }))
  })
  it("не запускает сбор, если активного профиля нет", async () => {
    mocks.findMany.mockResolvedValue([{ organizationId: "org-a" }])
    mocks.token.mockResolvedValue({ ok: true, token: "mock" })
    mocks.profiles.mockResolvedValue({ active: [], due: [] })
    const response = await GET(
      new NextRequest("http://example.test/api/ati/cron?action=scan", {
        headers: { authorization: "Bearer test-only-secret" },
      })
    )
    expect(response.status).toBe(200)
    expect(mocks.scan).not.toHaveBeenCalled()
  })
  it("неизвестное действие не превращается в глобальный скан", async () => {
    const request = new NextRequest("http://example.test/api/ati/cron?action=unknown", {
      headers: { authorization: "Bearer test-only-secret" },
    })
    expect((await GET(request)).status).toBe(400)
    expect(mocks.findMany).not.toHaveBeenCalled()
  })
})
