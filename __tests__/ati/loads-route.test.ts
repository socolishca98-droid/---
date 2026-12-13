import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
const m = vi.hoisted(() => ({ scan: vi.fn(), due: vi.fn(), mark: vi.fn(), profile: null as any, lastCache: vi.fn() }))
vi.mock("@/lib/auth/session", () => ({
  requireStaff: vi.fn(async () => ({ ok: true, value: { user: { role: "logist" }, organizationId: "org-a" } })),
}))
vi.mock("@/lib/org", () => ({
  requireOrganization: () => ({ ok: true, organizationId: "org-a" }),
  scopedWhere: (id: string, where: object) => ({ ...where, organizationId: id }),
}))
vi.mock("@/lib/ati/connection", () => ({ getActiveAtiToken: vi.fn(async () => ({ ok: true, token: "test" })) }))
vi.mock("@/lib/ati-client", () => ({
  scanAtiLoads: m.scan,
  getAtiCache: vi.fn(async () => ({ items: [], total: 0 })),
  fetchBoardInfo: vi.fn(async () => []),
}))
vi.mock("@/lib/ati/scan-schedule", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ati/scan-schedule")>()),
  getDueScanProfiles: m.due,
  markProfileScanned: m.mark,
}))
vi.mock("@/lib/ati/base-region", () => ({
  regionOfBaseAddress: vi.fn(async () => ({ id: 88, name: "Ярославская область" })),
}))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    fleetSettings: { findFirst: vi.fn(async () => ({ baseAddress: "Ярославль" })) },
    atiCache: { findFirst: m.lastCache },
  },
}))
vi.mock("@/lib/pricing/service", () => ({ quoteMany: vi.fn() }))
import { GET, POST } from "@/app/api/ati/loads/route"
const request = (method = "GET") => new NextRequest("http://example.test/api/ati/loads", { method })

beforeEach(() => {
  vi.clearAllMocks()
  m.lastCache.mockResolvedValue(null)
  m.profile = {
    id: "p",
    cities: "[88]",
    radius: 220,
    minWeight: 5000,
    truckTypes: "тент",
    autoScanInterval: 5,
    isActive: true,
    lastScanAt: null,
  }
  m.due.mockImplementation(async () => ({ active: m.profile ? [m.profile] : [], due: [], waiting: [] }))
  m.scan.mockResolvedValue({ success: true, partial: false, count: 1, found: 2, updated: 1, errors: [] })
})
describe("обновление базы сборщика", () => {
  it("отдаёт устаревшую базу сразу и не запускает скан на GET", async () => {
    const response = await GET(request())
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ stale: true, scanProfile: { cities: [88] } })
    expect(m.scan).not.toHaveBeenCalled()
  })
  it("не подменяет время полного сбора временем отдельной записи", async () => {
    m.lastCache.mockResolvedValue({ scannedAt: new Date("2026-01-01T00:00:00Z") })
    expect(await (await GET(request())).json()).toMatchObject({ lastScanAt: null, stale: true })
  })
  it("ручное расписание не запускает сбор автоматически", async () => {
    m.profile.autoScanInterval = 0
    expect(await (await GET(request())).json()).toMatchObject({ stale: false })
  })
  it("фоновое обновление применяет регион, радиус и фильтры профиля", async () => {
    expect((await POST(request("POST"))).status).toBe(200)
    expect(m.scan).toHaveBeenCalledWith(
      expect.objectContaining({
        cityIds: [88],
        radius: 220,
        filters: { minWeight: 5000, truckTypes: ["тент"] },
        organizationId: "org-a",
      })
    )
    expect(m.mark).toHaveBeenCalledWith("p", "org-a")
  })
  it("не отмечает частичный сбор как успешный", async () => {
    m.scan.mockResolvedValue({ success: true, partial: true, errors: ["ошибка источника"], count: 1, found: 1 })
    const result = await (await POST(request("POST"))).json()
    expect(result).toMatchObject({ partial: true, refreshed: false, errors: ["ошибка источника"] })
    expect(m.mark).not.toHaveBeenCalled()
  })
  it("использует регион базы, если профиль не задан", async () => {
    m.profile = null
    await POST(request("POST"))
    expect(m.scan).toHaveBeenCalledWith(expect.objectContaining({ cityIds: [88], organizationId: "org-a" }))
  })
})
