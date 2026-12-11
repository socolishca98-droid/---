// app/lm/clients/page.tsx — клиенты.
//
// Логисту клиенты нужны ради двух вещей: позвонить и понять, кто должен денег.
// Экран оформлен в том же языке, что «Отчёты» и «Оплаты»: тёмные карточки
// на белой подложке, янтарный акцент, табличные цифры.

"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { AlertTriangle, CheckCircle2, ChevronRight, Phone, Search, Users, X } from "lucide-react"

import { LogistHeader } from "@/components/logist-mobile/app-header"
import { EmptyState, ErrorState, ListSkeleton } from "@/components/logist-mobile/ui"
import { PullToRefresh } from "@/components/logist-mobile/pull-to-refresh"
import { useJsonApi } from "@/hooks/use-json-api"
import { useStaffSession } from "@/hooks/use-staff-session"
import type { MobileClient } from "@/lib/logist-mobile/types"
import { formatCount, formatMoney, formatRelative, shortCity, telHref } from "@/lib/logist-mobile/format"

function orderForms(count: number): [string, string, string] {
  return ["заказ", "заказа", "заказов"]
}

export default function LogistClientsPage() {
  const { user } = useStaffSession()
  const { data, error, loading, reload } = useJsonApi<{ clients: MobileClient[]; total: number }>(
    user ? "/api/clients" : null
  )
  const [query, setQuery] = useState("")

  const clients = useMemo(() => {
    const list = data?.clients ?? []
    const needle = query.trim().toLowerCase()
    const filtered = needle
      ? list.filter((client) =>
          [client.name, client.inn, client.contactName, client.phone, ...(client.phones ?? []), client.address]
            .filter(Boolean)
            .join(" ")
            .toLowerCase()
            .includes(needle)
        )
      : list

    // Сначала те, кому должны, — за ними и звонят
    return [...filtered].sort((a, b) => (b.stats?.unpaidRub ?? 0) - (a.stats?.unpaidRub ?? 0))
  }, [data, query])

  return (
    <>
      <LogistHeader
        title="Клиенты"
        subtitle={data?.total != null ? formatCount(data.total, ["клиент", "клиента", "клиентов"]) : undefined}
        userName={user?.name}
      />

      <main className="mx-auto max-w-md space-y-3 px-4 pb-28 pt-3">
        {/* Поиск — тот же стиль, что поля в «Отчётах» */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            inputMode="search"
            placeholder="Поиск: название, ИНН, телефон, контакт"
            aria-label="Поиск клиентов"
            className="lm-search-field h-12 w-full rounded-2xl pl-10 pr-10 text-[14px] text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Очистить"
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground active:opacity-70"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        <PullToRefresh onRefresh={reload} className="space-y-2.5">
          {error ? (
            <ErrorState message={error} onRetry={reload} />
          ) : loading ? (
            <ListSkeleton rows={4} />
          ) : clients.length === 0 ? (
            <EmptyState
              icon={<Users className="h-6 w-6" />}
              title={query.trim() ? "Никого не нашли" : "Клиентов не найдено"}
              description={query.trim() ? `По запросу «${query.trim()}» пусто — проверьте ИНН или телефон` : undefined}
            />
          ) : (
            clients.map((client) => {
              const phones =
                Array.isArray(client.phones) && client.phones.length > 0
                  ? client.phones
                  : client.phone
                    ? [client.phone]
                    : []
              const tel = telHref(phones[0] ?? null)
              const unpaid = client.stats?.unpaidRub ?? 0
              const overdue = client.stats?.overdueRub ?? 0

              return (
                <div
                  key={client.id}
                  className="lm-person-card overflow-hidden rounded-2xl border border-border bg-card"
                >
                  {/* Кто и сколько везёт — как строка вывода в «Отчётах» */}
                  <Link href={`/lm/clients/${client.id}`} className="block p-4 pb-3 active:opacity-80">
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 flex-1 text-[13.5px] font-semibold leading-snug text-foreground">
                        {client.name}
                      </p>
                      <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                    </div>
                    <p className="mt-1 truncate text-[12.5px] text-muted-foreground">
                      {client.contactName || "контакт не указан"}
                      {client.address ? ` · ${shortCity(client.address)}` : ""}
                    </p>
                    {client.stats ? (
                      <p className="mt-1 text-[11.5px] tabular-nums text-muted-foreground/90">
                        {formatCount(client.stats.total, orderForms(client.stats.total))}
                        {client.stats.active > 0 ? ` · ${client.stats.active} в работе` : ""}
                        {client.stats.lastOrderAt ? ` · последний ${formatRelative(client.stats.lastOrderAt)}` : ""}
                      </p>
                    ) : null}
                  </Link>

                  {/* Статус долга + звонок в один ряд, как цифры в «Отчётах» */}
                  <div className="flex items-center justify-between gap-3 border-t border-white/5 px-4 py-2.5">
                    {unpaid > 0 ? (
                      <p
                        className={`flex min-w-0 items-center gap-1.5 text-[12px] font-semibold tabular-nums ${
                          overdue > 0 ? "text-rose-400" : "text-amber-300"
                        }`}
                      >
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          {overdue > 0 ? `Просрочено ${formatMoney(overdue)}` : `Не оплачено ${formatMoney(unpaid)}`}
                        </span>
                      </p>
                    ) : client.stats?.reviewCount ? (
                      <p className="text-[12px] font-semibold text-amber-400">
                        Проверить оплаты: {client.stats.reviewCount}
                      </p>
                    ) : (
                      <p className="flex items-center gap-1.5 text-[12px] font-semibold text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        По известным срокам долгов нет
                      </p>
                    )}
                    {tel ? (
                      <a
                        href={tel}
                        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 text-[12px] font-semibold tabular-nums text-amber-300 active:opacity-75"
                      >
                        <Phone className="h-3.5 w-3.5" />
                        {phones[0]}
                      </a>
                    ) : (
                      <span className="shrink-0 text-[11.5px] text-muted-foreground">Телефона нет</span>
                    )}
                  </div>

                  {phones.length > 1 ? (
                    <div className="flex flex-wrap gap-1.5 border-t border-white/5 px-4 py-2.5">
                      {phones.slice(1, 4).map((phone) => (
                        <a
                          key={phone}
                          href={telHref(phone) ?? undefined}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11.5px] tabular-nums text-foreground/90 active:opacity-75"
                        >
                          <Phone className="h-3.5 w-3.5 text-amber-400" />
                          {phone}
                        </a>
                      ))}
                      {phones.length > 4 ? (
                        <span className="inline-flex items-center rounded-lg border border-white/10 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
                          +{phones.length - 4} ещё
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            })
          )}
        </PullToRefresh>
      </main>
    </>
  )
}
