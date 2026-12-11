import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { expect, it } from "vitest"

it("миграция расходов применима повторно и сохраняет историю при удалении машины", async () => {
  const db = new PGlite()
  try {
    await db.exec(
      'CREATE TABLE "Organization" ("id" TEXT PRIMARY KEY); CREATE TABLE "Vehicle" ("id" TEXT PRIMARY KEY);'
    )
    const sql = readFileSync("prisma/deploy-migrations/2026-12-13-vehicle-expenses.postgres.sql", "utf8")
    await db.exec(sql)
    await db.exec(sql)
    await db.exec(`INSERT INTO "Organization" VALUES ('o'); INSERT INTO "Vehicle" VALUES ('v');
      INSERT INTO "VehicleExpense" ("id", "organizationId", "vehicleId", "type", "amount", "spentAt", "createdById", "clientId") VALUES ('e', 'o', 'v', 'materials', 500, '2026-11-29', 'u', 'c')`)
    await expect(db.exec(`DELETE FROM "Vehicle" WHERE "id" = 'v'`)).rejects.toThrow()
    const { rows } = await db.query('SELECT "amount" FROM "VehicleExpense"')
    expect(rows).toEqual([{ amount: 500 }])
    const protectedTable = await db.query<{ relrowsecurity: boolean }>(
      `SELECT relrowsecurity FROM pg_class WHERE oid = '"VehicleExpense"'::regclass`
    )
    expect(protectedTable.rows[0].relrowsecurity).toBe(true)
  } finally {
    await db.close()
  }
})

it("повторная миграция добавляет поля чека к таблице прежней версии, сохраняя данные", async () => {
  const db = new PGlite()
  try {
    await db.exec(
      'CREATE TABLE "Organization" ("id" TEXT PRIMARY KEY); CREATE TABLE "Vehicle" ("id" TEXT PRIMARY KEY);'
    )
    const sql = readFileSync("prisma/deploy-migrations/2026-12-13-vehicle-expenses.postgres.sql", "utf8")
    const old = sql
      .replace(
        /    -- Upgrade an earlier v1 table created before optional receipt storage\.\n(?:    ALTER TABLE .*\n){3}/,
        ""
      )
      .replace(/    "receipt(?:Bytes|Mime|Hash)" (?:BYTEA|TEXT),\n/g, "")
    await db.exec(old)
    await db.exec(
      `INSERT INTO "Organization" VALUES ('o'); INSERT INTO "Vehicle" VALUES ('v'); INSERT INTO "VehicleExpense" ("id", "organizationId", "vehicleId", "type", "amount", "spentAt", "createdById", "clientId") VALUES ('e', 'o', 'v', 'materials', 500, '2026-11-29', 'u', 'c')`
    )
    await db.exec(sql)
    await db.exec(sql)
    const result = await db.query('SELECT "amount", "receiptBytes", "receiptMime", "receiptHash" FROM "VehicleExpense"')
    expect(result.rows).toEqual([{ amount: 500, receiptBytes: null, receiptMime: null, receiptHash: null }])
  } finally {
    await db.close()
  }
})
