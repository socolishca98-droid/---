import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { PGlite } from "@electric-sql/pglite"
import { loadLedgerOverview, loadLedgerFlows } from "../.test-build/lib/payments/ledger-overview.js"
import { createPostgresLedgerStore } from "../.test-build/lib/payments/ledger-postgres.js"
import {
  readLedger,
  recordLedgerEntry,
  reviewLedgerHistory,
  voidLedgerEntry,
} from "../.test-build/lib/payments/ledger-service.js"

const ddl = readFileSync(new URL("../audit/payment-ledger-proposal/postgres.sql", import.meta.url), "utf8")

// Вызывает настоящий адаптер, подменяя транспорт Prisma на изолированную PGlite.
function transport(db) {
  return {
    $transaction: (work) =>
      db.transaction((tx) =>
        work({
          $queryRaw: async (query) => (await tx.query(query.text, query.values)).rows,
          $executeRaw: async (query) => (await tx.query(query.text, query.values)).affectedRows,
        })
      ),
  }
}

test("Postgres-адаптер: предоплата, сверка, отмена, возврат и изоляция организации", async () => {
  const db = new PGlite()
  try {
    await db.exec(
      'CREATE TABLE "Order" ("id" TEXT PRIMARY KEY, "organizationId" TEXT, "status" TEXT, "price" INT, "agreedPrice" INT); INSERT INTO "Order" VALUES (\'one\',\'a\',\'in_route\',100000,NULL)'
    )
    await db.exec(ddl)
    await db.exec(readFileSync("prisma/deploy-migrations/2026-12-12-payment-ledger-corrections.postgres.sql", "utf8"))
    const store = createPostgresLedgerStore(transport(db))
    const base = { organizationId: "a", actorId: "staff-a", orderId: "one" }
    const payment = {
      ...base,
      eventId: "payment-test-001",
      kind: "payment",
      amountKopecks: "3000000",
      occurredAt: "2026-11-30T10:00:00.000Z",
      reference: "платёж",
    }
    assert.equal((await readLedger(store, "a", "one")).position.amountToPay, null)
    assert.equal((await db.query('SELECT count(*)::int AS c FROM "PaymentLedgerState"')).rows[0].c, 0)
    await assert.rejects(readLedger(store, "b", "one"), (error) => error.code === "order_not_found")
    assert.equal((await recordLedgerEntry(store, payment)).position.recordedPayments, "3000000")
    assert.equal((await recordLedgerEntry(store, payment)).duplicate, true)
    await reviewLedgerHistory(store, { ...base, eventId: "review-test-001", kind: "complete", confirmed: true })
    assert.equal((await readLedger(store, "a", "one")).position.amountToPay, "7000000")
    await db.exec('UPDATE "Order" SET "status"=\'cancelled\' WHERE "id"=\'one\'')
    const refund = { ...payment, eventId: "refund-test-001", kind: "refund", amountKopecks: "1000000" }
    const outcome = await recordLedgerEntry(store, refund)
    assert.equal(outcome.position.refundDue, "2000000")
    await assert.rejects(
      recordLedgerEntry(store, { ...refund, eventId: "refund-test-002", amountKopecks: "2000001" }),
      (error) => error.code === "refund_exceeds_recorded"
    )
    await db.exec(
      'INSERT INTO "Order" VALUES (\'corrupt\',\'c\',\'cancelled\',100000,NULL); INSERT INTO "PaymentLedgerState" ("organizationId","orderId") VALUES (\'c\',\'corrupt\'); INSERT INTO "PaymentLedgerEntry" ("id","organizationId","orderId","eventId","kind","amountKopecks","occurredAt","actorId") VALUES (\'bad\',\'c\',\'corrupt\',\'refund-bad-001\',\'refund\',100,now(),\'staff-a\')'
    )
    await assert.rejects(
      reviewLedgerHistory(store, {
        ...base,
        orderId: "corrupt",
        organizationId: "c",
        eventId: "review-bad-001",
        kind: "complete",
        confirmed: true,
      }),
      (error) => error.code === "invalid_balance"
    )
    const corrupt = await db.query('SELECT "historyComplete" FROM "PaymentLedgerState" WHERE "orderId"=\'corrupt\'')
    assert.equal(corrupt.rows[0].historyComplete, false)
    const ledger = await readLedger(store, "a", "one")
    assert.equal(ledger.entries.length, 2)
    assert.equal(ledger.position.refundDue, "2000000")
    const correction = {
      ...base,
      eventId: "void-test-001",
      targetEventId: payment.eventId,
      reason: "Ошибка ввода",
      confirmed: true,
    }
    await assert.rejects(
      voidLedgerEntry(store, { ...correction, organizationId: "b" }),
      (e) => e.code === "order_not_found"
    )
    await assert.rejects(voidLedgerEntry(store, correction), (e) => e.code === "void_breaks_balance")
    const voidRefund = { ...correction, eventId: "void-refund-001", targetEventId: refund.eventId }
    assert.equal((await voidLedgerEntry(store, voidRefund)).duplicate, false)
    assert.equal((await voidLedgerEntry(store, voidRefund)).duplicate, true)
    await assert.rejects(
      voidLedgerEntry(store, { ...voidRefund, reason: "Другая причина" }),
      (e) => e.code === "idempotency_conflict"
    )
    await assert.rejects(
      voidLedgerEntry(store, { ...voidRefund, eventId: "void-refund-002" }),
      (e) => e.code === "already_voided"
    )
    const afterVoid = await readLedger(store, "a", "one")
    assert.equal(afterVoid.position.recordedRefunds, "0")
    assert.equal(afterVoid.position.historyComplete, false)
    assert.equal(afterVoid.position.refundDue, null)
    assert.equal(afterVoid.entries.length, 2)
    assert.equal(afterVoid.entries.find((entry) => entry.eventId === refund.eventId).voidReason, "Ошибка ввода")
    assert.equal((await recordLedgerEntry(store, refund)).duplicate, true)
    assert.equal((await readLedger(store, "a", "one")).position.recordedRefunds, "0")
    assert.equal(
      (await loadLedgerOverview({ $queryRaw: async (q) => (await db.query(q.text, q.values)).rows }, "a")).get("one")
        .recordedRefunds,
      "0"
    )
    assert.equal((await voidLedgerEntry(store, correction)).duplicate, false)
    assert.equal((await readLedger(store, "a", "one")).position.recordedPayments, "0")
    const dbTransport = { $queryRaw: async (q) => (await db.query(q.text, q.values)).rows }
    const flows = await loadLedgerFlows(
      dbTransport,
      "a",
      new Date("2026-11-30T00:00:00Z"),
      new Date("2026-12-01T00:00:00Z")
    )
    assert.deepEqual(flows, { recordedPayments: "0", recordedRefunds: "0", operations: 0 })
    const foreign = await loadLedgerFlows(
      dbTransport,
      "x",
      new Date("2026-11-30T00:00:00Z"),
      new Date("2026-12-01T00:00:00Z")
    )
    assert.deepEqual(foreign, { recordedPayments: "0", recordedRefunds: "0", operations: 0 })
  } finally {
    await db.close()
  }
})
