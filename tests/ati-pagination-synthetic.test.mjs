import "./helpers/ts-resolver.mjs"
// Synthetic harness for existing website-search client. No network requests.
// These page/status semantics are invented for this test, NOT ATI's contract.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
// Explicit opt-in exercises the existing parser, with synthetic transport only.
process.env.ATI_WEBAPI_ENABLED = "1"
const state = { pages: [], failure: null, empty: null, requests: [] }
globalThis.__syntheticPages = state
globalThis.fetch = async () => {
  throw Error("real network forbidden")
}
const originalSetTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn) => {
  queueMicrotask(fn)
  return 0
}
registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL?.endsWith("/ati/exchange-client.ts") && spec === "./http")
      return next(
        "data:text/javascript," +
          encodeURIComponent(
            `export async function atiFetch(_url,init){const s=globalThis.__syntheticPages;const page=JSON.parse(init.body).page;s.requests.push(page);if(s.failure===page)return {ok:false,status:429,text:async()=>''};if(page>s.pages.length)return {ok:false,status:404,text:async()=>''};return {ok:true,json:async()=>({totalItems:2000,rootCount:2000,loads:s.empty===page?[]:s.pages[page-1]})}}`
          ),
        ctx
      )
    if (ctx.parentURL?.endsWith("/ati/exchange-client.ts") && spec === "./regions")
      return next(
        "data:text/javascript," +
          encodeURIComponent(
            `export async function fetchAtiRegions(){throw Error('no external lookups')};export function findRegionByName(){return null}`
          ),
        ctx
      )
    return next(spec, ctx)
  },
})
const { searchExchange } = await import("../lib/ati/exchange-client.ts")
const row = (id) => ({
  id,
  route: { distance: 100 },
  loading: { location: { city: "Альфа" } },
  unloading: { location: { city: "Бета" } },
  load: { weight: 5 },
  rate: { price: 100 },
})
const prepare = () => {
  state.pages = Array.from({ length: 8 }, (_, p) => Array.from({ length: 50 }, (_, i) => row(`id-${p * 50 + i}`)))
  state.requests = []
  state.failure = null
  state.empty = null
}
test("A: four pages within invented 8-page contract and 2000-market", async () => {
  prepare()
  const short = await searchExchange("synthetic", "A", { fromCityId: 1, maxPages: 4 })
  assert.equal(short.loads.length, 200)
  assert.equal(short.requests, 4)
  assert.equal(short.pageLimitReached, true)
  assert.deepEqual(short.warnings, [])
  state.requests = []
  const all = await searchExchange("synthetic", "A", { fromCityId: 1, maxPages: 12 })
  assert.equal(all.loads.length, 400)
  assert.equal(all.pages, 8)
  assert.equal(all.requests, 9)
  assert.equal(all.pageLimitReached, false)
})
test("intermediate errors, repeats, empty middle and changed ordering show limits", async (t) => {
  prepare()
  state.pages[1][0] = state.pages[0][0]
  state.failure = 3
  const partial = await searchExchange("synthetic", "A", { fromCityId: 1, maxPages: 4 })
  assert.equal(partial.loads.length, 99)
  assert.equal(partial.pages, 2)
  assert.equal(partial.requests, 3)
  assert.ok(partial.warnings.length)
  // A 429 now pauses this organization's source; the remaining assertions are
  // still performed after the full safety pause, not bypassed by a new org.
  const now = Date.now()
  t.mock.method(Date, "now", () => now + 16 * 60 * 1000)
  prepare()
  state.empty = 2
  const empty = await searchExchange("synthetic", "A", { fromCityId: 1, maxPages: 4 })
  assert.equal(empty.loads.length, 50)
  assert.equal(empty.pages, 2)
  assert.equal(state.requests.length, 2)
  assert.equal(empty.pageLimitReached, false)
  // Existing implementation stops at an empty intermediate page; it cannot
  // prove later pages are empty. Also offset pagination can miss shifted rows.
  prepare()
  state.pages[1] = [...state.pages[0].slice(49), ...state.pages[1].slice(0, 49)]
  const shifted = await searchExchange("synthetic", "A", { fromCityId: 1, maxPages: 2 })
  assert.equal(shifted.loads.length, 99)
})
test.after(() => {
  globalThis.setTimeout = originalSetTimeout
})
