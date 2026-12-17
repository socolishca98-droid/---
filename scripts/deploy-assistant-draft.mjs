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
