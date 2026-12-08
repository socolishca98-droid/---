-- PostgreSQL. Выполнять ПЕРЕД выкладкой приложения, предварительно сделав резервную копию.
-- Старые сроки и клиенты остаются без изменений, тип клиента неизвестен (NULL).
ALTER TABLE "Order" ALTER COLUMN "deadline" DROP NOT NULL;
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "clientKind" TEXT;
