import { expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { memoryDb } from "../__mocks__/prisma-memory"
import { jsonOf, makeRequest, seedWorld, sessionCookie } from "./helpers"
import { POST as planPost } from "@/app/api/logist/routing/plan/route"
import { compareHttpBodies } from "../../scripts/real-env-oldschema-http.mjs"
import { variantsFromServer } from "@/lib/routing/view"

it("v20 offline isolation reproduction of v19 plan fixture (not PostgreSQL)", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-28T10:00:00.000Z"))
  process.env.OSRM_PUBLIC = "off"
  delete process.env.OSRM_URL
  delete process.env.OSRM_FALLBACK_URLS
  try {
    const world = seedWorld()
    memoryDb.find("route", world.routeA)!.status = "completed"
    Object.assign(memoryDb.find("fleetSettings", world.settingsA)!, {
      baseAddress: "Ярославль",
      baseRegion: "Ярославская область",
      baseLat: 57.626,
      baseLng: 39.884,
      operatingCostPerKm: 20,
    })
    Object.assign(memoryDb.find("vehicle", world.vehicleA)!, {
      type: "тент",
      capacity: 10000,
      volume: 40,
      status: "available",
      fuelConsumptionPer100: 22,
    })
    for (const [cityId, name, region, lat, lon] of [
      [76, "Ярославль", "Ярославская область", 57.626, 39.884],
      [52, "Нижний Новгород", "Нижегородская область", 56.3269, 44.0059],
    ] as const)
      memoryDb.insert("atiCity", { cityId, name, region, lat, lon, nameKey: name.toLowerCase() })
    memoryDb.insert("atiCache", {
      id: "v16-cache",
      organizationId: world.orgA,
      atiLoadId: "v16-cache",
      routeFrom: "Ярославль",
      routeTo: "Нижний Новгород",
      distance: 360,
      weight: 4000,
      volume: 15,
      truckType: "тент",
      price: 75000,
      priceStatus: "CONFIRMED",
      status: "new",
      scannedAt: new Date(),
      expiresAt: new Date(Date.now() + 8 * 86400000),
    })
    const cookie = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
    const response = await planPost(
      makeRequest("POST", "/api/logist/routing/plan", {
        cookie,
        body: {
          source: "ati",
          selectedIds: ["v16-cache"],
          vehicleId: world.vehicleA,
          start: { city: "Ярославль", point: { lat: 57.626, lng: 39.884 } },
          startRadiusKm: 100,
          detourKm: 150,
        },
      })
    )
    const value = await jsonOf(response)
    expect(response.status).toBe(200)
    const baseline = JSON.parse(readFileSync("tests/fixtures/route-plan-baseline-2f8e6ee-fixed.json", "utf8"))
    const row = (v: unknown) => ({
      method: "POST",
      path: "/api/logist/routing/plan",
      status: 200,
      response: { kind: "json", value: v },
    })
    const diff = compareHttpBodies([row(value)], [row(baseline)])
    console.log("V20_OFFLINE_PLAN_DIFFERENCES_RAW", diff.different[0]?.diffs.length ?? 0)
    const allowlist = JSON.parse(readFileSync("docs/route-builder-additive-fields.json", "utf8"))
    const golden = compareHttpBodies([row(value)], [row(baseline)], { allowlist })
    console.log(
      "V20_OFFLINE_GOLDEN_DIFFERENCES",
      golden.different[0]?.diffs.length ?? 0,
      JSON.stringify(golden.different)
    )
    expect(golden.different).toEqual([])
    const selected = value.perVehicle[0].recommended
    expect(selected.id.replace(world.vehicleA, "v16-vehicle")).toBe(baseline.perVehicle[0].recommended.id)
    const loads = [
      {
        id: "v16-cache",
        loadId: "v16-cache",
        fromCity: "Ярославль",
        toCity: "Нижний Новгород",
        weightKg: 4000,
        volumeM3: 15,
        cargoType: null,
        priceRub: 75000,
        priceWithNds: null,
        distanceKm: 360,
        firmName: null,
        firmUrl: null,
        contactPhone: null,
        loadingDate: null,
        status: "new",
      },
    ]
    const params = {
      loads,
      vehicles: [{ id: "v16-vehicle", plate: "TEST", capacity: 10000, volume: 40 }],
      startCity: "Ярославль",
      startPoint: { lat: 57.626, lng: 39.884 },
      maxHours: 72,
    }
    const views = variantsFromServer(baseline, params)
    expect(views.length).toBeGreaterThan(0)
    expect(views[0].route.totalRevenue).toBe(baseline.perVehicle[0].recommended.economics.revenue)
    expect(views[0].route.economicsDetails?.segments.length).toBeGreaterThan(0)
  } finally {
    vi.useRealTimers()
  }
})
