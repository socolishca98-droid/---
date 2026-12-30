import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const { estimateRate, RATE_SAMPLE_MAX_AGE_MS } = await import("../lib/routing/rate-estimate.ts")
const now = new Date("2026-10-22T12:55:00Z"),
  point = (lat, lng) => ({ id: `${lat}/${lng}`, city: "x", region: null, timeZone: null, point: { lat, lng } })
const order = (id, rate = null) => ({
  id,
  organisationId: "org",
  pickup: point(55, 37),
  delivery: point(56, 38),
  weightKg: 10000,
  volumeM3: 20,
  bodyRequired: ["tent"],
  exchangeKm: 100,
  window: { pickup: {}, delivery: {} },
  rate: { amount: rate ?? 0, basis: "perTrip", status: rate ? "CONFIRMED" : "UNKNOWN" },
})
const target = order("target"),
  sample = (id, rate, extra = {}) => ({ order: { ...order(id, rate), ...extra }, observedAt: now, source: "cache" })
test("tenant comparable quartiles use interpolation, not individual outliers", () => {
  const result = estimateRate(
    target,
    [1000, 2000, 3000, 4000, 5000].map((n, i) => sample("a" + i, n)),
    now
  )
  assert.deepEqual([result.status, result.lowPerKm, result.highPerKm, result.count], ["estimated", 20, 40, 5])
  assert.match(result.message, /не рыночная ставка, не гарантия/)
})
test("filters tenant, body, distance, weight, expiry and unconfirmed values", () => {
  const items = [
    sample("1", 1000),
    sample("2", 2000),
    sample("3", 3000),
    sample("4", 4000),
    sample("foreign", 5000, { organisationId: "other" }),
    sample("body", 5000, { bodyRequired: ["reefer"] }),
    sample("far", 5000, { exchangeKm: 126 }),
    sample("mass", 5000, { weightKg: 12600 }),
    { ...sample("old", 5000), observedAt: new Date(now.getTime() - RATE_SAMPLE_MAX_AGE_MS - 1) },
    sample("estimated", 5000, { rate: { amount: 5000, basis: "perTrip", status: "ESTIMATED" } }),
  ]
  const result = estimateRate(target, items, now)
  assert.equal(result.status, "insufficient")
  assert.equal(result.count, 4)
})
test("manual CSV with no supplied distance can use the labelled geometric estimate", () => {
  const x = { ...target, exchangeKm: null }
  const samples = Array.from({ length: 5 }, (_, i) => ({
    ...sample("csv" + i, 10000),
    source: "manual_import",
    order: { ...order("csv" + i, 10000), exchangeKm: null },
  }))
  const result = estimateRate(x, samples, now)
  assert.equal(result.status, "estimated")
  assert.equal(result.count, 5)
  assert.match(result.message, /оценка по координатам/)
})

test("synthetic UI labels the quartiles and never claims a market rate", async () => {
  const { registerHooks } = await import("node:module"),
    { readFileSync } = await import("node:fs"),
    { fileURLToPath } = await import("node:url"),
    ts = (await import("typescript")).default
  registerHooks({
    load(url, ctx, next) {
      if (url.endsWith("/assistant/rate-estimate.tsx"))
        return {
          format: "module",
          shortCircuit: true,
          source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
            compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
          }).outputText,
        }
      return next(url, ctx)
    },
  })
  const React = await import("react"),
    { renderToStaticMarkup } = await import("react-dom/server"),
    { RateEstimateLine } = await import("../app/lm/routes/assistant/rate-estimate.tsx")
  const estimate = estimateRate(
    target,
    [1000, 2000, 3000, 4000, 5000].map((n, i) => sample("a" + i, n)),
    now
  )
  const html = renderToStaticMarkup(React.createElement(RateEstimateLine, { estimate }))
  assert.match(html, /20–40 ₽\/км/)
  assert.match(html, /не рыночная ставка/)
  assert.match(html, /не гарантия/)
})
