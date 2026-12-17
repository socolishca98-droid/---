// Only adds the separately scoped draft table; never changes orders or trips.
import { spawnSync } from "node:child_process"
const url = process.env.DATABASE_URL || ""
if (process.env.VERCEL_ENV !== "production" || !/^postgres(?:ql)?:\/\//i.test(url)) {
  console.log("Assistant draft migration skipped (not a PostgreSQL production deployment).")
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
    "prisma/deploy-migrations/2026-12-14-assistant-draft.postgres.sql",
  ],
  { stdio: "inherit", env: process.env }
)
if (result.error || result.status !== 0) process.exit(result.status || 1)

// Verify the application role, which can differ from the migration role.
// A blocked role must stop deployment instead of leaving drafts unusable.
const { PrismaClient } = await import("@prisma/client")
const db = new PrismaClient()
try {
  const rows = await db.$queryRawUnsafe(`SELECT c.relrowsecurity AS protected,
    row_security_active(c.oid) AS rls_active,
    has_table_privilege(current_user, c.oid, 'SELECT') AS can_read,
    has_table_privilege(current_user, c.oid, 'INSERT') AS can_insert,
    has_table_privilege(current_user, c.oid, 'UPDATE') AS can_update,
    has_table_privilege(current_user, c.oid, 'DELETE') AS can_delete
    FROM pg_class c WHERE c.oid = to_regclass('"AssistantDraft"')`)
  if (
    rows.length !== 1 ||
    !rows[0].protected ||
    rows[0].rls_active ||
    !rows[0].can_read ||
    !rows[0].can_insert ||
    !rows[0].can_update ||
    !rows[0].can_delete
  ) {
    throw new Error("Application role cannot safely use assistant draft table")
  }
  await db.assistantDraft.findFirst({
    select: {
      id: true,
      organizationId: true,
      userId: true,
      payload: true,
      revision: true,
      createdAt: true,
      updatedAt: true,
    },
  })
} catch (error) {
  console.error(
    "Assistant draft migration verification failed:",
    error instanceof Error ? error.message : String(error)
  )
  process.exitCode = 1
} finally {
  await db.$disconnect()
}
