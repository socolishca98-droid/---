import { describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ search: vi.fn(), findMany: vi.fn(), createMany: vi.fn(), rows: [] as any[] }))
vi.mock("@/lib/ati/exchange-client", () => ({ searchExchange: mocks.search }))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    auditLog: { findFirst: vi.fn(async () => null), create: vi.fn(async () => ({})) },
    atiCache: { findMany: mocks.findMany, createMany: mocks.createMany },
  },
}))
import { scanAtiLoads } from "@/lib/ati-client"

describe("изоляция параллельных сборов ATI", () => {
  it("две организации одновременно получают один и тот же груз независимо", async () => {
    mocks.rows.length = 0
    mocks.findMany.mockImplementation(async ({ where }) =>
      mocks.rows.filter(
        (row) => row.organizationId === where.organizationId && where.atiLoadId.in.includes(row.atiLoadId)
      )
    )
    mocks.createMany.mockImplementation(async ({ data }) => {
      mocks.rows.push(...data.map((row: any) => ({ ...row, id: `${row.organizationId}-${row.atiLoadId}` })))
      return { count: data.length }
    })
    let ready = 0
    let release!: () => void
    const barrier = new Promise<void>((resolve) => {
      release = resolve
    })
    mocks.search.mockImplementation(async () => {
      ready++
      if (ready === 2) release()
      await barrier
      return {
        loads: [
          {
            id: "ati-shared",
            source: "exchange",
            loading: { location: { city: "Москва" } },
            unloading: { location: { city: "Тверь" } },
          },
        ],
        requests: 1,
        pages: 1,
      }
    })
    const params = { manualMode: true, source: "exchange", fromCityId: 151, token: "mock-token", filters: {} }
    const [a, b] = await Promise.all([
      scanAtiLoads({ ...params, organizationId: "org-a" }),
      scanAtiLoads({ ...params, organizationId: "org-b" }),
    ])
    expect(a).toMatchObject({ success: true, found: 1, count: 1 })
    expect(b).toMatchObject({ success: true, found: 1, count: 1 })
    expect(mocks.rows.map((row) => row.organizationId).sort()).toEqual(["org-a", "org-b"])
  })
})
