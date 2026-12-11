// PostgreSQL-адаптер ручного журнала.
import { randomUUID } from "node:crypto"
import { Prisma, type PrismaClient } from "@prisma/client"
import type {
  LedgerLockedOrder,
  LedgerLockedState,
  LedgerReview,
  LedgerStore,
  LedgerTransaction,
  StoredLedgerEntry,
} from "./ledger-service"

type Tx = Pick<Prisma.TransactionClient, "$queryRaw" | "$executeRaw">

function makeTransaction(tx: Tx): LedgerTransaction {
  return {
    async lockOrder(organizationId, orderId) {
      const rows = await tx.$queryRaw<LedgerLockedOrder[]>(Prisma.sql`
        SELECT "status", "price" AS "priceRub", "agreedPrice" AS "agreedPriceRub"
        FROM "Order" WHERE "organizationId"=${organizationId} AND "id"=${orderId} FOR UPDATE`)
      return rows[0] ?? null
    },
    async getState(organizationId, orderId) {
      const rows = await tx.$queryRaw<LedgerLockedState[]>(Prisma.sql`
        SELECT "historyComplete" FROM "PaymentLedgerState"
        WHERE "organizationId"=${organizationId} AND "orderId"=${orderId} FOR UPDATE`)
      return rows[0] ?? null
    },
    async lockOrCreateState(organizationId, orderId) {
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "PaymentLedgerState" ("organizationId", "orderId") VALUES (${organizationId}, ${orderId})
        ON CONFLICT ("organizationId", "orderId") DO NOTHING`)
      const rows = await tx.$queryRaw<LedgerLockedState[]>(Prisma.sql`
        SELECT "historyComplete" FROM "PaymentLedgerState"
        WHERE "organizationId"=${organizationId} AND "orderId"=${orderId} FOR UPDATE`)
      if (!rows[0]) throw new Error("Ledger state missing after insert")
      return rows[0]
    },
    async listEntries(organizationId, orderId, limit) {
      type Row = Omit<StoredLedgerEntry, "amountKopecks" | "occurredAt" | "recordedAt"> & {
        amountKopecks: bigint | string
        occurredAt: Date
        recordedAt: Date
        voidedAt: Date | null
      }
      const rows = await tx.$queryRaw<Row[]>(Prisma.sql`
        SELECT e."eventId", e."kind", e."amountKopecks", e."occurredAt", e."recordedAt", e."actorId", e."reference",
          v."recordedAt" AS "voidedAt", v."reason" AS "voidReason", v."actorId" AS "voidActorId"
        FROM "PaymentLedgerEntry" e LEFT JOIN "PaymentLedgerVoid" v
          ON v."organizationId"=e."organizationId" AND v."orderId"=e."orderId" AND v."targetEventId"=e."eventId"
        WHERE e."organizationId"=${organizationId} AND e."orderId"=${orderId}
        ORDER BY e."recordedAt", e."id" LIMIT ${limit}`)
      return rows.map((row) => ({
        ...row,
        amountKopecks: BigInt(row.amountKopecks),
        occurredAt: new Date(row.occurredAt).toISOString(),
        recordedAt: new Date(row.recordedAt).toISOString(),
        voidedAt: row.voidedAt ? new Date(row.voidedAt).toISOString() : null,
      }))
    },
    async insertEntry(organizationId, orderId, entry) {
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "PaymentLedgerEntry" ("id", "organizationId", "orderId", "eventId", "kind", "amountKopecks", "occurredAt", "recordedAt", "actorId", "reference")
        VALUES (${randomUUID()}, ${organizationId}, ${orderId}, ${entry.eventId}, ${entry.kind}, ${entry.amountKopecks}, ${new Date(entry.occurredAt)}, ${new Date(entry.recordedAt)}, ${entry.actorId}, ${entry.reference})`)
    },
    async findVoid(organizationId, orderId, eventId) {
      const rows = await tx.$queryRaw<Array<{ targetEventId: string; reason: string }>>(Prisma.sql`
        SELECT "targetEventId", "reason" FROM "PaymentLedgerVoid"
        WHERE "organizationId"=${organizationId} AND "orderId"=${orderId} AND "eventId"=${eventId}`)
      return rows[0] ?? null
    },
    async insertVoid(organizationId, orderId, entry) {
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "PaymentLedgerVoid" ("id", "organizationId", "orderId", "eventId", "targetEventId", "reason", "actorId", "recordedAt")
        VALUES (${randomUUID()}, ${organizationId}, ${orderId}, ${entry.eventId}, ${entry.targetEventId}, ${entry.reason}, ${entry.actorId}, ${new Date(entry.recordedAt)})`)
    },
    async findReview(organizationId, orderId, eventId) {
      const rows = await tx.$queryRaw<LedgerReview[]>(Prisma.sql`
        SELECT "eventId", "kind", "actorId", "recordedAt" FROM "PaymentLedgerReview"
        WHERE "organizationId"=${organizationId} AND "orderId"=${orderId} AND "eventId"=${eventId}`)
      return rows[0] ?? null
    },
    async insertReview(organizationId, orderId, review) {
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "PaymentLedgerReview" ("id", "organizationId", "orderId", "eventId", "kind", "actorId", "recordedAt")
        VALUES (${randomUUID()}, ${organizationId}, ${orderId}, ${review.eventId}, ${review.kind}, ${review.actorId}, ${new Date(review.recordedAt)})`)
    },
    async setHistoryState(organizationId, orderId, complete, actorId, at) {
      await tx.$executeRaw(Prisma.sql`
        UPDATE "PaymentLedgerState" SET "historyComplete"=${complete}, "verifiedById"=${actorId},
        "verifiedAt"=${new Date(at)}, "updatedAt"=${new Date(at)}
        WHERE "organizationId"=${organizationId} AND "orderId"=${orderId}`)
    },
    async bumpRevision(organizationId, orderId) {
      await tx.$executeRaw(Prisma.sql`
        UPDATE "PaymentLedgerState" SET "revision"="revision" + 1, "updatedAt"=CURRENT_TIMESTAMP
        WHERE "organizationId"=${organizationId} AND "orderId"=${orderId}`)
    },
  }
}

/** Важно: порядок блокировок — сначала Order, затем PaymentLedgerState. */
export function createPostgresLedgerStore(db: PrismaClient): LedgerStore {
  return {
    transaction(work) {
      return db.$transaction((tx) => work(makeTransaction(tx)), { isolationLevel: "Serializable", timeout: 10000 })
    },
  }
}
