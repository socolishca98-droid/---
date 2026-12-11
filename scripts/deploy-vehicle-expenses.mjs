// Fail the production build rather than deploy code against an unmigrated database.
import { spawnSync } from "node:child_process"
const url = process.env.DATABASE_URL || ""
if (process.env.VERCEL_ENV !== "production" || !/^postgres(?:ql)?:\/\//i.test(url)) {
  console.log("Vehicle expense migration skipped (not a PostgreSQL production deployment).")
  process.exit(0)
}
const result = spawnSync(
  process.execPath,
  [
    "node_modules/prisma/build/index.js",
    "db",
    "execute",
    "--schema",
    "prisma/schema.postgres.prisma",
    "--file",
    "prisma/deploy-migrations/2026-12-13-vehicle-expenses.postgres.sql",
  ],
  { stdio: "inherit", env: process.env }
)
if (result.error || result.status !== 0) process.exit(result.status || 1)
const { PrismaClient } = await import("@prisma/client")
const db = new PrismaClient()
try {
  const rows =
    await db.$queryRawUnsafe(`SELECT c.relname, c.relrowsecurity AS protected, row_security_active(c.oid) AS rls_active,
    has_table_privilege(current_user, c.oid, 'SELECT') AS can_read,
    has_table_privilege(current_user, c.oid, 'INSERT') AS can_insert,
    has_table_privilege(current_user, c.oid, 'UPDATE') AS can_update
    FROM pg_class c WHERE c.oid IN (to_regclass('"VehicleExpense"'), to_regclass('"VehicleExpenseMigration"'))`)
  if (
    rows.length !== 2 ||
    rows.some((r) => !r.protected || r.rls_active || !r.can_read || !r.can_insert || !r.can_update)
  )
    throw new Error("Application role cannot safely use vehicle expense tables")
  const marker = await db.$queryRawUnsafe('SELECT "version" FROM "VehicleExpenseMigration"')
  if (marker.length !== 1 || marker[0].version !== 1) throw new Error("Invalid vehicle expense migration marker")
} catch (error) {
  console.error(
    "Vehicle expense migration verification failed:",
    error instanceof Error ? error.message : String(error)
  )
  process.exitCode = 1
} finally {
  await db.$disconnect()
}
