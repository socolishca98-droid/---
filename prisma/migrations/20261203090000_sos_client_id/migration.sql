-- Идентификатор офлайн-сигнала SOS (sosClientId) — для мягкой дедупликации досылок.
--
-- Миграция ТОЛЬКО ДОБАВЛЯЕТ: одна пустая колонка и один индекс. Существующие
-- строки получают NULL (они созданы до появления метки), данные не переписываются.
-- Откат: DROP INDEX "SosAlert_sosClientId_idx"; ALTER TABLE "SosAlert" DROP COLUMN "sosClientId";
--
-- Раскатка безопасна в любом порядке «код / база»:
--   • код раньше миграции → дедупликация отключается (warning в логах), сигнал всё равно создаётся;
--   • миграция раньше кода → колонка просто не используется, пока не появится код.
ALTER TABLE "SosAlert" ADD COLUMN IF NOT EXISTS "sosClientId" TEXT;
CREATE INDEX IF NOT EXISTS "SosAlert_sosClientId_idx" ON "SosAlert" ("sosClientId");
