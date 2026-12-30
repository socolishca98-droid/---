import "./helpers/ts-resolver.mjs"
// Real prepareOrders, synthetic transaction; no SQL/HTTP/network.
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
const { prepareOrders, PreparationError } = await import("../lib/routing/prepare-orders.ts")
const input = {
  organizationId: "a",
  userId: "u",
  userName: null,
  userEmail: null,
  ip: null,
  items: [
    {
      source: "cache",
      id: "c",
      agreedPrice: 100,
      expectedCargo: { routeFrom: "A", routeTo: "B", weight: 1, volume: 2, truckType: "Тент", loadingDate: null },
    },
  ],
}
const row = (patch = {}) => ({
  id: "c",
  status: "new",
  expiresAt: new Date(Date.now() + 60000),
  routeFrom: "A",
  routeTo: "B",
  weight: 1,
  volume: 2,
  truckType: "Тент",
  loadingDate: null,
  ...patch,
})
function txFor(data) {
  const state = { writes: 0, where: null }
  return {
    state,
    tx: {
      atiCache: {
        findFirst: async () => data,
        updateMany: async ({ where }) => {
          state.writes++
          state.where = where
          return { count: 0 }
        },
      },
    },
  }
}
test("expired or invalid cache TTL cannot create or lock an order", async () => {
  for (const expiresAt of [new Date(Date.now() - 1000), new Date(Date.now()), new Date("invalid"), null]) {
    const { state, tx } = txFor(row({ expiresAt }))
    await assert.rejects(
      () => prepareOrders(tx, input),
      (e) => e instanceof PreparationError && e.code === "load_refresh_required"
    )
    assert.equal(state.writes, 0)
  }
})
test("all non-new external statuses are blocked before mutation", async () => {
  for (const status of ["rejected", "taken", "expired", "archived", "imported", "withdrawn"]) {
    const { state, tx } = txFor(row({ status }))
    await assert.rejects(
      () => prepareOrders(tx, input),
      (e) => e instanceof PreparationError && e.code === "load_unavailable",
      status
    )
    assert.equal(state.writes, 0)
  }
})
test("cache lock repeats a strict TTL condition rather than trusting the earlier read", async () => {
  const { state, tx } = txFor(row())
  await assert.rejects(
    () => prepareOrders(tx, input),
    (e) => e instanceof PreparationError && e.code === "load_changed"
  )
  assert.equal(state.writes, 1)
  assert.ok(state.where.expiresAt.gt instanceof Date)
  assert.equal(state.where.organizationId, "a")
})
test("missing explicit rate fails closed and a changed cargo takes precedence", async () => {
  const noRate = { ...input, items: [{ ...input.items[0], agreedPrice: undefined }] }
  const untouched = txFor(row())
  await assert.rejects(
    () => prepareOrders(untouched.tx, noRate),
    (e) => e instanceof PreparationError && e.code === "confirmation_required"
  )
  assert.equal(untouched.state.writes, 0)
  const changed = txFor(row({ weight: 2 }))
  await assert.rejects(
    () => prepareOrders(changed.tx, noRate),
    (e) => e instanceof PreparationError && e.code === "load_changed"
  )
  assert.equal(changed.state.writes, 0)
})
test("estimated cache with a positive explicit rate reaches guarded locking", async () => {
  const { state, tx } = txFor(row({ price: 10, priceStatus: "ESTIMATED" }))
  await assert.rejects(
    () => prepareOrders(tx, input),
    (e) => e instanceof PreparationError && e.code === "load_changed"
  )
  assert.equal(state.writes, 1)
})
