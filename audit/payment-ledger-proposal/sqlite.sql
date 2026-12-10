-- ЧЕРНОВИК ДЛЯ ИЗОЛИРОВАННОЙ ПРОВЕРКИ. НЕ ПРИМЕНЯТЬ К РАБОЧЕЙ БАЗЕ.
-- Запускать только после проверки резервной копии, прав и размера таблицы Order.
-- UNIQUE-индекс может занимать место и блокировать запись на время создания.
CREATE UNIQUE INDEX "Order_organizationId_id_ledger_key" ON "Order" ("organizationId", "id");

CREATE TABLE "PaymentLedgerState" (
  "organizationId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 0 CHECK (typeof("revision") = 'integer' AND "revision" >= 0),
  "historyComplete" INTEGER NOT NULL DEFAULT 0 CHECK (typeof("historyComplete") = 'integer' AND "historyComplete" IN (0, 1)),
  "verifiedById" TEXT,
  "verifiedAt" TEXT,
  "createdAt" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("organizationId", "orderId"),
  FOREIGN KEY ("organizationId", "orderId") REFERENCES "Order" ("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CHECK ("historyComplete" = 0 OR ("verifiedById" IS NOT NULL AND "verifiedAt" IS NOT NULL))
);

CREATE TABLE "PaymentLedgerEntry" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL CHECK (length("eventId") BETWEEN 8 AND 128),
  "kind" TEXT NOT NULL CHECK ("kind" IN ('payment', 'refund')),
  "amountKopecks" INTEGER NOT NULL CHECK (typeof("amountKopecks") = 'integer' AND "amountKopecks" > 0 AND "amountKopecks" <= 9007199254740991),
  "occurredAt" TEXT NOT NULL,
  "recordedAt" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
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
  "recordedAt" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("organizationId", "orderId", "eventId"),
  FOREIGN KEY ("organizationId", "orderId") REFERENCES "PaymentLedgerState" ("organizationId", "orderId") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX "PaymentLedgerReview_order_recorded_idx" ON "PaymentLedgerReview" ("organizationId", "orderId", "recordedAt");

-- Историю нельзя незаметно исправить или удалить; коррекция потребует
-- отдельного аудируемого механизма, который пока не реализован.
CREATE TRIGGER "PaymentLedgerEntry_no_update" BEFORE UPDATE ON "PaymentLedgerEntry" BEGIN SELECT RAISE(ABORT, 'ledger entries are immutable'); END;
CREATE TRIGGER "PaymentLedgerEntry_no_delete" BEFORE DELETE ON "PaymentLedgerEntry" BEGIN SELECT RAISE(ABORT, 'ledger entries are immutable'); END;
CREATE TRIGGER "PaymentLedgerReview_no_update" BEFORE UPDATE ON "PaymentLedgerReview" BEGIN SELECT RAISE(ABORT, 'ledger reviews are immutable'); END;
CREATE TRIGGER "PaymentLedgerReview_no_delete" BEFORE DELETE ON "PaymentLedgerReview" BEGIN SELECT RAISE(ABORT, 'ledger reviews are immutable'); END;
