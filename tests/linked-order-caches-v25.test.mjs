import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
let calls = []
globalThis.__v25cacheDb = {
  atiCache: {
    findMany: async (query) => {
      calls.push(query)
      return [
        { id: "same", organizationId: "tenant", contactPhone: "+70000000333" },
        { id: "alien", organizationId: "other", contactPhone: "+70000000666" },
        { id: "unexpected", organizationId: "tenant", contactPhone: "+70000000777" },
      ]
    },
  },
}
registerHooks({
  resolve(spec, context, next) {
    if (spec === "@/lib/prisma")
      return next("data:text/javascript," + encodeURIComponent("export const prisma=globalThis.__v25cacheDb"), context)
    return next(spec, context)
  },
})
const { linkedOrderCaches } = await import("../lib/ati/linked-order-caches.ts")
test("one tenant-scoped query deduplicates ids and excludes unrequested or foreign rows", async () => {
  calls = []
  const result = await linkedOrderCaches("tenant", [
    { atiCacheId: "same" },
    { atiCacheId: "same" },
    { atiCacheId: "alien" },
  ])
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].where, { organizationId: "tenant", id: { in: ["same", "alien"] } })
  assert.deepEqual([...result.keys()], ["same"])
})
test("no linked ids means no database query", async () => {
  calls = []
  assert.equal((await linkedOrderCaches("tenant", [{ atiCacheId: null }, {}])).size, 0)
  assert.equal(calls.length, 0)
})
