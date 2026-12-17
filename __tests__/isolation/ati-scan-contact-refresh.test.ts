import { beforeEach, expect, it, vi } from "vitest"
import { memoryDb } from "../__mocks__/prisma-memory"
import { cid, seedWorld } from "./helpers"
import { scanAtiLoads } from "@/lib/ati-client"

const scanMock = vi.hoisted(() => vi.fn())
vi.mock("@/lib/ati/exchange-client", () => ({ searchExchange: scanMock }))

beforeEach(() => {
  memoryDb.reset()
  scanMock.mockReset()
})
it("новый собственник груза заменяет прежнего и не наследует его телефон другой организации", async () => {
  const world = seedWorld()
  const a = cid("cargoA"),
    b = cid("cargoB")
  for (const [id, organizationId] of [
    [a, world.orgA],
    [b, world.orgB],
  ]) {
    memoryDb.insert("atiCache", {
      id,
      organizationId,
      atiLoadId: "same-load",
      firmId: "old-firm",
      firmName: "Старая фирма",
      routeFrom: "Ярославль",
      routeTo: "Москва",
      contactName: "Старый контакт",
      contactPhone: "+79160000001",
      rawJson: JSON.stringify({ source: "exchange", contactId: null }),
      status: "new",
      scannedAt: new Date("2026-01-01"),
      expiresAt: new Date("2030-01-01"),
    })
  }
  scanMock.mockResolvedValue({
    loads: [
      {
        id: "same-load",
        source: "exchange",
        firm: { id: "new-firm", name: "Новая фирма" },
        loading: { location: { city: "Ярославль" } },
        unloading: { location: { city: "Москва" } },
        route: { distance: 300 },
        load: { weight: 5 },
        rate: { price: 60000 },
        truck: { carTypes: [] },
      },
    ],
    requests: 1,
    totalItems: 1,
    pages: 1,
    flags: {},
  })
  const result = await scanAtiLoads({
    token: "test",
    organizationId: world.orgA,
    manualMode: true,
    source: "exchange",
    fromCityId: 88,
    filters: {},
  })
  expect(result.success).toBe(true)
  expect(memoryDb.find("atiCache", a)).toMatchObject({
    firmId: "new-firm",
    firmName: "Новая фирма",
    contactPhone: null,
    contactName: null,
  })
  expect(memoryDb.find("atiCache", b)).toMatchObject({ firmId: "old-firm", contactPhone: "+79160000001" })
})
