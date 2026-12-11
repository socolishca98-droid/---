import { Prisma, type PrismaClient } from "@prisma/client"
import { LedgerError, MAX_MONEY_KOPECKS } from "./ledger"

export type LedgerOverview = {
  recordedPayments: string
  recordedRefunds: string
  historyComplete: boolean
}

/** Only aggregate operations from the organisation established by the staff session. */
export async function loadLedgerOverview(
  db: PrismaClient,
  organizationId: string
): Promise<Map<string, LedgerOverview>> {
  const rows = await db.$queryRaw<
    Array<{
      orderId: string
      historyComplete: boolean
      recordedPayments: string
      recordedRefunds: string
    }>
  >(Prisma.sql`
    SELECT s."orderId", s."historyComplete",
      COALESCE(SUM(CASE WHEN e."kind" = 'payment' THEN e."amountKopecks" ELSE 0 END), 0)::text AS "recordedPayments",
      COALESCE(SUM(CASE WHEN e."kind" = 'refund' THEN e."amountKopecks" ELSE 0 END), 0)::text AS "recordedRefunds"
    FROM "PaymentLedgerState" s
    LEFT JOIN "PaymentLedgerEntry" e
      ON e."organizationId" = s."organizationId" AND e."orderId" = s."orderId"
      AND NOT EXISTS (SELECT 1 FROM "PaymentLedgerVoid" v WHERE v."organizationId"=e."organizationId" AND v."orderId"=e."orderId" AND v."targetEventId"=e."eventId")
    WHERE s."organizationId" = ${organizationId}
    GROUP BY s."orderId", s."historyComplete"
  `)
  return new Map(
    rows.map(({ orderId, historyComplete, recordedPayments, recordedRefunds }) => {
      const paid = BigInt(recordedPayments)
      const refunded = BigInt(recordedRefunds)
      if (paid < BigInt(0) || refunded < BigInt(0) || paid > MAX_MONEY_KOPECKS || refunded > paid) {
        throw new LedgerError("invalid_balance", "Некорректные суммы в журнале платежей")
      }
      return [orderId, { historyComplete, recordedPayments, recordedRefunds }]
    })
  )
}

/** Sums only recorded operations; it never implies that histories are complete. */
export function sumRecordedLedger(entries: Iterable<LedgerOverview>) {
  let payments = BigInt(0)
  let refunds = BigInt(0)
  let incomplete = 0
  for (const entry of entries) {
    payments += BigInt(entry.recordedPayments)
    refunds += BigInt(entry.recordedRefunds)
    if (!entry.historyComplete) incomplete++
  }
  return { recordedPayments: payments.toString(), recordedRefunds: refunds.toString(), incompleteOrders: incomplete }
}

/** Active registered operations, attributed to the date of the actual operation. */
export async function loadLedgerFlows(db: PrismaClient, organizationId: string, from: Date, to: Date) {
  const rows = await db.$queryRaw<
    Array<{ recordedPayments: string; recordedRefunds: string; operations: number }>
  >(Prisma.sql`
    SELECT COALESCE(SUM(CASE WHEN e."kind"='payment' THEN e."amountKopecks" ELSE 0 END), 0)::text AS "recordedPayments",
      COALESCE(SUM(CASE WHEN e."kind"='refund' THEN e."amountKopecks" ELSE 0 END), 0)::text AS "recordedRefunds",
      count(*)::int AS "operations"
    FROM "PaymentLedgerEntry" e
    WHERE e."organizationId"=${organizationId} AND e."occurredAt" >= ${from} AND e."occurredAt" <= ${to}
      AND NOT EXISTS (SELECT 1 FROM "PaymentLedgerVoid" v WHERE v."organizationId"=e."organizationId" AND v."orderId"=e."orderId" AND v."targetEventId"=e."eventId")
  `)
  return rows[0]
}
