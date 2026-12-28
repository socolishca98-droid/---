import "./helpers/ts-resolver.mjs"
// Run in isolated copy with installed React, jsdom and TypeScript; no browser/server.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import { JSDOM } from "jsdom"
registerHooks({
  resolve(spec, ctx, next) {
    if (
      (spec === "./commercial-contact" || spec === "./rate-estimate") &&
      ctx.parentURL?.endsWith("/commercial-card.tsx")
    )
      return next(`${spec}.tsx`, ctx)
    return next(spec, ctx)
  },
  load(url, ctx, next) {
    if (
      url.endsWith("/app/lm/routes/assistant/commercial-card.tsx") ||
      url.endsWith("/app/lm/routes/assistant/commercial-contact.tsx") ||
      url.endsWith("/app/lm/routes/assistant/rate-estimate.tsx")
    )
      return {
        format: "module",
        shortCircuit: true,
        source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
          compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        }).outputText,
      }
    return next(url, ctx)
  },
})
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: "https://example.invalid/" })
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import("react")
const { createRoot } = await import("react-dom/client")
const { CommercialOpportunityCard } = await import("../app/lm/routes/assistant/commercial-card.tsx")
const snap = (net, known, distance, loaded, empty, hours) => ({
  revenue: 200000,
  knownCost: known,
  netCommitted: net,
  commitment: 0,
  returnKind: "loaded",
  returnKm: 0,
  distanceKm: distance,
  loadedKm: loaded,
  emptyKm: empty,
  durationHours: hours,
  waitingHours: 0,
  segmentSources: { osrm: 0, exchange: 2, estimate: 1 },
})
const opportunity = {
  identity: { kind: "cache", internalId: "synthetic-B" },
  loadId: "B",
  basePlanId: "AC",
  from: "Рязань",
  to: "Нижний Новгород",
  weightKg: 8000,
  volumeM3: 20,
  exchangeKm: 400,
  reason: "Ставка не указана",
  insertionAfter: "после операции 2",
  base: snap(162450, 37550, 1021, 630, 391, 39 + 35 / 60),
  potential: snap(161622, 38378, 1030, 1030, 0, 63 + 35 / 60),
  thresholds: { trip: 828, perKm: 2260, perHour: 99324 },
  thresholdReason: null,
  requirements: ["Погрузка требует подтверждения."],
}
test("React card renders ABC, validates and models four amounts, and remount resets scenario", async () => {
  const container = document.getElementById("root"),
    root = createRoot(container)
  const render = async (item, scope = "org1") =>
    React.act(() =>
      root.render(
        React.createElement(CommercialOpportunityCard, { key: scope + JSON.stringify(item), opportunity: item })
      )
    )
  await render(opportunity)
  assert.match(container.textContent, /Рязань → Нижний Новгород/)
  assert.match(container.textContent, /Контакт: доступность не установлена/)
  const input = container.querySelector("input")
  assert.ok(input)
  for (const [rate, net] of [
    ["50000", "211622"],
    ["80000", "241622"],
    ["100000", "261622"],
    ["120000", "281622"],
  ]) {
    await React.act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(input, rate)
      input.dispatchEvent(new window.Event("input", { bubbles: true }))
    })
    const text = container.textContent.replace(/[\s\u00a0\u202f]/g, "")
    assert.ok(text.includes(net), text)
  }
  assert.match(container.textContent, /час — выполнен/)
  await render({ ...opportunity, basePlanId: "changed" })
  assert.equal(container.querySelector("input").value, "")
  await render(opportunity, "org2")
  assert.equal(container.querySelector("input").value, "")
  await React.act(() => root.unmount())
})
test("informational estimate is displayed next to the commercial thresholds", async () => {
  const container = document.getElementById("root"),
    root = createRoot(container)
  const rateEstimate = {
    status: "estimated",
    lowPerKm: 20,
    highPerKm: 40,
    count: 5,
    message: "оценка по 5 похожим грузам вашей организации, не рыночная ставка, не гарантия",
  }
  await React.act(() =>
    root.render(React.createElement(CommercialOpportunityCard, { opportunity: { ...opportunity, rateEstimate } }))
  )
  const text = container.textContent,
    threshold = text.indexOf("На час:"),
    estimate = text.indexOf("Ориентир: 20–40 ₽/км")
  assert.ok(threshold >= 0 && estimate > threshold)
  assert.match(text, /оценка по 5 похожим грузам вашей организации, не рыночная ставка, не гарантия/)
  await React.act(() => root.unmount())
})
