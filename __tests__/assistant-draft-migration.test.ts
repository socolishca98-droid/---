import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { expect, it } from "vitest"

it("защищённая таблица черновиков мигрирует повторно и изолируется по сотруднику и организации", async () => {
  const db = new PGlite()
  try {
    await db.exec('CREATE TABLE "Organization" ("id" TEXT PRIMARY KEY); CREATE TABLE "User" ("id" TEXT PRIMARY KEY);')
    const sql = readFileSync("prisma/deploy-migrations/2026-12-14-assistant-draft.postgres.sql", "utf8")
    await db.exec(sql)
    await db.exec(sql)
    await db.exec(`INSERT INTO "Organization" VALUES ('o1'), ('o2'); INSERT INTO "User" VALUES ('u1'), ('u2');
      INSERT INTO "AssistantDraft" ("id", "organizationId", "userId", "payload", "revision") VALUES
      ('d1', 'o1', 'u1', '{}', 'r1'), ('d2', 'o1', 'u2', '{}', 'r2'), ('d3', 'o2', 'u1', '{}', 'r3')`)
    await expect(
      db.exec(`INSERT INTO "AssistantDraft" ("id", "organizationId", "userId", "payload", "revision")
      VALUES ('d4', 'o1', 'u1', '{}', 'r4')`)
    ).rejects.toThrow()
    const protectedTable = await db.query<{ relrowsecurity: boolean }>(
      `SELECT relrowsecurity FROM pg_class WHERE oid = '"AssistantDraft"'::regclass`
    )
    expect(protectedTable.rows[0].relrowsecurity).toBe(true)
    await db.exec(`DELETE FROM "Organization" WHERE "id" = 'o1'`)
    const remaining = await db.query('SELECT "id" FROM "AssistantDraft"')
    expect(remaining.rows).toEqual([{ id: "d3" }])
  } finally {
    await db.close()
  }
})
