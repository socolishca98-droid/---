-- Запуск вручную владельцем. Существующие рейсы не изменяются.
CREATE TABLE IF NOT EXISTS "ManualRoutePlan" (
  "routeId" TEXT NOT NULL PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "payload" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("routeId") REFERENCES "Route"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "ManualRoutePlan_organizationId_idx" ON "ManualRoutePlan" ("organizationId");
