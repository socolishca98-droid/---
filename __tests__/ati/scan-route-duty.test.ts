import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const m = vi.hoisted(() => ({ profile: null as any, scan: vi.fn(), mark: vi.fn(), region: vi.fn() }))
vi.mock("@/lib/api-auth", () => ({ requireStaffAuth: vi.fn(async () => ({ user: {} })) }))
vi.mock("@/lib/org", () => ({ requireStaffOrganization: () => ({ ok: true, organizationId: "org-a" }) }))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    atiScanConfig: { findFirst: vi.fn(async () => m.profile), updateMany: m.mark },
    fleetSettings: { findFirst: vi.fn(async () => ({ baseAddress: "Ярославль" })) },
  },
}))
vi.mock("@/lib/ati/connection", () => ({ getActiveAtiToken: vi.fn(async () => ({ ok: true, token: "test" })) }))
vi.mock("@/lib/ati/base-region", () => ({ regionOfBaseAddress: m.region }))
vi.mock("@/lib/ati-client", () => ({ scanAtiLoads: m.scan }))
import { POST } from "@/app/api/ati/scan/route"
import { scanForOrganization } from "@/lib/ati/duty-scan"

const req = (body: object) =>
  new NextRequest("http://example.test/api/ati/scan", { method: "POST", body: JSON.stringify(body) })
beforeEach(() => {
  vi.clearAllMocks()
  m.profile = { id: "p", cities: "[88]", radius: 200, minWeight: null, truckTypes: "any" }
  m.region.mockResolvedValue({ id: 88 })
  m.scan.mockResolvedValue({ success: true, count: 2, updated: 3, found: 5, partial: false })
})
describe("ручной сбор и дежурный", () => {
  it("без профиля подставляет регион базы для ручной кнопки", async () => {
    m.profile = null
    expect((await POST(req({ manualMode: false }))).status).toBe(200)
    expect(m.scan).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org-a", cityIds: [88] }))
  })
  it("не меняет отметку профиля при дополнительном фильтре или частичном сборе", async () => {
    await POST(req({ manualMode: false, filters: { minDistance: 50 } }))
    expect(m.mark).not.toHaveBeenCalled()
    m.scan.mockResolvedValue({ success: true, partial: true })
    await POST(req({ manualMode: false }))
    expect(m.mark).not.toHaveBeenCalled()
  })
  it("отмечает полный сбор профиля без дополнительных фильтров", async () => {
    await POST(req({ manualMode: false }))
    expect(m.mark).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "p", organizationId: "org-a" } }))
  })
  it("дежурный не отмечает частичный сбор и показывает фактические числа", async () => {
    m.scan.mockResolvedValue({ success: true, partial: true, found: 5, count: 2, errors: ["ошибка"] })
    expect(await scanForOrganization("org-a")).toMatchObject({
      ok: false,
      scanned: 5,
      note: expect.stringContaining("новых 2"),
    })
    expect(m.mark).not.toHaveBeenCalled()
  })
  it("дежурный отмечает завершённый сбор своего профиля", async () => {
    expect(await scanForOrganization("org-a")).toMatchObject({
      ok: true,
      scanned: 5,
      note: expect.stringContaining("обновлено 3"),
    })
    expect(m.mark).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "p", organizationId: "org-a" } }))
  })
})
