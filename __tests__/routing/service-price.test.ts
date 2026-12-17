import { beforeEach, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ ati: vi.fn(), orders: vi.fn(), fleet: vi.fn(), quote: vi.fn() }))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    fleetSettings: {
      findFirst: vi.fn(async () => ({
        baseAddress: "Ярославль",
        baseLat: 57.62,
        baseLng: 39.88,
        baseRegion: "Ярославская область",
      })),
    },
    atiCache: { findMany: m.ati },
    order: { findMany: m.orders },
    vehicle: {
      findMany: vi.fn(async () => [
        {
          id: "v1",
          organizationId: "org-a",
          plate: "A",
          type: "тент",
          capacity: 5000,
          volume: 30,
          status: "available",
        },
      ]),
    },
  },
}))
vi.mock("@/lib/org", () => ({ scopedWhere: (organizationId: string, where = {}) => ({ ...where, organizationId }) }))
vi.mock("@/lib/pricing/service", () => ({ quoteMany: m.quote }))
vi.mock("@/lib/routing/index", () => ({ planFleet: m.fleet }))
vi.mock("@/lib/routing/geo/places", () => ({
  regionOfCity: vi.fn(),
  loadPlaces: vi.fn(async (names: string[]) => ({
    places: new Map(
      names.map((name, index) => [
        name.toLowerCase(),
        {
          id: name,
          city: name,
          region: "Ярославская область",
          point: { lat: 57 + index * 0.1, lng: 39 },
          timeZone: "Europe/Moscow",
        },
      ])
    ),
    statuses: new Map(),
    unresolved: [],
    geocoded: [],
    stats: {},
  })),
}))
import { planForOrganisation } from "@/lib/routing/service"

beforeEach(() => {
  vi.clearAllMocks()
  const project =
    (row: Record<string, unknown>) =>
    async ({ select }: { select: Record<string, boolean> }) => [
      Object.fromEntries(Object.keys(select).map((key) => [key, row[key] ?? null])),
    ]
  m.ati.mockImplementation(
    project({
      atiLoadId: "ati-1",
      organizationId: "org-a",
      routeFrom: "Ярославль",
      routeTo: "Тутаев",
      weight: 2000,
      volume: 10,
      price: 40000,
      priceStatus: "ESTIMATED",
      priceRaw: "40000",
    })
  )
  m.orders.mockImplementation(
    project({
      id: "order-1",
      organizationId: "org-a",
      routeFrom: "Тутаев",
      routeTo: "Ярославль",
      distance: 50,
      weight: 2000,
      volume: 10,
      price: 30000,
      priceStatus: "UNKNOWN",
      loadingType: "other",
    })
  )
  m.quote.mockResolvedValue(new Map())
  m.fleet.mockResolvedValue({ organisationId: "org-a", perVehicle: [], plans: [], validations: [], stats: {} })
})

it("статус и исходная стоимость доходят из БД до ядра без превращения оценки в подтверждённую ставку", async () => {
  await planForOrganisation({ organisationId: "org-a", source: "both" })
  expect(m.ati.mock.calls[0][0].select).toMatchObject({ priceStatus: true, priceRaw: true })
  expect(m.orders.mock.calls[0][0].select).toMatchObject({ priceStatus: true })
  const orders = m.fleet.mock.calls[0][0].orders
  expect(orders.find((o: { id: string }) => o.id === "ati-1").rate.status).toBe("ESTIMATED")
  expect(orders.find((o: { id: string }) => o.id === "order-1").rate.status).toBe("UNKNOWN")
  expect(m.quote).not.toHaveBeenCalled()
})

it("явно согласованная ставка заменяет оценку только для закреплённого груза", async () => {
  await planForOrganisation({
    organisationId: "org-a",
    source: "both",
    keepIds: ["ati-1"],
    agreedPrices: [
      { id: "ati-1", amount: 125000 },
      { id: "order-1", amount: 200000 },
    ],
  })
  const orders = m.fleet.mock.calls[0][0].orders
  expect(orders.find((o: { id: string }) => o.id === "ati-1").rate).toMatchObject({
    amount: 125000,
    status: "CONFIRMED",
    basis: "perTrip",
  })
  expect(orders.find((o: { id: string }) => o.id === "order-1").rate.status).toBe("UNKNOWN")
  expect(m.quote).not.toHaveBeenCalled()
})
