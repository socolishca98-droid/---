import test from "node:test"
import assert from "node:assert/strict"
import {
  buildPaymentRow,
  withPaymentLedger,
  paymentBucket,
  paymentDueDate,
  buildPaymentsSummary,
  buildDebtors,
  paymentStateLabel,
  isOverdueRow,
} from "../.test-build/lib/payments/summary.js"
import { buildClientStats } from "../.test-build/lib/clients/stats.js"
import { buildPaymentsBlock } from "../.test-build/lib/reports/aggregate.js"

const now = new Date("2026-12-15T12:00:00")
const ago = new Date("2026-12-10T00:00:00")
const future = new Date("2026-12-25T00:00:00")
const base = { id: "one", status: "negotiation", price: 10000, agreedPrice: 10000, isPaid: false, createdAt: ago }
const ledger = (p, r, complete) => ({
  recordedPayments: String(p),
  recordedRefunds: String(r),
  historyComplete: complete,
})
const row = (patch = {}, journal = null, available = true) =>
  withPaymentLedger(buildPaymentRow({ ...base, ...patch }, now), journal, now, available)

test("согласование не становится долгом или просрочкой от цены и даты", () => {
  for (const status of ["search", "negotiation", "new", "proposed"]) {
    const r = row({ status, dueDate: ago })
    assert.equal(r.bucket, "planned")
    assert.equal(isOverdueRow(r), false)
    assert.equal(buildPaymentsSummary([r]).totalPending, 0)
    assert.equal(buildDebtors([r]).length, 0)
  }
})

test("оплата по явному сроку только после согласования; будущее и неизвестное отдельно", () => {
  assert.equal(row({ status: "agreed", dueDate: future }).bucket, "planned")
  assert.equal(row({ status: "agreed", dueDate: ago }).bucket, "pending")
  assert.equal(row({ status: "delivered", dueDate: null }).bucket, "review")
  assert.equal(row({ status: "unexpected-status", dueDate: ago }).bucket, "review")
  assert.equal(row({ status: "delivered", dueDate: ago }).isOverdue, true)
})

test("условие предоплаты не делает цену долгом, даже если задан старый флаг оплаты", () => {
  for (const status of ["negotiation", "agreed", "delivered"]) {
    for (const isPaid of [false, true]) {
      const r = row({ status, isPaid, paymentType: "prepay", dueDate: ago })
      assert.equal(r.bucket, "review")
      assert.equal(buildPaymentsSummary([r]).totalPending, 0)
      assert.equal(buildPaymentsSummary([r]).totalPaid, 0)
      assert.equal(r.isOverdue, false)
    }
  }
})

test("отмена не исчезает: возврат проверяется, пока полная история не показывает нулевой остаток", () => {
  assert.equal(row({ status: "cancelled" }).bucket, "review")
  assert.equal(row({ status: "cancelled", isPaid: true }).bucket, "review")
  assert.equal(row({ status: "cancelled" }, ledger(100000, 0, false)).bucket, "review")
  assert.equal(row({ status: "cancelled" }, ledger(100000, 25000, true)).bucket, "review")
  assert.equal(row({ status: "cancelled" }, ledger(100000, 100000, true)).bucket, "closed")
  assert.equal(row({ status: "cancelled" }, ledger(0, 0, true)).bucket, "closed")
  assert.match(paymentStateLabel(row({ status: "cancelled" })), /Проверить оплату и возврат/)
})

test("частичная история, полная оплата, недоступность журнала — разные состояния", () => {
  assert.equal(row({ status: "delivered", dueDate: ago }, ledger(400000, 0, false)).bucket, "review")
  assert.equal(row({ status: "delivered", dueDate: ago }, ledger(400000, 0, true)).bucket, "review")
  assert.equal(row({ status: "delivered", dueDate: ago }, ledger(1000000, 0, true)).bucket, "settled")
  assert.equal(row({ status: "delivered", agreedPrice: null }, ledger(1000000, 0, true)).bucket, "review")
  assert.equal(row({ status: "delivered", dueDate: ago }, null, false).bucket, "review")
  assert.equal(
    buildPaymentsSummary([row({ status: "delivered", dueDate: ago }, ledger(400000, 0, true))]).totalPending,
    0
  )
})

test("старая дата из отсрочки не выдаётся за подтверждённую и не порождает просрочку", () => {
  const legacy = { ...base, status: "agreed", dueDate: ago, deferredDays: 5, deliveredAt: null }
  assert.equal(paymentDueDate(legacy), null)
  assert.equal(paymentBucket(legacy, now), "review")
  const mismatch = { ...legacy, status: "delivered", deliveredAt: new Date("2026-12-12T00:00:00") }
  assert.equal(paymentDueDate(mismatch), null)
  assert.equal(paymentBucket(mismatch, now), "review")
  const completed = { ...mismatch, dueDate: null }
  assert.equal(paymentDueDate(completed).getDate(), 17)
  assert.equal(paymentBucket(completed, now), "planned")
})

test("отчёты и карточка клиента не считают ранние, отменённые и несверенные заказы долгом", () => {
  const items = [
    { ...base, id: "early", dueDate: ago },
    { ...base, id: "cancel", status: "cancelled", isPaid: true },
    { ...base, id: "partial", status: "delivered", dueDate: ago, ledger: ledger(300000, 0, true) },
    { ...base, id: "due", status: "delivered", dueDate: ago },
  ]
  const c = buildClientStats(items, now)
  const report = buildPaymentsBlock(items, now)
  assert.equal(c.unpaidRub, 10000)
  assert.equal(c.overdueRub, 10000)
  assert.equal(c.reviewCount, 2)
  assert.equal(report.pendingRub, 10000)
  assert.equal(report.overdueRub, 10000)
  assert.equal(report.reviewCount, 2)
})

test("при недоступном журнале даже отклонённый заказ не теряет возможные операции", () => {
  for (const status of ["rejected", "expired"]) {
    const r = row({ status }, null, false)
    assert.equal(r.bucket, "review")
  }
})
