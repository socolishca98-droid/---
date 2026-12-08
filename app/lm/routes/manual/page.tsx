// app/lm/routes/manual/page.tsx — ручная сборка маршрута.
//
// Логист сам выбирает заказы и их порядок: точка отправки, точка доставки и
// следующее плечо никто не оптимизирует — это и есть отличие от помощника.
// Что важно на этом экране:
//
//   1. Форма поездки видна глазами — карта цепочки (те же точки и та же
//      дорога, что и в помощнике), плечи нумеруются в порядке объезда.
//   2. Порядок плеч можно поменять — ручная сборка без перестановки не
//      ручная: стрелки вверх/вниз у каждого плеча.
//   3. Машина и водитель выбираются карточками, а не нативным select:
//      видно тоннаж, кто закреплён за машиной и свободен ли водитель.
//
// Расчёт (километры, топливо, остаток) — серверный, то же ядро, что и у
// помощника: /api/routes/estimate. Экран ничего не считает сам.

"use client"

import { useEffect, useMemo, useState } from "react"
import dynamic from "next/dynamic"
import { useRouter } from "next/navigation"
import { AlertTriangle, ChevronDown, ChevronUp, Loader2, Plus, Search, Truck, UserRound, X } from "lucide-react"

import { LogistHeader } from "@/components/logist-mobile/app-header"
import { BuilderModeTabs } from "@/components/logist-mobile/builder-mode-tabs"
import { Card } from "@/components/logist-mobile/ui"
import { normalizeOrderStatus } from "@/lib/orders/stages"
import { changesFleetAssignment, driverForSelectedVehicle } from "@/lib/logist-mobile/vehicle-driver-selection"
import { displayCity, formatMoney, formatWeightKg } from "@/lib/logist-mobile/format"
import { DRIVER_STATUS_META, VEHICLE_STATUS_META } from "@/lib/logist-mobile/types"
import { sequentialOperations, validateManualOperations, type ManualOperation } from "@/lib/routing/manual-operations"
import type { AddressPoint } from "@/components/logist-mobile/address-point-picker"
import type { RouteMapPoint } from "@/components/logist-mobile/route-chain-map"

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
  operations: ManualOperation[]
  start: { kind: "driver" | "pickup"; point: { lat: number; lng: number }; label: string; gpsUpdatedAt: string | null }
  endBase: { lat: number; lng: number } | null
  places?: Record<string, { lat: number; lng: number }>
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
  unresolved?: Array<{ raw: string; status: string; note: string | null; hint?: AddressPoint | null }>
}

type EstimateResponse = EstimateSuccess | EstimateFailure

const STATUS_LABEL: Record<EstimateEconomics["status"], string> = {
  complete: "полный расчёт",
  preliminary: "предварительный расчёт",
  insufficient: "посчитано не полностью",
}

/** Leaflet тянет window при загрузке — на сервере упал бы при пререндере. */
const RouteChainMapLazy = dynamic(
  () => import("@/components/logist-mobile/route-chain-map").then((module) => module.RouteChainMap),
  { ssr: false }
)

const AddressPointPickerLazy = dynamic(
  () => import("@/components/logist-mobile/address-point-picker").then((module) => module.AddressPointPicker),
  { ssr: false }
)

function vehicleStatusMeta(status?: string | null) {
  const meta = status ? VEHICLE_STATUS_META[status] : undefined
  if (meta) return meta
  return { label: status ?? "Статус неизвестен", style: "bg-secondary text-muted-foreground border-border" }
}

export default function ManualRouteBuilderPage() {
  const router = useRouter()
  const [orders, setOrders] = useState<OrderItem[]>([])
  const [vehicles, setVehicles] = useState<VehicleItem[]>([])
  const [drivers, setDrivers] = useState<DriverItem[]>([])
  const [selectedOrders, setSelectedOrders] = useState<string[]>([])
  const [operations, setOperations] = useState<ManualOperation[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [orderQuery, setOrderQuery] = useState("")
  const [driverQuery, setDriverQuery] = useState("")
  const [vehicleId, setVehicleId] = useState("")
  const [driverId, setDriverId] = useState("")
  const [returnToBase, setReturnToBase] = useState(false)
  const [estimate, setEstimate] = useState<EstimateSuccess | null>(null)
  const [estimateError, setEstimateError] = useState<string | null>(null)
  const [estimateAttempt, setEstimateAttempt] = useState(0)
  const [unresolvedPlaces, setUnresolvedPlaces] = useState<NonNullable<EstimateFailure["unresolved"]>>([])
  const [userPoints, setUserPoints] = useState<Record<string, AddressPoint>>({})
  const [pointPicker, setPointPicker] = useState<{ address: string; hint: AddressPoint | null } | null>(null)
  const [estimating, setEstimating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    const preOrder = new URLSearchParams(window.location.search).get("orderId")
    Promise.all([
      // На холст попадают только согласованные заказы, ещё не включённые в рейс.
      // legacy «confirmed» в базе — тот же «согласован» (нормализуется в agreed)
      fetch("/api/orders?status=agreed,confirmed&limit=200").then((r) => {
        if (!r.ok) throw new Error("Не удалось загрузить заказы")
        return r.json()
      }),
      fetch("/api/vehicles").then((r) => {
        if (!r.ok) throw new Error("Не удалось загрузить машины")
        return r.json()
      }),
      fetch("/api/drivers?status=all&limit=200").then((r) => {
        if (!r.ok) throw new Error("Не удалось загрузить водителей")
        return r.json()
      }),
      preOrder
        ? fetch(`/api/orders/${encodeURIComponent(preOrder)}`).then(async (r) => ({
            ok: r.ok,
            status: r.status,
            data: r.ok ? await r.json() : null,
          }))
        : Promise.resolve(null),
    ])
      .then(([oData, vData, dData, specificData]) => {
        const list: OrderItem[] = (oData?.orders ?? []).filter((order: OrderItem) => {
          if (order.routeId || (preOrder && order.id === preOrder)) return false
          return normalizeOrderStatus(order.status) === "agreed"
        })
        // Данные конкретного заказа проверяем отдельно: список мог устареть.
        const requested: OrderItem | undefined = specificData?.ok ? specificData.data?.order : undefined
        if (
          preOrder &&
          requested?.id === preOrder &&
          !requested.routeId &&
          normalizeOrderStatus(requested.status) === "agreed"
        )
          list.unshift(requested)
        setOrders(list)
        const vList: VehicleItem[] = vData?.vehicles ?? []
        const dList: DriverItem[] = dData?.drivers ?? []
        setVehicles(vList)
        setDrivers(dList)
        if (!preOrder && vList[0]?.id) {
          setVehicleId(vList[0].id)
          const linked = dList.find((driver) => driver.vehicleId === vList[0].id)
          if (linked?.id) setDriverId(linked.id)
        }

        if (preOrder) {
          if (list.some((order) => order.id === preOrder)) {
            setSelectedOrders([preOrder])
            setOperations(sequentialOperations([preOrder]))
          } else {
            setError(
              specificData && !specificData.ok && specificData.status !== 404
                ? "Не удалось загрузить указанный заказ. Обновите страницу и повторите."
                : "Указанный заказ недоступен для сборки: возможно, он уже включён в рейс или больше не согласован. Проверьте заказ перед выбором другого."
            )
          }
        } else if (list[0]?.id) {
          setSelectedOrders([list[0].id])
          setOperations(sequentialOperations([list[0].id]))
        }
      })
      .catch((error) =>
        setError(
          `${error instanceof Error && error.message.startsWith("Не удалось") ? error.message : "Не удалось загрузить заказы и экипаж"}. Обновите страницу и повторите.`
        )
      )
  }, [])

  const pickedOrders = useMemo(
    () => selectedOrders.map((id) => orders.find((order) => order.id === id)).filter(Boolean) as OrderItem[],
    [orders, selectedOrders]
  )

  const activeUserPoints = useMemo(() => {
    const addresses = new Set(pickedOrders.flatMap((order) => [order.routeFrom.trim(), order.routeTo.trim()]))
    return Object.entries(userPoints)
      .filter(([address]) => addresses.has(address))
      .map(([address, point]) => ({ address, point }))
  }, [pickedOrders, userPoints])

  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === vehicleId)
  const selectedDriver = drivers.find((driver) => driver.id === driverId)
  const willReassign = changesFleetAssignment(vehicleId, driverId, drivers)
  const oldVehicle = vehicles.find((vehicle) => vehicle.id === selectedDriver?.vehicleId)
  const vehicleOccupant = drivers.find((driver) => driver.vehicleId === vehicleId && driver.id !== driverId)
  const driverByVehicle = useMemo(() => {
    const map = new Map<string, DriverItem>()
    for (const driver of drivers) {
      if (driver.vehicleId && !map.has(driver.vehicleId)) map.set(driver.vehicleId, driver)
    }
    return map
  }, [drivers])

  const localRevenue = pickedOrders.reduce((sum, order) => sum + (order.agreedPrice ?? order.price ?? 0), 0)
  const netRub = estimate?.plan.economics.netCommittedRub ?? null
  const knownCostRub = estimate?.plan.economics.knownCostRub ?? null
  const machineCostRub = estimate
    ? estimate.plan.economics.maintenanceRub + estimate.plan.economics.tiresRub + estimate.plan.economics.otherRub
    : null
  const totalKm = estimate?.plan.economics.totalKm ?? null
  const estimateNote = estimate
    ? `${estimate.start.kind === "driver" ? "от местоположения водителя" : "от погрузки, без подъезда"} · ${estimate.returnIncluded ? "с возвратом на базу" : "без возврата на базу"}`
    : null
  const estimateStatus = estimate ? STATUS_LABEL[estimate.plan.economics.status] : null

  // Заказы, которые не влезают в выбранную машину: у цепочки плеч груз едет
  // по одному, поэтому опасен не суммарный вес, а каждое плечо в отдельности.
  const overweightLegs = useMemo(() => {
    const capacity = selectedVehicle?.capacity
    if (!capacity) return []
    return pickedOrders.filter((order) => (order.weight ?? 0) > capacity)
  }, [pickedOrders, selectedVehicle?.capacity])

  useEffect(() => {
    if (!pickedOrders.length || !vehicleId) {
      setEstimate(null)
      setUnresolvedPlaces([])
      setEstimateError(vehicleId ? null : "Выберите машину для расчёта")
      setEstimating(false)
      return
    }
    let cancelled = false
    setEstimating(true)
    setEstimate(null)
    setUnresolvedPlaces([])
    setEstimateError(null)
    const timer = window.setTimeout(() => {
      fetch("/api/routes/estimate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderIds: pickedOrders.map((order) => order.id),
          vehicleId,
          driverId: driverId || null,
          returnToBase,
          operations,
          userPoints: activeUserPoints,
        }),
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
          setUnresolvedPlaces(failure.unresolved ?? [])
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
  }, [pickedOrders, vehicleId, driverId, returnToBase, operations, estimateAttempt, activeUserPoints])

  // Never draw a partial route from a different geocoder or merge stops merely
  // because they are close together: the map must show the calculated chain.
  const mapPoints = useMemo<RouteMapPoint[]>(() => {
    if (!estimate?.places) return []
    const points: RouteMapPoint[] = []
    if (estimate.start.kind === "driver") {
      points.push({ ...estimate.start.point, label: estimate.start.label, home: true })
    }
    estimate.operations.forEach((operation, index) => {
      const order = pickedOrders.find((item) => item.id === operation.orderId)
      if (!order) return
      const address = operation.kind === "load" ? order.routeFrom : order.routeTo
      const point = estimate.places?.[address]
      if (point)
        points.push({
          ...point,
          label: `${index + 1}. ${operation.kind === "load" ? "Погрузка" : "Выгрузка"}: ${address}`,
          index: index + 1,
          kind: operation.kind,
        })
    })
    if (estimate.returnIncluded && estimate.endBase) {
      points.push({ ...estimate.endBase, label: "Возврат на базу", home: true })
    }
    return points
  }, [pickedOrders, estimate])

  function moveOrder(id: string, direction: -1 | 1) {
    const index = selectedOrders.indexOf(id)
    const target = index + direction
    if (index < 0 || target < 0 || target >= selectedOrders.length) return
    const next = [...selectedOrders]
    ;[next[index], next[target]] = [next[target], next[index]]
    setSelectedOrders(next)
    setOperations(sequentialOperations(next))
  }

  function removeOrder(id: string) {
    setSelectedOrders((prev) => prev.filter((item) => item !== id))
    setOperations((prev) => prev.filter((item) => item.orderId !== id))
  }

  async function createRoute() {
    if (!selectedOrders.length) {
      setError("Выберите хотя бы один заказ")
      return
    }
    if (!estimate || estimating) {
      setError("Дождитесь расчёта маршрута")
      return
    }
    if (
      estimate.start.kind === "pickup" &&
      !window.confirm(
        "Свежая геопозиция водителя с выбранной машиной недоступна. Рейс будет сохранён от первой погрузки, без пробега и расходов на подъезд. Продолжить?"
      )
    )
      return
    if (vehicleOccupant && driverId) {
      setError(`Машина закреплена за ${vehicleOccupant.name}. Выберите закреплённого водителя или другую машину.`)
      return
    }
    if (
      willReassign &&
      !window.confirm(
        `${selectedDriver?.name ?? "Водитель"} закреплён за ${oldVehicle?.plate ?? "другой машиной"}. При создании рейса постоянное закрепление изменится на ${selectedVehicle?.plate ?? "выбранную машину"}. Продолжить?`
      )
    )
      return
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
          manualRoute: { operations, returnToBase, userPoints: activeUserPoints },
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

  const firstCity = pickedOrders[0] ? displayCity(pickedOrders[0].routeFrom) : null
  const lastCity = pickedOrders.length ? displayCity(pickedOrders[pickedOrders.length - 1].routeTo) : null

  const filteredDrivers = useMemo(() => {
    const query = driverQuery.trim().toLowerCase()
    if (!query) return drivers
    return drivers.filter((driver) => `${driver.name} ${driver.phone ?? ""}`.toLowerCase().includes(query))
  }, [drivers, driverQuery])

  return (
    <div className="min-h-screen text-foreground">
      <LogistHeader title="Сборка маршрута" subtitle="Ручной режим" back />
      {pointPicker ? (
        <AddressPointPickerLazy
          address={pointPicker.address}
          hint={pointPicker.hint}
          onCancel={() => setPointPicker(null)}
          onConfirm={(point) => {
            setUserPoints((current) => ({ ...current, [pointPicker.address]: point }))
            setPointPicker(null)
          }}
        />
      ) : null}

      <div className="lm-builder px-4 pt-4 pb-8 lg:px-6 lg:pt-5">
        <BuilderModeTabs active="manual" />
        {error && (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        <div className="mt-4 space-y-4 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(360px,400px)] lg:items-start lg:gap-6 lg:space-y-0">
          {/* ═══════════════ Левая колонка: деньги, карта, плечи ═══════════════ */}
          <div className="space-y-4">
            <label className="flex min-h-12 items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-[13px] text-foreground">
              <input
                type="checkbox"
                checked={returnToBase}
                onChange={(event) => setReturnToBase(event.target.checked)}
                className="h-4 w-4 accent-amber-500"
              />
              <span>Включить возврат на базу в расчёт</span>
            </label>
            {/* Итог: остаток после расходов — главное число экрана */}
            <Card className="lm-builder-summary border-amber-500/25 bg-amber-500/[0.07]">
              <p className="text-[12px] text-muted-foreground">
                {firstCity && lastCity
                  ? `${firstCity} → ${lastCity}${selectedVehicle ? ` · ${selectedVehicle.plate}` : ""}`
                  : "Добавьте заказ, чтобы рассчитать маршрут"}
              </p>
              <div className="mt-1.5 flex items-end justify-between gap-3">
                <p className="text-[34px] font-bold leading-none tracking-tight text-foreground lg:text-[40px]">
                  {estimating && !estimate
                    ? "…"
                    : netRub !== null
                      ? `${netRub >= 0 ? "+" : ""}${formatMoney(netRub)}`
                      : "—"}
                </p>
                {estimateStatus ? (
                  <span
                    className={`pb-1 text-[11px] font-semibold ${
                      estimate?.plan.economics.status === "complete" ? "text-emerald-500" : "text-amber-400"
                    }`}
                  >
                    {estimateStatus}
                  </span>
                ) : null}
              </div>
              <p className="mt-1.5 text-[11.5px] text-muted-foreground">
                {estimateNote ?? "остаток после всех известных расходов"}
              </p>

              {estimating ? (
                <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                  Считаем километры и расходы по правилам организации…
                </div>
              ) : null}
              {estimateError && !estimating ? (
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-snug text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <div>
                    <p>{estimateError}</p>
                    {unresolvedPlaces.length > 0 ? (
                      <>
                        <ul className="mt-2 space-y-1">
                          {unresolvedPlaces.map((place, index) => (
                            <li key={`${place.raw}-${index}`}>
                              <strong className="text-foreground">{place.raw}</strong>
                              {place.note ? ` — ${place.note}` : ""}
                              <button
                                type="button"
                                onClick={() => setPointPicker({ address: place.raw.trim(), hint: place.hint ?? null })}
                                className="mt-1 block min-h-11 font-semibold underline underline-offset-2"
                              >
                                Указать точку на карте
                              </button>
                            </li>
                          ))}
                        </ul>
                        <p className="mt-2">
                          Можно указать нужное здание или въезд на карте. После подтверждения точка будет использована в
                          расчёте и рейсе.
                        </p>
                      </>
                    ) : null}
                    {vehicleId && pickedOrders.length ? (
                      <button
                        type="button"
                        onClick={() => setEstimateAttempt((value) => value + 1)}
                        className="mt-2 min-h-11 font-semibold underline underline-offset-2"
                      >
                        Попробовать ещё раз
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
              {activeUserPoints.length > 0 ? (
                <div className="mt-3 border-t border-border/70 pt-3 text-xs">
                  <p className="font-semibold">Точки, выбранные на карте</p>
                  {activeUserPoints.map(({ address, point }) => (
                    <div key={address} className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="break-words">{address}</span>
                      <div className="flex gap-3">
                        <button
                          type="button"
                          className="min-h-11 underline"
                          onClick={() => setPointPicker({ address, hint: point })}
                        >
                          Изменить
                        </button>
                        <button
                          type="button"
                          className="min-h-11 underline"
                          onClick={() =>
                            setUserPoints((current) => {
                              const next = { ...current }
                              delete next[address]
                              return next
                            })
                          }
                        >
                          Убрать
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
              {estimate && estimate.warnings.length > 0 ? (
                <div className="mt-3 space-y-1.5 border-t border-border/70 pt-3">
                  {estimate.warnings.slice(0, 3).map((warning) => (
                    <p
                      key={warning}
                      className="flex items-start gap-1.5 text-[11px] leading-snug text-amber-700 dark:text-amber-300"
                    >
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>{warning}</span>
                    </p>
                  ))}
                  {estimate.warnings.length > 3 ? (
                    <p className="text-[10.5px] text-muted-foreground">и ещё {estimate.warnings.length - 3} замеч.</p>
                  ) : null}
                </div>
              ) : null}

              <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-4 border-t border-border/70 pt-4 sm:grid-cols-3">
                <div>
                  <p className="text-[11px] text-muted-foreground">Выручка</p>
                  <p className="mt-0.5 text-[15px] font-semibold">
                    {formatMoney(estimate?.plan.economics.revenue ?? localRevenue)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Известные расходы</p>
                  <p className="mt-0.5 text-[15px] font-semibold">
                    {knownCostRub !== null ? `≈ ${formatMoney(knownCostRub)}` : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Топливо</p>
                  <p className="mt-0.5 text-[15px] font-semibold">
                    {estimate ? `≈ ${formatMoney(estimate.plan.economics.fuelRub)}` : "—"}
                  </p>
                  {estimate ? (
                    <p className="mt-0.5 text-[9.5px] leading-snug text-muted-foreground">
                      {estimate.vehicle.fuelPriceNote}
                    </p>
                  ) : null}
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">ТО и износ</p>
                  <p className="mt-0.5 text-[15px] font-semibold">
                    {machineCostRub !== null ? `≈ ${formatMoney(machineCostRub)}` : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Водитель</p>
                  <p className="mt-0.5 text-[15px] font-semibold">
                    {estimate ? `≈ ${formatMoney(estimate.plan.economics.driverRub)}` : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Пробег</p>
                  <p className="mt-0.5 text-[15px] font-semibold">
                    {totalKm !== null ? `${Math.round(totalKm).toLocaleString("ru-RU")} км` : "—"}
                  </p>
                  {estimate?.router ? (
                    <p className="mt-0.5 text-[9.5px] text-muted-foreground">
                      измерено: {estimate.router.measuredSegments}, оценка: {estimate.router.estimatedSegments}
                    </p>
                  ) : null}
                </div>
              </div>
            </Card>

            {/* Карта: форму поездки видно глазами, список — только деньги */}
            {mapPoints.length > 1 ? (
              <section>
                <h2 className="mb-2 px-1 text-[14px] font-semibold text-foreground">Как едем</h2>
                <Card>
                  <RouteChainMapLazy points={mapPoints} />
                  {unresolvedPlaces.length > 0 ? (
                    <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
                      Карта показывает ориентировочные точки. Для расчёта нужны подтверждённые координаты.
                    </p>
                  ) : null}
                </Card>
              </section>
            ) : null}

            {operations.length > 0 ? (
              <section>
                <h2 className="mb-2 px-1 text-[14px] font-semibold">Порядок погрузок и выгрузок</h2>
                <Card className="space-y-2">
                  <p className="text-[12px] text-muted-foreground">
                    Перемещайте точки, чтобы добавить груз до выгрузки предыдущего. Вместимость проверяется на каждом
                    участке.
                  </p>
                  {operations.map((operation, index) => {
                    const order = pickedOrders.find((item) => item.id === operation.orderId)
                    if (!order) return null
                    const canMove = (direction: -1 | 1) => {
                      const target = index + direction
                      if (target < 0 || target >= operations.length) return false
                      const next = [...operations]
                      ;[next[index], next[target]] = [next[target], next[index]]
                      return Boolean(validateManualOperations(next, selectedOrders))
                    }
                    const move = (direction: -1 | 1) => {
                      if (!canMove(direction)) return
                      const next = [...operations]
                      ;[next[index], next[index + direction]] = [next[index + direction], next[index]]
                      setOperations(next)
                    }
                    return (
                      <div
                        key={`${operation.orderId}:${operation.kind}`}
                        className="flex items-center gap-2 rounded-xl border border-border bg-background/60 px-3 py-2"
                      >
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-[12px] font-semibold text-amber-500">
                          {index + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[12px] font-semibold">
                            {operation.kind === "load" ? "Погрузка" : "Выгрузка"} · {order.cargoType || "Груз"}
                          </p>
                          <p className="break-words text-[11px] text-muted-foreground">
                            {operation.kind === "load" ? order.routeFrom : order.routeTo}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => move(-1)}
                          disabled={!canMove(-1)}
                          aria-label="Переместить точку раньше"
                          className="rounded-lg p-1.5 disabled:opacity-25"
                        >
                          <ChevronUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => move(1)}
                          disabled={!canMove(1)}
                          aria-label="Переместить точку позже"
                          className="rounded-lg p-1.5 disabled:opacity-25"
                        >
                          <ChevronDown className="h-4 w-4" />
                        </button>
                      </div>
                    )
                  })}
                </Card>
              </section>
            ) : null}

            {/* Плечи: порядок объезда задаёт логист — стрелками */}
            <section>
              <h2 className="mb-2 flex items-center justify-between gap-3 px-1">
                <span className="text-[14px] font-semibold text-foreground">Плечи маршрута</span>
                {pickedOrders.length > 0 ? (
                  <span className="text-[11px] text-muted-foreground">
                    {pickedOrders.length} {pickedOrders.length === 1 ? "плечо" : "плеча"}
                  </span>
                ) : null}
              </h2>
              <Card className="space-y-2">
                {pickedOrders.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center">
                    <p className="text-[13px] font-medium text-foreground">Заказов пока нет</p>
                    <p className="mt-1 text-[12px] leading-snug text-muted-foreground">
                      Добавьте согласованный заказ — маршрут и расчёт соберутся из него.
                    </p>
                    <button
                      type="button"
                      onClick={() => setSheetOpen(true)}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-[12px] font-semibold text-amber-500 dark:text-amber-300"
                    >
                      <Plus className="h-4 w-4" />
                      Добавить заказ
                    </button>
                  </div>
                ) : (
                  pickedOrders.map((order, index) => {
                    const price = order.agreedPrice ?? order.price
                    const isFirst = index === 0
                    const isLast = index === pickedOrders.length - 1
                    return (
                      <div
                        key={order.id}
                        className="flex items-center gap-2 rounded-xl border border-border bg-background/60 px-3 py-2"
                      >
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[12px] font-semibold text-amber-400">
                          {index + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-semibold">
                            {displayCity(order.routeFrom)} → {displayCity(order.routeTo)}
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {order.cargoType || "Груз"}
                            {order.weight ? ` · ${formatWeightKg(order.weight)}` : ""}
                            {price ? ` · ${formatMoney(price)}` : ""}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => moveOrder(order.id, -1)}
                            disabled={isFirst}
                            className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-25"
                            aria-label="Переместить плечо раньше"
                          >
                            <ChevronUp className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveOrder(order.id, 1)}
                            disabled={isLast}
                            className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-25"
                            aria-label="Переместить плечо позже"
                          >
                            <ChevronDown className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeOrder(order.id)}
                            className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:text-red-400"
                            aria-label="Убрать из маршрута"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    )
                  })
                )}

                {pickedOrders.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setSheetOpen(true)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 py-2.5 text-[12px] font-semibold text-amber-500 transition-colors hover:bg-amber-500/15 dark:text-amber-300"
                  >
                    <Plus className="h-4 w-4" />
                    Добавить заказ в маршрут
                  </button>
                ) : null}
              </Card>
            </section>
          </div>

          {/* ═══════════════ Правая колонка: машина, водитель, кнопка ═══════════════ */}
          <aside className="space-y-4">
            <section>
              <h2 className="mb-2 flex items-center gap-1.5 px-1 text-[14px] font-semibold text-foreground">
                <Truck className="h-4 w-4 text-amber-400" />
                Машина
              </h2>
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setVehicleId("")}
                  className={`flex w-full items-center gap-2.5 rounded-xl border border-dashed px-3 py-2.5 text-left transition-colors ${
                    vehicleId === ""
                      ? "border-amber-500/50 bg-amber-500/10"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Truck className="h-4 w-4 shrink-0 opacity-60" />
                  <span className="text-[13px] font-medium">Назначу машину позже</span>
                </button>
                {vehicles.map((vehicle) => {
                  const active = vehicleId === vehicle.id
                  const busy = vehicle.status && vehicle.status !== "available"
                  const status = vehicleStatusMeta(vehicle.status)
                  const linkedDriver = driverByVehicle.get(vehicle.id)
                  const label = [vehicle.brand, vehicle.model].filter(Boolean).join(" ")
                  return (
                    <button
                      key={vehicle.id}
                      type="button"
                      onClick={() => {
                        setVehicleId(vehicle.id)
                        setDriverId((current) => driverForSelectedVehicle(vehicle.id, current, drivers))
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        active ? "border-primary/40 bg-primary/10" : "border-border hover:border-border/80"
                      }`}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/15">
                        <Truck className="h-5 w-5 text-amber-500 dark:text-amber-400" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-[13.5px] font-semibold text-foreground">{vehicle.plate}</span>
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${status.style}`}>
                            {status.label}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">
                          {label || "Машина"}
                          {vehicle.capacity ? ` · ${formatWeightKg(vehicle.capacity)}` : ""}
                          {vehicle.volume ? ` · ${vehicle.volume} м³` : ""}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground/80">
                          {linkedDriver ? `Водитель: ${linkedDriver.name}` : "Водитель не закреплён"}
                          {busy ? " · недоступна сейчас" : ""}
                        </span>
                      </span>
                      {active ? (
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500">
                          <svg
                            viewBox="0 0 20 20"
                            className="h-3 w-3 text-zinc-950"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={3}
                            aria-hidden="true"
                          >
                            <path strokeLinecap="round" strokeLinejoin="round" d="M4 10.5 8.5 15 16 5.5" />
                          </svg>
                        </span>
                      ) : null}
                    </button>
                  )
                })}
                {vehicles.length === 0 ? (
                  <p className="rounded-xl border border-border bg-card px-3 py-3 text-[12px] leading-snug text-muted-foreground">
                    В автопарке нет машин. Добавьте машину в разделе «Автопарк» — рейс можно создать и без неё.
                  </p>
                ) : null}
                {overweightLegs.length > 0 ? (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-snug text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      {overweightLegs.map((order) => displayCity(order.routeFrom)).join(", ")}: груз тяжелее машины (
                      {formatWeightKg(Math.max(...overweightLegs.map((order) => order.weight ?? 0)))} против{" "}
                      {formatWeightKg(selectedVehicle?.capacity ?? null)}).
                    </span>
                  </div>
                ) : null}
              </div>
            </section>

            <section>
              <h2 className="mb-2 flex items-center gap-1.5 px-1 text-[14px] font-semibold text-foreground">
                <UserRound className="h-4 w-4 text-amber-400" />
                Водитель
              </h2>
              {drivers.length > 6 ? (
                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={driverQuery}
                    onChange={(event) => setDriverQuery(event.target.value)}
                    placeholder="Поиск водителя..."
                    className="min-h-[40px] w-full rounded-xl border border-border bg-card pl-9 pr-3 text-[13px] text-foreground outline-none focus:border-amber-400"
                  />
                </div>
              ) : null}
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setDriverId("")}
                  className={`flex w-full items-center gap-2.5 rounded-xl border border-dashed px-3 py-2.5 text-left transition-colors ${
                    driverId === ""
                      ? "border-amber-500/50 bg-amber-500/10"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <UserRound className="h-4 w-4 shrink-0 opacity-60" />
                  <span className="text-[13px] font-medium">Назначу водителя позже</span>
                </button>
                {filteredDrivers.map((driver) => {
                  const active = driverId === driver.id
                  const linkedToCurrent = driver.vehicleId && driver.vehicleId === vehicleId
                  const meta = DRIVER_STATUS_META[driver.status ?? ""] ?? {
                    label: driver.status ?? "Статус неизвестен",
                    dot: "bg-muted-foreground",
                    text: "text-muted-foreground",
                  }
                  return (
                    <button
                      key={driver.id}
                      type="button"
                      onClick={() => setDriverId(driver.id)}
                      className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        active ? "border-primary/40 bg-primary/10" : "border-border hover:border-border/80"
                      }`}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-[13px] font-semibold text-foreground/80">
                        {driver.name.trim().charAt(0).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13.5px] font-semibold text-foreground">{driver.name}</span>
                          <span className={`flex shrink-0 items-center gap-1.5 text-[10.5px] font-medium ${meta.text}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                            {meta.label}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">
                          {driver.phone ?? "телефон не указан"}
                          {linkedToCurrent
                            ? " · закреплён за этой машиной"
                            : driver.vehicleId
                              ? ` · закреплён за ${vehicles.find((vehicle) => vehicle.id === driver.vehicleId)?.plate ?? "другой машиной"}`
                              : " · без закрепления"}
                        </span>
                      </span>
                      {active ? (
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500">
                          <svg
                            viewBox="0 0 20 20"
                            className="h-3 w-3 text-zinc-950"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={3}
                            aria-hidden="true"
                          >
                            <path strokeLinecap="round" strokeLinejoin="round" d="M4 10.5 8.5 15 16 5.5" />
                          </svg>
                        </span>
                      ) : null}
                    </button>
                  )
                })}
                {vehicleOccupant && driverId ? (
                  <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-[12px] leading-snug text-amber-300">
                    {selectedVehicle?.plate} закреплена за {vehicleOccupant.name}. Для рейса выберите этого водителя или
                    другую машину.
                  </p>
                ) : null}
                {willReassign && !vehicleOccupant ? (
                  <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-[12px] leading-snug text-amber-300">
                    {selectedDriver?.name} закреплён за {oldVehicle?.plate ?? "другой машиной"}. При создании рейса
                    постоянное закрепление изменится на {selectedVehicle?.plate} — потребуется подтверждение.
                  </p>
                ) : null}
                {filteredDrivers.length === 0 ? (
                  <p className="rounded-xl border border-border bg-card px-3 py-3 text-[12px] text-muted-foreground">
                    По запросу «{driverQuery.trim()}» никого нет.
                  </p>
                ) : null}
              </div>
            </section>

            {error ? (
              <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] leading-snug text-red-300">
                {error}
              </p>
            ) : null}

            <button
              type="button"
              disabled={saving || estimating}
              onClick={createRoute}
              className="flex min-h-[52px] w-full items-center justify-center rounded-2xl bg-amber-500 text-[15px] font-bold text-zinc-950 shadow-[0_8px_24px_rgba(245,158,11,0.25)] transition-transform active:scale-[0.98] disabled:opacity-50"
            >
              {saving
                ? "Создаём рейс..."
                : estimating
                  ? "Считаем маршрут..."
                  : selectedDriver
                    ? `Создать рейс · ${selectedDriver.name.split(" ")[0]} в пути`
                    : "Создать рейс"}
            </button>
            <p className="px-1 text-center text-[10.5px] leading-snug text-muted-foreground">
              Рейс сохранит порядок точек и выбранное завершение.
              {selectedDriver ? " Водителю уйдёт уведомление." : " Водителя можно назначить позже."}
            </p>
          </aside>
        </div>
      </div>

      {/* Шторка выбора заказа */}
      {sheetOpen ? (
        <div className="fixed inset-0 z-50 flex items-end bg-black/70 backdrop-blur-sm" role="dialog" aria-modal>
          <div className="max-h-[80vh] w-full overflow-y-auto rounded-t-3xl border-t border-border bg-card p-4 pb-8">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border" aria-hidden />
            <div className="flex items-center justify-between gap-3">
              <p className="text-[14px] font-semibold">Добавить согласованный заказ</p>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:text-foreground"
                aria-label="Закрыть"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={orderQuery}
                onChange={(event) => setOrderQuery(event.target.value)}
                placeholder="Поиск по городу, грузу или клиенту..."
                className="min-h-[44px] w-full rounded-xl border border-border bg-background pl-9 pr-3 text-[13px] text-foreground outline-none focus:border-amber-400"
              />
            </div>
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
                      setOperations((prev) => [...prev, ...sequentialOperations([order.id])])
                      setSheetOpen(false)
                      setOrderQuery("")
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl border border-border bg-background/60 p-3 text-left transition-transform active:scale-[0.99]"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/10">
                      <Plus className="h-4 w-4 text-amber-500 dark:text-amber-400" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold">
                        {displayCity(order.routeFrom)} → {displayCity(order.routeTo)}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                        {order.cargoType || "Груз"}
                        {order.weight ? ` · ${formatWeightKg(order.weight)}` : ""}
                        {order.clientName ? ` · ${order.clientName}` : ""}
                      </span>
                    </span>
                    <span className="shrink-0 text-[12px] font-semibold text-amber-500 dark:text-amber-400">
                      {formatMoney(order.agreedPrice ?? order.price)}
                    </span>
                  </button>
                ))}
              {orders.filter((order) => !selectedOrders.includes(order.id)).length === 0 ? (
                <p className="rounded-xl border border-border bg-background/60 p-4 text-center text-[12px] leading-snug text-muted-foreground">
                  Согласованных заказов без рейса больше нет. Сначала проведите заказ через «Согласование».
                </p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
