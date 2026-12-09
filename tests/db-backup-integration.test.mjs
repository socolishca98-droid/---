import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import { backupPostgres, backupSqlite } from "../scripts/db-backup.mjs"

test("SQLite online backup содержит данные и проходит проверку целостности", () => {
  const dir = mkdtempSync(join(tmpdir(), "loginex-backup-test-"))
  try {
    const source = join(dir, "source.db")
    const target = join(dir, "backup.db")
    const seed = spawnSync("python3", [
      "-c",
      "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute('create table test(v text)'); c.execute(\"insert into test values ('saved')\"); c.commit(); c.close()",
      source,
    ])
    assert.equal(seed.status, 0)
    assert.match(backupSqlite(`file:${source}`, target), /integrity_check/)
    const check = spawnSync(
      "python3",
      [
        "-c",
        "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); print(c.execute('select v from test').fetchone()[0])",
        target,
      ],
      { encoding: "utf8" }
    )
    assert.equal(check.stdout.trim(), "saved")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("пароль Postgres передаётся через PGPASSWORD, а не в аргументе pg_dump", () => {
  const dir = mkdtempSync(join(tmpdir(), "loginex-pgdump-test-"))
  const oldPath = process.env.PATH
  const oldCapture = process.env.TEST_PG_CAPTURE
  try {
    const capture = join(dir, "args")
    const binary = join(dir, "pg_dump")
    writeFileSync(
      binary,
      '#!/bin/sh\nif [ "$1" = "--version" ]; then exit 0; fi\nprintf "%s\\n" "$@" > "$TEST_PG_CAPTURE"\nprintf "%s" "$PGPASSWORD" > "$TEST_PG_CAPTURE.password"\n'
    )
    chmodSync(binary, 0o700)
    process.env.PATH = `${dir}:${oldPath}`
    process.env.TEST_PG_CAPTURE = capture
    backupPostgres(
      "postgresql://user:secret%40value@example.com/db?pgbouncer=true&connection_limit=1&sslmode=require",
      join(dir, "out.sql")
    )
    const args = readFileSync(capture, "utf8")
    assert.doesNotMatch(args, /secret|pgbouncer|connection_limit/)
    assert.match(args, /sslmode=require/)
    assert.equal(readFileSync(`${capture}.password`, "utf8"), "secret@value")
  } finally {
    if (oldPath === undefined) delete process.env.PATH
    else process.env.PATH = oldPath
    if (oldCapture === undefined) delete process.env.TEST_PG_CAPTURE
    else process.env.TEST_PG_CAPTURE = oldCapture
    rmSync(dir, { recursive: true, force: true })
  }
})

test("SQLite backup читает незакрытый WAL и восстановление сохраняет данные", () => {
  const dir = mkdtempSync(join(tmpdir(), "loginex-wal-backup-test-"))
  try {
    const source = join(dir, "live.db")
    const target = join(dir, "backup.db")
    const program = `
import sqlite3, sys, subprocess
c = sqlite3.connect(sys.argv[1])
c.execute('pragma journal_mode=WAL')
c.execute('pragma wal_autocheckpoint=0')
c.execute('create table t(v text)')
c.execute("insert into t values ('uncheckpointed')")
c.commit()
subprocess.run(['node', '--input-type=module', '-e', "import {backupSqlite} from './scripts/db-backup.mjs'; backupSqlite('file:'+process.argv[1],process.argv[2])", sys.argv[1], sys.argv[2]], check=True)
r = sqlite3.connect(sys.argv[2])
assert r.execute('pragma integrity_check').fetchone()[0] == 'ok'
assert r.execute('select v from t').fetchone()[0] == 'uncheckpointed'
r.close()
c.close()
`
    const check = spawnSync("python3", ["-c", program, source, target], { cwd: process.cwd(), encoding: "utf8" })
    assert.equal(check.status, 0, check.stderr)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
