"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Check, Plus, Sparkles, Truck, Wand2, Wrench } from "lucide-react"
import { LogistHeader } from "@/components/logist-mobile/logist-header"

interface OrderItem {
  id: string
  orderNumber: string
  routeFrom: string
  routeTo: string
  cargoType: string | null
  weight: number | null
  price: number | null
  status: string
}

interface VehicleItem {
  id: string
  plate: string
  model?: string | null
  status?: string | null
  capacityKg?: number | null
  volumeM3?: number | null
}

interface DriverItem {
  id: string
  fullName: string
}

export default function ManualRouteBuilderPage() {
  const router = useRouter()
  const [mode, setMode] = useState<"manual" | "semi">("manual")
  const [orders, setOrders] = useState<OrderItem[]>([])
  const [vehicles, setVehicles] = useState<VehicleItem[]>([])
  const [drivers, setDrivers] = useState<DriverItem[]>([])
  const [selectedOrders, setSelectedOrders] = useState<string[]>([])
  const [orderQuery, setOrderQuery] = useState("")
  const [vehicleId, setVehicleId] = useState("")
  const [driverId, setDriverId] = useState("")
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    Promise.all([
      fetch("/api/orders").then((r) => (r.ok ? r.json() : { orders: [] })),
      fetch("/api/vehicles").then((r) => (r.ok ? r.json() : { vehicles: [] })),
      fetch("/api/drivers").then((r) => (r.ok ? r.json() : { drivers: [] })),
    ])
      .then(([oData, vData, dData]) => {
        const list: OrderItem[] = (oData?.orders ?? []).filter(
          (o: OrderItem) => o.status !== "COMPLETED" && o.status !== "CANCELLED",
        )
        setOrders(list)
        const vList: VehicleItem[] = vData?.vehicles ?? []
        const dList: DriverItem[] = dData?.drivers ?? []
        setVehicles(vList)
        setDrivers(dList)
        if (vList[0]?.id) setVehicleId(vList[0].id)
        if (dList[0]?.id) setDriverId(dList[0].id)

        const preOrder = new URLSearchParams(window.location.search).get("orderId")
        if (preOrder && list.some((o) => o.id === preOrder)) {
          setSelectedOrders([preOrder])
        }
      })
      .finally(() => setLoading(false))
  }, [])

  function toggleOrder(id: string) {
    setSelectedOrders((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      if (mode === "semi" && next.length > 0) {
        const free = vehicles.find((v) => v.status !== "IN_ROUTE" && v.status !== "BUSY")
        if (free) setVehicleId(free.id)
      }
      return next
    })
  }

  const pickedOrders = useMemo(
    () => orders.filter((o) => selectedOrders.includes(o.id)),
    [orders, selectedOrders],
  )

  const smartSuggestions = useMemo(() => {
    if (!pickedOrders.length) return []
    const lastDest = pickedOrders[pickedOrders.length - 1].routeTo.toLowerCase()
    const firstOrig = pickedOrders[0].routeFrom.toLowerCase()
    return orders
      .filter((o) => !selectedOrders.includes(o.id))
      .map((o) => {
        const from = o.routeFrom.toLowerCase()
        const to = o.routeTo.toLowerCase()
        const isReturn = from.includes(lastDest.slice(0, 4)) || to.includes(firstOrig.slice(0, 4))
        const score = (isReturn ? 100 : 0) + (o.price ?? 0) / 1000
        return { order: o, isReturn, score }
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 2)
  }, [orders, pickedOrders, selectedOrders])

  async function createRoute() {
    if (!selectedOrders.length) {
      setError("Выберите хотя бы один заказ")
      return
    }
    if (!vehicleId) {
      setError("Выберите машину")
      return
    }
    setSaving(true)
    setError("")
    try {
      const origin = pickedOrders[0]?.routeFrom || "База"
      const destination = pickedOrders[pickedOrders.length - 1]?.routeTo || origin
      const res = await fetch("/api/routes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin,
          destination,
          vehicleId,
          driverId: driverId || undefined,
          orderIds: selectedOrders,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data?.error || "Не удалось создать рейс")
        setSaving(false)
        return
      }
      const routeId = data?.route?.id ?? data?.id
      router.push(routeId ? `/lm/routes/${routeId}` : "/lm/routes")
    } catch {
      setError("Ошибка сети при создании рейса")
      setSaving(false)
    }
  }

  const totalSum = pickedOrders.reduce((s, o) => s + (o.price ?? 0), 0)

  return (
    <div className="min-h-screen bg-background pb-28 text-foreground">
      <LogistHeader
        title="Сборка маршрута"
        subtitle="Ручной, полуавто и авто-режим"
        backHref="/lm/routes"
      />
      <div className="mx-auto max-w-xl px-4 pt-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">Выберите режим работы</p>
          <Link
            href="/lm/orders/new"
            className="inline-flex items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-300 transition-transform active:scale-[0.98]"
          >
            <Plus className="h-3.5 w-3.5" />
            Новый заказ
          </Link>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-1.5 rounded-xl border border-border bg-card p-1">
          <button
            type="button"
            onClick={() => setMode("manual")}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
              mode === "manual" ? "bg-amber-500 text-zinc-950" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Wrench className="h-3.5 w-3.5" />
            Ручной
          </button>
          <button
            type="button"
            onClick={() => setMode("semi")}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
              mode === "semi" ? "bg-amber-500 text-zinc-950" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Wand2 className="h-3.5 w-3.5" />
            Полуавто
          </button>
          <Link
            href="/lm/routes/assistant"
            className="flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Авто
          </Link>
        </div>

        <div className="mt-4 rounded-2xl border border-border bg-card p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {mode === "semi" ? "1. Опорный заказ" : `1. Заказы компании (${orders.length})`}
            </span>
            {selectedOrders.length > 0 && (
              <span className="text-xs font-semibold text-amber-400">
                Выбрано: {selectedOrders.length}
              </span>
            )}
          </div>

          {loading ? (
            <p className="mt-3 text-xs text-muted-foreground">Загружаем заказы...</p>
          ) : orders.length === 0 ? (
            <p className="mt-3 text-xs text-muted-foreground">Активных заказов пока нет.</p>
          ) : (
            <div className="mt-3 space-y-2">
              <input
                value={orderQuery}
                onChange={(e) => setOrderQuery(e.target.value)}
                placeholder="Поиск по городу или грузу..."
                className="min-h-[38px] w-full rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none focus:border-amber-400"
              />
              {orders
                .filter((o) => {
                  const q = orderQuery.trim().toLowerCase()
                  if (!q) return true
                  return `${o.routeFrom} ${o.routeTo} ${o.cargoType ?? ""}`.toLowerCase().includes(q)
                })
                .map((order) => {
                const active = selectedOrders.includes(order.id)
                return (
                  <button
                    key={order.id}
                    type="button"
                    onClick={() => toggleOrder(order.id)}
                    className={`flex w-full items-start justify-between gap-3 rounded-xl border p-3 text-left transition-all active:scale-[0.99] ${
                      active
                        ? "border-amber-500/60 bg-amber-500/10"
                        : "border-border bg-background/60 hover:border-border/80"
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {order.routeFrom} → {order.routeTo}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {order.cargoType || "Груз"}
                        {order.weight ? ` · ${order.weight} кг` : ""}
                        {order.price ? ` · ${order.price.toLocaleString("ru-RU")} ₽` : ""}
                      </p>
                    </div>
                    <div
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                        active ? "border-amber-500 bg-amber-500 text-zinc-950" : "border-border"
                      }`}
                    >
                      {active && <Check className="h-3.5 w-3.5" />}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {smartSuggestions.length > 0 && (
          <div className="mt-3 rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-400">
              Помощник · Выгодный догруз / обратка
            </p>
            <div className="mt-2.5 space-y-2">
              {smartSuggestions.map(({ order, isReturn }) => (
                <div
                  key={order.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-foreground">
                      {order.routeFrom} → {order.routeTo}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {isReturn ? "Обратка / по пути" : "Догруз"}
                      {order.price ? ` · +${order.price.toLocaleString("ru-RU")} ₽` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleOrder(order.id)}
                    className="shrink-0 rounded-lg bg-amber-500 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-950"
                  >
                    + Добавить
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="mt-3 rounded-2xl border border-border bg-card p-4">
          <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Truck className="h-3.5 w-3.5 text-amber-400" />
            2. Машина и водитель
          </span>
          <div className="mt-3 space-y-2.5">
            <select
              value={vehicleId}
              onChange={(e) => setVehicleId(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-amber-400"
            >
              <option value="">Выберите машину</option>
              {vehicles.map((v) => {
                const busy = v.status === "IN_ROUTE" || v.status === "BUSY"
                const cap = v.capacityKg ? ` · ${Math.round(v.capacityKg / 1000)} т` : ""
                return (
                  <option key={v.id} value={v.id}>
                    {v.plate}{v.model ? ` · ${v.model}` : ""}{cap} — {busy ? "В рейсе" : "Свободна"}
                  </option>
                )
              })}
            </select>
            <select
              value={driverId}
              onChange={(e) => setDriverId(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-amber-400"
            >
              <option value="">Водитель (по желанию)</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.fullName}
                </option>
              ))}
            </select>
          </div>
        </div>

        {error && (
          <p className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </p>
        )}

        <button
          type="button"
          disabled={saving}
          onClick={createRoute}
          className="mt-4 flex min-h-[48px] w-full items-center justify-center rounded-xl bg-amber-500 text-sm font-semibold text-zinc-950 transition-transform active:scale-[0.98] disabled:opacity-50"
        >
          {saving
            ? "Создаём рейс..."
            : `Создать рейс${totalSum > 0 ? ` · ${totalSum.toLocaleString("ru-RU")} ₽` : ""}`}
        </button>
      </div>
    </div>
  )
}
