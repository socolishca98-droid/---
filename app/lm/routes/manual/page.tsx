"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Check, Plus, Truck } from "lucide-react"
import { LogistHeader } from "@/components/logist-mobile/logist-header"

interface OrderItem {
  id: string
  orderNumber: string
  routeFrom: string
  routeTo: string
  cargoType: string | null
  weight: number | null
  price: number | null
  distance?: number | null
  status: string
}

interface VehicleItem {
  id: string
  plate: string
  model?: string | null
  status?: string | null
  capacityKg?: number | null
}

interface DriverItem {
  id: string
  fullName: string
}

export default function ManualRouteBuilderPage() {
  const router = useRouter()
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
  const [realKm, setRealKm] = useState<number | null>(null)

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
    setSelectedOrders((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const pickedOrders = useMemo(
    () => orders.filter((o) => selectedOrders.includes(o.id)),
    [orders, selectedOrders],
  )

  const selectedVehicle = vehicles.find((v) => v.id === vehicleId)
  const revenue = pickedOrders.reduce((s, o) => s + (o.price ?? 0), 0)
  const estKm = realKm ?? pickedOrders.reduce((s, o) => s + (o.distance ?? 500), 0)
  const fuelCost = Math.round(estKm * 30.4) // ~37л/100км * 81₽
  const truckCost = Math.round(estKm * 24) // 24 ₽/км: водитель, износ, ТО
  const profit = revenue - fuelCost - truckCost

  useEffect(() => {
    if (!pickedOrders.length) {
      setRealKm(null)
      return
    }
    let cancelled = false
    async function calcKm() {
      let sum = 0
      for (const o of pickedOrders) {
        if (o.distance && o.distance > 0) {
          sum += o.distance
          continue
        }
        try {
          const [g1, g2] = await Promise.all([
            fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(o.routeFrom)}`).then((r) => r.json()),
            fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(o.routeTo)}`).then((r) => r.json()),
          ])
          if (g1?.[0] && g2?.[0]) {
            const osrm = await fetch(
              `https://router.project-osrm.org/route/v1/driving/${g1[0].lon},${g1[0].lat};${g2[0].lon},${g2[0].lat}?overview=false`,
            ).then((r) => r.json())
            const meters = osrm?.routes?.[0]?.distance
            if (meters) {
              sum += Math.round(meters / 1000)
              continue
            }
          }
        } catch {
          // fallback
        }
        sum += 500
      }
      if (!cancelled) setRealKm(sum)
    }
    calcKm()
    return () => {
      cancelled = true
    }
  }, [pickedOrders])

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

  return (
    <div className="min-h-screen bg-background pb-28 text-foreground">
      <LogistHeader
        title="Сборка маршрута"
        subtitle="Ручной режим · экономика рейса"
        backHref="/lm/routes"
      />

      <div className="mx-auto max-w-xl space-y-3 px-4 pt-3">
        {/* Карточка экономики в точном стиле /lm/routes/assistant */}
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">
            {pickedOrders.length > 0
              ? `${pickedOrders[0].routeFrom} → ${pickedOrders[pickedOrders.length - 1].routeTo} · ${selectedVehicle?.plate ?? "Машина не выбрана"}`
              : "Выберите заказы ниже, чтобы увидеть экономику рейса"}
          </p>
          <p className="mt-1.5 text-3xl font-bold tracking-tight text-foreground">
            {pickedOrders.length > 0 ? `${profit >= 0 ? "+" : ""}${profit.toLocaleString("ru-RU")} ₽` : "0 ₽"}
          </p>
          <p className="mt-1 text-[11.5px] text-muted-foreground">
            после топлива и работы машины (24 ₽/км: водитель, износ, ТО)
          </p>

          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border/70 pt-3">
            <div>
              <p className="text-[11.5px] text-muted-foreground">Выручка</p>
              <p className="mt-0.5 text-sm font-semibold text-foreground">{revenue.toLocaleString("ru-RU")} ₽</p>
            </div>
            <div>
              <p className="text-[11.5px] text-muted-foreground">Топливо</p>
              <p className="mt-0.5 text-sm font-semibold text-foreground">≈ {fuelCost.toLocaleString("ru-RU")} ₽</p>
            </div>
            <div>
              <p className="text-[11.5px] text-muted-foreground">Работа машины</p>
              <p className="mt-0.5 text-sm font-semibold text-foreground">≈ {truckCost.toLocaleString("ru-RU")} ₽</p>
            </div>
            <div>
              <p className="text-[11.5px] text-muted-foreground">Расстояние</p>
              <p className="mt-0.5 text-sm font-semibold text-foreground">≈ {estKm.toLocaleString("ru-RU")} км</p>
            </div>
            <div>
              <p className="text-[11.5px] text-muted-foreground">Плеч (заказов)</p>
              <p className="mt-0.5 text-sm font-semibold text-foreground">{pickedOrders.length}</p>
            </div>
          </div>
        </div>

        {/* Машина и водитель */}
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Truck className="h-3.5 w-3.5 text-amber-400" />
            Машина и водитель
          </p>
          <div className="mt-2.5 space-y-2">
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

        {/* Список заказов */}
        <div className="rounded-2xl border border-border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Заказы ({orders.length})
            </p>
            <Link
              href="/lm/orders/new"
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11.5px] font-semibold text-amber-300"
            >
              <Plus className="h-3 w-3" />
              Новый заказ
            </Link>
          </div>

          <input
            value={orderQuery}
            onChange={(e) => setOrderQuery(e.target.value)}
            placeholder="Поиск по городу или грузу..."
            className="mt-2.5 min-h-[40px] w-full rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none focus:border-amber-400"
          />

          {loading ? (
            <p className="mt-3 text-xs text-muted-foreground">Загружаем заказы...</p>
          ) : (
            <div className="mt-2.5 space-y-2">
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
                          : "border-border bg-background/60"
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

        {error && (
          <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </p>
        )}

        <button
          type="button"
          disabled={saving}
          onClick={createRoute}
          className="flex min-h-[48px] w-full items-center justify-center rounded-xl bg-amber-500 text-sm font-semibold text-zinc-950 transition-transform active:scale-[0.98] disabled:opacity-50"
        >
          {saving ? "Создаём рейс..." : "Создать рейс"}
        </button>
      </div>
    </div>
  )
}
