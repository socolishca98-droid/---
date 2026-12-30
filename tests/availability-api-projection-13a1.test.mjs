// Real getAtiCache and GET handler; fake auth, Prisma, no network.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const memory = pathToFileURL(path.join(process.cwd(), "__tests__/__mocks__/prisma-memory.ts")).href
const routeStubs = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200}}}`,
  "@/lib/auth/session": `export async function requireStaff(){return globalThis.__denyAuth?{ok:false,response:{status:401}}:{ok:true,value:{organizationId:'a'}}}`,
  "@/lib/org": `export function requireOrganization(){return globalThis.__denyOrg?{ok:false,response:{status:403}}:{ok:true,organizationId:'a'}};export function scopedWhere(id,x){return {organizationId:id,...x}}`,
  "@/lib/ati/connection": `export async function getActiveAtiToken(){return {ok:false}}`,
  "@/lib/ati/scan-profile": `export function isProfileDue(){return false};export function parseProfileCities(){return []}`,
  "@/lib/ati/scan-schedule": `export async function getDueScanProfiles(){return {active:[]}};export async function markProfileScanned(){};export function scanParamsForProfile(){return {}}`,
  "@/lib/ati/base-region": `export async function regionOfBaseAddress(){return globalThis.__testBaseRegion??null}`,
  "@/lib/pricing/service": `export async function quoteMany(){return new Map()}`,
}
const atiStubs = {
  "./ati/http": `export const ATI_API_BASE='https://invalid.test';export const atiHeaders=()=>({});export const atiHttpError=()=>'';export const atiFetch=()=>{throw Error('network disabled')}`,
  "./ati/ati-city-resolver": `export async function resolveAtiCities(){return new Map()}`,
  "./geo/geocode": `export async function geocodeAddresses(){throw Error('network disabled')}`,
  "./ati/exchange-client": `export async function searchExchange(){throw Error('network disabled')}`,
  "./ati/base-region": `export const regionFromText=()=>null`,
}
registerHooks({
  resolve(s, c, next) {
    if (s === "@/lib/prisma") return next(memory, c)
    if (routeStubs[s]) return next("data:text/javascript," + encodeURIComponent(routeStubs[s]), c)
    if (c.parentURL?.endsWith("/lib/ati-client.ts") && atiStubs[s])
      return next("data:text/javascript," + encodeURIComponent(atiStubs[s]), c)
    if (s.startsWith("@/")) s = pathToFileURL(path.join(process.cwd(), s.slice(2))).href
    try {
      return next(s, c)
    } catch (e) {
      if ((s.startsWith(".") || s.startsWith("file:")) && !path.extname(s)) return next(s + ".ts", c)
      throw e
    }
  },
})
globalThis.fetch = async () => {
  throw Error("network forbidden")
}
const { memoryDb } = await import(memory),
  { getAtiCache, getAtiStats } = await import("../lib/ati-client.ts"),
  { GET } = await import("../app/api/ati/loads/route.ts")
test("real getAtiCache and GET preserve exchange source, expiry and public fields", async () => {
  memoryDb.reset()
  memoryDb.insert("atiCache", {
    id: "db-a",
    organizationId: "a",
    atiLoadId: "fixture",
    status: "new",
    routeFrom: "Москва",
    routeTo: "Рязань",
    price: 50000,
    priceStatus: "CONFIRMED",
    contactPhone: "synthetic",
    loadingDate: new Date("2026-10-22T12:55:00Z"),
    scannedAt: new Date("2026-10-22T12:55:00Z"),
    expiresAt: new Date("2026-10-23T12:55:00Z"),
    rawJson: JSON.stringify({ source: "exchange" }),
    internalOnly: "must-not-escape",
  })
  const inner = await getAtiCache({ status: "new", organizationId: "a" })
  assert.equal(inner.items[0].source, "exchange")
  assert.equal(inner.items[0].rawJson, undefined)
  assert.equal(inner.items[0].internalOnly, undefined)
  const res = await GET({ url: "https://invalid.test/api/ati/loads?status=new" })
  assert.equal(res.status, 200)
  const json = JSON.parse(JSON.stringify(res.body))
  assert.equal(json.items[0].expiresAt, "2026-10-23T12:55:00.000Z")
  assert.equal(json.items[0].source, "exchange")
  assert.equal(json.items[0].rawJson, undefined)
  assert.equal(json.items[0].internalOnly, undefined)
  assert.equal(json.items[0].contactPhone, null)
  assert.ok(!JSON.stringify(json).includes("synthetic"), "historical phone must not appear anywhere in the response")
  assert.equal(json.items[0].price, 50000)
  assert.equal(json.items[0].priceStatus, "CONFIRMED")
  assert.equal(json.total, 1)
  assert.equal(json.limit, 50)
  assert.equal(json.offset, 0)
  assert.equal(json.hasMore, false)
})

test("tenant scope, limit, ordering and result metadata stay intact", async () => {
  memoryDb.reset()
  const row = (id, org, day) => ({
    id,
    organizationId: org,
    atiLoadId: id,
    status: "new",
    routeFrom: "A",
    routeTo: "B",
    price: 50000,
    priceStatus: "CONFIRMED",
    loadingDate: new Date("2026-10-22T00:00:00Z"),
    scannedAt: new Date(`2026-10-${day}T00:00:00Z`),
    expiresAt: new Date("2026-11-01T00:00:00Z"),
    rawJson: JSON.stringify({ source: "exchange" }),
  })
  memoryDb.insert("atiCache", row("older", "a", "20"))
  memoryDb.insert("atiCache", row("newer", "a", "21"))
  memoryDb.insert("atiCache", row("foreign", "b", "22"))
  const cache = await getAtiCache({ status: "new", limit: 1, offset: 1, organizationId: "a" })
  assert.equal(cache.total, 2)
  assert.equal(cache.limit, 1)
  assert.equal(cache.offset, 1)
  assert.equal(cache.hasMore, false)
  assert.equal(cache.items[0].id, "older")
  const res = await GET({ url: "https://invalid.test/api/ati/loads?status=new&limit=1" })
  assert.equal(res.status, 200)
  const json = JSON.parse(JSON.stringify(res.body))
  assert.equal(json.total, 2)
  assert.equal(json.limit, 1)
  assert.equal(json.offset, 0)
  assert.equal(json.hasMore, true)
  assert.deepEqual(
    json.items.map((x) => x.id),
    ["newer"]
  )
  assert.equal(json.items[0].source, "exchange")
  assert.equal(
    json.items.some((x) => x.id === "foreign"),
    false
  )
})

test("search, rate-per-km and statistics remain organisation-scoped", async () => {
  memoryDb.reset()
  const row = (id, org, price, status = "new") => ({
    id,
    organizationId: org,
    atiLoadId: id,
    status,
    routeFrom: "Target, Sample Region",
    routeTo: "B",
    distance: 100,
    price,
    priceStatus: "CONFIRMED",
    scannedAt: new Date("2026-10-22T12:55:00Z"),
    expiresAt: new Date("2100-01-01T00:00:00Z"),
    rawJson: JSON.stringify({ source: "exchange" }),
  })
  memoryDb.insert("atiCache", row("low", "a", 500))
  memoryDb.insert("atiCache", row("high", "a", 2000))
  memoryDb.insert("atiCache", row("foreign", "b", 3000))
  memoryDb.insert("atiCache", row("old", "a", 100, "expired"))
  globalThis.__testBaseRegion = { id: 88, name: "Sample Region" }
  const res = await GET({ url: "https://invalid.test/api/ati/loads?search=Sample%20Region&minPricePerKm=10" })
  delete globalThis.__testBaseRegion
  assert.equal(res.status, 200)
  assert.deepEqual(res.body.baseRegion, { id: 88, name: "Sample Region" })
  assert.deepEqual(
    res.body.items.map((x) => x.id),
    ["high"]
  )
  assert.equal(res.body.total, 2)
  assert.equal(res.body.items[0].price, 2000)
  const stats = await getAtiStats("a")
  assert.deepEqual(stats, { total: 3, new: 2, imported: 0, expired: 1, expiringSoon: 0 })
})

test("GET still rejects missing authentication or organisation before reading cache", async () => {
  try {
    globalThis.__denyAuth = true
    const unauthenticated = await GET({ url: "https://invalid.test/api/ati/loads" })
    assert.equal(unauthenticated.status, 401)
    delete globalThis.__denyAuth
    globalThis.__denyOrg = true
    const unscoped = await GET({ url: "https://invalid.test/api/ati/loads" })
    assert.equal(unscoped.status, 403)
  } finally {
    delete globalThis.__denyAuth
    delete globalThis.__denyOrg
  }
})
