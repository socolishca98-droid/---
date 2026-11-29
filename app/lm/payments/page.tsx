"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { CheckCircle2, Clock, FileText } from "lucide-react"
import { LogistHeader } from "@/components/logist-mobile/app-header"
import { useJsonApi } from "@/hooks/use-json-api"
import { useAuth } from "@/lib/auth-context"

interface PaymentOrder {
  id: string
  orderNumber: string
  routeFrom: string
  routeTo: string
  cargoType?: string | null
  weight?: number | null
  clientName: string | null
  price: number | null
  paymentStatus?: string | null
  status: string
  createdAt: string
}

export default function PaymentsPage() {
  const { user } = useAuth()
  const { data, loading, reload } = useJsonApi<{ orders: PaymentOrder[] }>("/api/orders")
  const [tab, setTab] = useState<"all" | "pending" | "paid">("pending")
  const [period, setPeriod] = useState<"7d" | "30d" | "90d" | "all">("all")
  const [query, setQuery] = useState("")
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const orders = useMemo(() => {
    const base = (data?.orders ?? []).filter((o) => (o.price ?? 0) > 0)
    if (period === "all") return base
    const days = period === "7d" ? 7 : period === "30d" ? 30 : 90
    const cutoff = Date.now() - days * 86400000
    return base.filter((o) => new Date(o.createdAt).getTime() >= cutoff)
  }, [data, period])

  const stats = useMemo(() => {
    let paid = 0
    let pending = 0
    for (const o of orders) {
      const sum = o.price ?? 0
      if (o.paymentStatus === "PAID") paid += sum
      else pending += sum
    }
    return { paid, pending, total: paid + pending }
  }, [orders])

  const filtered = useMemo(() => {
    const base =
      tab === "paid"
        ? orders.filter((o) => o.paymentStatus === "PAID")
        : tab === "pending"
          ? orders.filter((o) => o.paymentStatus !== "PAID")
          : orders
    const q = query.trim().toLowerCase()
    if (!q) return base
    return base.filter((o) =>
      `${o.clientName ?? ""} ${o.routeFrom} ${o.routeTo} ${o.cargoType ?? ""} ${o.orderNumber}`.toLowerCase().includes(q),
    )
  }, [orders, tab, query])

  async function markPaid(id: string) {
    setBusyId(id)
    try {
      await fetch(`/api/orders/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentStatus: "PAID" }),
      })
      await reload()
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="min-h-screen bg-background pb-28 text-foreground">
      <LogistHeader title="Оплаты" subtitle="Контроль расчётов с клиентами" userName={user?.name} back />

      <div className="mx-auto max-w-xl space-y-3 px-4 pt-3">
        {/* Период как в Отчётах */}
        <div className="grid grid-cols-4 gap-1.5 rounded-xl border border-border bg-card p-1">
          {(
            [
              ["7d", "7 дн"],
              ["30d", "Месяц"],
              ["90d", "90 дн"],
              ["all", "Всё"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setPeriod(key)}
              className={`rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                period === key ? "bg-amber-500 text-zinc-950" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Главная карточка как в Отчётах */}
        <div className="rounded-2xl border border-border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">Ожидает оплаты от клиентов</p>
            <span className="text-xs font-semibold text-amber-400">
              {stats.total > 0 ? `${Math.round((stats.paid / stats.total) * 100)}% собрано` : "0%"}
            </span>
          </div>
          <p className="mt-1 text-3xl font-bold tracking-tight text-amber-400">
            {stats.pending.toLocaleString("ru-RU")} ₽
          </p>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-background">
            <div
              className="h-full rounded-full bg-amber-500 transition-all duration-500"
              style={{ width: `${stats.total > 0 ? Math.round((stats.paid / stats.total) * 100) : 0}%` }}
            />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border/70 pt-3">
            <div>
              <p className="text-[11.5px] text-muted-foreground">Уже оплачено</p>
              <p className="mt-0.5 text-sm font-semibold text-foreground">
                {stats.paid.toLocaleString("ru-RU")} ₽
              </p>
            </div>
            <div>
              <p className="text-[11.5px] text-muted-foreground">Всего по заказам</p>
              <p className="mt-0.5 text-sm font-semibold text-foreground">
                {stats.total.toLocaleString("ru-RU")} ₽
              </p>
            </div>
          </div>
        </div>

        {/* 3 строгие вкладки */}
        <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-border bg-card p-1">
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
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Поиск по клиенту, городу, грузу или № заказа..."
          className="min-h-[40px] w-full rounded-xl border border-border bg-card px-3 text-xs text-foreground outline-none focus:border-amber-400"
        />

        {/* Список */}
        {loading ? (
          <div className="rounded-2xl border border-border bg-card p-6 text-center text-xs text-muted-foreground">
            Загружаем оплаты...
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-6 text-center text-xs text-muted-foreground">
            В этом разделе пока пусто
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((o) => {
              const isPaid = o.paymentStatus === "PAID"
              return (
                <div key={o.id} className="rounded-2xl border border-border bg-card p-3.5">
                  <button
                    type="button"
                    onClick={() => setExpandedId(expandedId === o.id ? null : o.id)}
                    className="flex w-full items-start justify-between gap-2 text-left"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {o.routeFrom} → {o.routeTo}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {o.clientName || "Клиент не указан"}
                        {o.orderNumber ? ` · №${o.orderNumber}` : ` · ${new Date(o.createdAt).toLocaleDateString("ru-RU")}`}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-bold text-foreground">
                      {(o.price ?? 0).toLocaleString("ru-RU")} ₽
                    </span>
                  </button>

                  {expandedId === o.id && (
                    <div className="mt-2.5 rounded-xl border border-border/60 bg-background/70 px-3 py-2 text-xs text-muted-foreground">
                      <p>
                        <span className="text-foreground/80">Груз:</span> {o.cargoType || "Не указан"}
                        {o.weight ? ` · ${o.weight} кг` : ""}
                      </p>
                      <p className="mt-0.5">
                        <span className="text-foreground/80">Дата:</span>{" "}
                        {new Date(o.createdAt).toLocaleDateString("ru-RU")} ·{" "}
                        <Link href={`/lm/orders/${o.id}`} className="text-amber-400 underline">
                          Открыть заказ →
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
                      {isPaid ? "Оплачено" : "Ожидает оплаты"}
                    </span>

                    <div className="flex items-center gap-2">
                      <Link
                        href={`/lm/orders/${o.id}/doc?type=invoice`}
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-[11.5px] font-medium text-foreground"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Счёт
                      </Link>
                      {!isPaid && (
                        <button
                          type="button"
                          disabled={busyId === o.id}
                          onClick={() => markPaid(o.id)}
                          className="rounded-lg bg-amber-500 px-3 py-1.5 text-[11.5px] font-semibold text-zinc-950 disabled:opacity-50"
                        >
                          {busyId === o.id ? "..." : "Оплачено"}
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
