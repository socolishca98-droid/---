import assert from "node:assert/strict"
import test from "node:test"
import {
  LedgerError,
  MAX_MONEY_KOPECKS,
  summarizeLedger,
  summarizePaymentPosition,
  validateLedgerAppend,
} from "../.test-build/lib/payments/ledger.js"

const payment = (id, amountKopecks) => ({
  eventId: id,
  kind: "payment",
  amountKopecks,
  occurredAt: "2026-11-30T10:00:00.000Z",
})
const refund = (id, amountKopecks) => ({
  eventId: id,
  kind: "refund",
  amountKopecks,
  occurredAt: "2026-11-30T11:00:00.000Z",
})
const calc = (entries, orderStatus = "cancelled", historyComplete = true) =>
  summarizeLedger({ entries, orderStatus, historyComplete })
const append = (entries, entry, orderStatus = "cancelled", historyComplete = true) =>
  validateLedgerAppend({ entries, entry, orderStatus, historyComplete })
const hasCode = (code) => (error) => error instanceof LedgerError && error.code === code

test("частичная предоплата и частичные возвраты учитываются в копейках", () => {
  const entries = [payment("payment-001", 120_050n), refund("refund-0001", 20_025n)]
  assert.deepEqual(calc(entries), {
    recordedPayments: 120_050n,
    recordedRefunds: 20_025n,
    recordedBalance: 100_025n,
    refundDue: 100_025n,
    historyComplete: true,
  })
  const result = append(entries, refund("refund-0002", 100_025n))
  assert.equal(result.duplicate, false)
  assert.equal(result.summary.refundDue, 0n)
  assert.equal(calc(entries, "in_route").refundDue, null)
})

test("неполная старая история не превращается в нулевой или выдуманный возврат", () => {
  assert.equal(calc([], "cancelled", false).refundDue, null)
  const result = calc([payment("payment-001", 500n)], "cancelled", false)
  assert.equal(result.recordedBalance, 500n)
  assert.equal(result.refundDue, null)
})

test("возврат только при отмене и только в пределах записанных оплат", () => {
  const entries = [payment("payment-001", 1000n), refund("refund-0001", 600n)]
  assert.throws(() => append(entries, refund("refund-0002", 401n)), hasCode("refund_exceeds_recorded"))
  assert.throws(() => append(entries, refund("refund-0002", 1n), "delivered"), hasCode("not_cancelled"))
  assert.throws(() => append([], refund("refund-0002", 1n)), hasCode("refund_exceeds_recorded"))
  assert.equal(append(entries, refund("refund-0002", 400n), " cancelled ").summary.refundDue, 0n)
})

test("повтор с тем же ключом не добавляется даже после изменения статуса; разные данные — конфликт", () => {
  const first = refund("refund-0001", 500n)
  const entries = [payment("payment-001", 1000n), first]
  assert.equal(append(entries, first, "delivered").duplicate, true)
  assert.throws(() => append(entries, { ...first, amountKopecks: 600n }), hasCode("idempotency_conflict"))
  assert.throws(() => calc([...entries, first]), hasCode("duplicate_event"))
})

test("отклоняет некорректные суммы, даты и повреждённый баланс", () => {
  for (const amount of [0n, -1n, MAX_MONEY_KOPECKS + 1n]) {
    assert.throws(() => append([], payment("payment-001", amount)), hasCode("invalid_amount"))
  }
  assert.throws(
    () => append([], { ...payment("payment-001", 1n), occurredAt: "2026-02-30T00:00:00.000Z" }),
    hasCode("invalid_date")
  )
  assert.throws(() => calc([refund("refund-0001", 1n)]), hasCode("invalid_balance"))
  assert.throws(
    () => calc([payment("payment-001", MAX_MONEY_KOPECKS), payment("payment-002", 1n)]),
    hasCode("amount_overflow")
  )
})

test("предоплата уменьшает остаток только при известной цене и сверенной полной истории", () => {
  const input = {
    entries: [payment("payment-001", 300_50n)],
    orderStatus: "in_route",
    historyComplete: true,
    contractKopecks: 1000_00n,
  }
  let result = summarizePaymentPosition(input)
  assert.equal(result.recordedPayments, 300_50n)
  assert.equal(result.amountToPay, 699_50n)
  assert.equal(result.overpaid, 0n)
  result = summarizePaymentPosition({ ...input, historyComplete: false })
  assert.equal(result.recordedPayments, 300_50n)
  assert.equal(result.amountToPay, null)
  assert.equal(summarizePaymentPosition({ ...input, contractKopecks: null }).amountToPay, null)
  assert.equal(summarizePaymentPosition({ ...input, orderStatus: "unknown-status" }).amountToPay, null)
  assert.equal(summarizePaymentPosition({ ...input, orderStatus: "cancelled" }).refundDue, 300_50n)
  assert.equal(summarizePaymentPosition({ ...input, orderStatus: "cancelled" }).amountToPay, null)
})

test("полная оплата, нулевая цена и переплата не теряют копейки", () => {
  const input = {
    entries: [payment("payment-001", 1000_01n)],
    orderStatus: "delivered",
    historyComplete: true,
    contractKopecks: 1000_01n,
  }
  assert.equal(summarizePaymentPosition(input).amountToPay, 0n)
  assert.equal(summarizePaymentPosition(input).overpaid, 0n)
  const overpayment = summarizePaymentPosition({ ...input, contractKopecks: 1000_00n })
  assert.equal(overpayment.amountToPay, 0n)
  assert.equal(overpayment.overpaid, 1n)
  assert.equal(summarizePaymentPosition({ ...input, contractKopecks: 0n }).overpaid, 1000_01n)
  assert.throws(() => summarizePaymentPosition({ ...input, contractKopecks: -1n }), hasCode("invalid_contract_amount"))
})

test("пустые или отсутствующие значения ключа и даты не принимаются как строки", () => {
  for (const eventId of [undefined, null, "", 12345678]) {
    assert.throws(() => append([], { ...payment("payment-001", 1n), eventId }), hasCode("invalid_event_id"))
  }
  for (const occurredAt of [undefined, null, ""]) {
    assert.throws(() => append([], { ...payment("payment-001", 1n), occurredAt }), hasCode("invalid_date"))
  }
})
