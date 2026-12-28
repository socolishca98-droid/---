// Opt-in integration test against a local, disposable PostgreSQL server:
// ROUTE_CREW_TEST_DATABASE_URL=postgresql://... node --test tests/route-crew-postgres.test.mjs
// Only a fresh, randomly named schema is created and removed; no application
// tables, databases or organizations are touched.
import test from "node:test"
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { readFile } from "node:fs/promises"
import pg from "pg"

const url = process.env.ROUTE_CREW_TEST_DATABASE_URL
const migration = new URL("../prisma/deploy-migrations/2026-12-14-route-crew-uniqueness.postgres.sql", import.meta.url)

test(
  "PostgreSQL: открытые рейсы не занимают один экипаж дважды при конкуренции",
  { skip: !url, timeout: 30000 },
  async () => {
    const parsed = new URL(url)
    assert.ok(
      ["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsed.hostname),
      "Only a local test PostgreSQL is allowed"
    )
    const schema = `route_crew_test_${randomBytes(8).toString("hex")}`
    const admin = new pg.Client({ connectionString: url })
    const first = new pg.Client({ connectionString: url })
    const second = new pg.Client({ connectionString: url })
    await Promise.all([admin.connect(), first.connect(), second.connect()])
    try {
      await admin.query(`CREATE SCHEMA "${schema}"`)
      for (const client of [admin, first, second]) await client.query(`SET search_path TO "${schema}"`)
      await admin.query(
        'CREATE TABLE "Route" ("id" text PRIMARY KEY, "driverId" text, "vehicleId" text, "status" text NOT NULL)'
      )
      const sql = await readFile(migration, "utf8")

      // Preflight never chooses a winner or destroys existing conflicting data.
      await admin.query(`INSERT INTO "Route" VALUES ('old1','d1','v1','planned'), ('old2','d2','v1','active')`)
      await assert.rejects(admin.query(sql), /vehicle has multiple open routes/)
      assert.equal((await admin.query('SELECT count(*)::int n FROM "Route"')).rows[0].n, 2)
      await admin.query('DELETE FROM "Route"')
      await admin.query(sql)
      await admin.query(sql) // idempotent deployment

      // Concurrent, different drivers claiming the same vehicle.
      await first.query("BEGIN")
      await second.query("BEGIN")
      await first.query(`INSERT INTO "Route" VALUES ('a','da','v','planned')`)
      // Attach the assertion before COMMIT: the competing insert can reject
      // before the next await and must not become an unhandled rejection.
      const competingVehicle = assert.rejects(
        second.query(`INSERT INTO "Route" VALUES ('b','db','v','active')`),
        (err) => err.code === "23505" && err.constraint === "Route_one_open_vehicle"
      )
      await first.query("COMMIT")
      await competingVehicle
      await second.query("ROLLBACK")

      // Same driver, different vehicles, and conflict on reassigning an existing route.
      await first.query("BEGIN")
      await second.query("BEGIN")
      await first.query(`INSERT INTO "Route" VALUES ('c','dc','vc','active')`)
      const competingDriver = assert.rejects(
        second.query(`INSERT INTO "Route" VALUES ('d','dc','vd','planned')`),
        (err) => err.code === "23505" && err.constraint === "Route_one_open_driver"
      )
      await first.query("COMMIT")
      await competingDriver
      await second.query("ROLLBACK")
      await admin.query(`INSERT INTO "Route" VALUES ('e','de','ve','planned')`)
      await assert.rejects(
        admin.query(`UPDATE "Route" SET "driverId"='dc' WHERE "id"='e'`),
        (err) => err.code === "23505"
      )

      // Completion releases the resource; reopening an old trip cannot steal it.
      await admin.query(`UPDATE "Route" SET "status"='completed' WHERE "id"='a'`)
      await admin.query(`INSERT INTO "Route" VALUES ('f','df','v','planned')`)
      await assert.rejects(
        admin.query(`UPDATE "Route" SET "status"='planned' WHERE "id"='a'`),
        (err) => err.code === "23505"
      )
      assert.equal((await admin.query(`SELECT "status" FROM "Route" WHERE "id"='a'`)).rows[0].status, "completed")
    } finally {
      await first.end()
      await second.end()
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      await admin.end()
    }
  }
)
