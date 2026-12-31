import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { readFileSync } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"
import path from "node:path"
import ts from "typescript"
registerHooks({
  resolve(s, c, next) {
    if (s.startsWith("@/")) s = pathToFileURL(path.join(process.cwd(), s.slice(2))).href
    return next(s, c)
  },
  load(url, c, next) {
    if (url.endsWith("/assistant/empty-reasons.tsx"))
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
const { emptyReasons } = await import("../lib/routing/empty-reasons.ts"),
  { planResponse } = await import("../lib/routing/api.ts"),
  React = await import("react"),
  { renderToStaticMarkup } = await import("react-dom/server"),
  { EmptyReasonsPanel } = await import("../app/lm/routes/assistant/empty-reasons.tsx")
test("exclusive counts reflect existing filters only, no duplicate IDs", () => {
  const reasons = emptyReasons({
    withoutContact: ["a", "b"],
    skipped: [
      { id: "c", problems: ["срок хранения кеша истёк"] },
      { id: "c", problems: ["окно"] },
    ],
    rejected: [
      { orderId: "d", reason: "превышена масса" },
      { orderId: "e", reason: "дальше радиуса" },
      { orderId: "a", reason: "кузов" },
    ],
    incomplete: true,
  })
  assert.equal(reasons.total, 5)
  assert.deepEqual(
    [reasons.counts.noContact, reasons.counts.ttl, reasons.counts.weight, reasons.counts.radius],
    [2, 1, 1, 1]
  )
  assert.equal(
    Object.values(reasons.counts).reduce((a, b) => a + b, 0),
    reasons.total
  )
  const html = renderToStaticMarkup(
    React.createElement(EmptyReasonsPanel, { reasons, contactFilter: true, onClear: () => {} })
  )
  assert.match(html, /2 — без подтверждённого контакта/)
  assert.match(html, /Снять фильтр/)
  assert.match(html, /Выборка неполная/)
})
test("reason projection does not alter available response data", () => {
  const input = {
    readiness: { blockers: ["нет"] },
    plan: null,
    summary: {},
    reasons: emptyReasons({ withoutContact: ["a"], skipped: [], rejected: [], incomplete: false }),
  }
  const a = planResponse(input),
    b = planResponse({ ...input, reasons: undefined })
  const { reasons, ...rest } = a
  assert.deepEqual(rest, b)
  assert.equal(reasons.total, 1)
})

test("classifies actual capacity, pickup, retention and body diagnostic strings", async () => {
  const { exclusionKind } = await import("../lib/routing/empty-reasons.ts")
  for (const [message, expected] of [
    ["на участке 1 в кузове 21 т при вместимости 20 т", "weight"],
    ["на участке 1 в кузове 90 м³ при вместимости 86 м³", "volume"],
    ["превышен радиус подъезда к погрузке", "radius"],
    ["окно погрузки закрыто", "window"],
    ["срок хранения кеша истёк или на границе — требуется обновление", "ttl"],
    ["не подходит тип кузова", "body"],
  ])
    assert.equal(exclusionKind(message), expected, message)
})
test("bounded pre-accounted identities are exclusive with later observed rejection", () => {
  const reasons = emptyReasons({
    beforeAccounting: ["pre1", "pre2", "contact", "pre1"],
    withoutContact: ["contact"],
    skipped: [{ id: "known", problems: ["окно"] }],
    rejected: [],
    incomplete: true,
  })
  assert.equal(reasons.counts.beforeAccounting, 2)
  assert.equal(reasons.counts.noContact, 1)
  assert.equal(reasons.counts.window, 1)
  assert.equal(reasons.total, 4)
  assert.equal(
    Object.values(reasons.counts).reduce((a, b) => a + b, 0),
    reasons.total
  )
  const html = renderToStaticMarkup(
    React.createElement(EmptyReasonsPanel, { reasons, contactFilter: false, onClear: () => {} })
  )
  assert.match(html, /2 — отсеяно до учёта/)
  assert.match(html, /Выборка неполная/)
})
test("aggregation converges on explicitly supplied 1000 and 20000 synthetic identities, not unread storage rows", () => {
  for (const size of [1000, 20000]) {
    const beforeAccounting = [],
      withoutContact = [],
      skipped = [],
      rejected = []
    for (let i = 0; i < size; i++) {
      const id = `synthetic-${i}`
      switch (i % 4) {
        case 0:
          beforeAccounting.push(id)
          break
        case 1:
          withoutContact.push(id)
          break
        case 2:
          skipped.push({ id, problems: ["срок хранения кеша истёк"] })
          break
        default:
          rejected.push({ orderId: id, reason: "окно погрузки закрыто" })
      }
    }
    const result = emptyReasons({ beforeAccounting, withoutContact, skipped, rejected, incomplete: true })
    assert.equal(result.total, size)
    assert.equal(
      Object.values(result.counts).reduce((a, b) => a + b, 0),
      size
    )
    assert.equal(result.counts.beforeAccounting, size / 4)
  }
})

test("v31 headline uses category counts, not most frequent exact rejection", async () => {
  const { emptyReasonHeadline, exclusionKind } = await import("../lib/routing/empty-reasons.ts")
  const reasons = emptyReasons({
    withoutContact: [],
    skipped: [],
    incomplete: true,
    rejected: [
      { orderId: "1", reason: "нужен кузов «рефрижератор», у машины tent" },
      { orderId: "2", reason: "нужен кузов «рефрижератор», у машины tent" },
      { orderId: "3", reason: "не вошёл в цепочку: не влезает в лимит 168 ч: получилось 168.7 ч" },
      { orderId: "4", reason: "не вошёл в цепочку: не влезает в лимит 168 ч: получилось 170 ч" },
      { orderId: "5", reason: "не вошёл в цепочку: не влезает в лимит 168 ч: получилось 171 ч" },
      { orderId: "6", reason: "цена не указана — согласуйте ставку с фрахтователем" },
    ],
  })
  assert.equal(exclusionKind("не влезает в лимит 168 ч: получилось 168.7 ч"), "horizon")
  assert.equal(reasons.counts.horizon, 3)
  assert.equal(reasons.counts.body, 2)
  assert.equal(reasons.counts.price, 1)
  const headline = emptyReasonHeadline(reasons)
  assert.match(headline, /срок маршрута — 3/)
  assert.match(headline, /Данные неполные/)
  assert.doesNotMatch(headline, /тип кузова/)
  assert.match(
    (await import("../lib/routing/empty-reasons.ts")).formatEmptyReasons(reasons),
    /1 — нет подтверждённой ставки/
  )
})

test("v31 board names decode quotes but not arbitrary HTML", async () => {
  const { decodeBoardName } = await import("../lib/ati/board-name.ts")
  assert.equal(decodeBoardName("Площадка &quot;Тест&quot; &#34;A&#x22;"), 'Площадка "Тест" "A"')
  assert.equal(decodeBoardName("&lt;script&gt; &amp;quot;"), "&lt;script&gt; &amp;quot;")
})

test("v31 client shows the dominant observed category for a no-plan response", async () => {
  const { requestServerPlan } = await import("../lib/routing/client.ts")
  const reasons = emptyReasons({
    withoutContact: [],
    skipped: [],
    incomplete: true,
    rejected: [
      { orderId: "a", reason: "нужен кузов «рефрижератор»" },
      { orderId: "b", reason: "нужен кузов «рефрижератор»" },
      { orderId: "c", reason: "не влезает в лимит 168 ч: получилось 169 ч" },
      { orderId: "d", reason: "не влезает в лимит 168 ч: получилось 170 ч" },
      { orderId: "e", reason: "не влезает в лимит 168 ч: получилось 171 ч" },
    ],
  })
  const result = await requestServerPlan(
    { loads: [], vehicles: [], startCity: "Тест", startPoint: { lat: 55, lng: 38 }, maxHours: 168 },
    async () => new Response(JSON.stringify({ ok: true, perVehicle: [], reasons }), { status: 200 })
  )
  assert.equal(result.variants.length, 0)
  assert.match(result.note, /срок маршрута — 3/)
  assert.match(result.note, /Данные неполные/)
  assert.deepEqual(result.reasons, reasons)
})

test("v32 explains a measured horizon shortfall without promising a route", async () => {
  const { emptyReasonHeadline } = await import("../lib/routing/empty-reasons.ts")
  const rejected = [
    { orderId: "synthetic", reason: "не вошёл в цепочку: не влезает в лимит 168 ч: получилось 168.7 ч" },
  ]
  const reasons = emptyReasons({ withoutContact: [], skipped: [], rejected, incomplete: true })
  const text = emptyReasonHeadline(reasons, rejected)
  assert.match(text, /не хватило 0,7 ч/)
  assert.match(text, /Попробуйте увеличить срок/)
  assert.doesNotMatch(text, /маршрут точно|гарантированно/)
})
