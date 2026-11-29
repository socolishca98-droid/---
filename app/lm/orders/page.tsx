// app/lm/orders/page.tsx — список заказов: этапы, фильтры, поиск.
//
// Экран отвечает на три вопроса логиста в дороге:
//   1. что горит (просрочено и срок сегодня) — быстрые представления со счётчиками;
//   2. где всё остальное (по этапам) — полоса этапов со счётчиками;
//   3. где конкретный заказ — поиск по номеру, клиенту, адресу и грузу.
//
// Фильтры и поиск считаются на клиенте по уже загруженному списку: логисту нужен
// мгновенный отклик на каждую букву, а не круг запросов. Заказов в организации
// сотни, а не сотни тысяч — этого достаточно, и поведение одинаково на любом
// телефоне. Если заказов больше лимита, список обрезается с честной подсказкой.

"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { Package, Plus, Search, SlidersHorizontal, X } from "lucide-react"

import { LogistHeader } from "@/components/logist-mobile/app-header"
import { OrderCard } from "@/components/logist-mobile/order-card"
import { PullToRefresh } from "@/components/logist-mobile/pull-to-refresh"
import { EmptyState, ErrorState, ListSkeleton } from "@/components/logist-mobile/ui"
import { useJsonApi } from "@/hooks/use-json-api"
import { useStaffSession } from "@/hooks/use-staff-session"
import type { MobileOrder } from "@/lib/logist-mobile/types"
import {
  ORDER_VIEWS,
  filterOrders,
  sortOrders,
  stageCounters,
  viewCounts,
  type OrderView,
} from "@/lib/logist-mobile/order-flow"
import type { OrderStage } from "@/lib/orders/stages"

const PAGE_LIMIT = 200

export default function LogistOrdersPage() {
  const { user } = useStaffSession()
  const { data, error, loading, reload } = useJsonApi<{ orders: MobileOrder[]; total: number }>(
    user ? `/api/orders?limit=${PAGE_LIMIT}` : null,
  )

  const [query, setQuery] = useState("")
  const [view, setView] = useState<OrderView>("active")
  const [stage, setStage] = useState<OrderStage | "all">("all")

  const orders = useMemo(() => data?.orders ?? [], [data])
  const total = data?.total ?? orders.length

  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [vehicles, setVehicles] = useState<{ id: string; plate: string; model?: string | null }[]>([])
  const [vehicleId, setVehicleId] = useState("")
  const [creatingRoute, setCreatingRoute] = useState(false)

  function toggleSelectMode() {
    const next = !selectMode
    setSelectMode(next)
    setSelectedIds([])
    if (next && vehicles.length === 0) {
      fetch("/api/vehicles")
        .then((r) => (r.ok ? r.json() : { vehicles: [] }))
        .then((d) => {
          const list = d?.vehicles ?? []
          setVehicles(list)
          if (list[0]?.id) setVehicleId(list[0].id)
        })
        .catch(() => {})
    }
  }

  async function createManualRoute() {
    if (!selectedIds.length || !vehicleId) return
    setCreatingRoute(true)
    try {
      const picked = orders.filter((o) => selectedIds.includes(o.id))
      const res = await fetch("/api/routes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin: picked[0]?.routeFrom || "База",
          destination: picked[picked.length - 1]?.routeTo || picked[0]?.routeFrom || "База",
          vehicleId,
          orderIds: selectedIds,
        }),
      })
      const d = await res.json().catch(() => ({}))
      const rid = d?.route?.id ?? d?.id
      window.location.assign(rid ? `/lm/routes/${rid}` : "/lm/routes")
    } finally {
      setCreatingRoute(false)
    }
  }

  // Счётчики этапов считаем по текущему представлению: цифра на чипе честно
  // показывает, сколько заказов откроется, если по нему нажать.
  const byView = useMemo(() => filterOrders(orders, { view }), [orders, view])
  const counters = useMemo(() => stageCounters(byView), [byView])
  const counts = useMemo(() => viewCounts(orders), [orders])

  const filtered = useMemo(
    () => sortOrders(filterOrders(orders, { view, stage, query })),
    [orders, view, stage, query],
  )

  const filtersActive = view !== "active" || stage !== "all" || query.trim().length > 0

  function resetFilters() {
    setView("active")
    setStage("all")
    setQuery("")
  }

  return (
    <>
      <LogistHeader
        title="Заказы"
        subtitle={
          counts.overdue > 0
            ? `${counts.active} в работе · ${counts.overdue} просрочено`
            : `${counts.active} в работе · ${counts.today} со сроком сегодня`
        }
        userName={user?.name}
      />

      <div className="sticky top-[calc(57px+env(safe-area-inset-top))] z-20 border-b border-border surface-glass px-4 pb-2.5 pt-3 backdrop-blur">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            inputMode="search"
            placeholder="Поиск по заказам"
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

        <div className="mt-2.5 grid grid-cols-4 gap-1.5">
          {ORDER_VIEWS.map((item) => {
            const active = view === item.id
            const count = counts[item.id]
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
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
      </div>

      <PullToRefresh onRefresh={reload} className="px-4 pt-3.5">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : loading ? (
          <ListSkeleton rows={5} />
        ) : orders.length === 0 ? (
          <EmptyState
            icon={<Package className="h-6 w-6" />}
            title="Заказов нет"
            description="Создайте первый — или загрузите заказы из ATI в разделе «Поиск грузов»"
            action={
              <Link
                href="/lm/orders/new"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 text-[14px] font-semibold text-zinc-950 active:opacity-70"
              >
                <Plus className="h-4 w-4" /> Новый заказ
              </Link>
            }
          />
        ) : (
          <>
            <StageStrip
              counters={counters}
              selected={stage}
              onSelect={(next) => setStage(next === stage ? "all" : next)}
            />

            {filtered.length === 0 ? (
              <EmptyState
                icon={<SlidersHorizontal className="h-6 w-6" />}
                title="Ничего не найдено"
                description={
                  query
                    ? `По запросу «${query.trim()}» заказов нет`
                    : "В этом фильтре пусто — попробуйте другое представление"
                }
                action={
                  filtersActive ? (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-secondary px-4 text-[14px] font-medium text-foreground active:opacity-70"
                    >
                      Сбросить фильтры
                    </button>
                  ) : null
                }
              />
            ) : (
              <div className="space-y-2.5">
                <p className="px-1 text-[12px] text-muted-foreground">
                  {filtered.length === 1 ? "1 заказ" : `${filtered.length} заказов`}
                  {stage !== "all" ? " в этом этапе" : ""}
                </p>
                <div className="mb-2 flex justify-end">
                  <button
                    type="button"
                    onClick={toggleSelectMode}
                    className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      selectMode
                        ? "border-amber-500 bg-amber-500 text-zinc-950"
                        : "border-border bg-card text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {selectMode ? "Отмена выбора" : "Выбрать для рейса"}
                  </button>
                </div>
                {filtered.map((order) => {
                  const picked = selectedIds.includes(order.id)
                  return selectMode ? (
                    <div
                      key={order.id}
                      onClick={() =>
                        setSelectedIds((prev) =>
                          prev.includes(order.id) ? prev.filter((x) => x !== order.id) : [...prev, order.id],
                        )
                      }
                      className={`cursor-pointer rounded-2xl border-2 transition-all ${
                        picked ? "border-amber-500" : "border-transparent opacity-80"
                      }`}
                    >
                      <OrderCard order={order} />
                    </div>
                  ) : (
                    <OrderCard key={order.id} order={order} />
                  )
                })}
                {selectMode && selectedIds.length > 0 && (
                  <div className="fixed inset-x-0 bottom-20 z-40 mx-auto max-w-md px-4">
                    <div className="rounded-2xl border border-amber-500/40 bg-card p-3 shadow-2xl">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-amber-400">Выбрано: {selectedIds.length}</span>
                        <select
                          value={vehicleId}
                          onChange={(e) => setVehicleId(e.target.value)}
                          className="max-w-[180px] rounded-lg border border-border bg-background px-2 py-1 text-xs text-foreground"
                        >
                          {vehicles.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.plate}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        disabled={creatingRoute}
                        onClick={createManualRoute}
                        className="mt-2 w-full rounded-xl bg-amber-500 py-2.5 text-xs font-semibold text-zinc-950 disabled:opacity-50"
                      >
                        {creatingRoute ? "Создаём рейс..." : "Создать рейс из выбранных"}
                      </button>
                    </div>
                  </div>
                )}
                {total > orders.length ? (
                  <p className="pt-1 text-center text-[12px] text-muted-foreground/80">
                    Показаны последние {orders.length} из {total} — остальные в полной версии
                  </p>
                ) : null}
              </div>
            )}
          </>
        )}
      </PullToRefresh>

      <Link
        href="/lm/orders/new"
        aria-label="Новый заказ"
        className="fixed bottom-[calc(84px+env(safe-area-inset-bottom))] right-[max(1rem,calc(50%-13rem))] z-30 flex h-14 w-14 items-center justify-center rounded-full bg-amber-500 text-zinc-950 shadow-lg shadow-orange-500/20 active:opacity-70"
      >
        <Plus className="h-6 w-6" />
      </Link>
    </>
  )
}

/**
 * Полоса этапов: сколько заказов на каждом шаге процесса. Она же фильтр —
 * нажал «Документы» и видишь только заказы, у которых горят документы.
 */
function StageStrip({
  counters,
  selected,
  onSelect,
}: {
  counters: { stage: OrderStage; title: string; count: number }[]
  selected: OrderStage | "all"
  onSelect: (stage: OrderStage) => void
}) {
  const visible = counters.filter((item) => item.count > 0 || item.stage === selected)
  if (visible.length === 0) return null

  return (
    <div className="mb-3 flex flex-wrap gap-1.5">
      {visible.map((item) => {
        const active = selected === item.stage
        return (
          <button
            key={item.stage}
            type="button"
            onClick={() => onSelect(item.stage)}
            aria-pressed={active}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md border px-3 text-[13px] font-medium transition-colors ${
              active
                ? "border-primary/40 bg-primary/15 text-primary"
                : "border-border bg-card shadow-sm text-muted-foreground"
            }`}
          >
            {item.title}
            <span className={active ? "text-primary/80" : "text-foreground0"}>{item.count}</span>
          </button>
        )
      })}
    </div>
  )
}
