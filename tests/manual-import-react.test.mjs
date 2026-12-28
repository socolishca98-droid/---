// Synthetic React/jsdom: no real HTTP, browser or database.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import { JSDOM } from "jsdom"
registerHooks({
  load(url, ctx, next) {
    if (url.endsWith("/assistant/manual-import.tsx"))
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
  { createRoot } = await import("react-dom/client"),
  { ManualImportPanel } = await import("../app/lm/routes/assistant/manual-import.tsx")
const div = document.getElementById("root"),
  changes = []
const item = { id: "manual:test", routeFrom: "Москва", routeTo: "Рязань", price: null }
const onChange = (rows) => changes.push(rows)
let enabled = false
const calls = []
globalThis.fetch = async (_url, opts) => {
  calls.push(opts.method ?? "GET")
  if (opts.method === "POST")
    return {
      ok: true,
      json: async () => ({
        ok: true,
        accepted: [item],
        rejected: [{ строка: 3, поле: "from", причина: "Город не найден" }],
        warnings: [{ reason: "Конец окна неизвестен" }],
      }),
    }
  if (opts.method === "DELETE") return { ok: true, json: async () => ({ ok: true }) }
  return { ok: true, json: async () => ({ enabled, stored: false, accepted: [], maxBytes: 1000 }) }
}
test("flag off hides block; enabled upload reports, labels own order and deletes set", async () => {
  let root = createRoot(div)
  await React.act(async () => {
    root.render(React.createElement(ManualImportPanel, { scope: "a", onChange }))
    await Promise.resolve()
  })
  assert.equal(div.textContent, "")
  await React.act(async () => root.unmount())
  enabled = true
  root = createRoot(div)
  await React.act(async () => {
    root.render(React.createElement(ManualImportPanel, { scope: "a", onChange }))
    await Promise.resolve()
  })
  assert.match(div.textContent, /Загрузить заявки/)
  await React.act(async () => {
    const input = div.querySelector("input")
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [{ size: 2, arrayBuffer: async () => new Uint8Array([1, 2]).buffer }],
    })
    input.dispatchEvent(new window.Event("change", { bubbles: true }))
    await Promise.resolve()
    await Promise.resolve()
  })
  assert.match(div.textContent, /Свой заказ/)
  assert.match(div.textContent, /Город не найден/)
  assert.match(div.textContent, /Принято: 1/)
  assert.equal(changes.at(-1).length, 1)
  await React.act(async () => {
    ;[...div.querySelectorAll("button")].find((b) => b.textContent.includes("Удалить")).click()
    await Promise.resolve()
    await Promise.resolve()
  })
  assert.equal(changes.at(-1).length, 0)
  assert.ok(calls.includes("DELETE"))
  await React.act(async () => root.unmount())
})

test("stored repeat upload refreshes the whole tenant set instead of replacing it", async () => {
  const first = { ...item, id: "first" },
    second = { ...item, id: "second" }
  let saved = [first]
  globalThis.fetch = async (_url, opts) => {
    if (opts.method === "POST") {
      saved = [first, second]
      return {
        ok: true,
        json: async () => ({ ok: true, stored: true, accepted: [second], rejected: [], warnings: [] }),
      }
    }
    return { ok: true, json: async () => ({ enabled: true, stored: true, accepted: saved, maxBytes: 1000 }) }
  }
  const root = createRoot(div)
  await React.act(async () => {
    root.render(React.createElement(ManualImportPanel, { scope: "a", onChange }))
    await Promise.resolve()
  })
  await React.act(async () => {
    const input = div.querySelector("input")
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [{ size: 2, arrayBuffer: async () => new Uint8Array([1, 2]).buffer }],
    })
    input.dispatchEvent(new window.Event("change", { bubbles: true }))
    for (let i = 0; i < 8; i++) await Promise.resolve()
  })
  assert.deepEqual(
    changes.at(-1).map((x) => x.id),
    ["first", "second"]
  )
  assert.match(div.textContent, /Принято: 1 · В наборе: 2/)
  await React.act(async () => root.unmount())
})
