import assert from "node:assert/strict"
import test from "node:test"
import { sumRecordedLedger } from "../.test-build/lib/payments/ledger-overview.js"

test("overview totals retain kopecks, distinguish completeness, and do not infer missing operations", () => {
  assert.deepEqual(
    sumRecordedLedger([
      { recordedPayments: "3000001", recordedRefunds: "1000000", historyComplete: true },
      { recordedPayments: "99", recordedRefunds: "0", historyComplete: false },
    ]),
    { recordedPayments: "3000100", recordedRefunds: "1000000", incompleteOrders: 1 }
  )
  assert.deepEqual(sumRecordedLedger([]), { recordedPayments: "0", recordedRefunds: "0", incompleteOrders: 0 })
})
