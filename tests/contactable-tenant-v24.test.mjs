import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
let query
const db = {
  client: {
    findMany: async (args) => {
      query = args
      return [
        { id: "client-a", organizationId: "a", phone: "+70000000111", phones: null },
        { id: "client-b", organizationId: "b", phone: "+70000000666", phones: null },
      ]
    },
  },
}
globalThis.__v24contactDb = db
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "@/lib/prisma")
      return next("data:text/javascript," + encodeURIComponent("export const prisma=globalThis.__v24contactDb"), ctx)
    return next(spec, ctx)
  },
})
const { resolveRoutePhones } = await import("../lib/routing/contactable.ts")
test("tenant Client, independent Order and distinct linked contact; never cache copy or foreign", async () => {
  const base = {
    organizationId: "a",
    source: "manual",
    clientId: null,
    clientName: null,
    clientContact: "",
    atiCacheId: null,
  }
  const result = await resolveRoutePhones(
    "a",
    [],
    [
      { ...base, id: "client", clientId: "client-a" },
      { ...base, id: "client-independent", clientId: "client-a", clientContact: "+70000000444" },
      { ...base, id: "client-cache-copy", clientId: "client-a", atiCacheId: "cache", clientContact: "+70000000333" },
      { ...base, id: "client-cache-empty", clientId: "client-a", atiCacheId: "cache" },
      { ...base, id: "manual", clientContact: "+70000000444" },
      { ...base, id: "different", atiCacheId: "cache", clientContact: "+70000000555" },
      { ...base, id: "same", atiCacheId: "cache", clientContact: "+7 (000) 000-03-33" },
      { ...base, id: "foreign-order", organizationId: "b", clientContact: "+70000000666" },
      { ...base, id: "foreign-client", clientId: "client-b" },
      { ...base, id: "foreign-cache", atiCacheId: "foreign", clientContact: "+70000000777" },
    ],
    [
      { id: "cache", organizationId: "a", firmId: null, contactPhone: "+70000000333" },
      { id: "foreign", organizationId: "b", firmId: null, contactPhone: "+70000000888" },
    ]
  )
  assert.deepEqual(query.where.organizationId, "a")
  assert.deepEqual(
    [...result],
    [
      ["client-independent", "+70000000444"],
      ["manual", "+70000000444"],
      ["different", "+70000000555"],
      ["client", "+70000000111"],
    ]
  )
  assert.doesNotMatch(JSON.stringify([...result]), /\+70000000333|\+70000000666|\+70000000888/)
})
