import "./helpers/ts-resolver.mjs"
// Synthetic metadata and rendering; no database, HTTP, browser or ATI.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import ts from "typescript"
registerHooks({
  load(url, c, next) {
    if (url.endsWith("/assistant/economic-strategy.tsx"))
      return {
        format: "module",
        shortCircuit: true,
        source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
          compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        }).outputText,
      }
    return next(url, c)
  },
})
const { serverEconomicStrategy, fallbackEconomicStrategy } = await import("../lib/routing/economic-strategy.ts")
const React = await import("react"),
  { renderToStaticMarkup } = await import("react-dom/server"),
  { EconomicStrategyLine } = await import("../app/lm/routes/assistant/economic-strategy.tsx")
const { costFromSettings } = await import("../lib/routing/adapter.ts"),
  { computeEconomics } = await import("../lib/routing/economics.ts")
const src = { operating: "настройка организации", fuel: "региональная цена ЦФО", driver: "умолчание" }
const costs = costFromSettings({ operatingCostPerKm: 15 }, null, "Москва").cost
test("aggregate cost is retained, not represented as fictitious component rates", () => {
  const x = serverEconomicStrategy(costs, 12, "выбор логиста", src)
  assert.equal(x.operating.rubPerKm, 15)
  assert.equal(x.operating.articles, null)
  assert.ok(x.operating.combined)
  assert.equal(x.threshold.rubPerKm, 12)
  assert.match(x.divergence, /25/)
  const html = renderToStaticMarkup(React.createElement(EconomicStrategyLine, { strategy: x }))
  assert.match(html, /разбивка по статьям не задана/)
  assert.match(html, /сервер/)
  assert.match(html, /25 ₽\/км/)
})
test("separate known costs add up to same per-kilometre deduction without changing economics", () => {
  const split = {
    ...costs,
    combinedPerKm: false,
    driverPay: { kind: "perKm", perKm: 5 },
    maintenancePerKm: 8,
    tiresPerKm: 1,
    otherPerKm: 1,
  }
  const input = {
    revenue: 100000,
    totalKm: 100,
    loadedKm: 90,
    fuelLiters: 20,
    tollsRub: null,
    schedule: {
      drivingHours: 2,
      waitingHours: 0,
      handlingHours: 2,
      shifts: 1,
      startAt: new Date(0),
      endAt: new Date(3600000),
    },
  }
  const before = computeEconomics({ ...input, cost: costs }),
    after = computeEconomics({ ...input, cost: split })
  assert.equal(after.netRub, before.netRub)
  const x = serverEconomicStrategy(split, 0, "умолчание сервера", src)
  assert.equal(x.operating.articles.reduce((n, a) => n + a.rubPerKm, 0) + x.driver.details.perKm, 15)
})
test("fallback shows actual threshold and divergence without asserting unknown split", () => {
  const x = fallbackEconomicStrategy({
    fuelPrice: 70,
    rate: 15,
    rateSource: "настройка организации",
    threshold: 25,
    thresholdSource: "умолчание fallback",
  })
  const html = renderToStaticMarkup(React.createElement(EconomicStrategyLine, { strategy: x }))
  assert.match(html, /fallback/)
  assert.match(html, /25 ₽\/км/)
  assert.match(html, /сравнение порогов невозможно/)
  assert.equal(x.operating.articles, null)
})
