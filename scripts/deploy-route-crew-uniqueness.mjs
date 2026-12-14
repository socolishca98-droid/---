// The migration is production-only and never edits or deletes existing trips.
// If existing open trips conflict, fail the deploy so a dispatcher can resolve
// them first instead of silently choosing a winner.
import { spawnSync } from "node:child_process"

const url = process.env.DATABASE_URL || ""
if (process.env.VERCEL_ENV !== "production" || !/^postgres(?:ql)?:\/\//i.test(url)) {
  console.log("Route crew protection skipped (not a PostgreSQL production deployment).")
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
    "prisma/deploy-migrations/2026-12-14-route-crew-uniqueness.postgres.sql",
  ],
  { stdio: "inherit", env: process.env }
)
if (result.error || result.status !== 0) process.exit(result.status || 1)
