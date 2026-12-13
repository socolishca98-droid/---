"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { ChevronRight, Pencil, Wrench } from "lucide-react"
import { toast } from "sonner"
import { VehicleExpensePanel } from "@/components/fleet/vehicle-expense-panel"
import { AddVehicleDialog, type VehicleFormData } from "@/components/fleet/add-vehicle-dialog"
import { RepairForm } from "@/components/maintenance/repair-form"
import { LogistHeader } from "@/components/logist-mobile/app-header"
import { ErrorState, ListSkeleton } from "@/components/logist-mobile/ui"
import { VehicleDocsPanel } from "@/components/logist-mobile/vehicle-docs-panel"
import { VehicleIllustration } from "@/components/logist-mobile/vehicle-illustration"
import { DriverPayDraft } from "@/components/logist-mobile/driver-pay-draft"
import { useStaffSession } from "@/hooks/use-staff-session"
import { useJsonApi } from "@/hooks/use-json-api"
import { orderStatusLabel } from "@/lib/orders/stages"
import { formatDateShort, formatMoney, shortPersonName } from "@/lib/logist-mobile/format"
import { expenseTypeLabel } from "@/lib/trips/history"
import { MAINTENANCE_TYPE_LABELS, type MaintenanceType } from "@/lib/maintenance/schedule"

type Vehicle = {
  id: string
  plate: string
  type: string
  brand: string | null
  model: string | null
  year: number | null
  capacity: number
  volume: number | null
  length: number | null
  width: number | null
  height: number | null
  mileage: number | null
  fuelConsumptionPer100: number | null
  fuelTankL: number | null
  fuelLevelL: number | null
  operatingCostPerKm: number | null
  features: string
  status: string
  nextMaintenanceDate: string | null
  insuranceExpiry: string | null
  inspectionExpiry: string | null
}
type Driver = { id: string; name: string; phone: string | null; vehicleId: string | null; vehiclePlate: string | null }
type Route = {
  id: string
  name: string | null
  status: string
  driverId: string | null
  vehicleId: string | null
  createdAt: string
  startedAt: string | null
  completedAt: string | null
}
type Order = {
  id: string
  routeId: string | null
  status: string
  routeFrom: string
  routeTo: string
  cargoType: string
  price: number | null
  agreedPrice: number | null
  priceStatus: string | null
  clientName: string | null
  createdAt: string
  archivedAt: string | null
}
type Expense = {
  id: string
  routeId: string
  type: string
  amount: number
  liters: number | null
  spentAt: string
  vendor: string | null
  note: string | null
}
type Work = {
  id: string
  type: string
  description: string
  status: string
  cost: number | null
  mileage: number | null
  startedAt: string
  serviceName: string | null
}
type CardData = {
  person: Vehicle | Driver
  routes: Route[]
  orders: Order[]
  expenses: Expense[]
  maintenance: Work[]
  currentDrivers: Array<{ id: string; name: string; phone: string | null }>
  currentVehicle: { id: string; plate: string; type: string } | null
  routeDrivers: Array<{ id: string; name: string }>
  routeVehicles: Array<{ id: string; plate: string }>
  truncated: Record<string, boolean>
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">{children}</div>
}
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-border/50 bg-background/35 px-3 py-2.5">
      <p className="text-[11px] leading-snug text-muted-foreground">{label}</p>
      <p className="mt-1 break-words text-[13px] font-semibold text-foreground">{value}</p>
    </div>
  )
}
function Hint({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
      {children}
    </p>
  )
}

export function FleetDetail({ kind, id }: { kind: "vehicle" | "driver"; id: string }) {
  const { user } = useStaffSession()
  const { data, error, loading, reload } = useJsonApi<CardData>(
    user ? `/api/fleet/card?kind=${kind}&id=${encodeURIComponent(id)}` : null
  )
  const [tab, setTab] = useState("routes")
  const [editing, setEditing] = useState(false)
  const [repair, setRepair] = useState(false)
  const routes = useMemo(() => new Map((data?.routes ?? []).map((r) => [r.id, r])), [data])
  const drivers = useMemo(() => new Map((data?.routeDrivers ?? []).map((d) => [d.id, d.name])), [data])
  const vehicles = useMemo(() => new Map((data?.routeVehicles ?? []).map((v) => [v.id, v.plate])), [data])
  const vehicle = kind === "vehicle" && data ? (data.person as Vehicle) : null
  const driver = kind === "driver" && data ? (data.person as Driver) : null
  async function saveVehicle(values: VehicleFormData) {
    try {
      const response = await fetch(`/api/vehicles/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok || !result.success) throw new Error(result.error || "Не удалось сохранить машину")
      setEditing(false)
      reload()
      toast.success("Карточка обновлена")
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось сохранить машину")
    }
  }
  const tabs =
    kind === "vehicle"
      ? [
          ["routes", "Рейсы и заказы"],
          ["expenses", "Расходы"],
          ["service", "ТО и документы"],
        ]
      : [
          ["routes", "Заказы и рейсы"],
          ["pay-draft", "Расчёт зарплаты"],
        ]
  return (
    <>
      <LogistHeader
        title={vehicle?.plate || (driver ? shortPersonName(driver.name) : kind === "vehicle" ? "Машина" : "Водитель")}
        subtitle={kind === "vehicle" ? "Карточка машины" : "Карточка водителя"}
        back
        userName={user?.name}
      />
      <div className="space-y-3 px-4 pt-4 pb-6">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : loading && !data ? (
          <ListSkeleton rows={3} />
        ) : data ? (
          <>
            {vehicle && (
              <Card>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-primary/80">Автомобиль</p>
                    <p className="mt-1 break-words text-xl font-bold tracking-tight">{vehicle.plate}</p>
                    <p className="mt-0.5 break-words text-sm text-muted-foreground">
                      {[vehicle.brand, vehicle.model].filter(Boolean).join(" ") || vehicle.type || "Модель не указана"}
                      {vehicle.year ? ` · ${vehicle.year}` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-border px-3 text-xs font-medium"
                  >
                    <Pencil className="h-4 w-4" /> Изменить
                  </button>
                </div>
                <div className="mx-auto mt-3 w-full max-w-[420px] bg-[radial-gradient(ellipse_at_center,rgba(231,179,112,0.10),transparent_68%)]">
                  <VehicleIllustration brand={vehicle.brand} model={vehicle.model} type={vehicle.type} />
                </div>
                <p className="mt-1 text-center text-[11px] text-muted-foreground">
                  Иллюстрация условная — кузов и комплектация могут отличаться.
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <Fact
                    label="Грузоподъёмность"
                    value={
                      vehicle.capacity > 0 ? `${(vehicle.capacity / 1000).toLocaleString("ru-RU")} т` : "Не указана"
                    }
                  />
                  <Fact label="Объём" value={vehicle.volume != null ? `${vehicle.volume} м³` : "Не указан"} />
                  <Fact
                    label="Габариты груза · Д × Ш × В"
                    value={
                      [vehicle.length, vehicle.width, vehicle.height]
                        .map((v) => (v == null ? "—" : String(v)))
                        .join(" × ") + " м"
                    }
                  />
                  <Fact
                    label="Расход · л/100 км"
                    value={vehicle.fuelConsumptionPer100 == null ? "Не указан" : String(vehicle.fuelConsumptionPer100)}
                  />
                </div>
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Параметры указаны пользователем. Изображение схематичное; комплектация и прицеп учитываются по данным
                  карточки.
                </p>
                <div className="mt-3 border-t border-border pt-3 text-sm">
                  <span className="text-muted-foreground">Сейчас закреплён: </span>
                  {data.currentDrivers.length
                    ? data.currentDrivers.map((d, i) => (
                        <span key={d.id}>
                          {i ? ", " : ""}
                          <Link
                            className="font-medium text-primary underline"
                            href={`/lm/drivers/${encodeURIComponent(d.id)}`}
                          >
                            {d.name}
                          </Link>
                        </span>
                      ))
                    : "не указан"}
                </div>
              </Card>
            )}
            {driver && (
              <Card>
                <p className="text-lg font-semibold">{driver.name}</p>
                <p className="mt-2 text-sm text-muted-foreground">
                  Сейчас закреплена машина:{" "}
                  {data.currentVehicle ? (
                    <Link
                      href={`/lm/fleet/${encodeURIComponent(data.currentVehicle.id)}`}
                      className="text-primary underline"
                    >
                      {data.currentVehicle.plate} · {data.currentVehicle.type}
                    </Link>
                  ) : (
                    "не указана"
                  )}
                </p>
                {driver.phone && (
                  <a
                    href={`tel:${driver.phone}`}
                    className="mt-3 inline-flex min-h-[44px] items-center rounded-xl border border-border px-4 text-sm"
                  >
                    Позвонить
                  </a>
                )}
              </Card>
            )}
            {
              <div className="flex gap-1.5 overflow-x-auto rounded-2xl bg-secondary/50 p-1">
                {tabs.map(([key, label]) => (
                  <button
                    type="button"
                    key={key}
                    onClick={() => setTab(key)}
                    aria-pressed={tab === key}
                    className={`min-h-[42px] shrink-0 rounded-xl px-3 text-xs font-semibold ${tab === key ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            }
            {kind === "driver" && tab === "routes" && (
              <div className="pt-1">
                <h2 className="text-base font-semibold">Заказы и рейсы</h2>
                <p className="mt-1 text-xs text-muted-foreground">Стоимость заказа — не зарплата и не факт оплаты.</p>
              </div>
            )}
            {tab === "routes" && (
              <div className="space-y-2">
                <details className="rounded-xl border border-border/70 px-3 py-2 text-xs text-muted-foreground">
                  <summary className="cursor-pointer text-foreground">О данных в истории</summary>
                  <p className="mt-2">
                    Данные взяты из сохранённых рейсов и назначений заказа. Назначения могут расходиться; при изменении
                    рейса его прежний состав может не сохраниться. Стоимость заказа не является зарплатой или
                    подтверждением оплаты.
                  </p>
                </details>
                {data.orders.map((order) => {
                  const route = order.routeId ? routes.get(order.routeId) : null
                  const partner =
                    route &&
                    (kind === "vehicle"
                      ? route.driverId
                        ? drivers.get(route.driverId)
                        : null
                      : route.vehicleId
                        ? vehicles.get(route.vehicleId)
                        : null)
                  const agreed =
                    typeof order.agreedPrice === "number" && order.agreedPrice > 0 ? order.agreedPrice : null
                  const offered = typeof order.price === "number" && order.price > 0 ? order.price : null
                  const cost = agreed ?? offered
                  const showCost = Boolean(
                    cost && (agreed || !["UNKNOWN", "NEGOTIATION_REQUIRED"].includes(order.priceStatus ?? ""))
                  )
                  const priceLabel = !cost
                    ? "Стоимость не указана"
                    : agreed
                      ? "Согласованная стоимость"
                      : order.priceStatus === "ESTIMATED"
                        ? "Расчётная стоимость"
                        : order.priceStatus === "UNKNOWN"
                          ? "Стоимость не распознана"
                          : order.priceStatus === "NEGOTIATION_REQUIRED"
                            ? "Стоимость требует согласования"
                            : "Стоимость заказа"
                  if (kind === "driver")
                    return (
                      <article key={order.id} className="rounded-2xl border border-border bg-card">
                        <Link
                          href={`/lm/orders/${encodeURIComponent(order.id)}`}
                          className="block p-4 active:opacity-80"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <p className="text-xs text-muted-foreground">
                              {route
                                ? formatDateShort(route.startedAt || route.createdAt)
                                : order.routeId
                                  ? "Рейс не найден"
                                  : "Без рейса"}{" "}
                              · {orderStatusLabel(order.status)}
                              {order.archivedAt ? " · архив" : ""}
                            </p>
                            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                          </div>
                          <div className="mt-3 space-y-1 text-sm font-semibold leading-snug">
                            <p className="break-words">
                              <span className="mr-2 text-primary">От</span>
                              {order.routeFrom}
                            </p>
                            <p className="break-words">
                              <span className="mr-2 text-primary">До</span>
                              {order.routeTo}
                            </p>
                          </div>
                          <p className="mt-2 text-xs text-muted-foreground">
                            {order.cargoType || "Груз не указан"}
                            {route
                              ? ` · машина: ${partner || "не указана"}`
                              : order.routeId
                                ? " · проверьте назначение"
                                : ""}
                          </p>
                          <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-border/60 pt-3">
                            <span className="text-xs text-muted-foreground">{priceLabel}</span>
                            {showCost ? (
                              <span className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(cost)}</span>
                            ) : null}
                          </div>
                        </Link>
                        {route && (
                          <details className="border-t border-border/60 px-4 py-3 text-xs text-muted-foreground">
                            <summary className="cursor-pointer">Подробнее о рейсе</summary>
                            <p className="mt-2 break-words">{route.name || "Рейс"}</p>
                            <Link
                              href={`/lm/routes/${encodeURIComponent(route.id)}`}
                              className="mt-2 inline-block text-primary underline"
                            >
                              Открыть рейс
                            </Link>
                          </details>
                        )}
                      </article>
                    )
                  return (
                    <Link
                      key={order.id}
                      href={`/lm/orders/${encodeURIComponent(order.id)}`}
                      className="block rounded-2xl border border-border bg-card p-4 active:opacity-80"
                    >
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm font-semibold">
                            {order.routeFrom} → {order.routeTo}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {order.cargoType || "Груз не указан"} · {orderStatusLabel(order.status)}
                            {order.archivedAt ? " · архив" : ""}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {route
                              ? `${route.name || "Рейс"} · ${formatDateShort(route.startedAt || route.createdAt)}`
                              : order.routeId
                                ? "Назначение заказа · проверьте рейс"
                                : "Назначение без рейса"}
                            {route
                              ? ` · ${kind === "vehicle" ? "водитель" : "машина"}: ${partner || "не указан(а)"}`
                              : ""}
                          </p>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                      </div>
                    </Link>
                  )
                })}
                {data.orders.length === 0 && <Hint>Заказы по сохранённым назначениям пока не найдены.</Hint>}
                {data.routes
                  .filter((route) => !data.orders.some((order) => order.routeId === route.id))
                  .map((route) => (
                    <Link
                      key={route.id}
                      href={`/lm/routes/${encodeURIComponent(route.id)}`}
                      className="block rounded-xl border border-border p-3 text-sm"
                    >
                      {route.name || "Рейс"} · {formatDateShort(route.startedAt || route.createdAt)}{" "}
                      <ChevronRight className="float-right h-4 w-4" />
                    </Link>
                  ))}
                {(data.truncated.orders || data.truncated.routes) && (
                  <p className="text-xs text-amber-500">Показаны последние 100 записей; история может быть длиннее.</p>
                )}
              </div>
            )}
            {driver && (
              <div hidden={tab !== "pay-draft"}>
                <DriverPayDraft key={driver.id} />
              </div>
            )}
            {tab === "expenses" && vehicle && (
              <div className="space-y-2">
                <VehicleExpensePanel vehicleId={vehicle.id} />
                <p className="text-xs text-muted-foreground">
                  Расходы рейсов и стоимость работ показаны раздельно: одна покупка может быть записана в обоих
                  журналах. Не складывайте их без сверки.
                </p>
                <button
                  type="button"
                  onClick={() => setRepair(true)}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground"
                >
                  <Wrench className="h-4 w-4" /> Записать работу в журнал ТО
                </button>
                <h2 className="pt-2 text-sm font-semibold">Расходы в рейсах</h2>
                {data.expenses.length ? (
                  data.expenses.map((item) => (
                    <Card key={item.id}>
                      <div className="flex justify-between gap-2">
                        <p className="text-sm font-medium">{expenseTypeLabel(item.type)}</p>
                        <p className="shrink-0 text-sm font-semibold">{formatMoney(item.amount)}</p>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {formatDateShort(item.spentAt)}
                        {item.liters != null ? ` · ${item.liters} л` : ""}
                        {item.vendor ? ` · ${item.vendor}` : ""}
                        {item.note ? ` · ${item.note}` : ""}
                      </p>
                      <Link
                        className="mt-2 inline-block text-xs text-primary underline"
                        href={`/lm/routes/${encodeURIComponent(item.routeId)}`}
                      >
                        Открыть рейс
                      </Link>
                    </Card>
                  ))
                ) : (
                  <Hint>Расходов в сохранённых рейсах нет.</Hint>
                )}
                <h2 className="pt-2 text-sm font-semibold">Работы и покупки в журнале ТО</h2>
                {data.maintenance.length ? (
                  data.maintenance.map((work) => (
                    <Card key={work.id}>
                      <div className="flex justify-between gap-2">
                        <p className="text-sm font-medium">
                          {MAINTENANCE_TYPE_LABELS[work.type as MaintenanceType] || work.type}
                        </p>
                        <p className="shrink-0 text-sm font-semibold">
                          {work.cost == null ? "Сумма не указана" : formatMoney(work.cost)}
                        </p>
                      </div>
                      <p className="mt-1 break-words text-xs text-muted-foreground">
                        {work.description} · {formatDateShort(work.startedAt)}
                        {work.serviceName ? ` · ${work.serviceName}` : ""}
                      </p>
                    </Card>
                  ))
                ) : (
                  <Hint>Записей о работах пока нет.</Hint>
                )}
                {(data.truncated.expenses || data.truncated.maintenance || data.truncated.routes) && (
                  <p className="text-xs text-amber-500">
                    Показаны последние 100 записей каждого журнала; данные могут быть неполными.
                  </p>
                )}
              </div>
            )}
            {tab === "service" && vehicle && (
              <div className="space-y-3">
                <Card>
                  <p className="font-semibold">Сроки обслуживания</p>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <Fact
                      label="Следующее ТО"
                      value={vehicle.nextMaintenanceDate ? formatDateShort(vehicle.nextMaintenanceDate) : "Не указано"}
                    />
                    <Fact
                      label="Страховка"
                      value={vehicle.insuranceExpiry ? formatDateShort(vehicle.insuranceExpiry) : "Не указана"}
                    />
                    <Fact
                      label="Техосмотр"
                      value={vehicle.inspectionExpiry ? formatDateShort(vehicle.inspectionExpiry) : "Не указан"}
                    />
                    <Fact
                      label="Пробег"
                      value={vehicle.mileage == null ? "Не указан" : `${vehicle.mileage.toLocaleString("ru-RU")} км`}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setRepair(true)}
                    className="mt-3 min-h-[44px] w-full rounded-xl border border-border text-sm"
                  >
                    Записать работу
                  </button>
                </Card>
                <Card>
                  <p className="text-xs text-muted-foreground">
                    Документы хранятся только в этом браузере, не синхронизируются и могут пропасть при очистке данных.
                  </p>
                  <VehicleDocsPanel vehicleId={vehicle.id} vehicleLabel={vehicle.plate} />
                </Card>
              </div>
            )}
            {vehicle && (
              <>
                <AddVehicleDialog open={editing} onOpenChange={setEditing} vehicle={vehicle} onSubmit={saveVehicle} />
                <RepairForm
                  open={repair}
                  onOpenChange={setRepair}
                  vehicles={[{ id: vehicle.id, plate: vehicle.plate }]}
                  onSaved={reload}
                />
              </>
            )}
          </>
        ) : null}
      </div>
    </>
  )
}
