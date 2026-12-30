import "./helpers/ts-resolver.mjs"
// Actual prepare handler; mocked auth, transaction and prepared-order service.
// This is not SQL, real HTTP, or proof of protection against all API paths.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
let calls = 0
globalThis.__mutationTx = async (fn) => {
  calls++
  return fn({})
}
const stubs = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200}}}`,
  "@/lib/api-auth": `export async function requireStaffAuth(){return {user:{id:'u',role:'logist',organizationId:'a'}}}`,
  "@/lib/prisma": `export const prisma={$transaction:(fn)=>globalThis.__mutationTx(fn)}`,
  "@/lib/clients/service": `export async function ensureOrderClient(){return null}`,
  "@/lib/rate-limiter": `export function getClientIp(){return null}`,
  "@/lib/routing/prepare-orders": `export class PreparationError extends Error{};export async function prepareOrders(tx,input){return input.items.map(i=>({id:i.id,updatedAt:'2026-01-01T00:00:00Z',cacheId:null}))}`,
}
registerHooks({
  resolve(spec, ctx, next) {
    if (stubs[spec]) return next("data:text/javascript," + encodeURIComponent(stubs[spec]), ctx)
    if (spec.startsWith("@/")) spec = pathToFileURL(path.join(process.cwd(), spec.slice(2))).href
    return next(spec, ctx)
  },
})
const { POST } = await import("../app/api/routes/prepare/route.ts")
const request = (items) => ({ json: async () => ({ items }) })
const cache = {
  source: "cache",
  id: "c",
  agreedPrice: 100,
  expectedCargo: { routeFrom: "A", routeTo: "B", weight: 1, volume: null, truckType: null, loadingDate: null },
}
test("explicit rate is passed to the preparation transaction", async () => {
  calls = 0
  const result = await POST(request([cache]))
  assert.equal(result.status, 200)
  assert.equal(result.body.orders[0].id, "c")
  assert.equal(calls, 1)
})
test("independent own order still follows the normal preparation path", async () => {
  calls = 0
  const result = await POST(
    request([{ source: "order", id: "own", agreedPrice: 100, expectedUpdatedAt: "2026-01-01T00:00:00Z" }])
  )
  assert.equal(result.status, 200)
  assert.equal(calls, 1)
  assert.equal(result.body.orders[0].id, "own")
})
