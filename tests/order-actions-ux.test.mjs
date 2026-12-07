import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const source = (path) => readFileSync(path, "utf8")

test("форма создаётся целиком и не теряет второй телефон или OCR", () => {
  const s = source("app/lm/orders/new/page.tsx")
  assert.doesNotMatch(s, /visibleSteps|Далее: груз|Далее: клиент/)
  for (const field of [
    "routeFrom",
    "routeTo",
    "cargoType",
    "weight",
    "volume",
    "requirements",
    "notes",
    "clientName",
    "clientContact",
    "clientContact2",
    "price",
    "deadline",
  ])
    assert.match(s, new RegExp(`form\\.${field}`))
  assert.match(s, /handleScreenshotUpload/)
  assert.match(s, /form\.clientContact\.trim\(\), form\.clientContact2\.trim\(\)/)
  assert.match(s, /Сохранить и написать клиенту/)
})

test("согласование фиксирует цену и статус, а связанные назначения меняются в рейсе", () => {
  const s = source("app/lm/orders/[id]/page.tsx")
  assert.match(s, /nextOrderAction\(order\)/)
  assert.match(s, /status: "agreed"/)
  assert.match(s, /negotiationStatus: "agreed"/)
  assert.match(s, /agreedPrice: number/)
  assert.match(s, /Цена ещё не определена/)
  assert.match(s, /if \(!orderId \|\| order\?\.routeId\) return/)
  assert.match(s, /Сохранить назначение/)
  assert.match(s, /assignmentConflict/)
  assert.match(s, /PaymentTermsDialog/)
  assert.match(s, /Подтвердить, что экипаж назначен/)
  assert.match(s, /Отметить, что машина в пути/)
  assert.match(s, /Подтвердить доставку заказа/)
  assert.match(s, /отправку документов\. Проверьте их отдельно/)
})

test("сборка не выбирает другой заказ или первый экипаж, если передан id заказа", () => {
  const s = source("app/lm/routes/manual/page.tsx")
  assert.match(s, /\/api\/orders\/\$\{encodeURIComponent\(preOrder\)\}/)
  assert.match(s, /if \(!preOrder && vList\[0\]\?\.id\)/)
  assert.match(s, /if \(preOrder\) \{/)
  assert.match(s, /Указанный заказ недоступен для сборки/)
  assert.match(s, /else if \(list\[0\]\?\.id\)/)
  assert.match(s, /specificData\?\.ok \? specificData\.data\?\.order/)
})
