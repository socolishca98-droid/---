import { describe, expect, it } from "vitest"
import { requestServerPlan } from "@/lib/routing/client"
import type { BuildRouteOptions } from "@/lib/logist-mobile/route-builder"

// Baseline body is from requestServerPlan at 2f8e6ee:lib/routing/client.ts:156–181.
// This observes the real builder's fetch argument; it is not a browser test.
describe("unchecked contact filter", () => {
  it("sends the baseline body, then changes only the filter for a single selected load", async () => {
    const options: BuildRouteOptions = {
      startCity: "Ярославль",
      startPoint: { lat: 57.626, lng: 39.884 },
      loads: [
        {
          id: "local",
          loadId: "external",
          fromCity: "Ярославль",
          toCity: "Москва",
          weightKg: 1000,
          volumeM3: 5,
          cargoType: null,
          priceRub: 10000,
          priceWithNds: null,
          distanceKm: 250,
          firmName: null,
          firmUrl: null,
          contactPhone: "+79001112233",
          loadingDate: null,
          status: "new",
          bodyOverride: true,
        },
      ],
      vehicles: [{ id: "v1", plate: "test" }],
      vehicleId: "v1",
      fuelPriceRubPerL: 70,
      keepIds: ["local"],
      excludeIds: [],
      agreedPrices: { local: 12000 },
      returnCity: "Москва",
      returnPoint: { lat: 55.7558, lng: 37.6173 },
    } as BuildRouteOptions & { vehicleId: string }
    const capture = async (contactableOnly?: boolean) => {
      let sent: unknown
      const fakeFetch = (async (_input: unknown, init?: RequestInit) => {
        sent = JSON.parse(String(init?.body))
        return new Response(JSON.stringify({ message: "fixture" }), { status: 400 })
      }) as typeof fetch
      await requestServerPlan({ ...options, contactableOnly }, fakeFetch)
      return sent
    }
    const baseline = {
      contactableOnly: false,
      selectedIds: ["external"],
      bodyOverrideIds: ["external"],
      start: { city: "Ярославль", point: { lat: 57.626, lng: 39.884 } },
      destination: { city: "Москва", point: { lat: 55.7558, lng: 37.6173 } },
      startRadiusKm: 300,
      detourKm: 150,
      allowOneWay: false,
      source: "both",
      poolLimit: 1,
      horizonHours: 72,
      excludeIds: [],
      keepIds: ["external"],
      agreedPrices: [{ id: "external", amount: 12000 }],
      vehicleId: "v1",
    }
    expect(await capture()).toEqual(baseline)
    expect(await capture(false)).toEqual(baseline)
    expect(await capture(true)).toEqual({ ...baseline, contactableOnly: true })
  })
})
