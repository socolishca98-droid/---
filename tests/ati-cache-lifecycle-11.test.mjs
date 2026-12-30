// Node 22 test-only module hooks: use the real source modules and the project's
// Prisma memory mock; intercept ATI/geocoding imports so no network is possible.
import test, { beforeEach } from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"

process.env.TZ = "UTC"
const root = process.cwd()
const memoryModule = pathToFileURL(path.join(root, "__tests__/__mocks__/prisma-memory.ts")).href
const mocked = {
  "./ati/http":
    'export const ATI_API_BASE="https://invalid.test"; export const atiHeaders=()=>({}); export const atiHttpError=()=>"offline"; export const atiFetch=()=>{throw new Error("network forbidden")}',
  "./ati/ati-city-resolver": "export const resolveAtiCities=async()=>new Map()",
  "./geo/geocode": 'export const geocodeAddresses=()=>{throw new Error("network forbidden")}',
  "./ati/exchange-client":
    "export const searchExchange=async()=>({loads:globalThis.__atiFixtureLoads,requests:1,pages:1})",
  "./ati/base-region": "export const regionFromText=()=>null",
}
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/lib/prisma") return nextResolve(memoryModule, context)
    if (context.parentURL?.endsWith("/lib/ati-client.ts") && mocked[specifier]) {
      return nextResolve(`data:text/javascript,${encodeURIComponent(mocked[specifier])}`, context)
    }
    if (specifier.startsWith("@/")) specifier = pathToFileURL(path.join(root, specifier.slice(2))).href
    try {
      return nextResolve(specifier, context)
    } catch (error) {
      if ((specifier.startsWith(".") || specifier.startsWith("file:")) && !path.extname(specifier)) {
        try {
          return nextResolve(`${specifier}.ts`, context)
        } catch {
          /* rethrow original */
        }
      }
      throw error
    }
  },
})
// All real fetch calls are forbidden, even if a dependency changes later.
globalThis.fetch = async () => {
  throw new Error("network forbidden")
}
const { memoryDb, prisma } = await import(memoryModule)
const { scanAtiLoads, getAtiCache, cleanExpiredCache } = await import("../lib/ati-client.ts")
const { saveCargomartLoads } = await import("../lib/cargomart/persist.ts")
const { orderFromAtiRow, placeFromCity, cityKey } = await import("../lib/routing/adapter.ts")

const NOW = "2026-10-22T12:55:00.000Z"
const fixedNow = new Date(NOW).getTime()
const params = { token: "synthetic", organizationId: "org-a", cityIds: [88], source: "exchange", filters: {} }
const load = (firstDate, id = "a") => ({
  id,
  source: "exchange",
  loading: { location: { city: "Тутаев", region: "Ярославская область" }, firstDate },
  unloading: { location: { city: "Москва" } },
  route: { distance: 250 },
  load: { weight: 5 },
  rate: { price: 12000 },
})
const scan = async (loads, org = "org-a") => {
  globalThis.__atiFixtureLoads = loads
  const result = await scanAtiLoads({ ...params, organizationId: org })
  assert.equal(result.success, true)
  return result
}
const row = (id = "a", org = "org-a") =>
  memoryDb.rows("atiCache").find((r) => r.atiLoadId === id && r.organizationId === org)
const seed = (overrides = {}) =>
  memoryDb.insert("atiCache", {
    id: "db-a",
    organizationId: "org-a",
    atiLoadId: "a",
    status: "new",
    routeFrom: "Тутаев",
    routeTo: "Москва",
    loadingDate: new Date("2026-10-20T00:00:00Z"),
    scannedAt: new Date("2026-10-21T00:00:00Z"),
    expiresAt: new Date("2026-10-22T00:00:00Z"),
    rawJson: "{}",
    price: 5000,
    firmId: null,
    ...overrides,
  })
const iso = (v) => (v == null ? null : v.toISOString())
beforeEach((t) => {
  memoryDb.reset()
  globalThis.__atiFixtureLoads = []
  t.mock.timers.enable({ apis: ["Date"], now: fixedNow })
})

for (const [name, value, expected] of [
  ["correct", "2026-10-23T08:00:00Z", "2026-10-23T08:00:00.000Z"],
  ["missing", undefined, null],
  ["null", null, null],
  ["empty", "", null],
  ["invalid", "not-a-date", null],
  ["invalid calendar day", "2026-02-30T00:00:00Z", null],
  ["invalid numeric timestamp", 1, null],
  ["invalid numeric string", "1", null],
  ["past", "2026-10-19T00:00:00Z", "2026-10-19T00:00:00.000Z"],
  ["future", "2026-11-02T00:00:00Z", "2026-11-02T00:00:00.000Z"],
  ["UTC offset", "2026-10-23T03:00:00+03:00", "2026-10-23T00:00:00.000Z"],
]) {
  test(`ATI create: ${name} loading date`, async () => {
    await scan([load(value)])
    assert.equal(iso(row().loadingDate), expected)
    assert.equal(row().unloadingDate ?? null, null)
    assert.ok(Number.isFinite(row().expiresAt.getTime()))
    assert.equal(iso(row().scannedAt), NOW)
  })
}

test("ATI rediscovery changes a valid date and rate without touching another organisation", async () => {
  seed({ contactPhone: "manual", firmId: "firm" })
  seed({ id: "db-b", organizationId: "org-b", price: 2000, loadingDate: new Date("2026-10-18T00:00:00Z") })
  const item = load("2026-10-25T00:00:00Z")
  item.firm = { id: "firm" }
  item.rate.price = 15000
  await scan([item])
  assert.equal(iso(row().loadingDate), "2026-10-25T00:00:00.000Z")
  assert.equal(row().price, 15000)
  assert.equal(row().contactPhone, "manual")
  assert.equal(row("a", "org-b").price, 2000)
  assert.equal(iso(row("a", "org-b").loadingDate), "2026-10-18T00:00:00.000Z")
})

for (const [name, input] of [
  ["absent", undefined],
  ["null", null],
  ["empty", ""],
  ["invalid", "invalid"],
  ["invalid calendar day", "2026-02-30T00:00:00Z"],
]) {
  test(`ATI rediscovery: ${name} date does not overwrite earlier date`, async () => {
    seed()
    await scan([load(input)])
    assert.equal(iso(row().loadingDate), "2026-10-20T00:00:00.000Z")
    assert.equal(iso(row().scannedAt), NOW)
    assert.equal(iso(row().expiresAt), "2026-10-22T00:00:00.000Z")
  })
}

test("ATI rediscovery does not revive rejected or modify taken status", async () => {
  seed({ status: "rejected" })
  seed({ id: "db-t", atiLoadId: "t", status: "taken" })
  const result = await scan([load("2026-10-25T00:00:00Z"), load("2026-10-25T00:00:00Z", "t")])
  assert.equal(result.updated, 0)
  assert.equal(row().status, "rejected")
  assert.equal(row("t").status, "taken")
  assert.equal(iso(row().scannedAt), "2026-10-21T00:00:00.000Z")
})

test("identical ATI IDs remain separate per organisation", async () => {
  await scan([load(undefined)], "org-a")
  await scan([load("2026-10-25T00:00:00Z")], "org-b")
  assert.equal(memoryDb.rows("atiCache").length, 2)
  assert.equal(row().loadingDate, null)
  assert.equal(iso(row("a", "org-b").loadingDate), "2026-10-25T00:00:00.000Z")
})

test("read and local contact edit do not change observation time or expiry", async () => {
  seed()
  await getAtiCache({ organizationId: "org-a" })
  await prisma.atiCache.updateMany({ where: { id: "db-a", organizationId: "org-a" }, data: { contactPhone: "manual" } })
  assert.equal(iso(row().scannedAt), "2026-10-21T00:00:00.000Z")
  assert.equal(iso(row().expiresAt), "2026-10-22T00:00:00.000Z")
})

test("ATI rediscovery with an old start currently yields an already expired TTL", async () => {
  seed()
  await scan([load("2026-10-19T00:00:00Z")])
  assert.equal(iso(row().scannedAt), NOW)
  assert.equal(iso(row().expiresAt), "2026-10-21T00:00:00.000Z")
})

test("cleanup preserves the boundary and handled statuses, deletes new only after TTL", async () => {
  seed({ id: "before", atiLoadId: "before", expiresAt: new Date(fixedNow + 1) })
  seed({ id: "equal", atiLoadId: "equal", expiresAt: new Date(fixedNow) })
  seed({ id: "after", atiLoadId: "after", expiresAt: new Date(fixedNow - 1) })
  seed({ id: "rejected", atiLoadId: "rejected", status: "rejected", expiresAt: new Date(fixedNow - 1) })
  seed({ id: "taken", atiLoadId: "taken", status: "taken", expiresAt: new Date(fixedNow - 1) })
  const result = await cleanExpiredCache()
  assert.equal(result.deletedNew, 1)
  assert.ok(row("before"))
  assert.ok(row("equal"))
  assert.equal(row("after"), undefined)
  assert.equal(row("rejected").status, "rejected")
  assert.equal(row("taken").status, "taken")
})

test("missing cached loading date remains unknown in server adapter", async () => {
  await scan([load(undefined)])
  const places = new Map([
    [cityKey(row().routeFrom), placeFromCity({ city: "Тутаев", lat: 57.86, lng: 39.53 })],
    [cityKey("Москва"), placeFromCity({ city: "Москва", lat: 55.75, lng: 37.62 })],
  ])
  const { order } = orderFromAtiRow(row(), places)
  assert.ok(order)
  assert.deepEqual(order.window.pickup, {})
})

const cargomartLoad = (firstDate, unloading = null) => ({
  id: "cargomart:a",
  source: "cargomart",
  loading: { location: { city: "Москва", region: "" }, firstDate },
  unloading: { location: { city: "Тула", region: "" }, firstDate: unloading },
  load: { weight: 5, volume: 10, cargoType: "test" },
  rate: { price: 12000, priceNds: null, priceNoNds: null },
  route: { distance: 180 },
  truck: { carTypes: [] },
})
for (const [name, date] of [
  ["missing", undefined],
  ["null", null],
  ["empty", ""],
  ["invalid", "broken"],
  ["invalid calendar day", "2026-02-30T00:00:00Z"],
]) {
  test(`Cargomart create: ${name} loading date remains unknown`, async () => {
    await saveCargomartLoads("org-a", [cargomartLoad(date)])
    const cached = row("cargomart:a")
    assert.equal(cached.loadingDate, null)
    assert.equal(cached.unloadingDate, null)
    assert.equal(iso(cached.expiresAt), "2026-10-24T12:55:00.000Z")
  })
}

test("Cargomart preserves valid loading and unloading times with offset", async () => {
  await saveCargomartLoads("org-a", [cargomartLoad("2026-10-23T03:00:00+03:00", "2026-10-24T03:00:00+03:00")])
  const cached = row("cargomart:a")
  assert.equal(iso(cached.loadingDate), "2026-10-23T00:00:00.000Z")
  assert.equal(iso(cached.unloadingDate), "2026-10-24T00:00:00.000Z")
})

test("unknown ATI date still gives finite existing fallback TTL, not 1970", async () => {
  await scan([load(undefined)])
  assert.equal(row().loadingDate, null)
  assert.equal(iso(row().expiresAt), "2026-10-24T12:55:00.000Z")
})

test("future ATI date gives a finite TTL under the existing policy", async () => {
  await scan([load("2026-11-02T00:00:00Z")])
  assert.equal(iso(row().expiresAt), "2026-11-04T00:00:00.000Z")
})

test("Cargomart rediscovery leaves existing row and observation untouched", async () => {
  await saveCargomartLoads("org-a", [cargomartLoad("2026-10-23T03:00:00Z")])
  const before = { ...row("cargomart:a") }
  const result = await saveCargomartLoads("org-a", [cargomartLoad("2026-10-25T03:00:00Z")])
  assert.equal(result.updated, 0)
  assert.deepEqual(row("cargomart:a"), before)
})

test(
  "observation-based TTL for rediscovery awaits policy decision",
  { skip: "retention and future-load policy not approved" },
  async () => {
    seed()
    await scan([load("2026-10-19T00:00:00Z")])
    assert.equal(iso(row().expiresAt), "2026-10-24T12:55:00.000Z")
  }
)

test(
  "same observation-based TTL for create and update awaits policy decision",
  { skip: "retention and future-load policy not approved" },
  async () => {
    await scan([load("2026-10-19T00:00:00Z", "created")])
    seed()
    await scan([load("2026-10-19T00:00:00Z")])
    assert.equal(iso(row("created").expiresAt), "2026-10-24T12:55:00.000Z")
    assert.equal(iso(row().expiresAt), "2026-10-24T12:55:00.000Z")
  }
)

test("Cargomart invalid unloading date is not normalized into another day", async () => {
  await saveCargomartLoads("org-a", [cargomartLoad("2026-10-23T00:00:00Z", "2026-02-30T00:00:00Z")])
  assert.equal(row("cargomart:a").unloadingDate, null)
})

test("cleanup ages imported and expired by strict scannedAt boundaries", async () => {
  const day = 24 * 60 * 60 * 1000
  seed({ id: "i-equal", atiLoadId: "i-equal", status: "imported", scannedAt: new Date(fixedNow - 7 * day) })
  seed({ id: "i-old", atiLoadId: "i-old", status: "imported", scannedAt: new Date(fixedNow - 7 * day - 1) })
  seed({ id: "e-equal", atiLoadId: "e-equal", status: "expired", scannedAt: new Date(fixedNow - 30 * day) })
  seed({ id: "e-old", atiLoadId: "e-old", status: "expired", scannedAt: new Date(fixedNow - 30 * day - 1) })
  const result = await cleanExpiredCache()
  assert.equal(result.markedExpired, 1)
  assert.equal(result.deletedExpired, 1)
  assert.equal(row("i-equal").status, "imported")
  assert.equal(row("i-old").status, "expired")
  assert.ok(row("e-equal"))
  assert.equal(row("e-old"), undefined)
})

test("leap day remains valid", async () => {
  await scan([load("2028-02-29T03:00:00+03:00")])
  assert.equal(iso(row().loadingDate), "2028-02-29T00:00:00.000Z")
})

test("ATI persistence does not invent an unloading date even if supplied", async () => {
  const item = load("2026-10-23T00:00:00Z")
  item.unloading.firstDate = "2026-10-24T00:00:00Z"
  await scan([item])
  assert.equal(row().unloadingDate ?? null, null)
})

test("ATI list omits historical phone/name without deleting stored value", async () => {
  seed({ contactPhone: "+70000000001", contactName: "synthetic", expiresAt: new Date("2026-10-24T12:55:00Z") })
  const result = await getAtiCache({ organizationId: "org-a" })
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].contactPhone, null)
  assert.equal(result.items[0].contactName, null)
  assert.equal(row().contactPhone, "+70000000001")
})
