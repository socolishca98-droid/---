// Real getAtiCache and GET handler; fake auth, Prisma, no network.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const memory = pathToFileURL(path.join(process.cwd(), "__tests__/__mocks__/prisma-memory.ts")).href
const routeStubs = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200}}}`,
  "@/lib/auth/session": `export async function requireStaff(){return {ok:true,value:{organizationId:'a'}}}`,
  "@/lib/org": `export function requireOrganization(){return {ok:true,organizationId:'a'}};export function scopedWhere(id,x){return {organizationId:id,...x}}`,
  "@/lib/ati/connection": `export async function getActiveAtiToken(){return {ok:false}}`,
  "@/lib/ati/scan-profile": `export function isProfileDue(){return false};export function parseProfileCities(){return []}`,
  "@/lib/ati/scan-schedule": `export async function getDueScanProfiles(){return {active:[]}};export async function markProfileScanned(){};export function scanParamsForProfile(){return {}}`,
  "@/lib/ati/base-region": `export async function regionOfBaseAddress(){return null}`,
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
  { getAtiCache } = await import("../lib/ati-client.ts"),
  { GET } = await import("../app/api/ati/loads/route.ts")
const validA = { lat: 55.75, lng: 37.6 },
  validB = { lat: 54.6, lng: 39.7 }
const fixtures = [
  [
    "exchange both",
    JSON.stringify({ source: "exchange", fromPoint: validA, toPoint: validB }),
    "exchange",
    validA,
    validB,
  ],
  ["boards both", JSON.stringify({ source: "boards", fromPoint: validA, toPoint: validB }), "boards", validA, validB],
  ["only from", JSON.stringify({ source: "exchange", fromPoint: validA, toPoint: null }), "exchange", validA, null],
  ["only to", JSON.stringify({ source: "exchange", fromPoint: null, toPoint: validB }), "exchange", null, validB],
  ["neither", JSON.stringify({ source: "exchange" }), "exchange", null, null],
  ["malformed", "{bad-json", null, null, null],
  ["null", null, null, null, null],
  ["unknown source", JSON.stringify({ source: "unknown", fromPoint: validA, toPoint: validB }), null, validA, validB],
  [
    "explicit cargomart source",
    JSON.stringify({ source: "cargomart", fromPoint: validA, toPoint: validB }),
    "cargomart",
    validA,
    validB,
  ],
  [
    "invalid latitude",
    JSON.stringify({ source: "exchange", fromPoint: { lat: 90.1, lng: 1 }, toPoint: validB }),
    "exchange",
    null,
    validB,
  ],
  [
    "invalid longitude",
    JSON.stringify({ source: "exchange", fromPoint: validA, toPoint: { lat: 1, lng: 180.1 } }),
    "exchange",
    validA,
    null,
  ],
  [
    "incomplete",
    JSON.stringify({ source: "exchange", fromPoint: { lat: 5 }, toPoint: validB }),
    "exchange",
    null,
    validB,
  ],
  [
    "null not zero",
    JSON.stringify({ source: "exchange", fromPoint: { lat: null, lng: 20 }, toPoint: validB }),
    "exchange",
    null,
    validB,
  ],
  [
    "empty not zero",
    JSON.stringify({ source: "exchange", fromPoint: validA, toPoint: { lat: 20, lng: "" } }),
    "exchange",
    validA,
    null,
  ],
  [
    "nonfinite",
    '{"source":"exchange","fromPoint":{"lat":1e999,"lng":2},"toPoint":{"lat":2,"lng":1e999}}',
    "exchange",
    null,
    null,
  ],
  [
    "zero components",
    JSON.stringify({ source: "exchange", fromPoint: { lat: 0, lng: 37 }, toPoint: { lat: 55, lng: 0 } }),
    "exchange",
    { lat: 0, lng: 37 },
    { lat: 55, lng: 0 },
  ],
  [
    "zero-zero sentinel",
    JSON.stringify({ source: "exchange", fromPoint: { lat: 0, lng: 0 }, toPoint: validB }),
    "exchange",
    null,
    validB,
  ],
  [
    "strip point extras",
    JSON.stringify({ source: "boards", fromPoint: { ...validA, privateField: "not-public" }, toPoint: validB }),
    "boards",
    validA,
    validB,
  ],
  [
    "array is not point",
    JSON.stringify({ source: "exchange", fromPoint: [55, 37], toPoint: validB }),
    "exchange",
    null,
    validB,
  ],
]
for (const [name, rawJson, source, fromPoint, toPoint] of fixtures)
  test(name, async () => {
    memoryDb.reset()
    memoryDb.insert("atiCache", {
      id: "db-a",
      organizationId: "a",
      atiLoadId: "cargomart:fixture",
      status: "new",
      routeFrom: "A",
      routeTo: "B",
      price: 50000,
      priceStatus: "CONFIRMED",
      loadingDate: new Date("2026-10-22T12:55:00Z"),
      scannedAt: new Date("2026-10-22T12:55:00Z"),
      expiresAt: new Date("2026-10-23T12:55:00Z"),
      rawJson,
    })
    const first = (await getAtiCache({ status: "new", organizationId: "a" })).items[0]
    assert.equal(first.source, source)
    assert.deepEqual(first.fromPoint, fromPoint)
    assert.deepEqual(first.toPoint, toPoint)
    assert.equal(first.rawJson, undefined)
    const res = await GET({ url: "https://invalid.test/api/ati/loads?status=new" })
    assert.equal(res.status, 200)
    const row = JSON.parse(JSON.stringify(res.body)).items[0]
    assert.equal(row.source, source)
    assert.deepEqual(row.fromPoint, fromPoint)
    assert.deepEqual(row.toPoint, toPoint)
    assert.equal(row.rawJson, undefined)
  })

test("synthetic cache points reach assistant mapping and geographic input without city fallback", async () => {
  const { readFileSync } = await import("node:fs")
  const { haversineKm } = await import("../lib/logist-mobile/route-builder.ts")
  const page = readFileSync("app/lm/routes/assistant/page.tsx", "utf8")
  assert.match(page, /fromPoint: row\.fromPoint \?\? null/)
  assert.match(page, /toPoint: row\.toPoint \?\? null/)
  assert.match(page, /source: row\.source \?\? "boards"/)
  assert.match(page, /load\.fromPoint \?\?[\s\S]*?cityPoints\[/)
  memoryDb.reset()
  memoryDb.insert("atiCache", {
    id: "fixture",
    organizationId: "a",
    atiLoadId: "fixture",
    status: "new",
    routeFrom: "A",
    routeTo: "B",
    price: 50000,
    priceStatus: "CONFIRMED",
    scannedAt: new Date("2026-10-22T12:55:00Z"),
    expiresAt: new Date("2026-10-23T12:55:00Z"),
    rawJson: JSON.stringify({ source: "exchange", fromPoint: validA, toPoint: validB }),
  })
  const cached = (await getAtiCache({ status: "new", organizationId: "a" })).items[0]
  const result = await GET({ url: "https://invalid.test/api/ati/loads?status=new" })
  const row = JSON.parse(JSON.stringify(result.body)).items[0]
  const builder = { fromPoint: row.fromPoint ?? null, toPoint: row.toPoint ?? null, source: row.source ?? "boards" }
  let cityLookups = 0
  const cityFallback = () => {
    cityLookups++
    return null
  }
  const from = builder.fromPoint ?? cityFallback(),
    to = builder.toPoint ?? cityFallback()
  assert.deepEqual([cached.fromPoint, cached.toPoint], [validA, validB])
  assert.deepEqual([row.fromPoint, row.toPoint], [validA, validB])
  assert.deepEqual([from, to], [validA, validB])
  assert.equal(builder.source, "exchange")
  assert.equal(cityLookups, 0)
  assert.ok(haversineKm(from, to) > 0)
})

test("presentation fallback is not source evidence for diagnostic availability", async () => {
  const { rememberCache, diagnosticRecord } = await import("../lib/routing/availability-diagnostics.ts")
  const { fromAtiCache } = await import("../lib/routing/availability-adapters.ts")
  const oldEnv = process.env.NODE_ENV,
    oldWindow = globalThis.window
  try {
    process.env.NODE_ENV = "development"
    globalThis.window = { sessionStorage: { getItem: () => "1" } }
    memoryDb.reset()
    memoryDb.insert("atiCache", {
      id: "cm",
      organizationId: "a",
      atiLoadId: "cargomart:fixture",
      status: "new",
      routeFrom: "A",
      routeTo: "B",
      price: 50000,
      priceStatus: "CONFIRMED",
      scannedAt: new Date("2026-10-22T12:55:00Z"),
      expiresAt: new Date("2026-10-23T12:55:00Z"),
      rawJson: null,
    })
    const row = (await GET({ url: "https://invalid.test/api/ati/loads?status=new" })).body.items[0]
    assert.equal(row.source, null)
    const load = rememberCache(
      { id: row.id, loadId: row.atiLoadId, status: row.status, source: row.source ?? "boards" },
      row
    )
    assert.equal(load.source, "boards")
    const record = diagnosticRecord(load)
    assert.equal(record.kind, "cache")
    assert.equal(fromAtiCache(record.row, record.evidence).source, "unknown")
  } finally {
    if (oldEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = oldEnv
    globalThis.window = oldWindow
  }
})
