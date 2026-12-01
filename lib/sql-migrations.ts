// lib/sql-migrations.ts — SQL-миграции из prisma/sql/ прямо из приложения.
//
// Зачем: prisma/sql/*.postgres.sql — ручные миграции для боевого PostgreSQL
// (db push переписывает таблицу целиком и данные не хранит, ALTER-блоки
// писались руками). Раньше их применял человек: скачать файл, psql, готово.
// Теперь то же самое делает кабинет разработчика (/owner/dev): список
// файлов, какие применены, кнопка «Применить недостающие».
//
// Гарантии:
//   · только файлы репозитория prisma/sql/ — произвольный SQL снаружи не
//     принимается никогда (и путь не собирается из пользовательского ввода);
//   · файл применяется в одной транзакции: ошибка — откат всего файла;
//   · «уже существовало» (duplicate column / already exists) считаем не
//     ошибкой, а признаком того, что миграцию раньше применили руками —
//     файл отмечается применённым с пометкой, а не падает;
//   · применённые файлы пишутся в таблицу _sql_migrations и больше не трогаются;
//   · диалект выбирается по DATABASE_URL: postgresql://… → .postgres.sql,
//     иначе .sql (то же правило, что в scripts/db-sql.mjs).

import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

import { prisma } from "@/lib/prisma"

const SQL_DIR = join(process.cwd(), "prisma", "sql")

export type SqlDialect = "postgres" | "sqlite"

export interface MigrationFile {
  /** Имя без расширения, стабильный ключ: "2026-11-30-client-phones". */
  name: string
  /** Полное имя файла, как лежит в prisma/sql/. */
  file: string
  dialect: SqlDialect
}

export interface MigrationStatus extends MigrationFile {
  applied: boolean
  appliedAt: string | null
  note: string | null
  /**
   * Только PostgreSQL: миграция существует лишь в SQLite-варианте — на боевой
   * базе её применить нельзя (как в scripts/db-sql.mjs: нужен .postgres.sql).
   * Показываем владельцу «как есть», но в применение не включаем.
   */
  unavailable?: boolean
  reason?: string | null
}

export function detectDialect(): SqlDialect {
  return /^postgres(ql)?:\/\//i.test(String(process.env.DATABASE_URL ?? "").trim())
    ? "postgres"
    : "sqlite"
}

/** Файлы миграций для текущего диалекта, по алфавиту (он же хронологический). */
export function listMigrationFiles(): MigrationFile[] {
  const dialect = detectDialect()
  const extension = dialect === "postgres" ? ".postgres.sql" : ".sql"
  let entries: string[] = []
  try {
    entries = readdirSync(SQL_DIR)
  } catch {
    return []
  }
  return entries
    .filter((file) => file.endsWith(extension))
    // .postgres.sql для sqlite не годится, .sql для pg не годится — фильтр по
    // расширению это гарантирует; дополнительно отбрасываем «двойные» имена.
    .filter((file) =>
      dialect === "postgres" ? file.endsWith(".postgres.sql") : !file.endsWith(".postgres.sql"),
    )
    .map((file) => ({
      name: file.slice(0, -extension.length),
      file,
      dialect,
    }))
    .sort((a, b) => a.file.localeCompare(b.file))
}

/**
 * Разбить SQL на операторы. Понимает:
 *   · строки со строковыми литералами в одинарных кавычках ('' — экранированная кавычка);
 *   · идентификаторы в двойных кавычках;
 *   · однострочные комментарии -- … (до конца строки);
 *   · dollar-quoted тела функций ($$ … $$ и $tag$ … $tag$) — на всякий случай.
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = []
  let current = ""
  let i = 0
  const n = sql.length
  const flush = () => {
    const trimmed = current.trim()
    if (trimmed) statements.push(trimmed)
    current = ""
  }
  while (i < n) {
    const ch = sql[i]
    const two = sql.slice(i, i + 2)
    // комментарий -- … до конца строки
    if (two === "--") {
      const end = sql.indexOf("\n", i)
      i = end === -1 ? n : end + 1
      current += "\n"
      continue
    }
    // строковый литерал
    if (ch === "'") {
      current += ch
      i += 1
      while (i < n) {
        const c = sql[i]
        current += c
        i += 1
        if (c === "'") {
          if (sql[i] === "'") {
            current += sql[i]
            i += 1
            continue
          }
          break
        }
      }
      continue
    }
    // идентификатор в двойных кавычках
    if (ch === '"') {
      current += ch
      i += 1
      while (i < n) {
        const c = sql[i]
        current += c
        i += 1
        if (c === '"') {
          if (sql[i] === '"') {
            current += sql[i]
            i += 1
            continue
          }
          break
        }
      }
      continue
    }
    // dollar-quoted блок: $$…$$ или $tag$…$tag$
    if (ch === "$") {
      const match = /^\$[A-Za-z_0-9]*\$/.exec(sql.slice(i))
      if (match) {
        const tag = match[0]
        const end = sql.indexOf(tag, i + tag.length)
        const stop = end === -1 ? n : end + tag.length
        current += sql.slice(i, stop)
        i = stop
        continue
      }
    }
    if (ch === ";") {
      flush()
      i += 1
      continue
    }
    current += ch
    i += 1
  }
  flush()
  // выкидываем пустые и совсем комментарийные остатки
  return statements.filter((s) => s.replace(/--[^\n]*/g, "").trim().length > 0)
}

/** «Объект уже существует» — не ошибка, а признак ручного применения. */
const DUPLICATE_RE = /already exists|duplicate column|duplicate key|duplicate object/i

async function ensureMigrationsTable(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'CREATE TABLE IF NOT EXISTS "_sql_migrations" ("name" TEXT NOT NULL PRIMARY KEY, "note" TEXT, "appliedAt" TEXT NOT NULL)',
  )
}

async function readApplied(): Promise<Map<string, { appliedAt: string; note: string | null }>> {
  await ensureMigrationsTable()
  const rows = await prisma.$queryRawUnsafe<Array<{ name: string; appliedAt: string; note: string | null }>>(
    'SELECT "name", "appliedAt", "note" FROM "_sql_migrations"',
  )
  return new Map(rows.map((row) => [row.name, { appliedAt: row.appliedAt, note: row.note }]))
}

export async function sqlMigrationStatus(): Promise<{ dialect: SqlDialect; migrations: MigrationStatus[] }> {
  const dialect = detectDialect()
  const files = listMigrationFiles()
  const applied = await readApplied()
  let migrations: MigrationStatus[] = files.map((file) => {
    const row = applied.get(file.name)
    return {
      ...file,
      applied: Boolean(row),
      appliedAt: row?.appliedAt ?? null,
      note: row?.note ?? null,
    }
  })
  if (dialect === "postgres") {
    // миграции, для которых есть только SQLite-вариант: на проде не применимы,
    // но должны быть ВИДНЫ — иначе «всё применено» соврёт про дыры
    const applicable = new Set(files.map((file) => file.name))
    let sqlOnly: string[] = []
    try {
      sqlOnly = readdirSync(SQL_DIR)
        .filter((file) => file.endsWith(".sql") && !file.endsWith(".postgres.sql"))
        .map((file) => file.slice(0, -".sql".length))
        .filter((name) => !applicable.has(name))
    } catch {
      sqlOnly = []
    }
    migrations = [
      ...migrations,
      ...sqlOnly.map((name) => ({
        name,
        file: `${name}.sql`,
        dialect: "postgres" as SqlDialect,
        applied: applied.has(name),
        appliedAt: applied.get(name)?.appliedAt ?? null,
        note: applied.get(name)?.note ?? null,
        unavailable: true,
        reason: "есть только SQLite-вариант — на PostgreSQL применить нельзя",
      })),
    ].sort((a, b) => a.file.localeCompare(b.file))
  }
  return { dialect, migrations }
}

export interface ApplyResult {
  applied: string[]
  /** Файлы, которые формально "применились", потому что все их объекты уже существовали. */
  autoAccepted: string[]
  failed: Array<{ name: string; error: string }>
}

/**
 * Применить недостающие миграции (или только перечисленные в `only`).
 * Каждый файл — одна транзакция: либо применился целиком, либо не применился вовсе.
 */
export async function applySqlMigrations(only?: string[]): Promise<ApplyResult> {
  const result: ApplyResult = { applied: [], autoAccepted: [], failed: [] }
  const status = await sqlMigrationStatus()
  const wanted = new Set(
    only ?? status.migrations.filter((m) => !m.applied && !m.unavailable).map((m) => m.name),
  )
  for (const migration of status.migrations) {
    if (!wanted.has(migration.name)) continue
    // уже применена — не трогаем и не раздуваем отчёт «применёнными»
    if (migration.applied) continue
    if (migration.unavailable) {
      // явный запрос такой миграции — честная ошибка, а не тишина
      result.failed.push({ name: migration.name, error: migration.reason ?? "Миграция недоступна на этой базе" })
      continue
    }
    const content = readFileSync(join(SQL_DIR, migration.file), "utf-8")
    const statements = splitSqlStatements(content)
    let duplicateCount = 0
    let hardError: string | null = null
    try {
      await prisma.$transaction(async (tx) => {
        for (const statement of statements) {
          try {
            await tx.$executeRawUnsafe(statement)
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            if (DUPLICATE_RE.test(message)) {
              duplicateCount += 1
              continue
            }
            throw error
          }
        }
        const placeholder = migration.dialect === "postgres" ? "$1, $2, $3" : "?, ?, ?"
        await tx.$executeRawUnsafe(
          `INSERT INTO "_sql_migrations" ("name", "note", "appliedAt") VALUES (${placeholder})`,
          migration.name,
          duplicateCount > 0 ? `объекты уже существовали (${duplicateCount} операторов пропущено)` : null,
          new Date().toISOString(),
        )
      })
    } catch (error) {
      hardError = error instanceof Error ? error.message : String(error)
    }
    if (hardError) {
      result.failed.push({ name: migration.name, error: hardError })
    } else if (duplicateCount > 0) {
      result.autoAccepted.push(migration.name)
    } else {
      result.applied.push(migration.name)
    }
  }
  return result
}
