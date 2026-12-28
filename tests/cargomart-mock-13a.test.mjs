import test, { after } from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const env = { ...process.env }
let writes = []
let reads = 0
let fetches = 0
const stubs = {
  "next/server": `export class NextRequest {} export class NextResponse {static json(body,options={}){return {body,status:options.status??200}}}`,
  "@/lib/api-auth": `export async function requireStaffAuth(){return {user:{}}}`,
  "@/lib/org": `export function requireStaffOrganization(){return {ok:true,organizationId:'synthetic-org'}}`,
  "@/lib/prisma": `export const prisma=globalThis.__cmPrisma`,
}
registerHooks({
  resolve(s, c, next) {
    if (stubs[s]) return next("data:text/javascript," + encodeURIComponent(stubs[s]), c)
    if (s.startsWith("@/")) s = pathToFileURL(path.join(process.cwd(), s.slice(2))).href
    try {
      return next(s, c)
    } catch (e) {
      if ((s.startsWith(".") || s.startsWith("file:")) && !path.extname(s)) return next(s + ".ts", c)
      throw e
    }
  },
})
globalThis.__cmPrisma = {
  atiCache: {
    findMany: async () => {
      reads++
      return []
    },
    createMany: async ({ data }) => {
      writes.push(...data)
      return { count: data.length }
    },
  },
}
const { POST } = await import("../app/api/cargomart/scan/route.ts")
const { cargomartMockPage, searchCargomartLoads } = await import("../lib/cargomart/client.ts")
const req = { json: async () => ({ maxPages: 1 }) }
const reset = () => {
  writes = []
  reads = 0
  fetches = 0
  globalThis.fetch = async () => {
    fetches++
    throw Error("no network")
  }
}
after(() => {
  process.env = env
})
test("disabled feature never searches or writes", async () => {
  reset()
  delete process.env.CARGOMART_ENABLED
  delete process.env.CARGOMART_TOKEN
  assert.equal((await POST(req)).status, 403)
  assert.equal(reads, 0)
  assert.equal(fetches, 0)
})
test("enabled without token returns mock without shared cache writes", async () => {
  reset()
  process.env.CARGOMART_ENABLED = "on"
  delete process.env.CARGOMART_TOKEN
  const r = await POST(req)
  assert.equal(r.body.mock, true)
  assert.ok(r.body.found > 0)
  assert.equal(r.body.created, 0)
  assert.equal(reads, 0)
  assert.equal(writes.length, 0)
  assert.equal(fetches, 0)
})
test("explicit mock client is local and never persists", async () => {
  reset()
  delete process.env.CARGOMART_TOKEN
  const r = await searchCargomartLoads()
  assert.equal(r.mock, true)
  assert.ok(r.loads.length > 0)
  assert.equal(reads, 0)
  assert.equal(fetches, 0)
})
test("stubbed real client persists real transport result, not all Cargomart is mock", async () => {
  reset()
  process.env.CARGOMART_ENABLED = "on"
  process.env.CARGOMART_TOKEN = "synthetic"
  const page = cargomartMockPage()
  page.data.order[0].id = "synthetic-real-1"
  page.data.order = page.data.order.slice(0, 1)
  globalThis.fetch = async () => {
    fetches++
    return { ok: true, json: async () => page }
  }
  const r = await POST(req)
  assert.equal(r.body.mock, false)
  assert.equal(r.body.created, 1)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].atiLoadId, "cargomart:synthetic-real-1")
  assert.equal(fetches, 1)
})
test("source error cannot write cache", async () => {
  reset()
  process.env.CARGOMART_TOKEN = "synthetic"
  globalThis.fetch = async () => ({ ok: false, status: 503 })
  const r = await POST(req)
  assert.equal(r.status, 502)
  assert.equal(reads, 0)
  assert.equal(writes.length, 0)
})
test("network unavailable cannot write cache", async () => {
  reset()
  process.env.CARGOMART_TOKEN = "synthetic"
  const r = await POST(req)
  assert.equal(r.status, 502)
  assert.equal(reads, 0)
  assert.equal(writes.length, 0)
  assert.equal(fetches, 1)
})
