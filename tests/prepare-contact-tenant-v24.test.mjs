import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks, stripTypeScriptTypes } from "node:module"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
registerHooks({
  load(url, context, next) {
    if (url.endsWith("/lib/routing/prepare-orders.ts"))
      return {
        format: "module",
        shortCircuit: true,
        source: stripTypeScriptTypes(readFileSync(fileURLToPath(url), "utf8"), { mode: "transform", sourceUrl: url }),
      }
    return next(url, context)
  },
})
const { prepareOrders } = await import("../lib/routing/prepare-orders.ts")
const time = new Date("2026-10-01T00:00:00.000Z")
const base = {
  organizationId: "a",
  source: "manual",
  atiCacheId: null,
  clientId: null,
  clientName: null,
  clientContact: "",
  status: "agreed",
  negotiationStatus: "agreed",
  agreedPrice: 100,
  updatedAt: time,
  routeId: null,
  assignedDriverId: null,
  assignedVehicleId: null,
  archivedAt: null,
}
const rows = [
  { ...base, id: "client", clientId: "own-client", clientContact: "+70000000111" },
  { ...base, id: "client-empty", clientId: "own-client" },
  { ...base, id: "client-copy", clientId: "own-client", atiCacheId: "cache", clientContact: "+70000000333" },
  { ...base, id: "manual", clientContact: "+70000000444" },
  { ...base, id: "different", atiCacheId: "cache", clientContact: "+70000000555" },
  { ...base, id: "same", atiCacheId: "cache", clientContact: "+7 (000) 000-03-33" },
  { ...base, id: "foreign", organizationId: "b", clientContact: "+70000000666" },
]
let cacheCalls = 0
const tx = {
  order: {
    findFirst: async ({ where }) =>
      rows.find((row) => row.id === where.id && row.organizationId === where.organizationId) ?? null,
  },
  atiCache: {
    findMany: async ({ where }) => {
      cacheCalls++
      assert.equal(where.organizationId, "a")
      return [
        { id: "cache", organizationId: "a", contactPhone: "+70000000333" },
        { id: "cache", organizationId: "b", contactPhone: "+70000000888" },
      ]
    },
  },
  client: {
    findMany: async ({ where }) => {
      assert.equal(where.organizationId, "a")
      return [
        { id: "own-client", organizationId: "a", phone: "+70000000111" },
        { id: "own-client", organizationId: "b", phone: "+70000000666" },
      ]
    },
  },
}
const input = (ids) => ({
  organizationId: "a",
  userId: "u",
  userName: null,
  userEmail: null,
  ip: null,
  items: ids.map((id) => ({ source: "order", id, agreedPrice: 100, expectedUpdatedAt: time.toISOString() })),
})
test("prepare batch returns own Client and independent Order, never cache or foreign", async () => {
  cacheCalls = 0
  const results = await prepareOrders(
    tx,
    input(["client", "client-empty", "client-copy", "manual", "different", "same"])
  )
  assert.deepEqual(
    results.map((row) => row.clientContact),
    ["+70000000111", "", "", "+70000000444", "+70000000555", ""]
  )
  assert.equal(cacheCalls, 1)
  assert.doesNotMatch(JSON.stringify(results), /\+70000000333|\+70000000666|\+70000000888/)
  await assert.rejects(prepareOrders(tx, input(["foreign"])), (e) => e.code === "order_unavailable")
})
