#!/usr/bin/env python3
"""Offline SQLite upgrade. Stop the application first; a backup is created alongside the DB."""
import re
import sqlite3
import sys
from pathlib import Path

if len(sys.argv) != 2:
    raise SystemExit('Usage: python3 scripts/migrate-order-deadline-client-kind-sqlite.py /path/to/database.sqlite')
path = Path(sys.argv[1]).resolve()
if not path.is_file():
    raise SystemExit('Database file does not exist')
backup = path.with_name(path.name + '.before-order-client-migration.bak')
if backup.exists():
    raise SystemExit(f'Backup already exists: {backup}. Verify/remove it deliberately before retrying.')
con = sqlite3.connect(str(path), timeout=30)
try:
    with sqlite3.connect(str(backup)) as out:
        con.backup(out)
    con.execute('PRAGMA foreign_keys=OFF')
    con.execute('BEGIN IMMEDIATE')
    row = con.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='Order'").fetchone()
    if not row:
        raise RuntimeError('Order table not found')
    schema = row[0]
    field = re.compile(r'(["`\[]?deadline["`\]]?\s+DATETIME)\s+NOT\s+NULL', re.IGNORECASE)
    if field.search(schema):
        new_schema = field.sub(r'\1', schema, count=1)
        new_schema, count = re.subn(r'^(CREATE\s+TABLE\s+)(?:"Order"|`Order`|\[Order\]|Order)', r'\1"__new_Order"', new_schema, count=1, flags=re.IGNORECASE)
        if count != 1:
            raise RuntimeError('Cannot identify Order table declaration')
        objects = con.execute("SELECT sql FROM sqlite_master WHERE tbl_name='Order' AND type IN ('index','trigger') AND sql IS NOT NULL").fetchall()
        columns = [r[1] for r in con.execute('PRAGMA table_info("Order")')]
        quoted = ', '.join('"' + name.replace('"', '""') + '"' for name in columns)
        con.execute(new_schema)
        con.execute(f'INSERT INTO "__new_Order" ({quoted}) SELECT {quoted} FROM "Order"')
        con.execute('DROP TABLE "Order"')
        con.execute('ALTER TABLE "__new_Order" RENAME TO "Order"')
        for (sql,) in objects:
            con.execute(sql)
    else:
        info = [r for r in con.execute('PRAGMA table_info("Order")') if r[1] == 'deadline']
        if not info or info[0][3]:
            raise RuntimeError('Cannot safely identify deadline column; database unchanged')
    cols = [r[1] for r in con.execute('PRAGMA table_info("Client")')]
    if not cols:
        raise RuntimeError('Client table not found')
    if 'clientKind' not in cols:
        con.execute('ALTER TABLE "Client" ADD COLUMN "clientKind" TEXT')
    problems = con.execute('PRAGMA foreign_key_check').fetchall()
    if problems:
        raise RuntimeError('Foreign-key check failed; database unchanged: ' + repr(problems[:5]))
    con.commit()
    print(f'Migration complete. Backup: {backup}')
except Exception:
    con.rollback()
    raise
finally:
    con.close()
