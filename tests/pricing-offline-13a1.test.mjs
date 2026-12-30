// Actual pricing service with memory stubs, no real Prisma/DB or network.
import test, { beforeEach } from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const state = { queries: [], calls: [], updates: [], board: [], orders: [] }
globalThis.__pricingStub = {
  atiCache: { findMany: async (a) => (state.queries.push(["cache", a]), state.board) },
  order: {
    findMany: async (a) => (state.queries.push(["order", a]), state.orders),
    updateMany: async (a) => (state.updates.push(a), { count: 1 }),
  },
  priceCall: { create: async ({ data }) => (state.calls.push(data), data), findMany: async () => [] },
  fleetSettings: { findFirst: async () => null },
  priceEstimate: { create: async () => ({}), createMany: async () => ({}), findFirst: async () => null },
}
registerHooks({
  resolve(s, c, next) {
    if (s === "../prisma" && c.parentURL?.endsWith("/lib/pricing/service.ts"))
      return next("data:text/javascript," + encodeURIComponent("export const prisma=globalThis.__pricingStub"), c)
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
  throw Error("network disabled")
}
const P = await import("../lib/pricing/service.ts")
beforeEach(() => {
  state.queries = []
  state.calls = []
  state.updates = []
  state.board = []
  state.orders = []
})
test("candidate queries scope both sources by organization and do not exclude own ID/status", async () => {
  await P.collectCandidates("a", new Date("2026-10-22T12:55:00Z"))
  for (const [, q] of state.queries) {
    assert.equal(q.where.organizationId, "a")
    assert.equal(q.where.id, undefined)
    assert.equal(q.where.status, undefined)
  }
})
test("confirmed call updates agreed price for own order only", async () => {
  const r = await P.recordPriceCall({
    organizationId: "a",
    refKind: "order",
    refId: "o",
    outcome: "confirmed",
    amountRub: 52000,
  })
  assert.equal(state.updates[0].where.organizationId, "a")
  assert.equal(state.updates[0].data.agreedPrice, 52000)
  assert.equal(r.confirmedOrder, true)
})
test("unsuccessful call does not invent price or update order", async () => {
  await P.recordPriceCall({ organizationId: "a", refKind: "order", refId: "o", outcome: "no_answer", amountRub: 52000 })
  assert.equal(state.calls[0].amountRub, null)
  assert.equal(state.updates.length, 0)
})
test("ATI and linked Order rows can both be candidates", async () => {
  state.board = [
    {
      id: "cache",
      organizationId: "a",
      price: 50000,
      routeFrom: "Москва",
      routeTo: "Рязань",
      distance: 200,
      weight: 8000,
      volume: null,
      truckType: "Тент",
      loadingDate: new Date("2026-10-22T12:55:00Z"),
    },
  ]
  state.orders = [
    {
      id: "order",
      organizationId: "a",
      price: 50000,
      agreedPrice: null,
      routeFrom: "Москва",
      routeTo: "Рязань",
      distance: 200,
      weight: 8000,
      volume: null,
      loadingType: "Тент",
      createdAt: new Date("2026-10-22T12:55:00Z"),
    },
  ]
  const x = await P.collectCandidates("a", new Date("2026-10-22T12:55:00Z"))
  assert.deepEqual(x.map((v) => v.id).sort(), ["ati:cache", "order:order"])
})
