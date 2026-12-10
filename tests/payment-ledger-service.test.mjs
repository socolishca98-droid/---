// Адаптер только для теста: настоящий серверный адаптер и API не подключены.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { PGlite } from "@electric-sql/pglite"
import { recordLedgerEntry, reviewLedgerHistory } from "../.test-build/lib/payments/ledger-service.js"

const proposal = readFileSync(new URL("../audit/payment-ledger-proposal/postgres.sql", import.meta.url), "utf8")

function pgliteStore(db, failAfterInsert = false) {
  return {
    transaction: (work) =>
      db.transaction((sql) =>
        work({
          async lockOrder(org, id) {
            const { rows } = await sql.query(
              'SELECT "status", "priceRub", "agreedPriceRub" FROM "Order" WHERE "organizationId"=$1 AND "id"=$2 FOR UPDATE',
              [org, id]
            )
            return rows[0] || null
          },
          async lockOrCreateState(org, id) {
            await sql.query(
              'INSERT INTO "PaymentLedgerState" ("organizationId", "orderId") VALUES ($1,$2) ON CONFLICT DO NOTHING',
              [org, id]
            )
            const { rows } = await sql.query(
              'SELECT "historyComplete" FROM "PaymentLedgerState" WHERE "organizationId"=$1 AND "orderId"=$2 FOR UPDATE',
              [org, id]
            )
            return rows[0]
          },
          async getState(org, id) {
            const { rows } = await sql.query(
              'SELECT "historyComplete" FROM "PaymentLedgerState" WHERE "organizationId"=$1 AND "orderId"=$2 FOR UPDATE',
              [org, id]
            )
            return rows[0] || null
          },
          async listEntries(org, id, limit) {
            const { rows } = await sql.query(
              'SELECT "eventId", "kind", "amountKopecks", "occurredAt", "recordedAt", "actorId", "reference" FROM "PaymentLedgerEntry" WHERE "organizationId"=$1 AND "orderId"=$2 ORDER BY "recordedAt", "id" LIMIT $3',
              [org, id, limit]
            )
            return rows.map((row) => ({
              ...row,
              amountKopecks: BigInt(row.amountKopecks),
              occurredAt: new Date(row.occurredAt).toISOString(),
              recordedAt: new Date(row.recordedAt).toISOString(),
            }))
          },
          async insertEntry(org, id, entry) {
            await sql.query(
              'INSERT INTO "PaymentLedgerEntry" ("id","organizationId","orderId","eventId","kind","amountKopecks","occurredAt","recordedAt","actorId","reference") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
              [
                `id-${entry.eventId}`,
                org,
                id,
                entry.eventId,
                entry.kind,
                entry.amountKopecks.toString(),
                entry.occurredAt,
                entry.recordedAt,
                entry.actorId,
                entry.reference,
              ]
            )
          },
          async findReview(org, id, eventId) {
            const { rows } = await sql.query(
              'SELECT "eventId", "kind", "actorId", "recordedAt" FROM "PaymentLedgerReview" WHERE "organizationId"=$1 AND "orderId"=$2 AND "eventId"=$3',
              [org, id, eventId]
            )
            return rows[0] || null
          },
          async insertReview(org, id, review) {
            await sql.query(
              'INSERT INTO "PaymentLedgerReview" ("id","organizationId","orderId","eventId","kind","actorId","recordedAt") VALUES ($1,$2,$3,$4,$5,$6,$7)',
              [`review-${review.eventId}`, org, id, review.eventId, review.kind, review.actorId, review.recordedAt]
            )
          },
          async setHistoryState(org, id, complete, actor, at) {
            await sql.query(
              'UPDATE "PaymentLedgerState" SET "historyComplete"=$1,"verifiedById"=$2,"verifiedAt"=$3,"updatedAt"=$3 WHERE "organizationId"=$4 AND "orderId"=$5',
              [complete, actor, at, org, id]
            )
          },
          async bumpRevision(org, id) {
            if (failAfterInsert) throw new Error("simulated failure")
            await sql.query(
              'UPDATE "PaymentLedgerState" SET "revision"="revision"+1 WHERE "organizationId"=$1 AND "orderId"=$2',
              [org, id]
            )
          },
        })
      ),
  }
}

const input = {
  organizationId: "org-a",
  actorId: "staff-a",
  orderId: "order-a",
  eventId: "event-payment-001",
  kind: "payment",
  amountKopecks: "3000000",
  occurredAt: "2026-11-30T10:00:00.000Z",
  reference: "Документ 42",
}

test("транзакционный сценарий предоплаты и возврата на изолированной PGlite", async () => {
  const db = new PGlite()
  try {
    await db.exec(
      'CREATE TABLE "Order" ("id" TEXT PRIMARY KEY, "organizationId" TEXT, "status" TEXT, "priceRub" INT, "agreedPriceRub" INT); INSERT INTO "Order" VALUES (\'order-a\',\'org-a\',\'in_route\',100000,NULL)'
    )
    await db.exec(proposal)
    const store = pgliteStore(db)
    let result = await recordLedgerEntry(store, input)
    assert.equal(result.position.recordedPayments, "3000000")
    assert.equal(result.position.amountToPay, null, "история не сверена — остаток неизвестен")
    assert.equal(result.position.historyComplete, false)
    assert.equal((await recordLedgerEntry(store, input)).duplicate, true)
    await assert.rejects(
      recordLedgerEntry(store, { ...input, amountKopecks: "100" }),
      (error) => error.code === "idempotency_conflict"
    )
    await assert.rejects(
      recordLedgerEntry(store, { ...input, reference: "Другой документ" }),
      (error) => error.code === "idempotency_conflict"
    )
    await assert.rejects(
      recordLedgerEntry(store, { ...input, organizationId: "org-b" }),
      (error) => error.code === "order_not_found"
    )
    const review = {
      organizationId: "org-a",
      actorId: "staff-a",
      orderId: "order-a",
      eventId: "review-complete-001",
      kind: "complete",
      confirmed: true,
    }
    await assert.rejects(
      reviewLedgerHistory(store, { ...review, confirmed: false }),
      (error) => error.code === "confirmation_required"
    )
    await assert.rejects(
      reviewLedgerHistory(store, { ...review, organizationId: "org-b" }),
      (error) => error.code === "order_not_found"
    )
    await assert.rejects(reviewLedgerHistory(pgliteStore(db, true), review), /simulated failure/)
    const rolledBackReview = await db.query('SELECT count(*)::int AS count FROM "PaymentLedgerReview"')
    const rolledBackState = await db.query('SELECT "historyComplete" FROM "PaymentLedgerState"')
    assert.equal(rolledBackReview.rows[0].count, 0)
    assert.equal(rolledBackState.rows[0].historyComplete, false)
    assert.equal((await reviewLedgerHistory(store, review)).historyComplete, true)
    assert.equal((await reviewLedgerHistory(store, review)).duplicate, true)
    await assert.rejects(
      reviewLedgerHistory(store, { ...review, kind: "reopen" }),
      (error) => error.code === "idempotency_conflict"
    )
    result = await recordLedgerEntry(store, input)
    assert.equal(result.position.amountToPay, "7000000")
    const refund = {
      ...input,
      eventId: "event-refund-001",
      kind: "refund",
      amountKopecks: "1000000",
      reference: "Возврат 1",
    }
    await assert.rejects(recordLedgerEntry(store, refund), (error) => error.code === "not_cancelled")
    await db.exec('UPDATE "Order" SET "status"=\'cancelled\' WHERE "id"=\'order-a\'')
    result = await recordLedgerEntry(store, refund)
    assert.equal(result.position.refundDue, "2000000")
    assert.equal(result.position.amountToPay, null)
    assert.equal((await recordLedgerEntry(store, refund)).duplicate, true)
    await assert.rejects(
      recordLedgerEntry(store, { ...refund, eventId: "event-refund-002", amountKopecks: "2000001" }),
      (error) => error.code === "refund_exceeds_recorded"
    )
    await assert.rejects(
      recordLedgerEntry(pgliteStore(db, true), { ...refund, eventId: "event-refund-003" }),
      /simulated failure/
    )
    const entries = await db.query('SELECT count(*)::int AS count FROM "PaymentLedgerEntry"')
    const state = await db.query('SELECT "revision" FROM "PaymentLedgerState"')
    assert.equal(entries.rows[0].count, 2)
    assert.equal(Number(state.rows[0].revision), 3)
    const reopen = { ...review, eventId: "review-reopen-001", kind: "reopen" }
    assert.equal((await reviewLedgerHistory(store, reopen)).historyComplete, false)
    assert.equal(
      (await reviewLedgerHistory(store, review)).historyComplete,
      false,
      "старый повтор не перезаписывает новую сверку"
    )
    const reviewRows = await db.query('SELECT count(*)::int AS count FROM "PaymentLedgerReview"')
    assert.equal(reviewRows.rows[0].count, 2)
  } finally {
    await db.close()
  }
})
