"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AlertTriangle, Loader2, Plus, Sparkles, Truck, Wrench, X } from "lucide-react"
import { LogistHeader } from "@/components/logist-mobile/app-header"
import { normalizeOrderStatus } from "@/lib/orders/stages"

interface OrderItem {
  id: string
  routeFrom: string
  routeTo: string
  cargoType: string | null
  weight: number | null
  price: number | null
  agreedPrice?: number | null
  distance?: number | null
  clientName?: string | null
  status: string
  routeId?: string | null
}

interface VehicleItem {
  id: string
  plate: string
  brand?: string | null
  model?: string | null
  status?: string | null
  capacity?: number | null
  volume?: number | null
  fuelConsumptionPer100?: number | null
  operatingCostPerKm?: number | null
}

interface DriverItem {
  id: string
  name: string
  phone?: string | null
  vehicleId?: string | null
  status?: string | null
}

type EstimateEconomics = {
  revenue: number
  fuelRub: number
  driverRub: number
  maintenanceRub: number
  tiresRub: number
  otherRub: number
  knownCostRub: number
  netCommittedRub: number
  netRub: number
  totalKm: number
  loadedKm: number
  status: "complete" | "preliminary" | "insufficient"
}

type EstimateSuccess = {
  success: true
  plan: {
    schedule: {
      startAt: string
      endAt: string
      drivingHours: number
      restHours: number
      waitingHours: number
      handlingHours: number
      shifts: number
    }
    economics: EstimateEconomics
    confidence: "measured" | "estimated" | "assumed"
    warnings: string[]
    assumptions: string[]
  }
  baseIncluded: boolean
  returnIncluded: boolean
  vehicle: {
    consumptionEstimated: boolean
    consumptionLPer100: number | null
    fuelPricePerL: number
    fuelPriceNote: string
  }
  warnings: string[]
  unpriced: Array<{ id: string; reason: string }>
  router: null | {
    measuredSegments: number
    estimatedSegments: number
  }
}

type EstimateFailure = {
  success: false
  code?: string
  error?: string
  blockers?: string[]
  notReady?: Array<{ id: string; problem: string }>
  unresolved?: Array<{ raw: string; status: string; note: string | null }>
}

type EstimateResponse = EstimateSuccess | EstimateFailure

const STATUS_LABEL: Record<EstimateEconomics["status"], string> = {
  complete: "полный расчёт",
  preliminary: "предварительный расчёт",
  insufficient: "посчитано не полностью",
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
  const [estimate, setEstimate] = useState<EstimateSuccess | null>(null)
  const [estimateError, setEstimateError] = useState<string | null>(null)
  const [estimating, setEstimating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    Promise.all([
      // На холст попадают только согласованные заказы, ещё не включённые в рейс.
      // legacy «confirmed» в базе — тот же «согласован» (нормализуется в agreed)
      fetch("/api/orders?status=agreed,confirmed&limit=200").then((r) => (r.ok ? r.json() : { orders: [] })),
      fetch("/api/vehicles").then((r) => (r.ok ? r.json() : { vehicles: [] })),
      fetch("/api/drivers?status=all&limit=200").then((r) => (r.ok ? r.json() : { drivers: [] })),
    ]).then(([oData, vData, dData]) => {
      const list: OrderItem[] = (oData?.orders ?? []).filter((order: OrderItem) => {
        if (order.routeId) return false
        return normalizeOrderStatus(order.status) === "agreed"
      })
      setOrders(list)
      const vList: VehicleItem[] = vData?.vehicles ?? []
      const dList: DriverItem[] = dData?.drivers ?? []
      setVehicles(vList)
      setDrivers(dList)
      if (vList[0]?.id) {
        setVehicleId(vList[0].id)
        const linked = dList.find((driver) => driver.vehicleId === vList[0].id)
        if (linked?.id) setDriverId(linked.id)
      }

      const preOrder = new URLSearchParams(window.location.search).get("orderId")
      if (preOrder && list.some((order) => order.id === preOrder)) {
        setSelectedOrders([preOrder])
      } else if (list[0]?.id) {
        setSelectedOrders([list[0].id])
      }
    })
  }, [])

  const pickedOrders = useMemo(
    () => selectedOrders.map((id) => orders.find((order) => order.id === id)).filter(Boolean) as OrderItem[],
    [orders, selectedOrders]
  )

  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === vehicleId)
  const localRevenue = pickedOrders.reduce((sum, order) => sum + (order.agreedPrice ?? order.price ?? 0), 0)
  const netRub = estimate?.plan.economics.netCommittedRub ?? null
  const knownCostRub = estimate?.plan.economics.knownCostRub ?? null
  const machineCostRub = estimate
    ? estimate.plan.economics.maintenanceRub + estimate.plan.economics.tiresRub + estimate.plan.economics.otherRub
    : null
  const totalKm = estimate?.plan.economics.totalKm ?? null
  const estimateNote = estimate
    ? `серверный расчёт · ${estimate.returnIncluded ? "с возвратом на базу" : estimate.baseIncluded ? "без возврата по настройкам" : "база не задана — только цепь"}`
    : null
  const estimateStatus = estimate ? STATUS_LABEL[estimate.plan.economics.status] : null

  useEffect(() => {
    if (!pickedOrders.length || !vehicleId) {
      setEstimate(null)
      setEstimateError(vehicleId ? null : "Выберите машину для расчёта")
      setEstimating(false)
      return
    }
    let cancelled = false
    setEstimating(true)
    setEstimateError(null)
    const timer = window.setTimeout(() => {
      fetch("/api/routes/estimate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderIds: pickedOrders.map((order) => order.id), vehicleId }),
      })
        .then(async (res) => {
          const data = (await res.json().catch(() => null)) as EstimateResponse | null
          if (cancelled) return
          if (!data) {
            setEstimate(null)
            setEstimateError("Сервер не ответил на расчёт")
            return
          }
          if (res.ok && data.success) {
            setEstimate(data)
            setEstimateError(null)
            return
          }
          const failure = data as EstimateFailure
          setEstimate(null)
          setEstimateError(
            failure.error ??
              failure.notReady?.[0]?.problem ??
              failure.blockers?.[0] ??
              failure.unresolved?.[0]?.raw ??
              "Не удалось рассчитать маршрут"
          )
        })
        .catch(() => {
          if (!cancelled) {
            setEstimate(null)
            setEstimateError("Нет связи с сервером — расчёт не выполнен")
          }
        })
        .finally(() => {
          if (!cancelled) setEstimating(false)
        })
    }, 400)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [pickedOrders, vehicleId])

  async function createRoute() {
    if (!selectedOrders.length) {
      setError("Выберите хотя бы один заказ")
      return
    }
    setSaving(true)
    setError("")
    try {
      const first = pickedOrders[0]
      const last = pickedOrders[pickedOrders.length - 1]
      const res = await fetch("/api/routes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderIds: selectedOrders,
          vehicleId: vehicleId || null,
          driverId: driverId || null,
          name: first && last ? `Маршрут: ${first.routeFrom} → ${last.routeTo}` : "Маршрут",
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
      <LogistHeader title="Сборка маршрута" subtitle="Ручной режим" back />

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

        {/* Карточка экономики: те же правила расчёта, что и в автоматическом режиме */}
        <div className="rounded-2xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">
            {pickedOrders.length > 0
              ? `${pickedOrders[0].routeFrom} → ${pickedOrders[pickedOrders.length - 1].routeTo}${selectedVehicle ? ` · ${selectedVehicle.plate}` : ""}`
              : "Добавьте заказ, чтобы рассчитать маршрут"}
          </p>
          <div className="mt-1.5 flex items-end justify-between gap-3">
            <p className="text-3xl font-bold tracking-tight text-foreground">
              {estimating && !estimate
                ? "…"
                : netRub !== null
                  ? `${netRub >= 0 ? "+" : ""}${netRub.toLocaleString("ru-RU")} ₽`
                  : "—"}
            </p>
            {estimateStatus && (
              <span
                className={`pb-1 text-[11px] font-semibold ${estimate?.plan.economics.status === "complete" ? "text-emerald-500" : "text-amber-400"}`}
              >
                {estimateStatus}
              </span>
            )}
          </div>
          <p className="mt-1 text-[11.5px] text-muted-foreground">
            {estimateNote ?? "остаток после всех известных расходов"}
          </p>

          {estimating && (
            <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
              Считаем километры и расходы по правилам организации…
            </div>
          )}
          {estimateError && !estimating && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{estimateError}</span>
            </div>
          )}
          {estimate && estimate.warnings.length > 0 && (
            <div className="mt-3 space-y-1 border-t border-border/70 pt-3">
              {estimate.warnings.slice(0, 3).map((warning) => (
                <p key={warning} className="flex items-start gap-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>{warning}</span>
                </p>
              ))}
              {estimate.warnings.length > 3 && (
                <p className="text-[10.5px] text-muted-foreground">и ещё {estimate.warnings.length - 3} замеч.</p>
              )}
            </div>
          )}

          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border/70 pt-3">
            <div>
              <p className="text-[11.5px] text-muted-foreground">Выручка</p>
              <p className="mt-0.5 text-sm font-semibold">
                {(estimate?.plan.economics.revenue ?? localRevenue).toLocaleString("ru-RU")} ₽
              </p>
            </div>
            <div>
              <p className="text-[11.5px] text-muted-foreground">Известные расходы</p>
              <p className="mt-0.5 text-sm font-semibold">
                {knownCostRub !== null ? `≈ ${knownCostRub.toLocaleString("ru-RU")} ₽` : "—"}
              </p>
            </div>
            <div>
              <p className="text-[11.5px] text-muted-foreground">Топливо</p>
              <p className="mt-0.5 text-sm font-semibold">
                {estimate ? `≈ ${estimate.plan.economics.fuelRub.toLocaleString("ru-RU")} ₽` : "—"}
              </p>
              {estimate && <p className="text-[9.5px] text-muted-foreground">{estimate.vehicle.fuelPriceNote}</p>}
            </div>
            <div>
              <p className="text-[11.5px] text-muted-foreground">Машина (₽/км)</p>
              <p className="mt-0.5 text-sm font-semibold">
                {machineCostRub !== null ? `≈ ${machineCostRub.toLocaleString("ru-RU")} ₽` : "—"}
              </p>
            </div>
            <div>
              <p className="text-[11.5px] text-muted-foreground">Водитель</p>
              <p className="mt-0.5 text-sm font-semibold">
                {estimate ? `≈ ${estimate.plan.economics.driverRub.toLocaleString("ru-RU")} ₽` : "—"}
              </p>
            </div>
            <div>
              <p className="text-[11.5px] text-muted-foreground">Пробег</p>
              <p className="mt-0.5 text-sm font-semibold">
                {totalKm !== null ? `${Math.round(totalKm).toLocaleString("ru-RU")} км` : "—"}
              </p>
              {estimate?.router && (
                <p className="text-[9.5px] text-muted-foreground">
                  измерено: {estimate.router.measuredSegments}, оценка: {estimate.router.estimatedSegments}
                </p>
              )}
            </div>
          </div>

          {/* Плечи маршрута */}
          <div className="mt-4 space-y-2 border-t border-border/70 pt-3">
            {pickedOrders.map((order, index) => (
              <div
                key={order.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background/60 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold">
                    {index + 1}. {order.routeFrom} → {order.routeTo}
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {order.cargoType || "Груз"}
                    {(order.agreedPrice ?? order.price)
                      ? ` · ${(order.agreedPrice ?? order.price ?? 0).toLocaleString("ru-RU")} ₽`
                      : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOrders((prev) => prev.filter((item) => item !== order.id))}
                  className="rounded-lg p-1 text-muted-foreground hover:text-red-400"
                  aria-label="Убрать из маршрута"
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
              onChange={(event) => {
                const next = event.target.value
                setVehicleId(next)
                const linked = drivers.find((driver) => driver.vehicleId === next)
                setDriverId(linked?.id ?? "")
              }}
              className="min-h-[44px] w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-amber-400"
            >
              <option value="">Машина (назначу позже)</option>
              {vehicles.map((vehicle) => {
                const busy = vehicle.status === "in_use" || vehicle.status === "in_route"
                const cap = vehicle.capacity ? ` · ${Math.round(vehicle.capacity / 1000)} т` : ""
                const label = [vehicle.brand, vehicle.model].filter(Boolean).join(" ")
                return (
                  <option key={vehicle.id} value={vehicle.id}>
                    {vehicle.plate}
                    {label ? ` · ${label}` : ""}
                    {cap} — {busy ? "В рейсе" : "Свободна"}
                  </option>
                )
              })}
            </select>
            <select
              value={driverId}
              onChange={(event) => setDriverId(event.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-amber-400"
            >
              <option value="">Водитель (назначу позже)</option>
              {drivers.map((driver) => {
                const linked = driver.vehicleId && driver.vehicleId === vehicleId
                const status =
                  driver.status === "available" ? "свободен" : driver.status === "busy" ? "занят" : driver.status
                return (
                  <option key={driver.id} value={driver.id}>
                    {driver.name}
                    {linked ? " · закреплён" : ""}
                    {status ? ` · ${status}` : ""}
                  </option>
                )
              })}
            </select>
          </div>
        </div>

        {error && (
          <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>
        )}

        <button
          type="button"
          disabled={saving || estimating}
          onClick={createRoute}
          className="flex min-h-[48px] w-full items-center justify-center rounded-xl bg-amber-500 text-sm font-semibold text-zinc-950 transition-transform active:scale-[0.98] disabled:opacity-50"
        >
          {saving ? "Создаём рейс..." : estimating ? "Считаем маршрут..." : "Создать рейс"}
        </button>
      </div>

      {/* Шторка выбора заказа */}
      {sheetOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/70 backdrop-blur-sm">
          <div className="max-h-[80vh] w-full overflow-y-auto rounded-t-3xl border-t border-border bg-card p-4 pb-8">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">Добавить согласованный заказ</p>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="rounded-lg p-1 text-muted-foreground"
                aria-label="Закрыть"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <input
              value={orderQuery}
              onChange={(event) => setOrderQuery(event.target.value)}
              placeholder="Поиск по городу или грузу..."
              className="mt-3 min-h-[40px] w-full rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none focus:border-amber-400"
            />
            <div className="mt-3 space-y-2">
              {orders
                .filter((order) => !selectedOrders.includes(order.id))
                .filter((order) => {
                  const query = orderQuery.trim().toLowerCase()
                  if (!query) return true
                  return `${order.routeFrom} ${order.routeTo} ${order.cargoType ?? ""} ${order.clientName ?? ""}`
                    .toLowerCase()
                    .includes(query)
                })
                .map((order) => (
                  <button
                    key={order.id}
                    type="button"
                    onClick={() => {
                      setSelectedOrders((prev) => [...prev, order.id])
                      setSheetOpen(false)
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-border bg-background/60 p-3 text-left active:scale-[0.99]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">
                        {order.routeFrom} → {order.routeTo}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {order.cargoType || "Груз"}
                        {order.weight ? ` · ${order.weight} кг` : ""}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs font-semibold text-amber-400">
                      {(order.agreedPrice ?? order.price)
                        ? `${(order.agreedPrice ?? order.price ?? 0).toLocaleString("ru-RU")} ₽`
                        : "без цены"}
                    </span>
                  </button>
                ))}
              {orders.filter((order) => !selectedOrders.includes(order.id)).length === 0 && (
                <p className="rounded-xl border border-border bg-background/60 p-4 text-center text-xs text-muted-foreground">
                  Согласованных заказов без рейса больше нет. Сначала проведите заказ через «Согласование».
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
