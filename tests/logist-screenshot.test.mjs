import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { readFileSync } from "node:fs"

const require = createRequire(import.meta.url)
const {
  parseScreenshotText,
  normalizeScreenshotFields,
} = require("../.test-build/lib/logist-mobile/screenshot-parse.js")
const { runWithDeadline } = require("../.test-build/lib/logist-mobile/screenshot-ocr.js")
const { parseScreenshotProviderResponse } = require("../.test-build/lib/logist-mobile/screenshot-provider.js")

test("текст OCR разбирается в маршрут, груз, ставку и два контакта", () => {
  const fields = parseScreenshotText(`Москва → Казань
Груз: продукты
20 т, 82 м³
45 000 руб
ООО Ромашка
+7 900 123-45-67
8 901 234-56-78`)
  assert.deepEqual(fields, {
    routeFrom: "Москва",
    routeTo: "Казань",
    weight: "20000",
    volume: "82",
    price: "45000",
    clientName: "ООО Ромашка",
    clientContact: "+7 900 123-45-67",
    clientContact2: "8 901 234-56-78",
    cargoType: "продукты",
  })
})

test("метки откуда и куда не перепутаны, числа в тысячах не теряют разряды", () => {
  const fields = parseScreenshotText(`Откуда: Ярославль
Куда: Москва
Груз: оборудование
Вес 5 000 кг
Стоимость 75 тыс. руб
ООО Вектор
+7 999 111-22-33`)
  assert.equal(fields.routeFrom, "Ярославль")
  assert.equal(fields.routeTo, "Москва")
  assert.equal(fields.weight, "5000")
  assert.equal(fields.price, "75000")
  assert.equal(fields.cargoType, "оборудование")
})

test("стрелка в отдельной строке и форма биржи с весом и объемом через слэш", () => {
  const fields = parseScreenshotText(`Москва (Московская обл.)
→ Казань
20 / 82 стройматериалы
150 000 руб НДС
КОНТАКТЫ
ООО Пример
+7 999 111-22-33`)
  assert.equal(fields.routeFrom, "Москва (Московская обл.)")
  assert.equal(fields.routeTo, "Казань")
  assert.equal(fields.weight, "20000")
  assert.equal(fields.volume, "82")
  assert.equal(fields.price, "150000")
  assert.equal(fields.clientName, "ООО Пример")
  assert.equal(fields.notes, "150 000 руб НДС")
})

test("подписи в отдельных строках не подставляют одну и ту же точку вместо маршрута", () => {
  const fields = parseScreenshotText("Откуда:\nЯрославль\nКуда:\nМосква\nВес: 5 т")
  assert.equal(fields.routeFrom, "Ярославль")
  assert.equal(fields.routeTo, "Москва")
  const missing = parseScreenshotText("Откуда:\nКуда: Москва\nГруз: продукты")
  assert.equal(missing.routeFrom, undefined)
  assert.equal(missing.routeTo, "Москва")
})

test("неизвестный текст и непроверенный JSON не выдумывают поля", () => {
  assert.deepEqual(parseScreenshotText("нечёткий рисунок"), {})
  const prices = parseScreenshotText("45 000 руб - без НДС\nКОНТАКТЫ\n+7 900 123-45-67")
  assert.equal(prices.routeFrom, undefined)
  assert.equal(prices.routeTo, undefined)
  assert.equal(prices.clientName, undefined)
  assert.deepEqual(
    normalizeScreenshotFields({
      routeFrom: {},
      price: "неизвестно",
      weight: Infinity,
      volume: "12,5",
      clientContact: null,
    }),
    { volume: "12.5" }
  )
})

test("таймаут и отмена прерывают ожидание, сигнал доходит до задачи", async () => {
  let stopped = false
  await assert.rejects(
    runWithDeadline(
      (signal) =>
        new Promise(() => {
          signal.addEventListener("abort", () => {
            stopped = true
          })
        }),
      10
    ),
    /слишком много времени/
  )
  assert.equal(stopped, true)
  const controller = new AbortController()
  let cancelled = false
  const waiting = runWithDeadline(
    (signal) =>
      new Promise(() => {
        signal.addEventListener("abort", () => {
          cancelled = true
        })
      }),
    1000,
    controller.signal
  )
  controller.abort()
  await assert.rejects(waiting, /отменено/)
  assert.equal(cancelled, true)
  assert.equal(await runWithDeadline(async () => "готово", 1000), "готово")
})

test("экран показывает честный результат, поддерживает отмену и не затирает введённое во время OCR", () => {
  const page = readFileSync(new URL("../app/lm/orders/new/page.tsx", import.meta.url), "utf8")
  assert.match(page, /parseScreenshotText\(rawText\)/)
  assert.match(page, /prev\[key\] === initialForm\[key\]/)
  assert.match(page, /Отменить распознавание/)
  assert.match(page, /Показать распознанный текст/)
  assert.match(page, /один или оба адреса не распознаны/)
  assert.match(page, /Текст не удалось разобрать на поля/)
  const config = readFileSync(new URL("../next.config.mjs", import.meta.url), "utf8")
  assert.match(config, /wasm-unsafe-eval/)
})

test("ответ модели с markdown JSON или без обёртки правильно читается", () => {
  const value = { routeFrom: "Москва", routeTo: "Казань", weight: 5000 }
  assert.deepEqual(parseScreenshotProviderResponse(JSON.stringify(value)), value)
  assert.deepEqual(parseScreenshotProviderResponse("```json\n" + JSON.stringify(value) + "\n```"), value)
  assert.deepEqual(parseScreenshotProviderResponse("```\n" + JSON.stringify(value) + "\n```"), value)
  assert.throws(() => parseScreenshotProviderResponse("это не JSON"))
})
