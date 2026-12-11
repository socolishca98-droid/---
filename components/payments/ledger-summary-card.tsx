import { ArrowDownLeft, ArrowUpRight, ReceiptText } from "lucide-react"

import { formatLedgerKopecks } from "@/lib/payments/ledger-money"

export type LedgerTotals = {
  recordedPayments: string
  recordedRefunds: string
  incompleteOrders: number
}

/** Totals from recorded ledger entries, not inferred payments or the order-price summary. */
export function LedgerSummaryCard({ totals }: { totals: LedgerTotals }) {
  return (
    <section aria-label="Итоги журнала операций" className="rounded-2xl border border-border bg-card p-3.5 sm:p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-500">
            <ReceiptText className="h-4 w-4" aria-hidden="true" />
          </span>
          <h2 className="text-[13px] font-semibold text-foreground">Журнал операций</h2>
        </div>
        <span className="shrink-0 text-[11px] text-muted-foreground">За всё время</span>
      </div>

      <dl className="mt-3 grid grid-cols-2 divide-x divide-border/70">
        <div className="min-w-0 pr-3">
          <dt className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <ArrowDownLeft className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
            Поступило
          </dt>
          <dd className="mt-1 break-words text-[15px] font-semibold leading-tight tabular-nums text-foreground [overflow-wrap:anywhere]">
            {formatLedgerKopecks(totals.recordedPayments)}
          </dd>
        </div>
        <div className="min-w-0 pl-3">
          <dt className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <ArrowUpRight className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
            Возвращено
          </dt>
          <dd className="mt-1 break-words text-[15px] font-semibold leading-tight tabular-nums text-foreground [overflow-wrap:anywhere]">
            {formatLedgerKopecks(totals.recordedRefunds)}
          </dd>
        </div>
      </dl>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border/70 pt-2.5 text-[11px] leading-snug text-muted-foreground">
        <span>Данные могут быть неполными</span>
        <span className={totals.incompleteOrders > 0 ? "font-medium text-amber-500" : undefined}>
          Несверенных историй в журнале: {totals.incompleteOrders}
        </span>
      </div>
    </section>
  )
}
