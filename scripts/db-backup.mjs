// scripts/db-backup.mjs
//
// Резервная копия базы: `npm run db:backup`.
//
// Зачем отдельный скрипт, а не «скопировать файл руками»: бэкап, который
// делают руками, не делают вообще. Скрипт одинаково работает и на разработке
// (SQLite — копируем файл), и на продакшене (Postgres — pg_dump), оставляет
// только последние N копий и печатает, что именно получилось.
//
// SQLite: используем онлайн-backup через Python sqlite3 или sqlite3 .backup;
// копирование живых файлов и WAL не гарантирует согласованный снимок.
// Postgres: `pg_dump` со строкой подключения из DATABASE_URL. Если pg_dump
// нет — говорим об этом и выходим с ошибкой: врать «бэкап готов» нельзя.
//
// Куда: prisma/backups/ (в .gitignore, в снапшоты рабочей области не попадает).
// Сколько: BACKUP_KEEP (по умолчанию 14) последних копий.

import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { loadDotEnv, resolveSchemaPath } from "./prisma-schema.mjs"
import { BACKUP_DIR, DEFAULT_BACKUP_KEEP, backupFileName, planPrune, resolveDriver } from "../lib/backup/plan.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

function log(message) {
  console.log(message)
}

function fail(message) {
  console.error(`✖ ${message}`)
  process.exit(1)
}

/**
 * Путь к файлу SQLite-базы из DATABASE_URL вида file:./verify.db.
 * Важно: Prisma резолвит относительный путь ОТ ПАПКИ СХЕМЫ (prisma/), а не от
 * корня проекта — иначе бэкап искал бы файл, которого нет, и «успешно» копировал
 * бы пустоту. Повторяем это правило здесь, чтобы копия бралась из той же базы,
 * которую использует приложение.
 */
function sqliteFilePath(databaseUrl) {
  const raw = databaseUrl.replace(/^file:/, "").split("?")[0] // параметры подключения к файлу не относятся
  const isAbsolute = raw.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(raw)
  if (isAbsolute) return raw
  const schemaDir = dirname(resolveSchemaPath(databaseUrl)) // "prisma"
  return join(root, schemaDir, raw)
}

function commandExists(command) {
  const probe = spawnSync(command, ["--version"], { stdio: "ignore" })
  return !probe.error && probe.status === 0
}

/** SQLite online backup: the connection sees a consistent snapshot even in WAL mode. */
export function backupSqlite(databaseUrl, targetPath) {
  const dbPath = sqliteFilePath(databaseUrl)
  if (!existsSync(dbPath)) throw new Error("Файл SQLite-базы не найден")
  if (commandExists("python3")) {
    const code = `import sqlite3, sys
from pathlib import Path
src = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + '?mode=ro', uri=True)
dst = sqlite3.connect(sys.argv[2])
try:
 src.backup(dst)
 if dst.execute('PRAGMA integrity_check').fetchone()[0] != 'ok': raise RuntimeError('integrity check failed')
finally:
 dst.close()
 src.close()`
    const result = spawnSync("python3", ["-c", code, dbPath, targetPath], { stdio: "inherit" })
    if (result.status !== 0) throw new Error("Не удалось сделать и проверить копию SQLite")
    return "SQLite online backup + integrity_check"
  }
  if (commandExists("sqlite3")) {
    const safeTarget = targetPath.replace(/'/g, "''")
    const result = spawnSync("sqlite3", [dbPath, `.backup '${safeTarget}'`], { stdio: "inherit" })
    if (result.status !== 0) throw new Error("sqlite3 не смог сделать копию")
    const check = spawnSync("sqlite3", [targetPath, "PRAGMA integrity_check;"], { encoding: "utf8" })
    if (check.status !== 0 || check.stdout.trim() !== "ok") throw new Error("Проверка целостности SQLite не пройдена")
    return "sqlite3 .backup + integrity_check"
  }
  throw new Error("Для безопасного копирования SQLite нужен python3 или sqlite3")
}

/** pg_dump reads the password from its environment, never from process arguments. */
export function backupPostgres(databaseUrl, targetPath) {
  if (!commandExists("pg_dump"))
    throw new Error("pg_dump не найден; установите PostgreSQL client или используйте бэкап провайдера")
  let url
  try {
    url = new URL(databaseUrl)
  } catch {
    throw new Error("Некорректный URL PostgreSQL")
  }
  const password = decodeURIComponent(url.password)
  url.password = ""
  for (const key of [
    "pgbouncer",
    "connection_limit",
    "pool_timeout",
    "statement_cache_size",
    "socket_timeout",
    "schema",
  ])
    url.searchParams.delete(key)
  const result = spawnSync("pg_dump", ["--dbname", url.toString(), "--file", targetPath, "--no-owner"], {
    stdio: "inherit",
    env: { ...process.env, ...(password ? { PGPASSWORD: password } : {}) },
  })
  if (result.status !== 0) throw new Error("pg_dump завершился ошибкой")
  return "pg_dump"
}

function main() {
  loadDotEnv()

  const databaseUrl = process.env.DIRECT_URL || process.env.DATABASE_URL
  if (!databaseUrl) {
    fail("DATABASE_URL не задан: нечего копировать. Проверьте .env")
  }

  const driver = resolveDriver(databaseUrl)
  if (driver === "unknown") {
    fail("Не понимаю DATABASE_URL (ожидаю file: или postgres://)")
  }

  const keep = process.env.BACKUP_KEEP === undefined ? DEFAULT_BACKUP_KEEP : Number(process.env.BACKUP_KEEP)
  if (!Number.isSafeInteger(keep) || keep < 1) fail("BACKUP_KEEP должен быть целым числом не меньше 1")

  const backupDir = join(root, BACKUP_DIR)
  mkdirSync(backupDir, { recursive: true })

  const now = new Date()
  const targetPath = join(backupDir, backupFileName(driver, now))

  // Publish only complete backups: on failure the temporary file is removed and
  // older copies are not pruned.
  const temporaryPath = `${targetPath}.${process.pid}.partial`
  let how
  try {
    how = driver === "sqlite" ? backupSqlite(databaseUrl, temporaryPath) : backupPostgres(databaseUrl, temporaryPath)
    if (!existsSync(temporaryPath) || statSync(temporaryPath).size === 0) throw new Error("Копия пуста")
    chmodSync(temporaryPath, 0o600)
    renameSync(temporaryPath, targetPath)
  } catch (error) {
    rmSync(temporaryPath, { force: true })
    fail(error instanceof Error ? error.message : "Ошибка резервного копирования")
  }

  const stale = planPrune(readdirSync(backupDir), keep)
  for (const name of stale) {
    rmSync(join(backupDir, name), { force: true })
    // Сопутствующие файлы копии «файлом» удаляем вместе с ней
    rmSync(join(backupDir, `${name}-wal`), { force: true })
    rmSync(join(backupDir, `${name}-shm`), { force: true })
  }

  const sizeKb = Math.round(statSync(targetPath).size / 1024)
  log(`✔ Бэкап готов: ${BACKUP_DIR}/${backupFileName(driver, now)} (${sizeKb} КБ, ${how})`)
  if (stale.length > 0) {
    log(`  Удалено старых копий: ${stale.length} (храним ${keep})`)
  }
  log(`  Восстановление SQLite: sqlite3 ${targetPath} .dump > restore.sql`)
  log(`  Восстановление Postgres: psql <датабаза> -f ${targetPath}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
