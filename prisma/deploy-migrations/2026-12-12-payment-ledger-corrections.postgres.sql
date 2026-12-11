-- Additive immutable audit records for voiding incorrect entries, never a money transfer.
BEGIN;
SET LOCAL lock_timeout = '3s';
SELECT pg_advisory_xact_lock(hashtext('loginex-payment-ledger-v2'));
DO $migration$
BEGIN
  IF to_regclass('"PaymentLedgerCorrectionMigration"') IS NOT NULL THEN RETURN; END IF;
  IF to_regclass('"PaymentLedgerVoid"') IS NOT NULL THEN
    RAISE EXCEPTION 'Payment ledger corrections partially exist; refusing automatic migration';
  END IF;
  CREATE TABLE "PaymentLedgerVoid" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL CHECK (length("eventId") BETWEEN 8 AND 128),
    "targetEventId" TEXT NOT NULL,
    "reason" TEXT NOT NULL CHECK (length("reason") BETWEEN 3 AND 500),
    "actorId" TEXT NOT NULL,
    "recordedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE ("organizationId", "orderId", "eventId"),
    UNIQUE ("organizationId", "orderId", "targetEventId"),
    FOREIGN KEY ("organizationId", "orderId", "targetEventId")
      REFERENCES "PaymentLedgerEntry" ("organizationId", "orderId", "eventId") ON DELETE RESTRICT ON UPDATE RESTRICT
  );
  CREATE TRIGGER "PaymentLedgerVoid_no_change" BEFORE UPDATE OR DELETE ON "PaymentLedgerVoid"
    FOR EACH ROW EXECUTE FUNCTION "payment_ledger_immutable"();
  ALTER TABLE "PaymentLedgerVoid" ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON "PaymentLedgerVoid" FROM PUBLIC;
  CREATE TABLE "PaymentLedgerCorrectionMigration" ("version" INTEGER NOT NULL PRIMARY KEY CHECK ("version" = 2));
  ALTER TABLE "PaymentLedgerCorrectionMigration" ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON "PaymentLedgerCorrectionMigration" FROM PUBLIC;
  INSERT INTO "PaymentLedgerCorrectionMigration" VALUES (2);
END;
$migration$;
COMMIT;
