// app/lm/clients/page.tsx — клиенты.
//
// Логисту клиенты нужны ради двух вещей: позвонить и понять, кто должен денег.
// Набор функций — как в базовой версии (поиск, список, звонок, долг);
// здесь доработан только внешний вид: иерархия, карточка, акценты.

"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { AlertCircle, CheckCircle2, ChevronRight, Phone, Search, Users, X } from "lucide-react"

import { LogistHeader } from "@/components/logist-mobile/app-header"
import { EmptyState, ErrorState, ListSkeleton } from "@/components/logist-mobile/ui"
import { PullToRefresh } from "@/components/logist-mobile/pull-to-refresh"
import { useJsonApi } from "@/hooks/use-json-api"
import { useStaffSession } from "@/hooks/use-staff-session"
import type { MobileClient } from "@/lib/logist-mobile/types"
import { formatCount, formatMoney, formatRelative, shortCity, telHref } from "@/lib/logist-mobile/format"

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean).slice(0, 2)
  const letters = parts.map((part) => part.replace(/^[^\p{L}\p{N}]+/u, "").charAt(0))
  return letters.filter(Boolean).join("").toUpperCase() || "?"
}

/** Тёплый оттенок аватара из имени: «ООО Ромашка» и «Иван Петрович» всегда разного цвета */
function avatarHue(seed: string): number {
  let hash = 0
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0
  }
  return hash % 360
}

function orderForms(count: number): [string, string, string] {
  return ["заказ", "заказа", "заказов"]
}

export default function LogistClientsPage() {
  const { user } = useStaffSession()
  const { data, error, loading, reload } = useJsonApi<{ clients: MobileClient[]; total: number }>(
    user ? "/api/clients" : null,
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
            .includes(needle),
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

      <div className="sticky top-[calc(57px+env(safe-area-inset-top))] z-20 border-b border-border surface-glass px-4 py-3 backdrop-blur">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            inputMode="search"
            placeholder="Поиск по клиентам"
            aria-label="Поиск клиентов"
            className="h-11 w-full rounded-2xl border border-border bg-secondary pl-10 pr-10 text-[15px] text-foreground placeholder:text-muted-foreground transition-shadow focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/20"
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
      </div>

      <PullToRefresh onRefresh={reload} className="space-y-3 px-4 pb-24 pt-4">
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
          clients.map((client, index) => {
            const phones =
              Array.isArray(client.phones) && client.phones.length > 0
                ? client.phones
                : client.phone
                  ? [client.phone]
                  : []
            const tel = telHref(phones[0] ?? null)
            const unpaid = client.stats?.unpaidRub ?? 0
            const overdue = client.stats?.overdueRub ?? 0
            const hue = avatarHue(client.id || client.name)

            // Акцент карточки одним взглядом: красный — просрочка, жёлтый — долг, зелёный — чисто
            const accent = overdue > 0 ? "bg-destructive" : unpaid > 0 ? "bg-warning" : "bg-success/70"
            const accentLabel =
              overdue > 0 ? "Просроченный долг" : unpaid > 0 ? "Есть неоплаченные заказы" : "Долгов нет"

            return (
              <div
                key={client.id}
                className="panel-rise relative overflow-hidden rounded-2xl border border-border bg-card shadow-sm transition-transform duration-150 active:scale-[0.99]"
                style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}
                aria-label={`${client.name}. ${accentLabel}`}
              >
                {/* Цветная кромка слева — состояние долга без слов */}
                <span aria-hidden className={`absolute inset-y-0 left-0 w-[3px] ${accent}`} />

                <Link href={`/lm/clients/${client.id}`} className="flex items-start gap-3 p-4 pb-3 pl-5">
                  {/* Аватар с инициалами: список легче сканировать глазами */}
                  <span
                    aria-hidden
                    className="mt-0.5 flex h-11 w-11 shrink-0 select-none items-center justify-center rounded-2xl text-[15px] font-bold text-white/95 shadow-inner"
                    style={{
                      background: `linear-gradient(145deg, hsl(${hue} 62% 46%), hsl(${(hue + 28) % 360} 58% 32%))`,
                    }}
                  >
                    {initials(client.name)}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 flex-1 text-[15px] font-semibold leading-snug text-foreground">
                        {client.name}
                      </p>
                      <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground/70" />
                    </div>
                    <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
                      {client.contactName || "контакт не указан"}
                      {client.address ? ` · ${shortCity(client.address)}` : ""}
                    </p>
                    {client.stats ? (
                      <p className="mt-1.5 text-[12px] tabular-nums text-muted-foreground/90">
                        {formatCount(client.stats.total, orderForms(client.stats.total))}
                        {client.stats.lastOrderAt ? ` · последний ${formatRelative(client.stats.lastOrderAt)}` : ""}
                      </p>
                    ) : null}
                  </div>
                </Link>

                <div className="px-4 pb-4 pl-5">
                  {unpaid > 0 ? (
                    <p
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-semibold tabular-nums ${
                        overdue > 0
                          ? "border-destructive/40 bg-destructive/10 text-destructive"
                          : "border-warning/40 bg-warning/10 text-warning"
                      }`}
                    >
                      <AlertCircle className="h-3.5 w-3.5" />
                      {overdue > 0 ? `Просрочено ${formatMoney(overdue)}` : `Не оплачено ${formatMoney(unpaid)}`}
                    </p>
                  ) : (
                    <p className="inline-flex items-center gap-1.5 rounded-full border border-success/30 bg-success/5 px-2.5 py-1 text-[12px] font-semibold text-success">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Долгов нет
                    </p>
                  )}

                  {tel ? (
                    <a
                      href={tel}
                      className="mt-2.5 flex min-h-[48px] items-center justify-center gap-2.5 rounded-2xl border border-success/25 bg-success/15 text-[14px] font-semibold tabular-nums text-success shadow-sm transition-transform duration-150 active:scale-[0.98] active:opacity-80"
                    >
                      <Phone className="h-[18px] w-[18px]" />
                      {phones[0]}
                    </a>
                  ) : (
                    <div className="mt-2.5 flex min-h-[48px] items-center justify-center rounded-2xl border border-border bg-secondary text-[13px] text-muted-foreground">
                      Телефон не указан
                    </div>
                  )}

                  {phones.length > 1 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {phones.slice(1, 4).map((phone) => (
                        <a
                          key={phone}
                          href={telHref(phone) ?? undefined}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-secondary px-2.5 py-1.5 text-[12px] font-medium tabular-nums text-foreground/90 active:opacity-70"
                        >
                          <Phone className="h-3.5 w-3.5 text-success" />
                          {phone}
                        </a>
                      ))}
                      {phones.length > 4 ? (
                        <span className="inline-flex items-center rounded-lg border border-border px-2 py-1.5 text-[11.5px] text-muted-foreground">
                          +{phones.length - 4} ещё
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            )
          })
        )}
      </PullToRefresh>
    </>
  )
}
