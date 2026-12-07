import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
const require = createRequire(import.meta.url)
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

test("несогласованные условия сохраняют конкретные заказы, включая несколько и без цены", () => {
  const { missingForDocuments } = require("../.test-build/lib/documents/missing.js")
  const orders = [
    { id: "a", clientName: "А", price: 0, paymentType: null, vatType: null },
    { id: "b", clientName: "Б", paymentType: "cash", vatType: null },
    { id: "c", clientName: "В", paymentType: "cash", vatType: "without_vat" },
  ]
  const issue = missingForDocuments({ route: { orders } }).find((item) => item.key === "payment-terms")
  assert.deepEqual(
    issue.paymentOrders.map((order) => order.id),
    ["a", "b"]
  )
  assert.equal(issue.fix, undefined)
  const dialog = source("components/routes/route-documents-dialog.tsx")
  assert.match(dialog, /paymentOrders\s*\?\.filter/)
  assert.match(dialog, /PaymentTermsDialog/)
  assert.match(dialog, /\/api\/orders\/\$\{encodeURIComponent\(id\)\}/)
})

test("принятие рейса записывает смену, старт рейса и заказ, не сообщает успех при ошибке", () => {
  const page = source("app/m/page.tsx")
  const accept = page.slice(page.indexOf("const acceptTrip"), page.indexOf("// ── На базу"))
  assert.ok(accept.indexOf('"/api/m/shift"') < accept.indexOf('"/api/m/route/stage"'))
  assert.ok(accept.indexOf('"/api/m/route/stage"') < accept.indexOf("/api/m/orders/"))
  assert.match(accept, /command: "start_trip"/)
  assert.match(accept, /!routeRes\.ok \|\| !routeData\.success/)
  const api = source("app/api/m/route/stage/route.ts")
  assert.match(api, /routeStarted && !route\.completedAt/)
  assert.match(api, /startedAt: now, status: "in_transit"/)
  assert.match(api, /route\.status === "cancelled"/)
})

test("поля заказа видны сразу, письмо создаётся после сохранения и без автоотправки", () => {
  const page = source("app/lm/orders/new/page.tsx")
  assert.doesNotMatch(page, /visibleSteps|Далее: груз|Далее: клиент/)
  for (const group of ["Откуда и куда", "Груз", "Клиент и деньги"]) assert.ok(page.includes(`title="${group}"`))
  assert.match(page, /Сохранить и написать клиенту/)
  assert.match(page, /openEmail && created/)
  assert.match(page, /SendEmailDialog\s+orderId=\{createdOrderId\}\s+defaultOpen/)
  const mail = source("components/orders/send-email-dialog.tsx")
  assert.match(mail, /onClick=\{.*send/)
})

test("документ отступает от безопасной области iPhone", () => {
  assert.match(source("app/lm/orders/[id]/doc/page.tsx"), /16px\+env\(safe-area-inset-top\)/)
})
