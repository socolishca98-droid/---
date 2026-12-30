import "./helpers/ts-resolver.mjs"
// Same three-load SQL fixture and plan handler, with an in-memory repository.
// No PostgreSQL, external HTTP, OSRM or ATI. This characterizes the existing
// planner; it does not claim to test the SQL transaction or real network.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks, stripTypeScriptTypes } from "node:module"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { pathToFileURL } from "node:url"
import path from "node:path"
const memory = pathToFileURL(path.resolve("__tests__/__mocks__/prisma-memory.ts")).href
const stubs = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200}}}`,
  "@/lib/api-auth": `export async function requireStaffAuth(){return {user:{id:'api-staff',role:'logist',organizationId:'api-org'}}}`,
  "@/lib/sentry": `export function captureRouteError(_label,error){console.error(error)}`,
}
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "@/lib/prisma") return next(memory, ctx)
    if (stubs[spec]) return next("data:text/javascript," + encodeURIComponent(stubs[spec]), ctx)
    if (spec.startsWith("@/")) spec = pathToFileURL(path.resolve(spec.slice(2))).href
    return next(spec, ctx)
  },
  load(url, ctx, next) {
    if (url === memory)
      return {
        format: "module",
        shortCircuit: true,
        source: stripTypeScriptTypes(readFileSync(fileURLToPath(url), "utf8"), { mode: "transform", sourceUrl: url }),
      }
    return next(url, ctx)
  },
})
process.env.OSRM_PUBLIC = "off"
delete process.env.OSRM_URL
delete process.env.OSRM_FALLBACK_URLS
globalThis.fetch = async () => {
  throw Error("external network forbidden")
}
const { memoryDb } = await import(memory)
const { POST } = await import("../app/api/logist/routing/plan/route.ts")
const loads = [
  { id: "api-nn", from: "Ярославль", to: "Нижний Новгород", weight: 4000, volume: 15, price: 75000 },
  { id: "api-kzn", from: "Ярославль", to: "Казань", weight: 5000, volume: 20, price: 115000 },
  { id: "api-home", from: "Казань", to: "Ярославль", weight: 8000, volume: 30, price: 120000 },
]
const body = {
  source: "ati",
  selectedIds: loads.map((x) => x.id),
  poolLimit: 3,
  horizonHours: 180,
  vehicleId: "api-truck",
  start: { city: "Ярославль", point: { lat: 57.626, lng: 39.884 } },
  startRadiusKm: 100,
  detourKm: 150,
}
function seed(ttl = 86400000) {
  memoryDb.reset()
  memoryDb.insert("fleetSettings", {
    organizationId: "api-org",
    baseAddress: "Ярославль",
    baseRegion: "Ярославская область",
    baseLat: 57.626,
    baseLng: 39.884,
    operatingCostPerKm: 20,
    operatingCostIncludesDriver: true,
  })
  memoryDb.insert("vehicle", {
    id: "api-truck",
    organizationId: "api-org",
    plate: "ТЕСТ",
    type: "тент",
    capacity: 10000,
    volume: 40,
    fuelConsumptionPer100: 22,
    status: "available",
    archivedAt: null,
  })
  for (const [cityId, name, region, lat, lon] of [
    [76, "Ярославль", "Ярославская область", 57.626, 39.884],
    [52, "Нижний Новгород", "Нижегородская область", 56.3269, 44.0059],
    [16, "Казань", "Республика Татарстан", 55.7963, 49.1088],
  ])
    memoryDb.insert("atiCity", { cityId, name, region, lat, lon, nameKey: name.toLowerCase() })
  for (const load of loads)
    memoryDb.insert("atiCache", {
      id: load.id,
      organizationId: "api-org",
      atiLoadId: load.id,
      routeFrom: load.from,
      routeTo: load.to,
      weight: load.weight,
      volume: load.volume,
      truckType: "тент",
      price: load.price,
      priceStatus: "CONFIRMED",
      status: "new",
      scannedAt: new Date(),
      expiresAt: new Date(Date.now() + ttl),
      loadingDate: null,
      unloadingDate: null,
      rawJson: null,
      distance: null,
      firmId: null,
      firmName: null,
      contactPhone: null,
      priceRaw: null,
      priceType: null,
    })
}
test("SQL fixture: characterize each cargo and expose incomplete search without a database", async () => {
  seed()
  const response = await POST({ json: async () => body })
  assert.equal(response.status, 200, JSON.stringify(response.body))
  assert.equal(response.body.ok, true, JSON.stringify(response.body))
  const entry = response.body.perVehicle[0]
  const variants = entry.variants.map((x) => ({
    model: x.model,
    orderIds: x.orderIds,
    capacity: x.capacity,
    stops: x.stops
      .filter((stop) => stop.orderId)
      .map((stop) => ({ kind: stop.kind, orderId: stop.orderId, startAt: stop.startAt })),
  }))
  const diagnosis = loads.map((load) => ({
    id: load.id,
    inVariants: variants.filter((x) => x.orderIds.includes(load.id)).length,
    rejected: entry.rejected.filter((x) => x.orderId === load.id),
    unpriced: entry.unpriced.filter((x) => x.orderId === load.id),
  }))
  const target = variants.some(
    (x) =>
      x.orderIds.includes("api-home") &&
      x.capacity.some((leg) => leg.items.includes("api-nn") && leg.items.includes("api-kzn"))
  )
  console.log("MEMORY-SQL-FIXTURE", JSON.stringify({ diagnosis, variants, target, stats: entry.stats }))
  assert.equal(diagnosis.length, 3)
  assert.ok(variants.length > 0)
  for (const cargo of diagnosis)
    assert.ok(cargo.inVariants > 0 || cargo.rejected.length > 0 || cargo.unpriced.length > 0, JSON.stringify(cargo))
})

test("diagnostic only: longer cache retention compared to original 24-hour fixture", async () => {
  seed(8 * 86400000)
  const response = await POST({ json: async () => body })
  assert.equal(response.status, 200)
  assert.equal(response.body.ok, true)
  const entry = response.body.perVehicle[0]
  const target = entry.variants.find(
    (x) =>
      x.orderIds.includes("api-home") &&
      x.capacity.some((leg) => leg.items.includes("api-nn") && leg.items.includes("api-kzn"))
  )
  console.log(
    "MEMORY-LONG-TTL",
    JSON.stringify({
      target: !!target,
      rejected: entry.rejected,
      orderIds: entry.variants.map((x) => x.orderIds),
      homePickup: target?.stops.find((s) => s.kind === "load" && s.orderId === "api-home")?.startAt,
    })
  )
  assert.ok(target, "diagnostic long retention must reproduce the requested plan")
})

test("flagged TTL warning for rejected candidate does not add it to any plan", async () => {
  const old = process.env.ROUTE_LOGIST_ACTIONS
  try {
    process.env.ROUTE_LOGIST_ACTIONS = "1"
    seed()
    const response = await POST({ json: async () => body })
    assert.equal(response.body.ok, true)
    const entry = response.body.perVehicle[0]
    assert.ok(entry.variants.every((p) => !p.orderIds.includes("api-home")))
    const action = response.body.actions.find(
      (x) => x.orderId === "api-home" && /Перепроверить груз перед погрузкой/.test(x.what)
    )
    assert.ok(action, JSON.stringify(response.body.actions))
    assert.match(action.what, /срок актуальности/)
    assert.equal(action.netIfDone, null)
  } finally {
    if (old === undefined) delete process.env.ROUTE_LOGIST_ACTIONS
    else process.env.ROUTE_LOGIST_ACTIONS = old
  }
})
