import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const { mergeLoads, mergeRecentLoads } = await import("../lib/logist-mobile/pool.ts")
const { requestServerPlan } = await import("../lib/routing/client.ts")
const date = "2026-10-22T12:55:00.000Z"
const load = (id, ext, extra = {}) => ({
  id,
  loadId: ext,
  fromCity: "Москва",
  toCity: "Рязань",
  weightKg: 1000,
  volumeM3: 2,
  cargoType: "x",
  priceRub: 1000,
  priceWithNds: null,
  distanceKm: 200,
  firmName: null,
  firmUrl: null,
  contactPhone: null,
  loadingDate: date,
  scannedAt: date,
  status: "new",
  ...extra,
})
const opts = (loads) => ({
  startCity: "Москва",
  startPoint: { lat: 55, lng: 37 },
  loads,
  vehicles: [],
  fuelPriceRubPerL: 70,
})
async function capture(loads, extra = {}) {
  let body
  await requestServerPlan({ ...opts(loads), ...extra }, async (_url, init) => {
    body = JSON.parse(init.body)
    return { ok: true, json: async () => ({ ok: false, message: "synthetic stop" }) }
  })
  return body
}
test("merge keeps the first complete object, not field-level merges", () => {
  const a = load("id", "x", { scannedAt: "2026-10-22T12:00:00.000Z", source: "boards", expiresAt: date }),
    b = load("id", "x", { scannedAt: date, source: "exchange" })
  assert.equal(mergeLoads([a], [b])[0], a)
  assert.equal(mergeRecentLoads([a], [b])[0], b)
  assert.equal(mergeRecentLoads([a], [b])[0].expiresAt, undefined)
})
test("selectedIds are external for cache rows and own order ids for own orders; temporal fields disappear", async () => {
  const body = await capture([
    load("cache-internal", "exchange-external", { source: "exchange", expiresAt: date }),
    load("own-internal", "own-internal", { isOwnOrder: true }),
  ])
  assert.deepEqual(new Set(body.selectedIds), new Set(["exchange-external", "own-internal"]))
  for (const key of ["scannedAt", "expiresAt", "loadingDate", "sourceStatus", "origin"])
    assert.equal(JSON.stringify(body).includes(`"${key}"`), false)
})
test("empty options.loads sends [] rather than omitting selectedIds", async () => {
  assert.deepEqual((await capture([])).selectedIds, [])
})
test("client prioritizes retained IDs and truncates to 200", async () => {
  const rows = Array.from({ length: 201 }, (_, i) => load(`id${i}`, `external${i}`))
  const body = await capture(rows, { keepIds: ["id200"] })
  assert.equal(body.selectedIds.length, 200)
  assert.equal(body.selectedIds[0], "external200")
  assert.ok(!body.selectedIds.includes("external199"))
})
