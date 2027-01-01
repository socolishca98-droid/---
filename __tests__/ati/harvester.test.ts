import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ fetch: vi.fn(), search: vi.fn(), rows: [] as any[], writeFailure: false }))
vi.mock("@/lib/ati/http", () => ({
  atiFetch: m.fetch,
  atiHeaders: () => ({}),
  atiHttpError: () => "Площадки недоступны",
  ATI_API_BASE: "https://mock.test",
}))
vi.mock("@/lib/ati/exchange-client", () => ({ searchExchange: m.search }))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    auditLog: { findFirst: vi.fn(async () => null), create: vi.fn(async () => ({})) },
    atiCache: {
      findMany: vi.fn(async ({ where }: any) =>
        m.rows.filter(
          (r) =>
            (!where.organizationId || where.organizationId === r.organizationId) &&
            (!where.atiLoadId?.in || where.atiLoadId.in.includes(r.atiLoadId)) &&
            (!where.id?.in || where.id.in.includes(r.id))
        )
      ),
      createMany: vi.fn(async ({ data }: any) => {
        if (m.writeFailure) throw new Error("database unavailable")
        m.rows.push(...data.map((r: any) => ({ ...r, id: `db-${r.atiLoadId}` })))
        return { count: data.length }
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const r = m.rows.find(
          (row) => row.id === where.id && row.organizationId === where.organizationId && row.status === where.status
        )
        if (!r) return { count: 0 }
        Object.assign(r, data)
        return { count: 1 }
      }),
    },
  },
}))
import { scanAtiLoads } from "@/lib/ati-client"

const load = (id: string, from: string, to: string, price = 12000) => ({
  id,
  source: "exchange",
  loading: { location: { city: from, region: "Ярославская область" } },
  unloading: { location: { city: to } },
  route: { distance: 250 },
  load: { weight: 5 },
  rate: { price },
})
const params = { token: "mock", organizationId: "org-a", cityIds: [88], source: "both", filters: {} }
beforeEach(() => {
  vi.clearAllMocks()
  m.rows = []
  m.writeFailure = false
  m.fetch.mockResolvedValue({ ok: true, json: async () => [] })
  m.search.mockResolvedValue({ loads: [], requests: 1, pages: 1 })
})

describe("плановый сбор грузов", () => {
  it("сохраняет результаты регионального поиска, не отбрасывая города области", async () => {
    m.search.mockResolvedValue({
      loads: [load("tutaev", "Тутаев", "Москва"), load("yaroslavl", "Ярославль", "Москва")],
      requests: 1,
      pages: 1,
    })
    expect(await scanAtiLoads(params)).toMatchObject({
      success: true,
      partial: false,
      exchangeFound: 2,
      found: 2,
      count: 2,
    })
    expect(m.rows.map((r) => r.atiLoadId)).toEqual(["tutaev", "yaroslavl"])
  })
  it("сохраняет данные исправного источника и помечает ошибку второго", async () => {
    m.fetch.mockResolvedValue({ ok: false, status: 500 })
    m.search.mockResolvedValue({ loads: [load("tutaev", "Тутаев", "Москва")], requests: 1, pages: 1 })
    expect(await scanAtiLoads(params)).toMatchObject({
      success: true,
      partial: true,
      found: 1,
      count: 1,
      errors: [expect.stringContaining("Площадки")],
    })
  })
  it("не выдаёт недоступную биржу за полный успех", async () => {
    m.search.mockRejectedValue(new Error("offline"))
    expect(await scanAtiLoads(params)).toMatchObject({
      success: true,
      partial: true,
      errors: [expect.stringContaining("биржа")],
    })
  })
  it("сообщает об ошибке, если оба источника недоступны", async () => {
    m.fetch.mockResolvedValue({ ok: false, status: 500 })
    m.search.mockRejectedValue(new Error("offline"))
    expect(await scanAtiLoads(params)).toMatchObject({ success: false })
  })
  it("отмечает неполные страницы и отсутствие региона", async () => {
    m.search.mockResolvedValue({ loads: [], requests: 2, pages: 1, warnings: ["Часть страниц недоступна"] })
    expect(await scanAtiLoads(params)).toMatchObject({ partial: true, errors: ["Часть страниц недоступна"] })
    expect(await scanAtiLoads({ ...params, cityIds: [] })).toMatchObject({
      partial: true,
      errors: [expect.stringContaining("Регион")],
    })
  })
  it("обновляет ставку и не меняет чужие данные, контакты и взятый груз", async () => {
    m.rows = [
      {
        id: "db-a",
        organizationId: "org-a",
        atiLoadId: "a",
        status: "new",
        price: 5000,
        priceStatus: "CONFIRMED",
        rawJson: '{"source":"exchange"}',
        firmId: "firm",
        contactPhone: "555",
      },
      { id: "db-b", organizationId: "org-a", atiLoadId: "b", status: "taken", price: 7000 },
      { id: "db-c", organizationId: "org-b", atiLoadId: "a", status: "new", price: 3000 },
    ]
    m.search.mockResolvedValue({
      loads: [load("a", "Тутаев", "Москва"), load("b", "Тутаев", "Москва")],
      pages: 1,
      requests: 1,
    })
    expect(await scanAtiLoads(params)).toMatchObject({ success: true, count: 0, updated: 1 })
    expect(m.rows[0]).toMatchObject({ price: 12000, contactPhone: "555", status: "new" })
    expect(m.rows[1].price).toBe(7000)
    expect(m.rows[2].price).toBe(3000)
  })
  it("обновляет условия и срок груза, не стирая отсутствующие поля", async () => {
    m.rows = [{ id: "db-a", organizationId: "org-a", atiLoadId: "a", status: "new", volume: 20, contactPhone: "555" }]
    const changed = load("a", "Тутаев", "Казань")
    Object.assign(changed.loading, { firstDate: "2026-12-01T00:00:00Z" })
    changed.load.weight = 7
    changed.route.distance = 500
    m.search.mockResolvedValue({ loads: [changed], pages: 1, requests: 1 })
    await scanAtiLoads(params)
    expect(m.rows[0]).toMatchObject({
      routeTo: "Казань",
      weight: 7000,
      distance: 500,
      volume: 20,
      contactPhone: "555",
      loadingDate: new Date("2026-12-01T00:00:00Z"),
      expiresAt: new Date("2026-12-03T00:00:00Z"),
    })
  })
  it("снятая ставка не остаётся подтверждённой", async () => {
    m.rows = [
      { id: "db-a", organizationId: "org-a", atiLoadId: "a", status: "new", price: 5000, priceStatus: "CONFIRMED" },
    ]
    m.search.mockResolvedValue({ loads: [load("a", "Тутаев", "Москва", 0)], pages: 1, requests: 1 })
    await scanAtiLoads(params)
    expect(m.rows[0]).toMatchObject({ price: 0, priceStatus: "NEGOTIATION_REQUIRED" })
  })
  it("ошибку базы не выдаёт за сохранённые грузы", async () => {
    m.writeFailure = true
    m.search.mockResolvedValue({ loads: [load("a", "Тутаев", "Москва")], pages: 1, requests: 1 })
    expect(await scanAtiLoads(params)).toMatchObject({ success: false })
  })
  it("повторное наблюдение не продлевает TTL при старом начале загрузки", async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date("2026-10-22T12:55:00.000Z"))
      m.rows = [{ id: "db-a", organizationId: "org-a", atiLoadId: "a", status: "new", rawJson: "{}" }]
      const rediscovered = load("a", "Тутаев", "Москва")
      Object.assign(rediscovered.loading, { firstDate: "2026-10-19T00:00:00.000Z" })
      m.search.mockResolvedValue({ loads: [rediscovered], pages: 1, requests: 1 })
      expect(await scanAtiLoads(params)).toMatchObject({ success: true, updated: 1 })
      expect(m.rows[0].scannedAt).toEqual(new Date("2026-10-22T12:55:00.000Z"))
      expect(m.rows[0].expiresAt).toEqual(new Date("2026-10-21T00:00:00.000Z"))
      expect(m.rows[0].expiresAt.getTime()).toBeLessThan(new Date("2026-10-22T13:00:00.000Z").getTime())
    } finally {
      vi.useRealTimers()
    }
  })

  it("отсутствие даты источника не должно превращаться в текущую дату загрузки", async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date("2026-10-22T12:55:00.000Z"))
      m.search.mockResolvedValue({ loads: [load("unknown", "Тутаев", "Москва")], pages: 1, requests: 1 })
      expect(await scanAtiLoads(params)).toMatchObject({ success: true, count: 1 })
      expect(m.rows[0].loadingDate).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
