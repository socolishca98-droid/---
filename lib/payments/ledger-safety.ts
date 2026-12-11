import type { PrismaClient } from "@prisma/client"
import { loadLedgerOverview, type LedgerOverview } from "./ledger-overview"

/** null означает: журнал недоступен, а не что операций нет. */
export async function loadLedgerForClassification(
  db: PrismaClient,
  organizationId: string
): Promise<Map<string, LedgerOverview> | null> {
  if (!/^postgres(?:ql)?:\/\//i.test(process.env.DATABASE_URL ?? "") || process.env.PAYMENT_LEDGER_DISABLED === "1")
    return null
  try {
    return await loadLedgerOverview(db, organizationId)
  } catch {
    console.error("[payments] ledger classification unavailable")
    return null
  }
}
