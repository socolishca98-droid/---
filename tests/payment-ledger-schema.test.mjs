// Тест черновиков схемы на временных БД, не на рабочей БД.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import test from "node:test"
import { PGlite } from "@electric-sql/pglite"

const pgSql = readFileSync(new URL("../audit/payment-ledger-proposal/postgres.sql", import.meta.url), "utf8")
const sqliteFile = new URL("../audit/payment-ledger-proposal/sqlite.sql", import.meta.url)

test("черновик SQLite: организация, повторы, ограничения и неизменяемая история", () => {
  const script = String.raw`
import sqlite3, sys
c = sqlite3.connect(':memory:')
c.execute('PRAGMA foreign_keys=ON')
c.executescript('CREATE TABLE "Order" ("id" TEXT PRIMARY KEY, "organizationId" TEXT); INSERT INTO "Order" VALUES (\'o1\',\'a\'),(\'o2\',\'b\');')
c.executescript(open(sys.argv[1], encoding='utf8').read())
assert c.execute('SELECT COUNT(*) FROM "PaymentLedgerEntry"').fetchone()[0] == 0

def fails(sql, args=()):
    try: c.execute(sql, args)
    except sqlite3.IntegrityError: return
    raise AssertionError('должно быть отклонено: '+sql)

account = 'INSERT INTO "PaymentLedgerState" ("organizationId","orderId") VALUES (?,?)'
c.execute(account, ('a','o1'))
fails(account, ('b','o1'))
fails('UPDATE "Order" SET "organizationId"=\'b\' WHERE "id"=\'o1\'')
fails('UPDATE "PaymentLedgerState" SET "historyComplete"=1 WHERE "orderId"=\'o1\'')
c.execute('UPDATE "PaymentLedgerState" SET "historyComplete"=1,"verifiedById"=\'user-a\',"verifiedAt"=\'2026-11-30T00:00:00Z\' WHERE "orderId"=\'o1\'')
insert = 'INSERT INTO "PaymentLedgerEntry" ("id","organizationId","orderId","eventId","kind","amountKopecks","occurredAt","actorId") VALUES (?,?,?,?,?,?,?,?)'
entry = ('p1','a','o1','event-001','payment',10001,'2026-11-30T00:00:00Z','user-a')
c.execute(insert, entry)
fails(insert, ('p2','a','o1','event-001','payment',10001,'2026-11-30T00:00:00Z','user-a'))
fails(insert, ('p3','b','o1','event-003','payment',10001,'2026-11-30T00:00:00Z','user-b'))
fails(insert, ('p4','a','o1','event-004','payment',0,'2026-11-30T00:00:00Z','user-a'))
fails(insert, ('p5','a','o1','event-005','payment',1.5,'2026-11-30T00:00:00Z','user-a'))
fails('UPDATE "PaymentLedgerEntry" SET "amountKopecks"=1 WHERE "id"=\'p1\'')
fails('DELETE FROM "PaymentLedgerEntry" WHERE "id"=\'p1\'')
fails('DELETE FROM "Order" WHERE "id"=\'o1\'')
assert c.execute('SELECT "amountKopecks" FROM "PaymentLedgerEntry"').fetchone()[0] == 10001
c.commit()
c.execute('BEGIN')
c.execute(insert, ('p6','a','o1','event-006','refund',1,'2026-11-30T00:00:00Z','user-a'))
c.rollback()
assert c.execute('SELECT COUNT(*) FROM "PaymentLedgerEntry"').fetchone()[0] == 1
`
  const result = spawnSync("python3", ["-c", script, sqliteFile.pathname], { encoding: "utf8" })
  assert.equal(result.status, 0, result.stderr || result.error?.message)
})

test("черновик PostgreSQL в PGlite: ограничения, изоляция ключей и откат", async () => {
  const db = new PGlite()
  try {
    await db.exec(
      "CREATE TABLE \"Order\" (\"id\" TEXT PRIMARY KEY, \"organizationId\" TEXT); INSERT INTO \"Order\" VALUES ('o1','a'),('o2','b')"
    )
    await db.exec(pgSql)
    const count = await db.query('SELECT count(*)::int AS count FROM "PaymentLedgerEntry"')
    assert.equal(count.rows[0].count, 0)
    const account = 'INSERT INTO "PaymentLedgerState" ("organizationId", "orderId") VALUES ($1, $2)'
    await db.query(account, ["a", "o1"])
    await assert.rejects(db.query(account, ["b", "o1"]))
    await assert.rejects(db.exec('UPDATE "Order" SET "organizationId" = \'b\' WHERE "id" = \'o1\''))
    await assert.rejects(db.exec('UPDATE "PaymentLedgerState" SET "historyComplete" = true WHERE "orderId" = \'o1\''))
    await db.exec(
      'UPDATE "PaymentLedgerState" SET "historyComplete"=true, "verifiedById"=\'user-a\', "verifiedAt"=now() WHERE "orderId"=\'o1\''
    )
    const insert =
      'INSERT INTO "PaymentLedgerEntry" ("id", "organizationId", "orderId", "eventId", "kind", "amountKopecks", "occurredAt", "actorId") VALUES ($1,$2,$3,$4,$5,$6,$7,$8)'
    const entry = ["p1", "a", "o1", "event-001", "payment", "10001", "2026-11-30T00:00:00Z", "user-a"]
    await db.query(insert, entry)
    await assert.rejects(db.query(insert, ["p2", ...entry.slice(1)]))
    await assert.rejects(db.query(insert, ["p3", "b", ...entry.slice(2)]))
    await assert.rejects(db.query(insert, ["p4", "a", "o1", "event-004", "payment", "0", entry[6], "user-a"]))
    await assert.rejects(db.exec('UPDATE "PaymentLedgerEntry" SET "amountKopecks"=1 WHERE "id"=\'p1\''))
    await assert.rejects(db.exec('DELETE FROM "PaymentLedgerEntry" WHERE "id"=\'p1\''))
    await assert.rejects(db.exec('DELETE FROM "Order" WHERE "id"=\'o1\''))
    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.query(insert, ["p6", "a", "o1", "event-006", "refund", "1", entry[6], "user-a"])
        throw new Error("rollback")
      })
    )
    const final = await db.query('SELECT count(*)::int AS count FROM "PaymentLedgerEntry"')
    assert.equal(final.rows[0].count, 1)
  } finally {
    await db.close()
  }
})
