// Isolated React/jsdom UI with a synthetic server. No real HTTP or DB.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import { JSDOM } from "jsdom"
registerHooks({
  load(url, ctx, next) {
    if (url.endsWith("/manual-contact.tsx"))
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
  { ManualOrderContact } = await import("../app/lm/orders/[id]/manual-contact.tsx")
const div = document.getElementById("root"),
  root = createRoot(div)
let saved = null,
  calls = []
globalThis.fetch = async (url, init) => {
  calls.push({ url, method: init.method ?? "GET", body: init.body })
  if (!url.startsWith("/api/orders/")) throw Error("network forbidden")
  if (init.method === "PUT") saved = JSON.parse(init.body).phone
  return { ok: true, json: async () => ({ success: true, phone: saved, origin: saved ? "MANUAL" : null }) }
}
const render = async () =>
  React.act(async () => {
    root.render(React.createElement(ManualOrderContact, { orderId: "order-a" }))
    await Promise.resolve()
  })
test("explicit manual number survives component reload without prefill from historical contact", async () => {
  await render()
  assert.match(div.textContent, /Независимый контакт/)
  assert.equal(div.querySelector("input").value, "")
  assert.equal(calls.length, 1)
  await React.act(async () => {
    const input = div.querySelector("input")
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(input, "+7 900 123-45-67")
    input.dispatchEvent(new window.Event("input", { bubbles: true }))
    await Promise.resolve()
  })
  await React.act(async () => {
    div.querySelector("button").click()
    await Promise.resolve()
  })
  assert.match(div.textContent, /Номер сохранён/)
  assert.equal(calls.filter((c) => c.method === "PUT").length, 1)
  assert.deepEqual(Object.keys(JSON.parse(calls.find((c) => c.method === "PUT").body)), ["phone"])
  await React.act(async () => root.render(null))
  await render()
  assert.match(div.textContent, /\+7 900 123-45-67/)
  await React.act(async () => root.unmount())
})
test("late response from before focus cannot redisplay a stale number", async () => {
  let release
  let count = 0
  globalThis.fetch = async () => {
    count++
    if (count === 1)
      return new Promise((resolve) => {
        release = resolve
      })
    return { ok: true, json: async () => ({ success: true, phone: null, origin: null }) }
  }
  const nextRoot = createRoot(div)
  await React.act(async () => {
    nextRoot.render(React.createElement(ManualOrderContact, { orderId: "order-a" }))
    await Promise.resolve()
  })
  await React.act(async () => {
    window.dispatchEvent(new window.Event("focus"))
    await Promise.resolve()
  })
  assert.equal(count, 2)
  await React.act(async () => {
    release({ ok: true, json: async () => ({ success: true, phone: "+79001234567", origin: "MANUAL" }) })
    await Promise.resolve()
  })
  assert.doesNotMatch(div.textContent, /\+79001234567/)
  await React.act(async () => nextRoot.unmount())
})
