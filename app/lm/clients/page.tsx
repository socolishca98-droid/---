// app/lm/clients/page.tsx — клиенты (мобильная версия).
//
// Рабочее место логиста: кого отозвать, кому выставить счёт, кому просто
// позвонить. Поэтому здесь не просто список, а сводка по базе (долг,
// просрочка, должники), быстрые фильтры и сортировки, и действия в один тап:
// позвонить, WhatsApp, открыть адрес на карте, добавить клиента.

"use client"

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import {
  Building2,
  CheckCircle2,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Loader2,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Upload,
  Users,
  X,
} from "lucide-react"

import { LogistHeader } from "@/components/logist-mobile/app-header"
import { PullToRefresh } from "@/components/logist-mobile/pull-to-refresh"
import { Sheet } from "@/components/logist-mobile/sheet"
import { EmptyState, ErrorState, ListSkeleton } from "@/components/logist-mobile/ui"
import { useJsonApi } from "@/hooks/use-json-api"
import { useStaffSession } from "@/hooks/use-staff-session"
import { ClientImportDialog } from "@/components/clients/client-import-dialog"
import type { MobileClient } from "@/lib/logist-mobile/types"
import {
  formatCount,
  formatMoney,
  formatRelative,
  mapsHref,
  shortCity,
  telHref,
  whatsappHref,
} from "@/lib/logist-mobile/format"

type ClientFilter = "all" | "debt" | "overdue" | "risk"
type SortKey = "debt" | "overdue" | "revenue" | "reliability" | "lastOrder" | "name"

const FILTERS: Array<{ id: ClientFilter; label: string }> = [
  { id: "all", label: "Все" },
  { id: "debt", label: "Должники" },
  { id: "overdue", label: "Просрочка" },
  { id: "risk", label: "Риск" },
]

const SORTS: Array<{ id: SortKey; label: string }> = [
  { id: "debt", label: "По долгу" },
  { id: "overdue", label: "По просрочке" },
  { id: "revenue", label: "По выручке" },
  { id: "reliability", label: "По надёжности" },
  { id: "lastOrder", label: "По свежести" },
  { id: "name", label: "По алфавиту" },
]

const EMPTY_FORM = { name: "", inn: "", phone: "", contactName: "", address: "" }

function reliabilityChip(percent: number): string {
  if (percent >= 90) return "border-success/40 bg-success/10 text-success"
  if (percent >= 70) return "border-warning/40 bg-warning/10 text-warning"
  return "border-destructive/40 bg-destructive/10 text-destructive"
}

function orderForms(count: number): [string, string, string] {
  return ["заказ", "заказа", "заказов"]
}

/** Компактная сумма для узкой плитки: «1,98 млн ₽» вместо переноса строки */
function compactMoney(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toLocaleString("ru-RU", { maximumFractionDigits: 2 })} млн ₽`
  }
  if (value >= 100_000) {
    return `${Math.round(value / 1000).toLocaleString("ru-RU")} тыс. ₽`
  }
  return formatMoney(value)
}

export default function LogistClientsPage() {
  const { user } = useStaffSession()
  const { data, error, loading, reload } = useJsonApi<{ clients: MobileClient[]; total: number }>(
    user ? "/api/clients?limit=500" : null,
  )
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<ClientFilter>("all")
  const [sort, setSort] = useState<SortKey>("debt")
  const [flash, setFlash] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)

  // Шторка «Добавить клиента»
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [formBusy, setFormBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (!flash) return
    const timer = setTimeout(() => setFlash(null), 4500)
    return () => clearTimeout(timer)
  }, [flash])

  const clients = useMemo(() => data?.clients ?? [], [data])

  /** Сводка по всей базе (не по фильтру): плитки и счётчики фильтров считаем из неё */
  const summary = useMemo(() => {
    let debt = 0
    let overdue = 0
    let debtors = 0
    let overdueCount = 0
    let risky = 0
    for (const client of clients) {
      const unpaid = client.stats?.unpaidRub ?? 0
      const overdueRub = client.stats?.overdueRub ?? 0
      const reliability = client.stats?.reliabilityPercent
      debt += unpaid
      overdue += overdueRub
      if (unpaid > 0) debtors += 1
      if (overdueRub > 0) overdueCount += 1
      if (reliability != null && reliability < 70) risky += 1
    }
    return { debt, overdue, debtors, overdueCount, risky }
  }, [clients])

  const counts: Record<ClientFilter, number> = useMemo(
    () => ({ all: clients.length, debt: summary.debtors, overdue: summary.overdueCount, risk: summary.risky }),
    [clients.length, summary],
  )

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const filtered = clients.filter((client) => {
      const unpaid = client.stats?.unpaidRub ?? 0
      const overdueRub = client.stats?.overdueRub ?? 0
      const reliability = client.stats?.reliabilityPercent
      switch (filter) {
        case "debt":
          if (unpaid <= 0) return false
          break
        case "overdue":
          if (overdueRub <= 0) return false
          break
        case "risk":
          if (reliability == null || reliability >= 70) return false
          break
      }
      if (!needle) return true
      return [client.name, client.inn, client.contactName, client.phone, ...(client.phones ?? []), client.address, client.email]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(needle)
    })

    const byStats = (a: MobileClient, b: MobileClient) => {
      switch (sort) {
        case "overdue":
          return (b.stats?.overdueRub ?? 0) - (a.stats?.overdueRub ?? 0)
        case "revenue":
          return (b.stats?.revenueRub ?? 0) - (a.stats?.revenueRub ?? 0)
        case "reliability":
          // «худшие вперёд»: неизвестную надёжность считаем самой плохой — их звонок важнее
          return (a.stats?.reliabilityPercent ?? -1) - (b.stats?.reliabilityPercent ?? -1)
        case "lastOrder":
          return (b.stats?.lastOrderAt ? new Date(b.stats.lastOrderAt).getTime() : 0) -
            (a.stats?.lastOrderAt ? new Date(a.stats.lastOrderAt).getTime() : 0)
        case "name":
          return a.name.localeCompare(b.name, "ru")
        default:
          return (b.stats?.unpaidRub ?? 0) - (a.stats?.unpaidRub ?? 0)
      }
    }
    return [...filtered].sort(byStats)
  }, [clients, query, filter, sort])

  const filtersActive = filter !== "all" || sort !== "debt" || query.trim().length > 0

  function resetView() {
    setFilter("all")
    setSort("debt")
    setQuery("")
  }

  async function submitClient(event: React.FormEvent) {
    event.preventDefault()
    const name = form.name.trim()
    if (!name || formBusy) return
    setFormBusy(true)
    setFormError(null)
    try {
      const body: Record<string, string> = { name }
      for (const key of ["inn", "phone", "contactName", "address"] as const) {
        const value = form[key].trim()
        if (value) body[key] = value
      }
      const response = await fetch("/api/clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const payload = (await response.json().catch(() => null)) as { error?: string } | null
      if (!response.ok) {
        setFormError(payload?.error ?? "Не удалось добавить клиента")
        return
      }
      setFormOpen(false)
      setForm(EMPTY_FORM)
      setFlash(`Клиент «${name}» добавлен в базу`)
      reload()
    } catch {
      setFormError("Сеть недоступна — попробуйте ещё раз")
    } finally {
      setFormBusy(false)
    }
  }

  const headerActions = (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => setImportOpen(true)}
        aria-label="Импорт базы из Excel или CSV"
        title="Импорт базы из Excel или CSV"
        className="flex h-10 w-10 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-primary active:opacity-70"
      >
        <Upload className="h-5 w-5" />
      </button>
      <button
        type="button"
        onClick={() => {
          setFormError(null)
          setFormOpen(true)
        }}
        aria-label="Добавить клиента"
        title="Добавить клиента"
        className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-500 text-zinc-950 active:opacity-70"
      >
        <Plus className="h-5 w-5" strokeWidth={2.5} />
      </button>
    </div>
  )

  return (
    <>
      <LogistHeader
        title="Клиенты"
        subtitle={
          data?.total != null
            ? `${formatCount(data.total, ["клиент", "клиента", "клиентов"])}${
                summary.debt > 0 ? ` · ждут оплаты ${formatMoney(summary.debt)}` : ""
              }`
            : undefined
        }
        userName={user?.name}
        action={headerActions}
      />

      <div className="sticky top-[calc(57px+env(safe-area-inset-top))] z-20 border-b border-border surface-glass px-4 pb-2.5 pt-3 backdrop-blur">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            inputMode="search"
            placeholder="Название, ИНН, телефон, контакт…"
            aria-label="Поиск клиентов"
            className="h-11 w-full rounded-xl border border-border bg-secondary pl-9 pr-9 text-[15px] text-foreground placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Очистить поиск"
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground active:opacity-70"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        <div className="mt-2.5 grid grid-cols-4 gap-1.5" role="group" aria-label="Фильтр клиентов">
          {FILTERS.map((item) => {
            const active = filter === item.id
            const count = counts[item.id]
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                aria-pressed={active}
                className={`flex min-h-[46px] flex-col items-center justify-center rounded-xl border px-1 py-1.5 text-[12.5px] font-medium transition-colors ${
                  active
                    ? "border-primary/40 bg-primary/15 text-primary"
                    : "border-border bg-card shadow-sm text-muted-foreground"
                }`}
              >
                <span className="text-[15px] font-semibold leading-none">{count}</span>
                <span className="mt-1 leading-none">{item.label}</span>
              </button>
            )
          })}
        </div>

        <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <SlidersHorizontal className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          {SORTS.map((item) => {
            const active = sort === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSort(item.id)}
                aria-pressed={active}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                  active
                    ? "border-primary/50 bg-primary/15 text-primary"
                    : "border-border bg-secondary text-muted-foreground active:opacity-70"
                }`}
              >
                {item.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* Сводка по базе: долги и просрочка — видно без открытия карточек */}
      {!loading && clients.length > 0 ? (
        <div className="grid grid-cols-3 gap-2 px-4 pt-3">
          <div className="rounded-xl border border-border bg-card p-3 shadow-sm" title={formatMoney(summary.debt)}>
            <p className="whitespace-nowrap text-[15px] font-semibold leading-tight text-warning">{compactMoney(summary.debt)}</p>
            <p className="mt-1 text-[11.5px] leading-snug text-muted-foreground">ждут оплаты · {summary.debtors} должников</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-3 shadow-sm" title={formatMoney(summary.overdue)}>
            <p className="whitespace-nowrap text-[15px] font-semibold leading-tight text-destructive">{compactMoney(summary.overdue)}</p>
            <p className="mt-1 text-[11.5px] leading-snug text-muted-foreground">просрочено · {summary.overdueCount} клиентов</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
            <p className="text-[16px] font-semibold leading-tight text-foreground">{clients.length}</p>
            <p className="mt-1 text-[11.5px] leading-snug text-muted-foreground">клиентов в базе</p>
          </div>
        </div>
      ) : null}

      {/* Инструменты базы: импорт, шаблон, выгрузка — главное действие экрана */}
      {!loading ? (
        <div className="grid grid-cols-3 gap-2 px-4 pt-2.5">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-primary/40 bg-primary/10 px-2 text-[13px] font-semibold text-primary active:opacity-70"
          >
            <Upload className="h-4 w-4 shrink-0" />
            Импорт базы
          </button>
          <a
            href="/api/clients/import/template"
            download
            className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-border bg-secondary px-2 text-[13px] font-medium text-foreground active:opacity-70"
          >
            <FileSpreadsheet className="h-4 w-4 shrink-0" />
            Шаблон
          </a>
          <a
            href="/api/clients/export"
            download
            className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-border bg-secondary px-2 text-[13px] font-medium text-foreground active:opacity-70"
          >
            <Download className="h-4 w-4 shrink-0" />
            Выгрузить
          </a>
        </div>
      ) : null}

      {flash ? (
        <div className="mx-4 mt-3 flex items-center gap-2 rounded-xl border border-success/40 bg-success/10 px-3 py-2.5 text-[13px] font-medium text-success">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {flash}
        </div>
      ) : null}

      <PullToRefresh onRefresh={reload} className="px-4 pb-24 pt-3.5">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : loading ? (
          <ListSkeleton rows={4} />
        ) : clients.length === 0 ? (
          <EmptyState
            icon={<Users className="h-6 w-6" />}
            title="Клиентов пока нет"
            description="Добавьте первого вручную — или импортируйте базу из Excel прямо здесь, кнопкой «Импорт базы»"
            action={
              <button
                type="button"
                onClick={() => setFormOpen(true)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 text-[14px] font-semibold text-zinc-950 active:opacity-70"
              >
                <Plus className="h-4 w-4" /> Добавить клиента
              </button>
            }
          />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<ShieldAlert className="h-6 w-6" />}
            title="Ничего не найдено"
            description={query.trim() ? `По запросу «${query.trim()}» клиентов нет` : "В этом фильтре пусто"}
            action={
              filtersActive ? (
                <button
                  type="button"
                  onClick={resetView}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-secondary px-4 text-[14px] font-medium text-foreground active:opacity-70"
                >
                  Сбросить фильтры
                </button>
              ) : null
            }
          />
        ) : (
          <div className="space-y-2.5">
            {filtersActive ? (
              <div className="flex items-center justify-between gap-2 px-1">
                <p className="text-[12px] text-muted-foreground">
                  Показано {visible.length} из {clients.length}
                </p>
                <button
                  type="button"
                  onClick={resetView}
                  className="text-[12px] font-medium text-primary active:opacity-70"
                >
                  Сбросить
                </button>
              </div>
            ) : null}

            {visible.map((client) => {
              const phones =
                Array.isArray(client.phones) && client.phones.length > 0
                  ? client.phones
                  : client.phone
                    ? [client.phone]
                    : []
              const tel = telHref(phones[0] ?? null)
              const wa = whatsappHref(phones[0] ?? null)
              const map = client.address ? mapsHref(client.address) : null
              const stats = client.stats
              const unpaid = stats?.unpaidRub ?? 0
              const overdue = stats?.overdueRub ?? 0
              const reliability = stats?.reliabilityPercent

              return (
                <div key={client.id} className="rounded-xl border border-border bg-card p-4 shadow-sm">
                  <Link href={`/lm/clients/${client.id}`} className="flex items-start gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="min-w-0 flex-1 truncate text-[15px] font-semibold text-foreground">
                          {client.name}
                        </p>
                        {reliability != null ? (
                          <span
                            className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${reliabilityChip(reliability)}`}
                            title="Надёжность оплаты"
                          >
                            {reliability}%
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
                        {client.contactName || "контакт не указан"}
                        {client.address ? ` · ${shortCity(client.address)}` : ""}
                      </p>
                      {stats ? (
                        <p className="mt-1.5 text-[12.5px] text-muted-foreground">
                          {formatCount(stats.total, orderForms(stats.total))}
                          {stats.active > 0 ? ` · ${stats.active} в работе` : ""}
                          {stats.lastOrderAt ? ` · последний ${formatRelative(stats.lastOrderAt)}` : ""}
                        </p>
                      ) : null}
                      {stats && stats.revenueRub > 0 ? (
                        <p className="mt-1 text-[12px] text-muted-foreground/90">
                          Выручка {formatMoney(stats.revenueRub)} · получено {formatMoney(stats.paidRub)}
                        </p>
                      ) : null}
                    </div>
                    <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground/80" />
                  </Link>

                  <div className="mt-2.5">
                    {overdue > 0 ? (
                      <p className="inline-flex rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1 text-[12.5px] font-medium text-destructive">
                        Просрочено {formatMoney(overdue)}
                        {stats?.overdueCount ? ` · ${formatCount(stats.overdueCount, orderForms(stats.overdueCount))}` : ""}
                      </p>
                    ) : unpaid > 0 ? (
                      <p className="inline-flex rounded-md border border-warning/40 bg-warning/10 px-2.5 py-1 text-[12.5px] font-medium text-warning">
                        Не оплачено {formatMoney(unpaid)}
                      </p>
                    ) : (
                      <p className="text-[12.5px] font-medium text-success/90">Долгов нет</p>
                    )}
                  </div>

                  <div className="mt-3 flex items-stretch gap-2">
                    {tel ? (
                      <a
                        href={tel}
                        className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-success/15 text-[13.5px] font-medium text-success active:opacity-70"
                      >
                        <Phone className="h-4 w-4" />
                        {phones[0]}
                      </a>
                    ) : (
                      <div className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl bg-secondary text-[13px] text-muted-foreground">
                        Телефон не указан
                      </div>
                    )}
                    {wa ? (
                      <a
                        href={wa}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Написать в WhatsApp"
                        title="WhatsApp"
                        className="flex w-12 shrink-0 items-center justify-center rounded-xl border border-success/30 bg-success/5 text-success active:opacity-70"
                      >
                        <MessageCircle className="h-5 w-5" />
                      </a>
                    ) : null}
                    {map ? (
                      <a
                        href={map}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Открыть адрес на карте"
                        title="Адрес на карте"
                        className="flex w-12 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary text-muted-foreground active:opacity-70"
                      >
                        <MapPin className="h-5 w-5" />
                      </a>
                    ) : null}
                  </div>

                  {phones.length > 1 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {phones.slice(1, 4).map((phone) => (
                        <a
                          key={phone}
                          href={telHref(phone) ?? undefined}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-success/30 bg-success/5 px-2.5 py-1.5 text-[12px] font-medium text-success active:opacity-70"
                        >
                          <Phone className="h-3.5 w-3.5" />
                          {phone}
                        </a>
                      ))}
                      {phones.length > 4 ? (
                        <span className="inline-flex items-center rounded-lg border border-border px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
                          +{phones.length - 4} ещё
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        )}
      </PullToRefresh>

      {/* Быстрое добавление: минимальный набор, остальное дополнят в карточке */}
      <Sheet
        open={formOpen}
        title="Новый клиент"
        description="Название обязательно. Детали (НДС, отсрочка, заметки) — в карточке после создания."
        onClose={() => setFormOpen(false)}
      >
        <form onSubmit={submitClient} className="space-y-3 px-4 pb-2 pt-1">
          <Field label="Название *">
            <input
              autoFocus
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder='ООО «Ромашка»'
              className="h-11 w-full rounded-xl border border-border bg-secondary px-3 text-[15px] text-foreground placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none"
              required
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Телефон">
              <input
                value={form.phone}
                onChange={(event) => setForm({ ...form, phone: event.target.value })}
                inputMode="tel"
                placeholder="+7 912 345-67-89"
                className="h-11 w-full rounded-xl border border-border bg-secondary px-3 text-[15px] text-foreground placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none"
              />
            </Field>
            <Field label="ИНН">
              <input
                value={form.inn}
                onChange={(event) => setForm({ ...form, inn: event.target.value })}
                inputMode="numeric"
                placeholder="7712345678"
                className="h-11 w-full rounded-xl border border-border bg-secondary px-3 text-[15px] text-foreground placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none"
              />
            </Field>
          </div>
          <Field label="Контактное лицо">
            <input
              value={form.contactName}
              onChange={(event) => setForm({ ...form, contactName: event.target.value })}
              placeholder="Иван Сергеевич"
              className="h-11 w-full rounded-xl border border-border bg-secondary px-3 text-[15px] text-foreground placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none"
            />
          </Field>
          <Field label="Адрес">
            <input
              value={form.address}
              onChange={(event) => setForm({ ...form, address: event.target.value })}
              placeholder="Москва, ул. Примерная, 1"
              className="h-11 w-full rounded-xl border border-border bg-secondary px-3 text-[15px] text-foreground placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none"
            />
          </Field>

          {formError ? <p className="text-[13px] font-medium text-destructive">{formError}</p> : null}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="min-h-[48px] flex-1 rounded-xl border border-border bg-secondary text-[14px] font-medium text-foreground active:opacity-70"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={formBusy || !form.name.trim()}
              className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 text-[14px] font-semibold text-zinc-950 disabled:opacity-50 active:opacity-70"
            >
              {formBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Building2 className="h-4 w-4" />}
              Добавить
            </button>
          </div>
        </form>
      </Sheet>

      <ClientImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={() => {
          reload()
          setFlash("База импортирована — проверьте долги в списке")
        }}
      />
    </>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[12px] font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  )
}
