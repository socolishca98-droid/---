import "./helpers/ts-resolver.mjs"
// Real React/jsdom interaction with synthetic HTTP. Run only in isolated copy.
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
    if (/\/(?:commercial-(?:card|contact)|rate-estimate)\.tsx$/.test(url))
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
class Channel {
  static all = new Set()
  constructor() {
    Channel.all.add(this)
  }
  postMessage(data) {
    for (const c of Channel.all) if (c !== this) c.onmessage?.({ data })
  }
  close() {
    Channel.all.delete(this)
  }
}
globalThis.BroadcastChannel = Channel
const React = await import("react"),
  { createRoot } = await import("react-dom/client"),
  { CommercialOpportunityCard } = await import("../app/lm/routes/assistant/commercial-card.tsx")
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
const offer = {
  identity: { kind: "cache", internalId: "cache-B" },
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
const response = (status, data) => ({ ok: status >= 200 && status < 300, status, json: async () => data })
let calls = [],
  handler
const good = () => response(200, { success: true, phone: "+70000000001", connectionGeneration: "gen-A" })
globalThis.fetch = async (url, init) => {
  calls.push([url, init])
  if (url === "/api/ati/connection")
    return response(200, { connected: true, connection: { id: "gen-A", status: "active" } })
  if (url === "/api/ati/loads/contacts") return handler()
  throw Error("network forbidden")
}
const div = document.getElementById("root")
let root
const render = async (o = offer, scope = "org-A:user-A") =>
  React.act(async () => {
    root.render(
      React.createElement(CommercialOpportunityCard, {
        key: scope + JSON.stringify(o),
        opportunity: o,
        accessScope: scope,
      })
    )
  })
const button = (label) => [...div.querySelectorAll("button")].find((b) => b.textContent.includes(label))
const click = async (label) =>
  React.act(async () => {
    const b = button(label)
    assert.ok(b, div.textContent)
    b.dispatchEvent(new window.MouseEvent("click", { bubbles: true }))
    await Promise.resolve()
  })
const setRate = async (rate) =>
  React.act(async () => {
    const input = div.querySelector("input")
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(input, rate)
    input.dispatchEvent(new window.Event("input", { bubbles: true }))
  })
test("commercial contact card: explicit request, errors, race, cancellation and local economics", async () => {
  root = createRoot(div)
  calls = []
  handler = async () => good()
  await render()
  assert.match(div.textContent, /доступность не установлена/)
  assert.equal(calls.length, 0)
  await setRate("50000")
  assert.ok(div.textContent.replace(/[\s\u00a0\u202f]/g, "").includes("211622"))
  await click("Получить контакт")
  assert.equal(calls.filter((x) => x[0].includes("/contacts")).length, 1)
  assert.match(div.textContent, /\+70000000001/)
  assert.ok(div.querySelector('a[href^="tel:"]'))
  assert.ok(div.textContent.replace(/[\s\u00a0\u202f]/g, "").includes("211622"))
  await click("Скрыть контакт")
  assert.doesNotMatch(div.textContent, /\+70000000001/)
  for (const [status, data, re] of [
    [401, { code: "ati_authentication" }, /авторизация/],
    [403, { code: "ati_access" }, /Доступ ограничен/],
    [422, { code: "phone_unavailable" }, /не предоставила/],
    [422, { code: "contact_id_missing" }, /идентификаторов/],
    [502, {}, /Временная ошибка/],
  ]) {
    handler = async () => response(status, data)
    await click("Получить контакт")
    assert.match(div.textContent, re)
    assert.ok(div.textContent.replace(/[\s\u00a0\u202f]/g, "").includes("211622"))
  }
  handler = async () => {
    throw Error("network forbidden")
  }
  await click("Получить контакт")
  assert.match(div.textContent, /Не удалось получить/)
  handler = async () => response(429, { code: "ati_rate_limit", retryAfterSeconds: 12 })
  await click("Получить контакт")
  assert.match(div.textContent, /12 сек/)
  assert.equal(button("Получить контакт").disabled, true)
  await render({ ...offer, basePlanId: "new-base" })
  await render()
  await setRate("50000")
  handler = async () => good()
  await click("Получить контакт")
  assert.match(div.textContent, /\+70000000001/)
  await React.act(async () => window.dispatchEvent(new window.Event("focus")))
  assert.doesNotMatch(div.textContent, /\+70000000001/)
  let release
  handler = () =>
    new Promise((resolve) => {
      release = resolve
    })
  const before = calls.length
  await React.act(async () => {
    button("Получить контакт").click()
    button("Получить контакт")?.click()
    await Promise.resolve()
  })
  assert.equal(calls.length, before + 1)
  assert.ok(button("Отменить"))
  await click("Отменить")
  await React.act(async () => release(good()))
  assert.doesNotMatch(div.textContent, /\+70000000001/)
  release = null
  await click("Получить контакт")
  await render(offer, "org-B:user-B")
  await React.act(async () => release(good()))
  assert.doesNotMatch(div.textContent, /\+70000000001/)
  handler = async () => good()
  await click("Получить контакт")
  assert.match(div.textContent, /\+70000000001/)
  await React.act(async () => {
    const c = new Channel()
    c.postMessage("changed")
    c.close()
  })
  assert.doesNotMatch(div.textContent, /\+70000000001/)
  release = null
  handler = () =>
    new Promise((resolve) => {
      release = resolve
    })
  await click("Получить контакт")
  await React.act(async () => {
    const c = new Channel()
    c.postMessage("changed")
    c.close()
  })
  await React.act(async () => release(good()))
  assert.doesNotMatch(div.textContent, /\+70000000001/)
  handler = async () => good()
  await click("Получить контакт")
  assert.match(div.textContent, /\+70000000001/)
  await render(offer, "org-B:user-C")
  assert.doesNotMatch(div.textContent, /\+70000000001/)
  await click("Получить контакт")
  assert.match(div.textContent, /\+70000000001/)
  await render({ ...offer, identity: { kind: "cache", internalId: "different" } }, "org-B:user-C")
  assert.doesNotMatch(div.textContent, /\+70000000001/)
  const beforeMissing = calls.length
  await render({ ...offer, identity: { kind: "cache", internalId: "" } }, "org-B:user-C")
  assert.match(div.textContent, /недостаточно идентификаторов/)
  assert.equal(button("Получить контакт"), undefined)
  assert.equal(calls.length, beforeMissing)
  assert.equal(window.localStorage.length, 0)
  assert.equal(window.sessionStorage.length, 0)
  await React.act(async () => root.unmount())
})
