"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Plus, Sparkles, Truck, Wrench, X } from "lucide-react"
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
  clientName?: string | null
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
  const [sheetOpen, setSheetOpen] = useState(false)
  const [orderQuery, setOrderQuery] = useState("")
  const [vehicleId, setVehicleId] = useState("")
  const [driverId, setDriverId] = useState("")
  const [realKm, setRealKm] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    Promise.all([
      fetch("/api/orders").then((r) => (r.ok ? r.json() : { orders: [] })),
      fetch("/api/vehicles").then((r) => (r.ok ? r.json() : { vehicles: [] })),
      fetch("/api/drivers").then((r) => (r.ok ? r.json() : { drivers: [] })),
    ]).then(([oData, vData, dData]) => {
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
      } else if (list[0]?.id) {
        setSelectedOrders([list[0].id])
      }
    })
  }, [])

  const pickedOrders = useMemo(
    () => selectedOrders.map((id) => orders.find((o) => o.id === id)).filter(Boolean) as OrderItem[],
    [orders, selectedOrders],
  )

  const selectedVehicle = vehicles.find((v) => v.id === vehicleId)
  const revenue = pickedOrders.reduce((s, o) => s + (o.price ?? 0), 0)
  const estKm = realKm ?? pickedOrders.reduce((s, o) => s + (o.distance ?? 500), 0)
  const fuelCost = Math.round(estKm * 30.4)
  const truckCost = Math.round(estKm * 24)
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
    if (!selectedOrders.length || !vehicleId) {
      setError("Выберите заказ и машину")
      return
    }
    setSaving(true)
    setError("")
    try {
      const res = await fetch("/api/routes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin: pickedOrders[0]?.routeFrom || "База",
          destination: pickedOrders[pickedOrders.length - 1]?.routeTo || "База",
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
      <LogistHeader title="Сборка маршрута" subtitle="Ручной режим" backHref="/lm/routes" />

      <div className="mx-auto max-w-xl space-y-3 px-4 pt-3">
        <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-card p-1">
          <div className="flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 py-2 text-xs font-semibold text-zinc-950">
            <Wrench className="h-3.5 w-3.5" />
            Ручной
          </div>
          <Link
            href="/lm/routes/assistant"
            className="flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Авто
          </Link>
        </div>

        {/* Карточка экономики как в ассистенте */}
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">
            {pickedOrders.length > 0
              ? `${pickedOrders[0].routeFrom} → ${pickedOrders[pickedOrders.length - 1].routeTo} · ${selectedVehicle?.plate ?? "Машина"}`
              : "Добавьте заказ, чтобы рассчитать маршрут"}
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
              <p className="mt-0.5 text-sm font-semibold">{revenue.toLocaleString("ru-RU")} ₽</p>
            </div>
            <div>
              <p className="text-[11.5px] text-muted-foreground">Топливо</p>
              <p className="mt-0.5 text-sm font-semibold">≈ {fuelCost.toLocaleString("ru-RU")} ₽</p>
            </div>
            <div>
              <p className="text-[11.5px] text-muted-foreground">Работа машины</p>
              <p className="mt-0.5 text-sm font-semibold">≈ {truckCost.toLocaleString("ru-RU")} ₽</p>
            </div>
            <div>
              <p className="text-[11.5px] text-muted-foreground">Расстояние</p>
              <p className="mt-0.5 text-sm font-semibold">≈ {estKm.toLocaleString("ru-RU")} км</p>
            </div>
          </div>

          {/* Плечи маршрута */}
          <div className="mt-4 space-y-2 border-t border-border/70 pt-3">
            {pickedOrders.map((o, idx) => (
              <div
                key={o.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background/60 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold">
                    {idx + 1}. {o.routeFrom} → {o.routeTo}
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {o.cargoType || "Груз"}{o.price ? ` · ${o.price.toLocaleString("ru-RU")} ₽` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOrders((prev) => prev.filter((x) => x !== o.id))}
                  className="rounded-lg p-1 text-muted-foreground hover:text-red-400"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}

            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 py-2.5 text-xs font-semibold text-amber-300"
            >
              <Plus className="h-3.5 w-3.5" />
              Добавить заказ в маршрут
            </button>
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

      {/* Шторка выбора заказа */}
      {sheetOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/70 backdrop-blur-sm">
          <div className="max-h-[80vh] w-full overflow-y-auto rounded-t-3xl border-t border-border bg-card p-4 pb-8">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">Добавить заказ в маршрут</p>
              <button type="button" onClick={() => setSheetOpen(false)} className="rounded-lg p-1 text-muted-foreground">
                <X className="h-5 w-5" />
              </button>
            </div>
            <input
              value={orderQuery}
              onChange={(e) => setOrderQuery(e.target.value)}
              placeholder="Поиск по городу или грузу..."
              className="mt-3 min-h-[40px] w-full rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none focus:border-amber-400"
            />
            <div className="mt-3 space-y-2">
              {orders
                .filter((o) => !selectedOrders.includes(o.id))
                .filter((o) => {
                  const q = orderQuery.trim().toLowerCase()
                  if (!q) return true
                  return `${o.routeFrom} ${o.routeTo} ${o.cargoType ?? ""}`.toLowerCase().includes(q)
                })
                .map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => {
                      setSelectedOrders((prev) => [...prev, o.id])
                      setSheetOpen(false)
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-border bg-background/60 p-3 text-left active:scale-[0.99]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{o.routeFrom} → {o.routeTo}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {o.cargoType || "Груз"}{o.weight ? ` · ${o.weight} кг` : ""}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs font-semibold text-amber-400">
                      {o.price ? `${o.price.toLocaleString("ru-RU")} ₽` : "+"}
                    </span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
