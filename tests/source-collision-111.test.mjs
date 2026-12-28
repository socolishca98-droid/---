// Characterisation: actual scan/persistence, synthetic inputs, no network.
import test, { beforeEach } from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const root = process.cwd()
const mock = pathToFileURL(path.join(root, "__tests__/__mocks__/prisma-memory.ts")).href
const stubs = {
  "./ati/http":
    'export const ATI_API_BASE="https://invalid.test"; export const atiHeaders=()=>({}); export const atiHttpError=()=>"offline"; export const atiFetch=()=>{throw Error("network forbidden")}',
  "./ati/ati-city-resolver": "export const resolveAtiCities=async()=>new Map()",
  "./geo/geocode": 'export const geocodeAddresses=()=>{throw Error("network forbidden")}',
  "./ati/exchange-client":
    "export const searchExchange=async()=>({loads:globalThis.__sourceFixtures,requests:1,pages:1})",
  "./ati/base-region": "export const regionFromText=()=>null",
}
registerHooks({
  resolve(s, c, next) {
    if (s === "@/lib/prisma") return next(mock, c)
    if (c.parentURL?.endsWith("/lib/ati-client.ts") && stubs[s])
      return next(`data:text/javascript,${encodeURIComponent(stubs[s])}`, c)
    if (s.startsWith("@/")) s = pathToFileURL(path.join(root, s.slice(2))).href
    try {
      return next(s, c)
    } catch (e) {
      if ((s.startsWith(".") || s.startsWith("file:")) && !path.extname(s)) {
        try {
          return next(`${s}.ts`, c)
        } catch {}
      }
      throw e
    }
  },
})
globalThis.fetch = async () => {
  throw Error("network forbidden")
}
const { memoryDb } = await import(mock)
const { scanAtiLoads } = await import("../lib/ati-client.ts")
const { saveCargomartLoads } = await import("../lib/cargomart/persist.ts")
const cm = {
  id: "cargomart:123",
  source: "cargomart",
  loading: { location: { city: "Москва", region: "" }, firstDate: null },
  unloading: { location: { city: "Тула", region: "" }, firstDate: null },
  load: { weight: 5, volume: null, cargoType: null },
  rate: { price: 100, priceNds: null, priceNoNds: 100 },
  route: { distance: null },
  truck: { carTypes: [] },
}
const scan = async (id) => {
  globalThis.__sourceFixtures = [
    {
      id,
      source: "exchange",
      loading: { location: { city: "Москва" }, firstDate: null },
      unloading: { location: { city: "Тула" } },
      route: { distance: 0 },
      load: { weight: 5 },
      rate: { price: 300 },
    },
  ]
  return scanAtiLoads({ token: "synthetic", organizationId: "a", cityIds: [1], source: "exchange", filters: {} })
}
beforeEach(() => memoryDb.reset())
test("ordinary numeric IDs from ATI and Cargomart do not collide", async () => {
  await saveCargomartLoads("a", [cm])
  await scan("123")
  assert.deepEqual(
    memoryDb
      .rows("atiCache")
      .map((r) => r.atiLoadId)
      .sort(),
    ["123", "cargomart:123"]
  )
})
test("unrestricted ATI string matching Cargomart namespace collides in code", async () => {
  await saveCargomartLoads("a", [cm])
  const res = await scan("cargomart:123")
  assert.equal(res.updated, 1)
  assert.equal(memoryDb.rows("atiCache").length, 1)
  assert.equal(memoryDb.rows("atiCache")[0].price, 300)
})
