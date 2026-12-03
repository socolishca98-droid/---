-- 2026-12-02: Почта организации (SMTP) для отправки писем клиентам
--
-- Свой SMTP на организацию: сервер, порт, логин и ПАРОЛЬ ПРИЛОЖЕНИЯ.
-- Пароль хранится зашифрованным (AES-256-GCM, ключ — SHA-256 от AUTH_SECRET,
-- см. lib/ati/secrets.ts) и в ответах API никогда не возвращается.
--
-- Организация подключает свой ящик (например, buh@домен.ру в Яндекс 360 или
-- Mail.ru для бизнеса) и отправляет письма клиентам прямо из заказа:
-- счёт, акт или произвольное письмо. Каждое письмо фиксируется в ленте
-- переговоров заказа.
--
-- Применение:
--   node scripts/db-sql.mjs 2026-12-02-mail-connection
-- Идемпотентно: повторный запуск ничего не ломает.
-- Откат: DROP TABLE "MailConnection";

CREATE TABLE IF NOT EXISTS "MailConnection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL DEFAULT 465,
    "secure" BOOLEAN NOT NULL DEFAULT 1,
    "username" TEXT NOT NULL,
    "fromName" TEXT,
    "fromEmail" TEXT NOT NULL,
    "passwordEncrypted" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'unverified',
    "lastCheckAt" DATETIME,
    "lastError" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MailConnection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "MailConnection_organizationId_key" ON "MailConnection"("organizationId");
CREATE INDEX IF NOT EXISTS "MailConnection_organizationId_idx" ON "MailConnection"("organizationId");
