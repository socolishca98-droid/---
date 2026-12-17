// Isolated CI database only. Never execute this fixture against a real database.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import test from "node:test"
import { PrismaClient } from "@prisma/client"

const url = new URL(process.env.DATABASE_URL || "postgresql://invalid/invalid")
if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== "/ledger_ci") {
  throw new Error("Run only against the isolated local ledger_ci database")
}
const db = new PrismaClient()
test("real PostgreSQL: draft deployment is repeatable, protected and usable by Prisma", async () => {
  try {
    await db.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "Organization" ("id" TEXT PRIMARY KEY)')
    await db.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "User" ("id" TEXT PRIMARY KEY)')
    for (let i = 0; i < 2; i++) {
      const result = spawnSync(process.execPath, ["scripts/deploy-assistant-draft.mjs"], {
        env: { ...process.env, VERCEL_ENV: "production" },
        encoding: "utf8",
      })
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
    }
    await db.$executeRawUnsafe(`INSERT INTO "Organization" ("id") VALUES ('draft-test-org')`)
    await db.$executeRawUnsafe(`INSERT INTO "User" ("id") VALUES ('draft-test-user')`)
    const data = {
      organizationId: "draft-test-org",
      userId: "draft-test-user",
      payload: "{}",
      revision: "test-revision",
    }
    const draft = await db.assistantDraft.create({ data })
    assert.equal((await db.assistantDraft.findFirst({ where: data })).id, draft.id)
    await assert.rejects(db.assistantDraft.create({ data }), (error) => error.code === "P2002")
    const [security] = await db.$queryRawUnsafe(
      `SELECT relrowsecurity FROM pg_class WHERE oid = '"AssistantDraft"'::regclass`
    )
    assert.equal(security.relrowsecurity, true)
    await db.$executeRawUnsafe(`DELETE FROM "Organization" WHERE "id" = 'draft-test-org'`)
    assert.equal(await db.assistantDraft.count({ where: { id: draft.id } }), 0)
  } finally {
    await db.$disconnect()
  }
})
