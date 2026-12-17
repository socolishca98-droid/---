-- Черновик переговоров не создаёт заказ или рейс. Изоляция по организации и сотруднику.
BEGIN;
SET LOCAL lock_timeout = '3s';
SELECT pg_advisory_xact_lock(hashtext('loginex-assistant-draft-v1'));
CREATE TABLE IF NOT EXISTS "AssistantDraft" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organizationId" TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "payload" TEXT NOT NULL,
  "revision" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "AssistantDraft_organizationId_userId_key" ON "AssistantDraft"("organizationId", "userId");
-- Доступ только через сервер: прямой Data API без политик не видит черновики.
ALTER TABLE "AssistantDraft" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "AssistantDraft" FROM PUBLIC;
COMMIT;
