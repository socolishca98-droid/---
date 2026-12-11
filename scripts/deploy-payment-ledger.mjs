// Production deployment migration, restricted to Vercel production builds.
// Failed migration fails the build, leaving the previous deployment live.
import { spawnSync } from "node:child_process"

const url = process.env.DATABASE_URL || ""
const isPostgres = /^postgres(?:ql)?:\/\//i.test(url)
const isolatedCi =
  process.env.LEDGER_MIGRATION_CI === "1" &&
  (() => {
    try {
      const parsed = new URL(url)
      return ["localhost", "127.0.0.1"].includes(parsed.hostname) && parsed.pathname === "/ledger_ci"
    } catch {
      return false
    }
  })()
if ((process.env.VERCEL_ENV !== "production" && !isolatedCi) || !isPostgres) {
  console.log("Payment ledger migration skipped (not a PostgreSQL production deployment or isolated CI).")
  process.exit(0)
}
for (const migration of [
  "prisma/deploy-migrations/2026-12-11-payment-ledger.postgres.sql",
  "prisma/deploy-migrations/2026-12-12-payment-ledger-corrections.postgres.sql",
]) {
  const result = spawnSync(
    process.execPath,
    [
      "node_modules/prisma/build/index.js",
      "db",
      "execute",
      "--schema",
      "prisma/schema.postgres.prisma",
      "--file",
      migration,
    ],
    { stdio: "inherit", env: process.env }
  )
  if (result.error) {
    console.error("Payment ledger migration failed to start:", result.error.message)
    process.exit(1)
  }
  if (result.status !== 0) process.exit(result.status ?? 1)
}

// Prisma db execute may use DIRECT_URL with a more privileged role. Verify the
// actual application role separately, without inserting or modifying records.
const { PrismaClient } = await import("@prisma/client")
const db = new PrismaClient()
try {
  const rows = await db.$queryRawUnsafe(`
    SELECT c.relname,
      c.relrowsecurity AS protected,
      row_security_active(c.oid) AS rls_active,
      has_table_privilege(current_user, c.oid, 'SELECT') AS can_read,
      has_table_privilege(current_user, c.oid, 'INSERT') AS can_insert,
      has_table_privilege(current_user, c.oid, 'UPDATE') AS can_update
    FROM pg_class c
    WHERE c.oid IN (to_regclass('"PaymentLedgerState"'), to_regclass('"PaymentLedgerEntry"'),
      to_regclass('"PaymentLedgerReview"'), to_regclass('"PaymentLedgerMigration"'),
      to_regclass('"PaymentLedgerVoid"'), to_regclass('"PaymentLedgerCorrectionMigration"'))`)
  if (
    rows.length !== 6 ||
    rows.some((r) => !r.protected || r.rls_active || !r.can_read || !r.can_insert || !r.can_update)
  ) {
    throw new Error("Application role cannot safely use protected payment ledger tables")
  }
  const marker = await db.$queryRawUnsafe('SELECT "version" FROM "PaymentLedgerMigration"')
  if (marker.length !== 1 || marker[0].version !== 1) throw new Error("Invalid payment ledger migration marker")
  const correctionMarker = await db.$queryRawUnsafe('SELECT "version" FROM "PaymentLedgerCorrectionMigration"')
  if (correctionMarker.length !== 1 || correctionMarker[0].version !== 2)
    throw new Error("Invalid correction migration marker")
  const triggers = await db.$queryRawUnsafe(`SELECT count(*)::int AS count FROM pg_trigger
    WHERE NOT tgisinternal AND tgname IN ('PaymentLedgerEntry_no_change', 'PaymentLedgerReview_no_change', 'PaymentLedgerVoid_no_change')`)
  if (triggers[0].count !== 3) throw new Error("Payment ledger immutability triggers are missing")
} catch (error) {
  console.error("Payment ledger verification failed:", error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  await db.$disconnect()
}
