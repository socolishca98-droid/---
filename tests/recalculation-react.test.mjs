// Synthetic React 19/jsdom, no real browser or HTTP.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import { JSDOM } from "jsdom"
registerHooks({
  load(url, ctx, next) {
    if (url.endsWith("/app/lm/routes/assistant/recalculation.tsx"))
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
const React = await import("react"),
  { createRoot } = await import("react-dom/client")
const { useRecalculation, RecalculationPanel } = await import("../app/lm/routes/assistant/recalculation.tsx")
const operations = [
  { kind: "load", orderId: "A", startAt: "2026-01-01T00:00:00Z", endAt: "2026-01-01T01:00:00Z" },
  { kind: "unload", orderId: "A", startAt: "2026-01-01T02:00:00Z", endAt: "2026-01-01T03:00:00Z" },
  { kind: "load", orderId: "B", startAt: "2026-01-01T04:00:00Z", endAt: "2026-01-01T05:00:00Z" },
  { kind: "unload", orderId: "B", startAt: "2026-01-01T06:00:00Z", endAt: "2026-01-01T07:00:00Z" },
]
const data = {
  planStartAt: "2026-01-01T00:00:00Z",
  vehicleId: "v",
  selectedIds: ["A", "B"],
  includeReturn: true,
  operations,
}
function App({ value, fetcher, scope }) {
  const control = useRecalculation(value, fetcher, scope)
  return React.createElement(
    React.Fragment,
    null,
    React.createElement(RecalculationPanel, { control, title: "План" }),
    React.createElement(RecalculationPanel, { control, title: "Действия" })
  )
}
test("off, loading, success and error; both panels share state", async () => {
  const root = createRoot(document.getElementById("root"))
  let resolve
  const sent = []
  const fetcher = (_url, options) => {
    sent.push(JSON.parse(options.body))
    return new Promise((r) => (resolve = r))
  }
  const render = async (value) => React.act(() => root.render(React.createElement(App, { value, fetcher })))
  await render(undefined)
  assert.equal(document.querySelectorAll("button").length, 0)
  await render(data)
  assert.equal(document.querySelectorAll("button").length, 8)
  await React.act(() => document.querySelector("button").click())
  assert.match(document.body.textContent, /Пересчитываем/)
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].confirmed, operations.slice(0, 2))
  await React.act(async () =>
    resolve({
      ok: true,
      json: async () => ({
        ok: true,
        before: { net: 10, emptyKm: 5 },
        after: { net: 20, emptyKm: 2 },
        preserved: ["A"],
        rebuilt: ["B"],
        plan: { orderIds: ["A", "B"] },
        assumptions: ["Счётчики восстановлены"],
        clientRateSources: [{ id: "B", amount: 80000, source: "указано логистом в запросе" }],
      }),
    })
  )
  assert.match(document.body.textContent, /Остаток: 10 → 20/)
  assert.match(document.body.textContent, /Счётчики восстановлены/)
  assert.match(document.body.textContent, /B: 80000 ₽ — указано логистом в запросе/)
  const buttons = [...document.querySelectorAll("button")]
  await React.act(() => buttons[3].click())
  assert.deepEqual(sent[1].rejectedIds, ["B"])
  await React.act(async () =>
    resolve({
      ok: false,
      json: async () => ({
        ok: false,
        code: "confirmed_leg_time_shifted",
        shifts: [{ orderId: "A", field: "startAt", claimed: "x", actual: "y", deltaMs: -60000 }],
      }),
    })
  )
  assert.match(document.body.textContent, /Время изменилось/)
  assert.match(document.body.textContent, /-60000/)
  await React.act(() => root.unmount())
})
test("loaded prefix gives hint and does not send request", async () => {
  const root = createRoot(document.getElementById("root"))
  let calls = 0
  const mixed = { ...data, operations: [operations[0], operations[2], operations[1], operations[3]] }
  const fetcher = async () => {
    calls++
    throw Error("unexpected")
  }
  await React.act(() => root.render(React.createElement(App, { value: mixed, fetcher })))
  await React.act(() => document.querySelector("button").click())
  assert.equal(calls, 0)
  assert.match(document.body.textContent, /В кузове остаются B/)
  await React.act(() => root.unmount())
})

test("late result is discarded across account scope change", async () => {
  const root = createRoot(document.getElementById("root"))
  let resolve
  const fetcher = () => new Promise((r) => (resolve = r))
  const render = (scope) => React.act(() => root.render(React.createElement(App, { value: data, fetcher, scope })))
  await render("first")
  await React.act(() => document.querySelector("button").click())
  await render("second")
  await React.act(async () =>
    resolve({
      ok: true,
      json: async () => ({ ok: true, before: { net: 10, emptyKm: 5 }, after: { net: 20, emptyKm: 2 } }),
    })
  )
  assert.doesNotMatch(document.body.textContent, /Остаток: 10/)
  assert.doesNotMatch(document.body.textContent, /Пересчитываем/)
  await React.act(() => root.unmount())
})

test("acceptance changes local card only after clicking accept", async () => {
  const root = createRoot(document.getElementById("root"))
  let resolve,
    sent = 0
  const fetcher = () => {
    sent++
    return new Promise((r) => (resolve = r))
  }
  function Screen() {
    const [card, setCard] = React.useState("A → C")
    const control = useRecalculation(data, fetcher, "tenant")
    return React.createElement(
      React.Fragment,
      null,
      React.createElement("p", { "data-card": true }, card),
      React.createElement(RecalculationPanel, {
        control,
        onAccept: (plan) => {
          setCard(plan.orderIds.join(" → "))
          return true
        },
      })
    )
  }
  await React.act(() => root.render(React.createElement(Screen)))
  await React.act(() => document.querySelector("button").click())
  assert.equal(sent, 1)
  await React.act(async () =>
    resolve({
      ok: true,
      json: async () => ({
        ok: true,
        before: { net: 10, emptyKm: 5 },
        after: { net: 20, emptyKm: 2 },
        plan: { orderIds: ["A", "B"] },
      }),
    })
  )
  assert.equal(document.querySelector("[data-card]").textContent, "A → C")
  const accept = [...document.querySelectorAll("button")].find((x) => x.textContent === "Принять новый план")
  assert.ok(accept)
  await React.act(() => accept.click())
  assert.equal(document.querySelector("[data-card]").textContent, "A → B")
  await React.act(() => root.unmount())
})

test("UI sends the same agreed prices and kept IDs with recalculation", async () => {
  const root = createRoot(document.getElementById("root"))
  const sent = []
  const priced = { ...data, keepIds: ["B"], agreedPrices: [{ id: "B", amount: 80000 }] }
  const fetcher = async (_url, options) => {
    sent.push(JSON.parse(options.body))
    return { ok: false, json: async () => ({ ok: false, code: "prefix_infeasible" }) }
  }
  await React.act(() => root.render(React.createElement(App, { value: priced, fetcher, scope: "tenant" })))
  await React.act(async () => document.querySelector("button").click())
  assert.deepEqual(sent[0].keepIds, ["B"])
  assert.deepEqual(sent[0].agreedPrices, [{ id: "B", amount: 80000 }])
  await React.act(() => root.unmount())
})
