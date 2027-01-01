// Only runs against the explicitly guarded disposable PostgreSQL in Actions.
import { randomBytes, randomUUID } from "node:crypto"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { buildTokenPayload, signSessionToken } from "@/lib/auth/token"
import { STAFF_COOKIE } from "@/lib/auth/constants"

const enabled = process.env.V33_CHAIN_DB === "1"
const suite = enabled ? describe : describe.skip
const prefix = `v33-${randomUUID()}`
const org = `${prefix}-org`,
  user = `${prefix}-user`,
  vehicle = `${prefix}-vehicle`,
  session = `${prefix}-session`
const boardId = `${prefix}-board-load`,
  exchangeId = `${prefix}-exchange-load`
const cityIds = [2023333001, 2023333002]
const syntheticDate = "2027-01-04T00:00:00+03:00"
const board = {
  Id: boardId,
  FirstDate: syntheticDate,
  Loading: { CityId: cityIds[0], Latitude: 55.86, Longitude: 38.44 },
  Unloading: { CityId: cityIds[1], Latitude: 56.1, Longitude: 38.9 },
  Distance: 120,
  Cargo: { Weight: 3.2, Volume: 15, CargoType: "тест" },
  Payment: { SumWithNDS: 32300 },
  Transport: { CarType: 1 },
}
const exchange = {
  id: exchangeId,
  loading: {
    firstDate: syntheticDate,
    location: { city: "Ногинск", region: "Московская область", lat: 55.86, lon: 38.44 },
  },
  unloading: { location: { city: "Корюково", region: "Московская область", lat: 56.1, lon: 38.9 } },
  route: { distance: 120 },
  load: { weight: 3.2, volume: 15, cargoType: "тест" },
  rate: { priceNds: 32300 },
  truck: { carTypes: [1] },
}
const observed = { board: 0, exchange: 0 }

suite("v33 disposable PostgreSQL: refresh and scheduled scan to actual planner", () => {
  // The handler, mapping, cache and planner are real. Only the transport to ATI
  // is substituted; the TCP guard forbids all non-loopback network traffic.
  let db: any, cookie: string
  let refresh: typeof import("@/app/api/ati/loads/route").POST
  let cron: typeof import("@/app/api/ati/cron/route").GET
  let plan: typeof import("@/app/api/logist/routing/plan/route").POST
  const url = (path: string) => `http://localhost:3000${path}`
  const request = (path: string, body: unknown) =>
    new NextRequest(url(path), {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  beforeAll(async () => {
    const target = new URL(process.env.DATABASE_URL ?? "postgresql://invalid/invalid")
    if (
      process.env.CI !== "true" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) ||
      target.pathname !== "/scratch_test" ||
      (process.env.DIRECT_URL && process.env.DIRECT_URL !== process.env.DATABASE_URL)
    )
      throw new Error("v33 requires disposable loopback scratch_test")
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-30T07:27:00.000Z"))
    process.env.AUTH_SECRET = randomBytes(32).toString("hex")
    process.env.CRON_SECRET = randomBytes(32).toString("hex")
    vi.stubEnv("ATI_WEBAPI_ENABLED", "1") // test both synthetic sources, no real network
    process.env.OSRM_PUBLIC = "off"
    delete process.env.OSRM_URL
    delete process.env.OSRM_FALLBACK_URLS
    const { PrismaClient } = await import("@prisma/client")
    db = new PrismaClient()
    vi.doMock("@/lib/prisma", () => ({ prisma: db }))
    vi.doMock("server-only", () => ({}))
    vi.doMock("@/lib/ati/http", async (original) => {
      const real = await original<typeof import("@/lib/ati/http")>()
      return {
        ...real,
        atiFetch: async (input: string, init?: RequestInit) => {
          if (input.endsWith("/v2/boards/public/boards/canView")) return Response.json([{ id: "synthetic-board" }])
          if (input.endsWith("/v1.0/loads/search/byboards")) {
            observed.board++
            return Response.json([board])
          }
          if (input.includes("loads.ati.su/webapi/")) {
            observed.exchange++
            const page = JSON.parse(String(init?.body)).page
            return Response.json({ loads: page === 1 ? [exchange] : [], totalItems: 1, rootCount: 1 })
          }
          throw new Error("unexpected provider call in synthetic test")
        },
      }
    })
    const { encryptSecret } = await import("@/lib/ati/secrets")
    await db.organization.create({ data: { id: org, name: "synthetic" } })
    await db.user.create({
      data: {
        id: user,
        organizationId: org,
        name: "Synthetic",
        email: `${user}@example.invalid`,
        passwordHash: "x",
        passwordSalt: "x",
        role: "admin",
        status: "active",
      },
    })
    await db.session.create({
      data: { id: session, userId: user, role: "admin", expiresAt: new Date("2027-01-01T00:00:00Z") },
    })
    cookie = `${STAFF_COOKIE}=${await signSessionToken(buildTokenPayload({ userId: user, role: "admin", kind: "staff", sessionId: session, ttlMs: 3600000 }))}`
    await db.atiConnection.create({
      data: { organizationId: org, tokenEncrypted: encryptSecret("synthetic-token"), status: "active" },
    })
    await db.fleetSettings.create({
      data: {
        organizationId: org,
        baseAddress: "Ногинск, Московская область",
        baseRegion: "Московская область",
        baseLat: 55.86,
        baseLng: 38.44,
        operatingCostPerKm: 5,
      },
    })
    await db.vehicle.create({
      data: {
        id: vehicle,
        organizationId: org,
        plate: prefix,
        type: "тент",
        capacity: 5000,
        volume: 40,
        status: "available",
        fuelConsumptionPer100: 20,
      },
    })
    await db.atiScanConfig.create({
      data: { organizationId: org, cities: "[1]", autoScanInterval: 15, isActive: true },
    })
    await db.atiCity.createMany({
      data: [
        {
          cityId: cityIds[0],
          name: "Ногинск",
          nameKey: "ногинск",
          region: "Московская область",
          lat: 55.86,
          lon: 38.44,
        },
        {
          cityId: cityIds[1],
          name: "Корюково",
          nameKey: "корюково",
          region: "Московская область",
          lat: 56.1,
          lon: 38.9,
        },
      ],
    })
    ;({ POST: refresh } = await import("@/app/api/ati/loads/route"))
    ;({ GET: cron } = await import("@/app/api/ati/cron/route"))
    ;({ POST: plan } = await import("@/app/api/logist/routing/plan/route"))
  }, 60000)
  afterAll(async () => {
    vi.unstubAllEnvs()
    if (db) {
      await db.organization.deleteMany({ where: { id: org } })
      await db.atiCity.deleteMany({ where: { cityId: { in: cityIds } } })
      await db.$disconnect()
    }
    vi.useRealTimers()
    vi.doUnmock("@/lib/prisma")
    vi.doUnmock("@/lib/ati/http")
    vi.doUnmock("server-only")
  }, 60000)
  async function assertPlan() {
    const rows = await db.atiCache.findMany({ where: { organizationId: org } })
    const item = rows.find((r: any) => r.atiLoadId === boardId)
    expect(item, "boards load must actually be in PostgreSQL").toBeTruthy()
    expect(item.weight).toBe(3200)
    expect(item.price).toBe(32300)
    const response = await plan(
      request("/api/logist/routing/plan", {
        source: "ati",
        selectedIds: [boardId],
        vehicleId: vehicle,
        horizonHours: 168,
        start: { city: "Ногинск", point: { lat: 55.86, lng: 38.44 } },
        startRadiusKm: 300,
        detourKm: 150,
        allowOneWay: true,
      })
    )
    const body = await response.json()
    expect(response.status, JSON.stringify(body)).toBe(200)
    const variants = (body.perVehicle ?? []).flatMap((v: any) => v.variants ?? [])
    expect(variants.length, JSON.stringify(body)).toBeGreaterThan(0)
    expect(variants.some((v: any) => v.orderIds.includes(boardId))).toBe(true)
  }
  it("button POST → both simulated sources → cache → route", async () => {
    const response = await refresh(request("/api/ati/loads", {}))
    const body = await response.json()
    expect(response.status, JSON.stringify(body)).toBe(200)
    expect(body.success).toBe(true)
    expect(observed.board).toBeGreaterThan(0)
    expect(observed.exchange).toBeGreaterThan(0)
    expect(await db.atiCache.count({ where: { organizationId: org, atiLoadId: exchangeId } })).toBe(1)
    await assertPlan()
  }, 60000)
  it("scheduled boards endpoint → cache → route; no scheduled webapi expansion", async () => {
    await db.atiCache.deleteMany({ where: { organizationId: org } })
    await db.atiScanConfig.updateMany({ where: { organizationId: org }, data: { lastScanAt: null } })
    const before = observed.exchange
    const response = await cron(
      new NextRequest(url("/api/ati/cron?action=scan_boards"), {
        headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
      })
    )
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200)
    expect(observed.exchange).toBe(before)
    await assertPlan()
  }, 60000)
})
