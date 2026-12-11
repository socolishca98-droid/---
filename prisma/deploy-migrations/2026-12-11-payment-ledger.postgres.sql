-- Test-environment ledger rollout. Atomic; no historical payment backfill.
-- A lock timeout prevents a deployment from waiting indefinitely on Order.
BEGIN;
SET LOCAL lock_timeout = '3s';
SELECT pg_advisory_xact_lock(hashtext('loginex-payment-ledger-v1'));
DO $migration$
BEGIN
  IF to_regclass('"PaymentLedgerMigration"') IS NOT NULL THEN
    RETURN;
  END IF;
  IF to_regclass('"PaymentLedgerState"') IS NOT NULL OR
     to_regclass('"PaymentLedgerEntry"') IS NOT NULL OR
     to_regclass('"PaymentLedgerReview"') IS NOT NULL OR
     to_regclass('"Order_organizationId_id_ledger_key"') IS NOT NULL THEN
    RAISE EXCEPTION 'Payment ledger partially exists; refusing automatic migration';
  END IF;
CREATE UNIQUE INDEX "Order_organizationId_id_ledger_key" ON "Order" ("organizationId", "id");

CREATE TABLE "PaymentLedgerState" (
  "organizationId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "revision" BIGINT NOT NULL DEFAULT 0 CHECK ("revision" >= 0),
  "historyComplete" BOOLEAN NOT NULL DEFAULT FALSE,
  "verifiedById" TEXT,
  "verifiedAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("organizationId", "orderId"),
  FOREIGN KEY ("organizationId", "orderId") REFERENCES "Order" ("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CHECK (NOT "historyComplete" OR ("verifiedById" IS NOT NULL AND "verifiedAt" IS NOT NULL))
);

CREATE TABLE "PaymentLedgerEntry" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL CHECK (length("eventId") BETWEEN 8 AND 128),
  "kind" TEXT NOT NULL CHECK ("kind" IN ('payment', 'refund')),
  "amountKopecks" BIGINT NOT NULL CHECK ("amountKopecks" > 0 AND "amountKopecks" <= 9007199254740991),
  "occurredAt" TIMESTAMPTZ NOT NULL,
  "recordedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actorId" TEXT NOT NULL,
  "reference" TEXT CHECK ("reference" IS NULL OR length("reference") <= 200),
  UNIQUE ("organizationId", "orderId", "eventId"),
  FOREIGN KEY ("organizationId", "orderId") REFERENCES "PaymentLedgerState" ("organizationId", "orderId") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX "PaymentLedgerEntry_order_recorded_idx" ON "PaymentLedgerEntry" ("organizationId", "orderId", "recordedAt");

CREATE TABLE "PaymentLedgerReview" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL CHECK (length("eventId") BETWEEN 8 AND 128),
  "kind" TEXT NOT NULL CHECK ("kind" IN ('complete', 'reopen')),
  "actorId" TEXT NOT NULL,
  "recordedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("organizationId", "orderId", "eventId"),
  FOREIGN KEY ("organizationId", "orderId") REFERENCES "PaymentLedgerState" ("organizationId", "orderId") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX "PaymentLedgerReview_order_recorded_idx" ON "PaymentLedgerReview" ("organizationId", "orderId", "recordedAt");

EXECUTE $ddl$CREATE FUNCTION "payment_ledger_immutable"() RETURNS trigger LANGUAGE plpgsql AS $body$
BEGIN
  RAISE EXCEPTION 'ledger records are immutable';
END;
$body$$ddl$;
CREATE TRIGGER "PaymentLedgerEntry_no_change" BEFORE UPDATE OR DELETE ON "PaymentLedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION "payment_ledger_immutable"();
CREATE TRIGGER "PaymentLedgerReview_no_change" BEFORE UPDATE OR DELETE ON "PaymentLedgerReview"
  FOR EACH ROW EXECUTE FUNCTION "payment_ledger_immutable"();

  -- No direct Data API access to financial records. The server database role
  -- must own these tables or otherwise bypass RLS; no broad policies are added.
  ALTER TABLE "PaymentLedgerState" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "PaymentLedgerEntry" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "PaymentLedgerReview" ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON "PaymentLedgerState", "PaymentLedgerEntry", "PaymentLedgerReview" FROM PUBLIC;
  CREATE TABLE "PaymentLedgerMigration" ("version" INTEGER NOT NULL PRIMARY KEY CHECK ("version" = 1));
  ALTER TABLE "PaymentLedgerMigration" ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON "PaymentLedgerMigration" FROM PUBLIC;
  INSERT INTO "PaymentLedgerMigration" ("version") VALUES (1);
END;
$migration$;
COMMIT;
