// Destructive isolated CI fixture; never connect this test to a real database.
import assert from "node:assert/strict"
import test from "node:test"
import { PrismaClient } from "@prisma/client"
import { paymentBucket } from "../../.test-build/lib/payments/summary.js"
import { loadLedgerOverview, loadLedgerFlows } from "../../.test-build/lib/payments/ledger-overview.js"
import { createPostgresLedgerStore } from "../../.test-build/lib/payments/ledger-postgres.js"
import {
  readLedger,
  recordLedgerEntry,
  reviewLedgerHistory,
  voidLedgerEntry,
} from "../../.test-build/lib/payments/ledger-service.js"

const url = new URL(process.env.DATABASE_URL || "postgresql://invalid/invalid")
if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== "/ledger_ci") {
  throw new Error("Run only against the isolated local ledger_ci database")
}
const db = new PrismaClient()
const store = createPostgresLedgerStore(db)
const base = { organizationId: "org-a", actorId: "staff-a", orderId: "order-a" }
const operation = {
  ...base,
  kind: "payment",
  eventId: "payment-real-001",
  amountKopecks: "3000000",
  occurredAt: "2026-11-30T10:00:00.000Z",
}

test("real PostgreSQL and Prisma: transactions, isolation, retries and simultaneous refunds", async () => {
  try {
    await assert.rejects(readLedger(store, "org-b", "order-a"), (e) => e.code === "order_not_found")
    const first = await recordLedgerEntry(store, operation)
    assert.equal(first.position.recordedPayments, "3000000")
    assert.equal(first.position.amountToPay, null)
    assert.equal((await recordLedgerEntry(store, operation)).duplicate, true)
    await assert.rejects(
      recordLedgerEntry(store, { ...operation, amountKopecks: "1" }),
      (e) => e.code === "idempotency_conflict"
    )
    await reviewLedgerHistory(store, { ...base, eventId: "review-real-001", kind: "complete", confirmed: true })
    assert.equal((await readLedger(store, "org-a", "order-a")).position.amountToPay, "7000000")
    const fullHistory = (await loadLedgerOverview(db, "org-a")).get("order-a")
    assert.equal(
      paymentBucket({ id: "order-a", status: "in_route", agreedPrice: 100000, ledger: fullHistory }),
      "review"
    )
    assert.equal(
      paymentBucket({ id: "order-a", status: "in_route", agreedPrice: 30000, ledger: fullHistory }),
      "settled"
    )
    await db.$executeRaw`UPDATE "Order" SET "status" = 'cancelled' WHERE "id" = 'order-a'`
    const refund = { ...operation, kind: "refund", amountKopecks: "2000000" }
    const contenders = ["refund-real-001", "refund-real-002"].map((eventId) => ({ ...refund, eventId }))
    const results = await Promise.allSettled(contenders.map((entry) => recordLedgerEntry(store, entry)))
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1)
    assert.equal(results.filter((result) => result.status === "rejected").length, 1)
    const pending = contenders[results.findIndex((result) => result.status === "rejected")]
    await assert.rejects(recordLedgerEntry(store, pending), (e) => e.code === "refund_exceeds_recorded")
    const ledger = await readLedger(store, "org-a", "order-a")
    assert.equal(ledger.position.refundDue, "1000000")
    assert.deepEqual((await loadLedgerOverview(db, "org-a")).get("order-a"), {
      recordedPayments: "3000000",
      recordedRefunds: "2000000",
      historyComplete: true,
    })
    assert.equal((await loadLedgerOverview(db, "org-b")).size, 0)
    assert.equal(
      paymentBucket({
        id: "order-a",
        status: "cancelled",
        ledger: (await loadLedgerOverview(db, "org-a")).get("order-a"),
      }),
      "review"
    )
    // A direct Data API-style role gets no rows even if it has SELECT privilege.
    await db.$executeRawUnsafe("CREATE ROLE ledger_untrusted NOLOGIN")
    await db.$executeRawUnsafe("GRANT USAGE ON SCHEMA public TO ledger_untrusted")
    await db.$executeRawUnsafe('GRANT SELECT ON "PaymentLedgerEntry" TO ledger_untrusted')
    const visible = await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL ROLE ledger_untrusted")
      return tx.$queryRawUnsafe('SELECT "id" FROM "PaymentLedgerEntry"')
    })
    assert.deepEqual(visible, [])
    assert.equal(ledger.entries.length, 2)
    await assert.rejects(db.$executeRaw`UPDATE "PaymentLedgerEntry" SET "amountKopecks"=1 WHERE "orderId"='order-a'`)
    await assert.rejects(
      db.$transaction(async (tx) => {
        await tx.$executeRaw`UPDATE "PaymentLedgerState" SET "historyComplete"=false WHERE "orderId"='order-a'`
        throw new Error("rollback-test")
      }),
      /rollback-test/
    )
    assert.equal((await readLedger(store, "org-a", "order-a")).position.historyComplete, true)
    const recordedRefund = ledger.entries.find((entry) => entry.kind === "refund")
    const correction = {
      ...base,
      eventId: "void-real-001",
      targetEventId: recordedRefund.eventId,
      reason: "Ошибочная запись",
      confirmed: true,
    }
    assert.equal((await voidLedgerEntry(store, correction)).duplicate, false)
    assert.equal((await voidLedgerEntry(store, correction)).duplicate, true)
    const corrected = await readLedger(store, "org-a", "order-a")
    assert.equal(corrected.position.recordedRefunds, "0")
    assert.equal(corrected.position.historyComplete, false)
    assert.equal(
      corrected.entries.find((entry) => entry.eventId === recordedRefund.eventId).voidReason,
      "Ошибочная запись"
    )
    assert.equal((await loadLedgerOverview(db, "org-a")).get("order-a").recordedRefunds, "0")
    const flows = await loadLedgerFlows(db, "org-a", new Date("2026-11-30T00:00:00Z"), new Date("2026-12-01T00:00:00Z"))
    assert.deepEqual(flows, { recordedPayments: "3000000", recordedRefunds: "0", operations: 1 })
    const foreignFlows = await loadLedgerFlows(
      db,
      "org-b",
      new Date("2026-11-30T00:00:00Z"),
      new Date("2026-12-01T00:00:00Z")
    )
    assert.deepEqual(foreignFlows, { recordedPayments: "0", recordedRefunds: "0", operations: 0 })
    await assert.rejects(db.$executeRaw`DELETE FROM "PaymentLedgerVoid" WHERE "orderId" = 'order-a'`)
    // A correction racing with a refund must never leave a negative balance.
    await db.$executeRaw`INSERT INTO "Order" VALUES ('order-race', 'org-a', 'cancelled', 100000, NULL)`
    const raceBase = { ...base, orderId: "order-race" }
    const racePayment = { ...operation, ...raceBase, eventId: "payment-race-001", amountKopecks: "10000" }
    await recordLedgerEntry(store, racePayment)
    const race = await Promise.allSettled([
      voidLedgerEntry(store, {
        ...raceBase,
        eventId: "void-race-001",
        targetEventId: racePayment.eventId,
        reason: "Ошибка записи",
        confirmed: true,
      }),
      recordLedgerEntry(store, { ...racePayment, eventId: "refund-race-001", kind: "refund" }),
    ])
    assert.equal(race.filter((result) => result.status === "fulfilled").length, 1)
    const raceResult = await readLedger(store, "org-a", "order-race")
    assert.ok(BigInt(raceResult.position.recordedRefunds) <= BigInt(raceResult.position.recordedPayments))
  } finally {
    await db.$disconnect()
  }
})
