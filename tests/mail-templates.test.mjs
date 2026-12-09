/**
 * Тесты текста письма клиенту (счёт, акт, произвольное).
 *
 * Письмо и печатный бланк должны совпадать в цифрах: тот же единый номер
 * (orderDocumentNumber), та же цена (orderPrice: согласованная важнее
 * прайса), тот же НДС (vatBreakdown) и сумма прописью (amountInWords).
 * Проверяем и «плохие» данные: цена не задана — письмо не врёт числом,
 * а прямо говорит об этом.
 *
 * Запуск: npm run test:unit
 */
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const {
  buildLetter,
  buildInvoiceLetter,
  buildActLetter,
  buildCustomLetter,
} = require("../.test-build/lib/mail/templates.js")
const { orderDocumentNumber } = require("../.test-build/lib/documents/build.js")

const CARRIER = {
  name: "ООО «Ромашка»",
  legalName: "ООО «Ромашка»",
  inn: "7600000000",
  kpp: "760001001",
  ogrn: "1207600000000",
  legalAddress: "Ярославль, ул. Докучалова, 12",
  phone: "+7 4852 00-00-00",
  email: "buh@romashka.example.ru",
  bankName: "Сбербанк",
  bankBic: "044525225",
  bankAccount: "40702810938000000001",
  signerName: "Фролов И. А.",
  signerPosition: "Генеральный директор",
}

const order = (extra = {}) => ({
  id: "order-1",
  routeFrom: "Ярославль",
  routeTo: "Москва",
  cargoType: "Бытовая техника",
  weightKg: 12000,
  volumeM3: null,
  priceRub: 45000,
  agreedPriceRub: null,
  createdAt: new Date("2026-12-02T09:00:00Z"),
  clientName: "ООО «Заказчик»",
  clientContact: "zakaz@example.ru",
  clientInn: null,
  clientKpp: null,
  clientAddress: null,
  clientPhone: null,
  paymentType: "bank",
  vatType: "none",
  deferredDays: null,
  deadline: null,
  notes: null,
  ...extra,
})

test("счёт клиенту: номер, сумма и маршрут совпадают с бланком", () => {
  const o = order()
  const letter = buildInvoiceLetter(o, CARRIER)

  assert.equal(letter.subject, `Счёт на оплату № ${orderDocumentNumber(o, "invoice")}`)
  assert.match(letter.subject, /^Счёт на оплату № С-2026-12-02-/)
  assert.match(letter.text, /Ярославль — Москва/)
  assert.match(letter.text, /Бытовая техника/)
  assert.match(letter.text, /45\s000 ₽/)
  assert.match(letter.text, /Сумма прописью:/)
  assert.match(letter.text, /ООО «Ромашка»/)
  assert.match(letter.text, /ИНН 7600000000 \/ КПП 760001001/)
  assert.match(letter.text, /Банк: Сбербанк, БИК 044525225, р\/с 40702810938000000001/)
  // реквизиты клиента в письмо не попадают
  assert.doesNotMatch(letter.text, /zakaz@example\.ru/)
})

test("акт клиенту: номер акта (А-) и сумма согласованной цены", () => {
  const o = order({ agreedPriceRub: 50000 })
  const letter = buildActLetter(o, CARRIER)

  assert.equal(letter.subject, `Акт выполненных работ № ${orderDocumentNumber(o, "act")}`)
  assert.match(letter.subject, /^Акт выполненных работ № А-2026-12-02-/)
  // согласованная цена важнее прайса, как и в бланке
  assert.match(letter.text, /50\s000 ₽/)
  assert.doesNotMatch(letter.text, /45\s000 ₽/)
  assert.match(letter.text, /акт выполненных работ/i)
})

test("НДС считается по условию заказа", () => {
  const withVat = buildInvoiceLetter(order({ vatType: "included" }), CARRIER)
  assert.match(withVat.text, /НДС включён в стоимость/)

  const without = buildInvoiceLetter(order({ vatType: "none" }), CARRIER)
  assert.match(without.text, /Без НДС/)
})

test("цена не задана — письмо честно говорит об этом, а не печатает 0 ₽", () => {
  const o = order({ priceRub: null, agreedPriceRub: null })
  const letter = buildInvoiceLetter(o, CARRIER)

  assert.doesNotMatch(letter.text, /0 ₽/)
  assert.match(letter.text, /Цена по заказу не задана/)
})

test("произвольное письмо: маршрут в теме, подпись перевозчика в теле", () => {
  const letter = buildCustomLetter(order(), CARRIER)

  assert.match(letter.subject, /Ярославль — Москва/)
  assert.match(letter.text, /Здравствуйте!/)
  assert.match(letter.text, /С уважением,\nООО «Ромашка»/)
  assert.match(letter.text, /Тел\.: \+7 4852 00-00-00/)
})

test("единый вход buildLetter: счёт/акт/произвольное и ошибка на неизвестном виде", () => {
  const o = order()
  assert.equal(buildLetter("invoice", o, CARRIER).subject, buildInvoiceLetter(o, CARRIER).subject)
  assert.equal(buildLetter("act", o, CARRIER).subject, buildActLetter(o, CARRIER).subject)
  assert.equal(buildLetter("custom", o, CARRIER).subject, buildCustomLetter(o, CARRIER).subject)
  assert.throws(() => buildLetter("passport", o, CARRIER), /Неизвестный вид/)
})

test("дата создания письма не выдаётся за дату счёта или акта", () => {
  for (const letter of [buildInvoiceLetter(order(), CARRIER), buildActLetter(order(), CARRIER)]) {
    assert.doesNotMatch(letter.text, /№ [^\s]+ от [0-9]/)
  }
})
