-- Standalone vehicle costs; do not migrate or infer costs from maintenance/trips.
BEGIN;
SET LOCAL lock_timeout = '3s';
SELECT pg_advisory_xact_lock(hashtext('loginex-vehicle-expense-v1'));
DO $migration$
BEGIN
  IF to_regclass('"VehicleExpenseMigration"') IS NOT NULL THEN
    IF (SELECT count(*) FROM "VehicleExpenseMigration" WHERE "version" = 1) <> 1 THEN
      RAISE EXCEPTION 'Invalid vehicle expense migration marker';
    END IF;
    -- Upgrade an earlier v1 table created before optional receipt storage.
    ALTER TABLE "VehicleExpense" ADD COLUMN IF NOT EXISTS "receiptBytes" BYTEA;
    ALTER TABLE "VehicleExpense" ADD COLUMN IF NOT EXISTS "receiptMime" TEXT;
    ALTER TABLE "VehicleExpense" ADD COLUMN IF NOT EXISTS "receiptHash" TEXT;
    RETURN;
  END IF;
  IF to_regclass('"VehicleExpense"') IS NOT NULL THEN
    RAISE EXCEPTION 'VehicleExpense already exists without migration marker';
  END IF;
  CREATE TABLE "VehicleExpense" (
    "id" TEXT PRIMARY KEY,
    "organizationId" TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "vehicleId" TEXT NOT NULL REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "type" TEXT NOT NULL,
    "amount" INTEGER NOT NULL CHECK ("amount" > 0),
    "spentAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "receiptBytes" BYTEA,
    "receiptMime" TEXT,
    "receiptHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX "VehicleExpense_organizationId_clientId_key" ON "VehicleExpense" ("organizationId", "clientId");
  CREATE INDEX "VehicleExpense_organizationId_vehicleId_spentAt_idx" ON "VehicleExpense" ("organizationId", "vehicleId", "spentAt");
  CREATE INDEX "VehicleExpense_organizationId_spentAt_idx" ON "VehicleExpense" ("organizationId", "spentAt");
  ALTER TABLE "VehicleExpense" ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON "VehicleExpense" FROM PUBLIC;
  CREATE TABLE "VehicleExpenseMigration" ("version" INTEGER PRIMARY KEY CHECK ("version" = 1));
  ALTER TABLE "VehicleExpenseMigration" ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON "VehicleExpenseMigration" FROM PUBLIC;
  INSERT INTO "VehicleExpenseMigration" VALUES (1);
END;
$migration$;
COMMIT;
