import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { readFileSync } from "node:fs"

const require = createRequire(import.meta.url)
const { routesWithDocumentIssues, overdueHomePayments } = require("../.test-build/lib/logist-mobile/home-attention.js")
const { buildPaymentRow } = require("../.test-build/lib/payments/summary.js")

function route(id, overrides = {}) {
  return {
    id,
    status: "completed",
    driver: { name: "Иван" },
    vehicle: { plate: "А123АА" },
    orders: [
      {
        id: "order",
        clientName: "Клиент",
        routeFrom: "Москва",
        routeTo: "Тверь",
        price: 1000,
        weight: 100,
        paymentType: "cash",
        vatType: "none",
        deadline: "2026-11-01",
      },
    ],
    ...overrides,
  }
}

test("показываем только заполнение данных счетов и актов непустых завершённых рейсов", () => {
  const missingPrice = route("price", {
    orders: [{ id: "one", clientName: "Клиент", routeFrom: "Москва", routeTo: "Тверь" }],
  })
  const driverOnly = route("driver", { driver: null })
  const result = routesWithDocumentIssues([
    route("active", { status: "planned", orders: [{}] }),
    route("empty", { orders: [] }),
    driverOnly,
    missingPrice,
  ])
  assert.equal(result[0].route.id, "price")
  assert.ok(result[0].missing.some((item) => item.key === "price" && item.severity === "blocker"))
  assert.equal(
    result.some((item) => ["active", "empty"].includes(item.route.id)),
    false
  )
  assert.equal(
    result.some((item) => item.route.id === "driver"),
    false
  )
  assert.ok(
    result.every((item) =>
      item.missing.every((issue) => issue.kinds.includes("invoice") || issue.kinds.includes("act"))
    )
  )
})

test("просрочка берётся из расчёта оплат, без отменённых и оплаченных заказов", () => {
  const now = new Date("2026-11-20T12:00:00Z")
  const base = {
    id: "a",
    clientName: "Клиент",
    routeFrom: "А",
    routeTo: "Б",
    price: 100,
    status: "delivered",
    isPaid: false,
    dueDate: new Date("2026-11-19T12:00:00Z"),
    createdAt: new Date("2026-11-01T12:00:00Z"),
  }
  const late = buildPaymentRow(base, now)
  const dueToday = buildPaymentRow({ ...base, id: "today", dueDate: new Date("2026-11-20T00:00:00Z") }, now)
  const deferred = buildPaymentRow(
    { ...base, id: "deferred", dueDate: null, deferredDays: 30, deliveredAt: new Date("2026-11-01T12:00:00Z") },
    now
  )
  const paid = buildPaymentRow({ ...base, id: "paid", isPaid: true }, now)
  const cancelled = buildPaymentRow({ ...base, id: "cancelled", status: "cancelled" }, now)
  assert.equal(late.isOverdue, true)
  assert.equal(dueToday.isOverdue, false)
  assert.equal(deferred.isOverdue, false)
  assert.deepEqual(
    overdueHomePayments([dueToday, cancelled, deferred, paid, late]).map((item) => item.id),
    ["a"]
  )
})

test("кнопки ведут к деталям и ошибки не превращаются в пустое состояние", () => {
  const home = readFileSync("app/lm/page.tsx", "utf8")
  const payments = readFileSync("app/lm/payments/page.tsx", "utf8")
  const routePage = readFileSync("app/lm/routes/[id]/page.tsx", "utf8")
  assert.match(home, /\/api\/payments\?tab=overdue/)
  assert.match(home, /aria-expanded=\{expanded\}/)
  assert.match(home, /#documents/)
  assert.match(home, /\/lm\/payments\?orderId=/)
  assert.match(home, /actions\.length === 0 && !anyError/)
  assert.match(home, /последних 50 рейсов/)
  assert.match(payments, /get\("orderId"\)/)
  assert.match(payments, /<ErrorState message=\{error\}/)
  assert.match(routePage, /window\.location\.hash !== "#documents"/)
})
