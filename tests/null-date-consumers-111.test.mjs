import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) specifier = pathToFileURL(path.join(process.cwd(), specifier.slice(2))).href
    try {
      return nextResolve(specifier, context)
    } catch (error) {
      if ((specifier.startsWith(".") || specifier.startsWith("file:")) && !path.extname(specifier)) {
        try {
          return nextResolve(`${specifier}.ts`, context)
        } catch {}
      }
      throw error
    }
  },
})
globalThis.fetch = async () => {
  throw Error("network forbidden")
}
const { orderFromAtiRow, placeFromCity } = await import("../lib/routing/adapter.ts")
const { isFresh } = await import("../lib/logist-mobile/route-builder.ts")
const pickup = placeFromCity({ city: "Тула", lat: 54.19, lng: 37.62 })
const delivery = placeFromCity({ city: "Москва", lat: 55.75, lng: 37.62 })
const row = {
  atiLoadId: "x",
  organizationId: "a",
  routeFrom: "Тула",
  routeTo: "Москва",
  price: 100,
  loadingDate: null,
  unloadingDate: null,
}
test("ATI null dates do not create epoch or current routing windows", () => {
  const { order } = orderFromAtiRow(row, new Map(), undefined, { pickup, delivery })
  assert.ok(order)
  assert.deepEqual(order.window, { pickup: {}, delivery: {} })
})
test("ATI valid unloading with unknown loading keeps only delivery window", () => {
  const { order } = orderFromAtiRow({ ...row, unloadingDate: new Date("2026-10-24T00:00:00Z") }, new Map(), undefined, {
    pickup,
    delivery,
  })
  assert.deepEqual(order.window.pickup, {})
  assert.deepEqual(order.window.delivery, { from: "2026-10-24T00:00:00.000Z" })
})
test("existing isFresh accepts missing date without constructing epoch", () => {
  assert.equal(isFresh({ loadingDate: null }, new Date("2026-10-22T12:55:00Z")), true)
})
