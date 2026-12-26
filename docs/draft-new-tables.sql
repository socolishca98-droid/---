-- ЧЕРНОВИК PostgreSQL; применяется только на одноразовом стенде Actions.
-- Не является миграцией и не подключён к сборке. Не применять до ревью.
-- Имена индексов и FK совпадают с явными map и именами Prisma по умолчанию.
-- Prisma cuid() и @updatedAt управляются клиентом, DB-default для них нет.
-- Отсутствие SQL/FK для иных связей не подтверждает RLS.

CREATE TABLE "ExternalLoadObservation" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "cacheId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "connectionGeneration" TEXT NOT NULL,
  "accessScope" TEXT NOT NULL,
  "observedAt" TIMESTAMP(3) NOT NULL,
  "state" TEXT NOT NULL,
  "boardId" TEXT,
  "routeFrom" TEXT,
  "routeFromKey" TEXT,
  "routeTo" TEXT,
  "routeToKey" TEXT,
  "fromLat" DOUBLE PRECISION,
  "fromLng" DOUBLE PRECISION,
  "toLat" DOUBLE PRECISION,
  "toLng" DOUBLE PRECISION,
  "distance" INTEGER,
  "weight" INTEGER,
  "volume" DOUBLE PRECISION,
  "cargoType" TEXT,
  "truckType" TEXT,
  "price" INTEGER,
  "priceStatus" TEXT,
  "loadingDate" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3)
);
CREATE INDEX "elo_scope_state_observed_idx" ON "ExternalLoadObservation" ("organizationId", "connectionGeneration", "accessScope", "state", "observedAt");
CREATE INDEX "ExternalLoadObservation_organizationId_cacheId_idx" ON "ExternalLoadObservation" ("organizationId", "cacheId");
CREATE INDEX "elo_scope_route_observed_idx" ON "ExternalLoadObservation" ("organizationId", "connectionGeneration", "accessScope", "routeFromKey", "observedAt");

CREATE TABLE "AtiBoardsAccessScope" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "connectionGeneration" TEXT NOT NULL,
  "firmId" TEXT NOT NULL,
  "contactId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "validUntil" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AtiBoardsAccessScope_organizationId_connectionGeneration_st_idx" ON "AtiBoardsAccessScope" ("organizationId", "connectionGeneration", "status", "validUntil");

CREATE TABLE "ManualOrderContact" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "enteredById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ManualOrderContact_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ManualOrderContact_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ManualOrderContact_organizationId_orderId_key" ON "ManualOrderContact" ("organizationId", "orderId");
CREATE INDEX "ManualOrderContact_organizationId_idx" ON "ManualOrderContact" ("organizationId");
-- Два отдельных FK не доказывают, что заказ принадлежит организации:
-- tenant-проверка приложения и реальная политика ограничений требуют ревью.
-- Никаких FK от observations/scope к cache/connection schema.prisma не задаёт.

-- ЧЕРНОВИК: НЕ ПРИМЕНЯЛСЯ. Сверить с prisma migrate diff; требуется ревью.
-- Для ManualImportedLoad Prisma cuid() устанавливает клиент, не SQL default.
CREATE TABLE "ManualImportedLoad" (
 "id" TEXT NOT NULL PRIMARY KEY, "organizationId" TEXT NOT NULL,
 "source" TEXT NOT NULL DEFAULT 'manual_import', "loadId" TEXT NOT NULL,
 "externalId" TEXT, "routeFrom" TEXT NOT NULL, "routeTo" TEXT NOT NULL,
 "loadingDate" TIMESTAMP(3) NOT NULL, "loadingEnd" TIMESTAMP(3),
 "weight" DOUBLE PRECISION, "volume" DOUBLE PRECISION, "truckType" TEXT,
 "price" INTEGER, "customer" TEXT, "comment" TEXT, "payload" TEXT NOT NULL,
 "importedAt" TIMESTAMP(3) NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL,
 "enteredById" TEXT NOT NULL
);
CREATE UNIQUE INDEX "ManualImportedLoad_organizationId_externalId_key" ON "ManualImportedLoad" ("organizationId", "externalId");
CREATE INDEX "ManualImportedLoad_organizationId_loadId_idx" ON "ManualImportedLoad" ("organizationId", "loadId");
CREATE INDEX "ManualImportedLoad_organizationId_expiresAt_idx" ON "ManualImportedLoad" ("organizationId", "expiresAt");
-- Без FK согласно текущей Prisma-схеме; права, удаление tenant и RLS требуют ревью.
