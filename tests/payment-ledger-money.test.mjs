import assert from "node:assert/strict"
import test from "node:test"
import { parseLedgerRubles, formatLedgerKopecks } from "../.test-build/lib/payments/ledger-money.js"

test("ввод предоплаты и возврата не теряет копейки", () => {
  assert.equal(parseLedgerRubles("30000,50"), "3000050")
  assert.equal(parseLedgerRubles(" 0.01 "), "1")
  assert.equal(parseLedgerRubles("42"), "4200")
  assert.equal(parseLedgerRubles("0001,5"), "150")
  assert.equal(formatLedgerKopecks("150"), "1,50 ₽")
  assert.equal(formatLedgerKopecks(null), "неизвестно")
})

test("не принимает отрицательные, нулевые, неточные и слишком большие суммы", () => {
  for (const value of ["", "0", "-1", "1,234", "1e3", "1 000", "90071992547410", "0,00"]) {
    assert.equal(parseLedgerRubles(value), null, value)
  }
})
