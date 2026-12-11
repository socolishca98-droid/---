"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { CheckCircle2, Clock, FileText } from "lucide-react"
import { toast } from "sonner"
import { LogistHeader } from "@/components/logist-mobile/app-header"
import { ErrorState } from "@/components/logist-mobile/ui"
import { LedgerSummaryCard, type LedgerTotals } from "@/components/payments/ledger-summary-card"
import { apiSend, useJsonApi } from "@/hooks/use-json-api"
import { useAuth } from "@/lib/auth-context"
import { isNonPayableStatus, needsPossiblePrepaymentReview, needsRefundReview } from "@/lib/payments/summary"
import { orderStatusLabel } from "@/lib/orders/stages"
import { formatLedgerKopecks } from "@/lib/payments/ledger-money"
import type { LedgerOverview } from "@/lib/payments/ledger-overview"

interface PaymentRow {
  id: string
  clientName: string
  routeFrom: string
  routeTo: string
  cargoType: string
  weight: number | null
  routeId: string | null
  status: string | null
  createdAt: string | null
  amount: number
  isPaid: boolean
  paidAt: string | null
  dueDate: string | null
  isDeferred: boolean
  isOverdue: boolean
  overdueDays: number
  paymentType: string | null
  vatType: string | null
  deferredDays: number
  ledger?: LedgerOverview | null
}

interface PaymentsResponse {
  success: true
  ledgerAvailable: boolean
  ledgerTotals?: LedgerTotals | null
  orders: PaymentRow[]
  stats?: {
    totalPending: number
    totalPaid: number
    totalRevenue: number
  }
}

export default function PaymentsPage() {
  const { user } = useAuth()
  const { data, error, loading, reload } = useJsonApi<PaymentsResponse>("/api/payments")
  const [tab, setTab] = useState<"all" | "pending" | "paid">("pending")
  const [period, setPeriod] = useState<"7d" | "30d" | "all">("all")
  const [query, setQuery] = useState("")
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [focusedOrderId, setFocusedOrderId] = useState<string | null>(null)

  // С главной приходим сразу к конкретной оплате, без ручного поиска.
  useEffect(() => {
    const syncOrder = () => {
      const id = new URLSearchParams(window.location.search).get("orderId")
      setFocusedOrderId(id)
      if (id) {
        setTab("all")
        setPeriod("all")
        setQuery("")
        setExpandedId(id)
      }
    }
    syncOrder()
    window.addEventListener("popstate", syncOrder)
    return () => window.removeEventListener("popstate", syncOrder)
  }, [])

  function showAllPayments() {
    const url = new URL(window.location.href)
    url.searchParams.delete("orderId")
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`)
    setFocusedOrderId(null)
    setExpandedId(null)
  }

  const orders = useMemo(() => {
    const base = data?.orders ?? []
    if (period === "all") return base
    const days = period === "7d" ? 7 : 30
    const cutoff = Date.now() - days * 86400000
    return base.filter((order) => {
      if (!order.createdAt) return false
      return new Date(order.createdAt).getTime() >= cutoff
    })
  }, [data, period])

  const stats = useMemo(() => {
    let paid = 0
    let pending = 0
    for (const order of orders) {
      if (!order.isPaid && isNonPayableStatus(order.status)) continue
      if (order.isPaid) paid += order.amount
      else pending += order.amount
    }
    return { paid, pending, total: paid + pending }
  }, [orders])

  const filtered = useMemo(() => {
    const base =
      tab === "paid"
        ? orders.filter((order) => order.isPaid)
        : tab === "pending"
          ? orders.filter((order) => !order.isPaid && !isNonPayableStatus(order.status))
          : orders
    const selected = focusedOrderId ? base.filter((order) => order.id === focusedOrderId) : base
    const q = query.trim().toLowerCase()
    if (!q) return selected
    return selected.filter((order) =>
      `${order.clientName} ${order.routeFrom} ${order.routeTo} ${order.cargoType} ${order.id}`.toLowerCase().includes(q)
    )
  }, [orders, tab, query, focusedOrderId])

  async function markPaid(id: string) {
    setBusyId(id)
    try {
      const result = await apiSend<{ success?: boolean; error?: string }>("/api/payments", "PATCH", {
        orderId: id,
        isPaid: true,
      })
      if (!result.ok) {
        toast.error(result.error || "Не удалось отметить оплату")
        return
      }
      toast.success("Оплата отмечена")
      await reload()
    } catch {
      toast.error("Ошибка сети при отметке оплаты")
    } finally {
      setBusyId(null)
    }
  }

  const paidPercent = stats.total > 0 ? Math.round((stats.paid / stats.total) * 100) : 0

  return (
    <div className="min-h-screen pb-28 text-foreground">
      <LogistHeader title="Оплаты" subtitle="Контроль расчётов с клиентами" userName={user?.name} back />

      <div className="mx-auto max-w-xl space-y-3 px-4 pt-3">
        <div role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
          Частичные предоплаты и возвраты пока не учитываются в суммах. Сверьте остатки с платёжными документами.
        </div>
        {focusedOrderId && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-foreground">
            <span>Показана оплата выбранного заказа</span>
            <button
              type="button"
              onClick={showAllPayments}
              className="min-h-[36px] shrink-0 font-semibold text-amber-400 underline underline-offset-2"
            >
              Все оплаты
            </button>
          </div>
        )}
        {!focusedOrderId && (
          <>
            {/* Период как в Отчётах */}
            <div className="lm-segmented grid grid-cols-3 gap-1.5 rounded-2xl p-1">
              {(
                [
                  ["7d", "7 дн"],
                  ["30d", "Месяц"],
                  ["all", "Всё"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPeriod(key)}
                  aria-pressed={period === key}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                    period === key ? "bg-amber-500 text-zinc-950" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Главная карточка как в Отчётах */}
            <div className="lm-finance-hero rounded-2xl border p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">Ожидает оплаты от клиентов</p>
                <span className="text-xs font-semibold text-amber-400">{paidPercent}% собрано</span>
              </div>
              <p className="mt-1 text-3xl font-bold tracking-tight text-amber-400">
                {stats.pending.toLocaleString("ru-RU")} ₽
              </p>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-background">
                <div
                  className="h-full rounded-full bg-amber-500 transition-all duration-500"
                  style={{ width: `${paidPercent}%` }}
                />
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border/70 pt-3">
                <div>
                  <p className="text-[11.5px] text-muted-foreground">Уже оплачено</p>
                  <p className="mt-0.5 text-sm font-semibold text-foreground">{stats.paid.toLocaleString("ru-RU")} ₽</p>
                </div>
                <div>
                  <p className="text-[11.5px] text-muted-foreground">Всего по заказам</p>
                  <p className="mt-0.5 text-sm font-semibold text-foreground">
                    {stats.total.toLocaleString("ru-RU")} ₽
                  </p>
                </div>
              </div>
            </div>

            {data?.ledgerTotals && <LedgerSummaryCard totals={data.ledgerTotals} />}
            {data?.ledgerAvailable === false && (
              <p role="alert" className="text-xs text-destructive">
                Журнал платежей недоступен: данные операций не загружены.
              </p>
            )}

            {/* 3 строгие вкладки */}
            <div className="lm-segmented grid grid-cols-3 gap-1.5 rounded-2xl p-1">
              {(
                [
                  ["pending", "Ожидают"],
                  ["paid", "Оплачены"],
                  ["all", "Все"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  aria-pressed={tab === key}
                  className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                    tab === key ? "bg-amber-500 text-zinc-950" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Поиск */}
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Поиск по клиенту, городу, грузу или заказу..."
              className="lm-search-field min-h-[44px] w-full rounded-xl px-3 text-[13px] text-foreground outline-none"
            />
          </>
        )}
        {focusedOrderId && data?.ledgerAvailable === false && (
          <p role="alert" className="text-xs text-destructive">
            Журнал платежей недоступен: данные операций не загружены.
          </p>
        )}
        {/* Список */}
        {loading ? (
          <div className="rounded-2xl border border-border bg-card p-6 text-center text-xs text-muted-foreground">
            Загружаем оплаты...
          </div>
        ) : error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-6 text-center text-xs text-muted-foreground">
            {focusedOrderId
              ? "Оплата этого заказа не найдена. Возможно, сумма ещё не указана или заказ изменился."
              : "В этом разделе пока пусто"}
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((order) => {
              const isPaid = order.isPaid
              const invoiceHref = order.routeId
                ? `/print/route/${order.routeId}?types=invoice`
                : `/lm/orders/${order.id}/doc?type=invoice`
              return (
                <div key={order.id} className="rounded-2xl border border-border bg-card p-3.5">
                  <button
                    type="button"
                    onClick={() => setExpandedId(expandedId === order.id ? null : order.id)}
                    className="flex w-full items-start justify-between gap-2 text-left"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {order.routeFrom} → {order.routeTo}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {order.clientName || "Клиент не указан"}
                        {order.createdAt ? ` · ${new Date(order.createdAt).toLocaleDateString("ru-RU")}` : ""}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-bold text-foreground">
                      {order.amount.toLocaleString("ru-RU")} ₽
                      {needsPossiblePrepaymentReview(order) && (
                        <span className="block text-xs font-normal">Цена заказа</span>
                      )}
                    </span>
                  </button>

                  {order.paymentType === "prepay" && (
                    <p className="mt-2 text-xs text-amber-400">
                      Предоплата указана как условие. Сумму и факт поступления сверьте вручную.
                      {needsPossiblePrepaymentReview(order) && " Если деньги получены, проверьте возврат."}
                    </p>
                  )}
                  {order.ledger && (
                    <p className="mt-2 text-xs">
                      Поступило по журналу: {formatLedgerKopecks(order.ledger.recordedPayments)} · Возвращено:{" "}
                      {formatLedgerKopecks(order.ledger.recordedRefunds)} · История{" "}
                      {order.ledger.historyComplete ? "сверена" : "не сверена"}
                    </p>
                  )}
                  {needsRefundReview(order) && !order.ledger && (
                    <p className="mt-2 text-xs text-amber-400">
                      Проверьте сумму полученной оплаты и возврат вручную: система не хранит их отдельно.
                    </p>
                  )}
                  {expandedId === order.id && (
                    <div className="mt-2.5 rounded-xl border border-border/60 bg-background/70 px-3 py-2 text-xs text-muted-foreground">
                      <p>
                        <span className="text-foreground/80">Груз:</span> {order.cargoType || "Не указан"}
                        {order.weight ? ` · ${order.weight.toLocaleString("ru-RU")} кг` : ""}
                      </p>
                      <p className="mt-0.5">
                        <span className="text-foreground/80">Оплата:</span>{" "}
                        {order.dueDate
                          ? `до ${new Date(order.dueDate).toLocaleDateString("ru-RU")}`
                          : order.deferredDays > 0
                            ? `отсрочка ${order.deferredDays} дн.`
                            : "срок не указан"}
                        {order.isOverdue && !isPaid ? ` · просрочка ${order.overdueDays} дн.` : ""}
                        {" · "}
                        <Link href={`/lm/orders/${order.id}`} className="text-amber-400 underline">
                          Открыть заказ →
                        </Link>
                        {" · "}
                        <Link
                          href={`/lm/orders/${encodeURIComponent(order.id)}#payment-ledger`}
                          className="text-amber-400 underline"
                        >
                          Платежи и возвраты →
                        </Link>
                      </p>
                    </div>
                  )}

                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                    <span
                      className={`inline-flex items-center gap-1 text-[11.5px] font-medium ${
                        isPaid ? "text-muted-foreground" : "text-amber-400"
                      }`}
                    >
                      {isPaid ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
                      {needsPossiblePrepaymentReview(order)
                        ? "Отменён · Проверить предоплату и возврат"
                        : isPaid
                          ? needsRefundReview(order)
                            ? "Оплачено · Отменён · Проверить возврат"
                            : isNonPayableStatus(order.status)
                              ? `Оплачено · ${orderStatusLabel(order.status)}`
                              : "Оплачено"
                          : isNonPayableStatus(order.status)
                            ? "Отменён · Проверьте журнал"
                            : "Ожидает оплаты"}
                    </span>

                    <div className="flex items-center gap-2">
                      <Link
                        href={invoiceHref}
                        target={order.routeId ? "_blank" : undefined}
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-[11.5px] font-medium text-foreground"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Счёт
                      </Link>
                      {!isPaid && !isNonPayableStatus(order.status) && !order.ledger && (
                        <button
                          type="button"
                          disabled={busyId === order.id}
                          onClick={() => markPaid(order.id)}
                          className="rounded-lg bg-amber-500 px-3 py-1.5 text-[11.5px] font-semibold text-zinc-950 disabled:opacity-50"
                        >
                          {busyId === order.id ? "..." : "Оплачено"}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
