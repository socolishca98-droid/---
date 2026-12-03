-- 2026-12-02: Почта организации (SMTP) для отправки писем клиентам
-- ВАРИАНТ ДЛЯ POSTGRESQL (Supabase / прод).
--
-- Этот файл — PostgreSQL-транслитерация prisma/sql/2026-12-02-mail-connection.sql,
-- который остаётся вариантом для SQLite (разработка). Отличия только в типах:
--   DATETIME            → TIMESTAMP(3)   (тип Prisma DateTime в PostgreSQL)
--   BOOLEAN DEFAULT 1/0 → BOOLEAN DEFAULT true/false
-- Имена колонок, порядок, nullable, default-ы, FK и индексы совпадают с
-- prisma/schema.prisma (модель MailConnection) один в один.
--
-- Применение:
--   node scripts/db-sql.mjs 2026-12-02-mail-connection
-- (скрипт сам выберет этот файл и PostgreSQL-схему Prisma, см. scripts/db-sql.mjs)
--
-- Идемпотентно: повторный запуск ничего не ломает.
-- Откат: DROP TABLE "MailConnection"; — колонок в других таблицах миграция не добавляет.

CREATE TABLE IF NOT EXISTS "MailConnection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL DEFAULT 465,
    "secure" BOOLEAN NOT NULL DEFAULT true,
    "username" TEXT NOT NULL,
    "fromName" TEXT,
    "fromEmail" TEXT NOT NULL,
    "passwordEncrypted" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'unverified',
    "lastCheckAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MailConnection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Одно подключение на организацию (unique)
CREATE UNIQUE INDEX IF NOT EXISTS "MailConnection_organizationId_key" ON "MailConnection"("organizationId");
CREATE INDEX IF NOT EXISTS "MailConnection_organizationId_idx" ON "MailConnection"("organizationId");
