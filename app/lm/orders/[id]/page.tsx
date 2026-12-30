// app/lm/orders/[id]/page.tsx — карточка заказа, которая ведёт за руку.
//
// Порядок экрана повторяет порядок работы логиста:
//   1. «Что дальше» — один понятный шаг с объяснением; остальные переходы
//      спрятаны в «другие действия», чтобы не выбирать из семи равных кнопок;
//   2. «Что мешает» — подсказки с кнопкой «исправить» (нет водителя, цены,
//      телефона или срока): каждая подсказка — это тап, а не упрёк;
//   3. этапы — где заказ в процессе, словами;
//   4. клиент — звонок, WhatsApp, адрес в навигатор и копирование адреса;
//   5. груз, деньги, исполнение и назначение машины.
//
// Разрешённые переходы берутся из lib/orders/stages.ts (тот же источник правды,
// что и на сервере), а тексты шагов — из lib/logist-mobile/order-flow.ts.

"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { toast } from "sonner"
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Info,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  Pencil,
  Phone,
  Truck,
  User,
  Weight,
  Lock,
  Unlock,
} from "lucide-react"

import { LogistHeader } from "@/components/logist-mobile/app-header"
import { PaymentTermsDialog } from "@/components/payments/payment-terms-dialog"
import { ExperimentalLedger } from "@/components/payments/experimental-ledger"
import { DocumentDispatchHistory } from "@/components/orders/document-dispatch-history"
import { ManualOrderContact } from "./manual-contact"
import { OrderStatusChip } from "@/components/logist-mobile/order-card"
import { ConfirmSheet, Sheet } from "@/components/logist-mobile/sheet"
import { Card, ErrorState, ListSkeleton } from "@/components/logist-mobile/ui"
import { apiSend, useJsonApi } from "@/hooks/use-json-api"
import { useStaffSession } from "@/hooks/use-staff-session"
import {
  allowedOrderStatuses,
  normalizeOrderStatus,
  orderStageLabel,
  orderStatusLabel,
  isOrderClosed,
  type OrderStatus,
} from "@/lib/orders/stages"
import { STATUS_CHANGE_HINTS, nextOrderAction, orderChecks, type CheckFix } from "@/lib/logist-mobile/order-flow"
import { paymentOrderLabel, paymentTypeLabel } from "@/lib/payments/summary"
import { type MobileClient, type MobileDriver, type MobileOrder, type MobileVehicle } from "@/lib/logist-mobile/types"
import {
  formatDateShort,
  formatDateTime,
  formatDeadline,
  formatMoney,
  formatWeightKg,
  mapsHref,
  routeMapsHref,
  displayCity,
  shortRef,
  telHref,
  whatsappHref,
  orderHeaderSubtitle,
  clientContactLine,
} from "@/lib/logist-mobile/format"

export default function LogistOrderPage() {
  const params = useParams<{ id: string }>()
  const orderId = params?.id
  const { user, organization } = useStaffSession()

  const orderState = useJsonApi<{ order: MobileOrder }>(orderId ? `/api/orders/${orderId}` : null)
  const driversState = useJsonApi<{ drivers: MobileDriver[] }>(user ? "/api/drivers" : null)
  const vehiclesState = useJsonApi<{ vehicles: MobileVehicle[] }>(user ? "/api/vehicles" : null)

  const [busy, setBusy] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<OrderStatus | null>(null)
  const [assignOpen, setAssignOpen] = useState(false)
  const [agreementOpen, setAgreementOpen] = useState(false)
  const [paymentTermsOpen, setPaymentTermsOpen] = useState(false)
  const [draftDriverId, setDraftDriverId] = useState("")
  const [draftVehicleId, setDraftVehicleId] = useState("")
  const [moreOpen, setMoreOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [clientSelectOpen, setClientSelectOpen] = useState(false)
  const [clientQuery, setClientQuery] = useState("")
  const clientsState = useJsonApi<{ clients: MobileClient[] }>(
    clientSelectOpen ? `/api/clients?limit=100&search=${encodeURIComponent(clientQuery.trim())}` : null
  )
  const [copied, setCopied] = useState<string | null>(null)

  const order = orderState.data?.order ?? null
  const drivers = driversState.data?.drivers ?? []
  const vehicles = vehiclesState.data?.vehicles ?? []
  const draftDriver = drivers.find((item) => item.id === draftDriverId)
  const vehicleOwner = drivers.find((item) => item.vehicleId === draftVehicleId && item.id !== draftDriverId)
  const assignmentConflict =
    draftDriverId &&
    draftVehicleId &&
    (vehicleOwner
      ? `Машина закреплена за ${vehicleOwner.name}. Выберите другую машину или её водителя.`
      : draftDriver?.vehicleId && draftDriver.vehicleId !== draftVehicleId
        ? `Водитель закреплён за ${draftDriver.vehiclePlate || "другой машиной"}. Выберите его машину или измените закрепление в автопарке.`
        : null)

  const driver = useMemo(
    () => drivers.find((item) => item.id === order?.assignedDriverId) ?? null,
    [drivers, order?.assignedDriverId]
  )
  const vehicle = useMemo(
    () => vehicles.find((item) => item.id === order?.assignedVehicleId) ?? null,
    [vehicles, order?.assignedVehicleId]
  )

  const paymentTarget = useMemo(
    () =>
      order
        ? {
            id: order.id,
            clientName: order.clientName || "Клиент не указан",
            amount: order.agreedPrice ?? order.price ?? 0,
            paymentType: order.paymentType,
            vatType: order.vatType ?? null,
            deferredDays: order.deferredDays ?? 0,
            dueDate: order.dueDate,
          }
        : null,
    [order]
  )
  const action = order ? nextOrderAction(order) : null
  const checks = order ? orderChecks(order) : []
  const transitions = order ? allowedOrderStatuses(order.status) : []
  const currentStatus = normalizeOrderStatus(order?.status)
  const backwards: Partial<Record<OrderStatus, OrderStatus[]>> = {
    negotiation: ["search"],
    agreed: ["negotiation"],
    in_route: ["agreed"],
    documents: ["agreed", "in_route"],
    assigned: ["agreed", "in_route", "documents"],
    control: ["assigned"],
  }
  const others = transitions.filter((item) => currentStatus && backwards[currentStatus]?.includes(item))
  const closing = transitions.filter((item) => ["cancelled", "rejected", "expired"].includes(item))

  const deadline = formatDeadline(order?.deadline)
  // Закрытый заказ править нечем: «Изменить» рядом с «Отменить» на карточке
  // выполненного заказа читалось как «изменить сам факт доставки».
  const closed = order ? isOrderClosed(order.status) : false
  const clientPhone = order?.clientContact?.match(/\+?[\d\s()-]{10,}/)?.[0]?.trim() || null
  const tel = telHref(clientPhone)
  const wa = whatsappHref(clientPhone)
  const fromMaps = mapsHref(order?.routeFrom)
  const toMaps = mapsHref(order?.routeTo)
  const routeMaps = routeMapsHref(order?.routeFrom, order?.routeTo)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(null), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  async function changeStatus(target: OrderStatus) {
    if (!orderId) return
    setBusy(target)
    const result = await apiSend(`/api/orders/${orderId}`, "PATCH", {
      status: target,
      ...(target === "negotiation"
        ? { negotiationStatus: "in_progress" }
        : target === "search"
          ? { negotiationStatus: "new" }
          : {}),
    })
    setBusy(null)
    setConfirm(null)

    if (!result.ok) {
      toast.error(result.error || "Не удалось изменить статус")
      return
    }
    toast.success(`Статус заказа: ${orderStatusLabel(target)}`)
    orderState.reload()
  }

  async function chooseClient(clientId: string) {
    if (!orderId || busy) return
    setBusy("client")
    const result = await apiSend(`/api/orders/${orderId}/client`, "POST", { clientId })
    setBusy(null)
    if (!result.ok) {
      toast.error(result.error || "Не удалось привязать клиента")
      return
    }
    toast.success("Клиент привязан к заказу")
    setClientSelectOpen(false)
    orderState.reload()
  }

  async function assign(driverId: string | null, vehicleId: string | null) {
    if (!orderId || order?.routeId) return
    const resolvedVehicleId = vehicleId
    setBusy("assign")
    const result = await apiSend(`/api/orders/${orderId}`, "PATCH", {
      assignedDriverId: driverId ?? null,
      assignedVehicleId: resolvedVehicleId,
    })
    setBusy(null)
    if (!result.ok) {
      toast.error(result.error || "Не удалось назначить")
      return
    }
    toast.success("Назначение сохранено. Проверьте рейс после обновления.")
    setAssignOpen(false)
    orderState.reload()
  }

  /**
   * Закрепить водителя за машиной (или отвязать).
   *
   * Зачем замок: связь «водитель ↔ машина» уже живёт в базе (Driver.vehicleId),
   * но на экране её не было видно — инспектор каждый раз выбирал водителя
   * заново. Замок делает связь явной и постоянной: закрепил Иванова за
   * А421ВС750 — и в следующий раз он предлагается уже с этой машиной.
   *
   * Отвязать можно тем же замком: связь не прибита навсегда, водитель уходит
   * в отпуск или садится на другую машину — это нормально.
   */
  async function toggleDriverLock(driverId: string) {
    const driver = drivers.find((item) => item.id === driverId)
    if (!driver) return
    const locked = Boolean(driver.vehicleId) && driver.vehicleId === order?.assignedVehicleId
    // Закрепляем ровно за той машиной, что стоит в заказе; отвязка — в null.
    const nextVehicleId = locked ? null : (order?.assignedVehicleId ?? null)
    if (!locked && !nextVehicleId) {
      toast.error("Сначала выберите машину заказа — закрепить можно только за ней")
      return
    }
    setBusy("lock")
    const result = await apiSend(`/api/drivers/${driverId}`, "PATCH", { vehicleId: nextVehicleId })
    setBusy(null)
    if (!result.ok) {
      toast.error(result.error || "Не удалось изменить закрепление")
      return
    }
    toast.success(locked ? `${driver.name}: отвязан от машины` : `${driver.name}: закреплён за машиной`)
    driversState.reload()
    orderState.reload()
  }

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(key)
    } catch {
      toast.error("Не удалось скопировать")
    }
  }

  /** Куда ведёт подсказка «чего не хватает». */
  function applyFix(fix: CheckFix) {
    if (fix === "assign") {
      if (order?.routeId) {
        window.location.href = `/lm/routes/${encodeURIComponent(order.routeId)}`
        return
      }
      setDraftDriverId(order?.assignedDriverId ?? "")
      setDraftVehicleId(order?.assignedVehicleId ?? "")
      setAssignOpen(true)
      document.getElementById("assign-block")?.scrollIntoView({ behavior: "smooth", block: "start" })
      return
    }
    setEditOpen(true)
  }

  return (
    <>
      <LogistHeader
        title={
          order
            ? // На экране — город без уточнений в скобках: из
              // «Бугры г. (Всеволожский р-н, Бугровское с.п.)» получалось
              // «Бугровское с.п.)» с висящей скобкой
              `${displayCity(order.routeFrom)} → ${displayCity(order.routeTo)}`
            : "Заказ"
        }
        subtitle={
          order
            ? // Без клиента в шапке — только номер: «клиент не указан · № 4f2a»
              // дублировало строку в карточке клиента ниже, и на экране это
              // читалось как две разные проблемы.
              orderHeaderSubtitle(order.clientName, shortRef(order.id))
            : undefined
        }
        back
        userName={user?.name}
      />

      <div className="px-4 pt-4">
        {orderState.error ? (
          <ErrorState message={orderState.error} onRetry={orderState.reload} />
        ) : orderState.loading || !order ? (
          <ListSkeleton rows={4} />
        ) : (
          <>
            {/* 1. Что дальше — главное действие экрана */}
            {closed ? (
              <Card className="border-success/25 bg-success/10">
                <p className="flex items-center gap-2 text-[15px] font-semibold text-success">
                  <CheckCircle2 className="h-4.5 w-4.5" />
                  Заказ закрыт: {orderStatusLabel(order.status).toLowerCase()}
                </p>
                <p className="mt-1 text-[13px] text-success/70">
                  Закрытый заказ не переходит к следующим действиям автоматически.
                </p>
              </Card>
            ) : action ? (
              <Card className="border-primary/25 bg-primary/[0.06]">
                <p className="text-[12px] uppercase tracking-wide text-primary/70">Следующее действие</p>
                <p className="mt-1 text-[15px] font-semibold leading-snug text-foreground">{action.title}</p>
                <p className="mt-1 text-[13px] leading-relaxed text-foreground/90">{action.detail}</p>
                {action.kind === "build-route" || action.kind === "route" || action.kind === "documents" ? (
                  <Link
                    href={action.href}
                    className="mt-3 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 text-center text-[15px] font-semibold text-primary-foreground active:opacity-70"
                  >
                    {action.title} <ArrowRight className="h-4 w-4" />
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => {
                      if (action.kind === "start-negotiation") setConfirm("negotiation")
                      else if (action.kind === "agreement") setAgreementOpen(true)
                      else applyFix("assign")
                    }}
                    className="mt-3 flex min-h-[50px] w-full items-center justify-center rounded-xl bg-primary px-3 text-center text-[15px] font-semibold text-primary-foreground active:opacity-70 disabled:opacity-50"
                  >
                    {action.title}
                  </button>
                )}
                {action.kind === "documents" && order.routeId && (
                  <Link
                    href={`/lm/routes/${encodeURIComponent(order.routeId)}`}
                    className="mt-2 flex min-h-[44px] items-center justify-center rounded-xl border border-border text-[13px] font-semibold"
                  >
                    Открыть рейс и экипаж →
                  </Link>
                )}
                {action.kind === "documents" && transitions.includes("documents") && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => setConfirm("documents")}
                    className="mt-2 flex min-h-[44px] w-full items-center justify-center rounded-xl border border-border px-3 text-[13px] font-semibold disabled:opacity-50"
                  >
                    Далее: проверить экипаж →
                  </button>
                )}
                {action.kind === "route" && order.routeId && (
                  <>
                    {currentStatus === "documents" &&
                      order.assignedDriverId &&
                      order.assignedVehicleId &&
                      transitions.includes("assigned") && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => setConfirm("assigned")}
                          className="mt-2 min-h-[44px] w-full rounded-xl border border-border px-3 text-[13px] font-semibold disabled:opacity-50"
                        >
                          Подтвердить, что экипаж назначен →
                        </button>
                      )}
                    {currentStatus === "assigned" && transitions.includes("control") && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => setConfirm("control")}
                        className="mt-2 min-h-[44px] w-full rounded-xl border border-border px-3 text-[13px] font-semibold disabled:opacity-50"
                      >
                        Отметить, что машина в пути →
                      </button>
                    )}
                    {currentStatus === "control" && transitions.includes("delivered") && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => setConfirm("delivered")}
                        className="mt-2 min-h-[44px] w-full rounded-xl border border-border px-3 text-[13px] font-semibold disabled:opacity-50"
                      >
                        Подтвердить доставку заказа →
                      </button>
                    )}
                  </>
                )}
                {others.length > 0 || closing.length > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setMoreOpen((value) => !value)}
                      aria-expanded={moreOpen}
                      className="mt-2 flex min-h-[40px] w-full items-center justify-center gap-1.5 text-[13px] font-medium text-muted-foreground active:text-foreground"
                    >
                      Другие статусы
                      <ChevronDown className={`h-4 w-4 transition-transform ${moreOpen ? "rotate-180" : ""}`} />
                    </button>

                    {moreOpen ? (
                      <div className="mt-1 space-y-2 border-t border-border pt-3">
                        <p className="text-xs text-muted-foreground">
                          Смена статуса не отменяет рейс, назначение или отправку документов. Проверьте их отдельно.
                        </p>
                        {others.map((item) => (
                          <button
                            key={item}
                            type="button"
                            disabled={busy !== null}
                            onClick={() => setConfirm(item)}
                            className="flex min-h-[44px] w-full items-center justify-between rounded-xl bg-secondary px-3.5 text-left text-[14px] text-foreground active:opacity-70 disabled:opacity-40"
                          >
                            Вернуть статус: {orderStatusLabel(item)}
                            <ArrowRight className="h-4 w-4 text-muted-foreground" />
                          </button>
                        ))}
                        {closing.map((item) => (
                          <button
                            key={item}
                            type="button"
                            disabled={busy !== null}
                            onClick={() => setConfirm(item)}
                            className="flex min-h-[44px] w-full items-center justify-between rounded-xl bg-destructive/10 px-3.5 text-left text-[14px] text-destructive active:opacity-70 disabled:opacity-40"
                          >
                            {orderStatusLabel(item)}
                            <ArrowRight className="h-4 w-4 text-destructive/60" />
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </>
                ) : null}
              </Card>
            ) : null}

            {/* 2. Что мешает — каждая подсказка с кнопкой «исправить» */}
            {checks.length > 0 ? (
              <div className="mt-3 space-y-2">
                {checks.map((check) => (
                  <div
                    key={check.id}
                    className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 ${
                      check.tone === "warn" ? "border-warning/40 bg-warning/[0.07]" : "border-border bg-card shadow-sm"
                    }`}
                  >
                    {check.tone === "warn" ? (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                    ) : (
                      <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                    )}
                    <p
                      className={`flex-1 text-[13px] leading-snug ${check.tone === "warn" ? "text-warning" : "text-foreground/90"}`}
                    >
                      {check.text}
                    </p>
                    {check.fix ? (
                      <button
                        type="button"
                        onClick={() => applyFix(check.fix as CheckFix)}
                        className="shrink-0 rounded-lg bg-secondary px-2.5 py-1.5 text-[12.5px] font-medium text-foreground active:opacity-70"
                      >
                        Исправить
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}

            {/* Действия не считаются выполненными только по изменению статуса. */}
            <Card className="mt-3">
              <p className="text-[14px] font-semibold text-foreground">Дальнейшие действия</p>
              <div className="mt-2 space-y-2 text-[13px] leading-relaxed text-muted-foreground">
                <p>
                  <span className="font-semibold text-foreground">1. Согласование.</span>{" "}
                  {order.agreedPrice != null
                    ? `Зафиксированная цена: ${formatMoney(order.agreedPrice)}.`
                    : "Уточните цену и условия у клиента; результат фиксируется отдельно."}
                </p>
                <p>
                  <span className="font-semibold text-foreground">2. Рейс и водитель.</span>{" "}
                  {order.routeId
                    ? "Откройте рейс и проверьте машину и водителя."
                    : "Соберите рейс после согласования и выберите экипаж."}
                </p>
                <p>
                  <span className="font-semibold text-foreground">3. Документы.</span> Проверьте бланки и отдельно
                  отметьте отправку — статус заказа её не подтверждает.
                </p>
                <p>
                  <span className="font-semibold text-foreground">4. Исполнение.</span> Следите за рейсом и
                  подтверждайте доставку после выгрузки.
                </p>
              </div>
            </Card>

            {/* 4. Клиент: звонок, WhatsApp, навигатор */}
            <Card className="mt-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-foreground">
                    {order.clientName?.trim() || "Клиент не указан"}
                  </p>
                  {order.clientKind === "individual" && (
                    <p className="mt-1 text-xs font-semibold text-primary">Физическое лицо</p>
                  )}
                  {/* Вторая строка — только когда есть что сказать. Раньше под
                      «Клиент не указан» стояло ещё «контакт не указан»: две
                      строки об одном и том же, и обе бесполезны. */}
                  <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                    {clientContactLine(order.clientName, order.clientContact)}
                  </p>
                </div>
                <OrderStatusChip status={order.status} />
              </div>

              {user?.id && organization?.id && (
                <ManualOrderContact key={`${organization.id}:${user.id}:${order.id}`} orderId={order.id} />
              )}
              {!order.clientId ? (
                <button
                  type="button"
                  className="mt-2 text-sm font-medium text-primary underline"
                  onClick={() => {
                    setClientQuery("")
                    setClientSelectOpen(true)
                  }}
                >
                  Выбрать карточку клиента
                </button>
              ) : null}
              <div className="mt-3 grid grid-cols-2 gap-2">
                {tel ? (
                  <a
                    href={tel}
                    className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-success/15 text-[14px] font-medium text-success active:opacity-70"
                  >
                    <Phone className="h-4 w-4" /> Позвонить
                  </a>
                ) : null}
                {wa ? (
                  <a
                    href={wa}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-secondary text-[14px] font-medium text-foreground active:opacity-70"
                  >
                    <MessageCircle className="h-4 w-4" /> WhatsApp
                  </a>
                ) : null}
              </div>

              <div className="mt-2 grid grid-cols-2 gap-2">
                <Link
                  href={`/lm/orders/${order.id}/doc?type=invoice`}
                  className="flex min-h-[42px] items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-[13px] font-medium text-amber-300 active:opacity-70"
                >
                  Счёт (PDF)
                </Link>
                <Link
                  href={`/lm/orders/${order.id}/doc?type=act`}
                  className="flex min-h-[42px] items-center justify-center rounded-xl border border-border bg-background text-[13px] font-medium text-foreground active:opacity-70"
                >
                  Акт (PDF)
                </Link>
              </div>
              <DocumentDispatchHistory key={order.id} orderId={order.id} />
              {currentStatus === "agreed" && !order.routeId && (
                <Link
                  href={`/lm/routes/manual?orderId=${encodeURIComponent(order.id)}`}
                  className="mt-2 flex min-h-[44px] w-full items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-[13.5px] font-semibold text-amber-300 active:opacity-70"
                >
                  Собрать рейс с этим заказом →
                </Link>
              )}

              <div className="mt-3 space-y-2 border-t border-border pt-3">
                <AddressRow
                  label="Откуда"
                  address={order.routeFrom}
                  maps={fromMaps}
                  copied={copied === "from"}
                  onCopy={() => void copy(order.routeFrom, "from")}
                />
                <AddressRow
                  label="Куда"
                  address={order.routeTo}
                  maps={toMaps}
                  copied={copied === "to"}
                  onCopy={() => void copy(order.routeTo, "to")}
                />
                <div className="border-t border-border pt-3">
                  {routeMaps ? (
                    <a
                      href={routeMaps}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-chart-2/15 text-[14px] font-medium text-chart-2 active:opacity-70-2/25"
                    >
                      <Navigation className="h-4 w-4" /> Маршрут в навигаторе
                    </a>
                  ) : null}
                  {order.distance ? (
                    <p className="mt-1.5 text-[12.5px] text-muted-foreground">Расстояние: {order.distance} км</p>
                  ) : null}
                </div>
              </div>
            </Card>

            {/* 5. Груз и деньги */}
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <Card>
                <p className="text-[12px] text-muted-foreground">Цена</p>
                {/* В списке такой заказ подписан «цена не задана», а здесь
                    показывался «0 ₽» — как будто перевозка бесплатная. */}
                <p className="mt-0.5 text-[16px] font-semibold text-foreground">
                  {order.agreedPrice || order.price ? formatMoney(order.agreedPrice ?? order.price) : "не задана"}
                </p>
                {order.paymentType ? (
                  <p className="mt-0.5 text-[12px] text-muted-foreground">{paymentTypeLabel(order.paymentType)}</p>
                ) : null}
                {closed ? null : (
                  <button
                    type="button"
                    onClick={() => setEditOpen(true)}
                    className="mt-1.5 inline-flex items-center gap-1 text-[12px] font-medium text-primary"
                  >
                    <Pencil className="h-3 w-3" /> Изменить
                  </button>
                )}
              </Card>
              <Card>
                <p className="text-[12px] text-muted-foreground">Срок выгрузки</p>
                <p
                  className={`mt-0.5 text-[16px] font-semibold ${
                    deadline.overdue ? "text-destructive" : deadline.soon ? "text-warning" : "text-foreground"
                  }`}
                >
                  {deadline.text}
                </p>
                <p className="mt-0.5 text-[12px] text-muted-foreground">{formatDateShort(order.deadline)}</p>
                {/* Просроченный срок у заказа в работе — не «поломка экрана»,
                    а то, что логисту надо решать: поправить срок или закрыть
                    заказ. Пишем это словами, а не оставляем красное число. */}
                {!closed && deadline.overdue ? (
                  <p className="mt-1 text-[11.5px] leading-snug text-destructive/90">
                    Срок прошёл, а заказ ещё в работе — поправьте срок или закройте заказ
                  </p>
                ) : null}
                {closed ? null : (
                  <button
                    type="button"
                    onClick={() => setEditOpen(true)}
                    className="mt-1.5 inline-flex items-center gap-1 text-[12px] font-medium text-primary"
                  >
                    <Pencil className="h-3 w-3" /> Изменить
                  </button>
                )}
              </Card>
            </div>

            <button
              type="button"
              onClick={() => setPaymentTermsOpen(true)}
              className="mt-2 min-h-[44px] w-full rounded-xl border border-border bg-card px-3 text-[13px] font-semibold text-foreground"
            >
              Условия оплаты: форма, НДС и срок →
            </button>

            <ExperimentalLedger key={order.id} orderId={order.id} />

            <Card className="mt-3">
              <div className="space-y-2.5 text-[13.5px]">
                <Row icon={<Package className="h-4 w-4" />} label="Груз" value={order.cargoType || "—"} />
                <Row icon={<Weight className="h-4 w-4" />} label="Вес" value={formatWeightKg(order.weight)} />
                {order.volume ? (
                  <Row icon={<Package className="h-4 w-4" />} label="Объём" value={`${order.volume} м³`} />
                ) : null}
                {order.requirements ? (
                  <Row icon={<ClipboardList className="h-4 w-4" />} label="Требования" value={order.requirements} />
                ) : null}
                <Row
                  icon={<CalendarClock className="h-4 w-4" />}
                  label="Создан"
                  value={formatDateTime(order.createdAt)}
                />
                <Row icon={<Banknote className="h-4 w-4" />} label="Оплата" value={paymentOrderLabel(order)} />
                <Row icon={<Package className="h-4 w-4" />} label="Этап" value={orderStageLabel(order.status)} />
              </div>
            </Card>

            {/* 6. Исполнение: водитель, машина, рейс */}
            <div id="assign-block" className="mt-3">
              <Card>
                <div className="flex items-center justify-between">
                  <p className="text-[14px] font-semibold text-foreground">Исполнение</p>
                  {/* «Изменить» рядом с «Отменить» не говорило, что именно
                    меняется. Здесь меняется только исполнитель — так и пишем;
                    у закрытого заказа менять нечего. */}
                  {closed ? null : order.routeId ? (
                    <Link
                      href={`/lm/routes/${encodeURIComponent(order.routeId)}`}
                      className="text-[13px] font-medium text-primary"
                    >
                      Открыть рейс
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (!assignOpen) {
                          setDraftDriverId(order.assignedDriverId ?? "")
                          setDraftVehicleId(order.assignedVehicleId ?? "")
                        }
                        setAssignOpen((value) => !value)
                      }}
                      className="text-[13px] font-medium text-primary"
                    >
                      {assignOpen
                        ? "Закрыть"
                        : order.assignedDriverId || order.assignedVehicleId
                          ? "Заменить"
                          : "Назначить"}
                    </button>
                  )}
                </div>

                <div className="mt-2.5 space-y-2 text-[13.5px]">
                  <Row
                    icon={<User className="h-4 w-4" />}
                    label="Водитель"
                    value={driver?.name || (order.assignedDriverId ? "назначен" : "не назначен")}
                  />
                  <Row
                    icon={<Truck className="h-4 w-4" />}
                    label="Машина"
                    value={vehicle?.plate || (order.assignedVehicleId ? "назначена" : "не назначена")}
                  />
                  {order.routeId ? (
                    <>
                      <Row icon={<Package className="h-4 w-4" />} label="Рейс" value={`№ ${shortRef(order.routeId)}`} />
                      <p className="text-xs text-muted-foreground">
                        Для изменения экипажа откройте рейс: данные заказа могут отличаться от данных рейса.
                      </p>
                    </>
                  ) : null}
                </div>

                {driver?.phone ? (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <a
                      href={telHref(driver.phone) || "#"}
                      className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-secondary text-[14px] font-medium text-foreground active:opacity-70"
                    >
                      <Phone className="h-4 w-4" /> Водителю
                    </a>
                    <Link
                      href={`/lm/chat/${driver.id}`}
                      className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-secondary text-[14px] font-medium text-foreground active:opacity-70"
                    >
                      <MessageCircle className="h-4 w-4" /> В чат
                    </Link>
                  </div>
                ) : null}

                {assignOpen && !order.routeId ? (
                  <div className="mt-3 space-y-3 border-t border-border pt-3">
                    <p className="text-[12.5px] leading-relaxed text-muted-foreground">
                      Выберите водителя и машину, затем сохраните вместе. Если за водителем закреплена машина, она
                      подставится для проверки.
                    </p>
                    {driversState.error || vehiclesState.error ? (
                      <ErrorState
                        message={driversState.error || vehiclesState.error || "Ошибка загрузки экипажа"}
                        onRetry={() => {
                          driversState.reload()
                          vehiclesState.reload()
                        }}
                      />
                    ) : driversState.loading || vehiclesState.loading ? (
                      <p className="text-xs text-muted-foreground">Загружаем водителей и машины…</p>
                    ) : (
                      <>
                        <label className="block text-[12.5px] text-muted-foreground">
                          Водитель
                          <select
                            value={draftDriverId}
                            onChange={(e) => {
                              const id = e.target.value
                              setDraftDriverId(id)
                              const selected = drivers.find((d) => d.id === id)
                              if (selected?.vehicleId) setDraftVehicleId(selected.vehicleId)
                            }}
                            className={`${inputClass} mt-1`}
                          >
                            <option value="">Не выбран</option>
                            {[...drivers]
                              .sort((a, b) => Number(a.status === "offline") - Number(b.status === "offline"))
                              .map((item) => (
                                <option key={item.id} value={item.id}>
                                  {item.name}
                                  {item.vehiclePlate ? ` · ${item.vehiclePlate}` : ""}
                                  {item.status === "offline" ? " · не на связи" : ""}
                                </option>
                              ))}
                          </select>
                        </label>
                        <label className="block text-[12.5px] text-muted-foreground">
                          Машина
                          <select
                            value={draftVehicleId}
                            onChange={(e) => setDraftVehicleId(e.target.value)}
                            className={`${inputClass} mt-1`}
                          >
                            <option value="">Не выбрана</option>
                            {vehicles
                              .filter((item) => item.status !== "maintenance" || item.id === draftVehicleId)
                              .map((item) => (
                                <option key={item.id} value={item.id}>
                                  {item.plate}
                                  {item.status === "maintenance" ? " · ремонт" : ""}
                                </option>
                              ))}
                          </select>
                        </label>
                        {assignmentConflict && <p className="text-xs text-warning">{assignmentConflict}</p>}
                        {Boolean(draftDriverId) !== Boolean(draftVehicleId) && (
                          <p className="text-xs text-warning">Для назначения выберите и водителя, и машину.</p>
                        )}
                        <button
                          type="button"
                          disabled={
                            busy !== null ||
                            Boolean(assignmentConflict) ||
                            Boolean(draftDriverId) !== Boolean(draftVehicleId)
                          }
                          onClick={() => void assign(draftDriverId || null, draftVehicleId || null)}
                          className="min-h-[48px] w-full rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                        >
                          {busy === "assign" ? "Сохраняю…" : "Сохранить назначение"}
                        </button>
                      </>
                    )}
                    {order.assignedDriverId && order.assignedVehicleId ? (
                      <button
                        type="button"
                        onClick={() => void toggleDriverLock(order.assignedDriverId!)}
                        disabled={busy !== null}
                        className="flex min-h-[44px] items-center gap-2 text-xs text-muted-foreground underline underline-offset-2"
                      >
                        {drivers.find((d) => d.id === order.assignedDriverId)?.vehicleId === order.assignedVehicleId ? (
                          <Unlock className="h-4 w-4" />
                        ) : (
                          <Lock className="h-4 w-4" />
                        )}{" "}
                        Изменить постоянное закрепление водителя за машиной
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </Card>
            </div>

            <Link
              href={`/orders/${order.id}`}
              className="mt-3 block rounded-xl border border-border bg-card shadow-sm/60 px-4 py-3 text-center text-[13px] text-muted-foreground"
            >
              Открыть в полной версии
            </Link>
          </>
        )}
      </div>

      {/* Подтверждение перехода — словами о последствиях, а не «изменить статус?» */}
      <ConfirmSheet
        open={confirm !== null}
        title={
          confirm === "documents" && currentStatus === "in_route"
            ? "Перейти к проверке экипажа?"
            : confirm === "negotiation" && currentStatus === "search"
              ? "Начать согласование?"
              : confirm
                ? `Изменить статус на «${orderStatusLabel(confirm)}»?`
                : ""
        }
        description={confirm ? STATUS_CHANGE_HINTS[confirm] : undefined}
        confirmLabel="Да, перевести"
        tone={
          confirm && ["cancelled", "rejected", "expired"].includes(confirm)
            ? "danger"
            : confirm === "delivered"
              ? "success"
              : "primary"
        }
        busy={busy !== null}
        onConfirm={() => confirm && void changeStatus(confirm)}
        onClose={() => setConfirm(null)}
      />

      <Sheet
        open={clientSelectOpen}
        title="Выберите клиента"
        description="Проверьте имя, ИНН и телефон: похожие названия не означают одного клиента."
        onClose={() => setClientSelectOpen(false)}
      >
        <input
          aria-label="Поиск клиента"
          value={clientQuery}
          onChange={(event) => setClientQuery(event.target.value)}
          placeholder="Имя, ИНН или телефон"
          className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm"
        />
        <div className="mt-3 max-h-64 space-y-2 overflow-y-auto">
          {clientsState.loading ? (
            <p className="text-sm">Загрузка…</p>
          ) : clientsState.error ? (
            <p className="text-sm text-destructive">{clientsState.error}</p>
          ) : (clientsState.data?.clients ?? []).length === 0 ? (
            <p className="text-sm">Клиенты не найдены</p>
          ) : (
            (clientsState.data?.clients ?? []).map((client) => (
              <button
                key={client.id}
                type="button"
                disabled={busy !== null}
                onClick={() => void chooseClient(client.id)}
                className="block w-full rounded-xl border border-border p-3 text-left text-sm"
              >
                <span className="font-semibold">{client.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {[client.inn ? `ИНН ${client.inn}` : null, client.phone].filter(Boolean).join(" · ") ||
                    "ИНН и телефон не указаны — проверьте клиента"}
                </span>
              </button>
            ))
          )}
        </div>
      </Sheet>

      <PaymentTermsDialog
        open={paymentTermsOpen}
        onOpenChange={setPaymentTermsOpen}
        target={paymentTarget}
        onSaved={orderState.reload}
      />

      {order && agreementOpen && (
        <AgreementSheet
          order={order}
          onClose={() => setAgreementOpen(false)}
          onSaved={() => {
            setAgreementOpen(false)
            orderState.reload()
          }}
        />
      )}

      {/* Быстрая правка: цена, телефон клиента и срок — то, из-за чего заказ стоит */}
      {order ? (
        <EditSheet
          key={editOpen ? "open" : "closed"}
          open={editOpen}
          order={order}
          onClose={() => setEditOpen(false)}
          onSaved={() => {
            setEditOpen(false)
            orderState.reload()
          }}
        />
      ) : null}
    </>
  )
}

function AddressRow({
  label,
  address,
  maps,
  copied,
  onCopy,
}: {
  label: string
  address: string
  maps: string | null
  copied: boolean
  onCopy: () => void
}) {
  return (
    <div>
      <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
        <MapPin className="h-3.5 w-3.5" /> {label}
      </p>
      {/* Адрес на всю ширину: он должен читаться целиком, а кнопки — под ним */}
      <p className="mt-0.5 text-[14px] leading-snug text-foreground">{address}</p>
      <div className="mt-1.5 flex gap-1.5">
        <button
          type="button"
          onClick={onCopy}
          aria-label={`Скопировать адрес: ${label}`}
          className="flex h-9 items-center rounded-lg bg-secondary px-3 text-[12.5px] font-medium text-foreground active:opacity-70"
        >
          {copied ? "Скопировано" : "Копировать"}
        </button>
        {maps ? (
          <a
            href={maps}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Открыть в навигаторе: ${label}`}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-chart-2/15 px-3 text-[12.5px] font-medium text-chart-2 active:opacity-70-2/25"
          >
            <Navigation className="h-3.5 w-3.5" /> Навигатор
          </a>
        ) : null}
      </div>
    </div>
  )
}

/** Согласие клиента — явное действие; сумма сохраняется вместе со статусом. */
function AgreementSheet({ order, onClose, onSaved }: { order: MobileOrder; onClose: () => void; onSaved: () => void }) {
  const [amount, setAmount] = useState(String(order.agreedPrice ?? order.price ?? ""))
  const [withoutPrice, setWithoutPrice] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  async function save() {
    const number = Number(amount)
    if (!withoutPrice && (!amount || !Number.isSafeInteger(number) || number <= 0 || number > 2147483647)) {
      setError("Укажите целую сумму от 1 до 2 147 483 647 ₽ или выберите «Цена ещё не определена».")
      return
    }
    setSaving(true)
    const result = await apiSend(`/api/orders/${encodeURIComponent(order.id)}`, "PATCH", {
      status: "agreed",
      negotiationStatus: "agreed",
      ...(withoutPrice ? { agreedPrice: null } : { agreedPrice: number }),
    })
    setSaving(false)
    if (!result.ok) {
      setError(result.error || "Не удалось сохранить согласование")
      return
    }
    toast.success("Договорённость сохранена. Теперь можно собрать рейс.")
    onSaved()
  }
  return (
    <Sheet
      open
      title="Зафиксировать согласование"
      description="Подтвердите только после согласия клиента. Данные сохранятся в заказе; письмо клиенту автоматически не отправляется."
      onClose={onClose}
    >
      <label className="block text-[13px] text-muted-foreground">
        Согласованная цена, ₽
        <input
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value.replace(/[^\d]/g, ""))
            setError("")
          }}
          disabled={withoutPrice}
          inputMode="numeric"
          placeholder="Например, 45 000"
          className={`${inputClass} mt-1 disabled:opacity-50`}
        />
      </label>
      <label className="mt-3 flex min-h-[44px] items-center gap-2 text-[13px] text-foreground">
        <input
          type="checkbox"
          checked={withoutPrice}
          onChange={(e) => {
            setWithoutPrice(e.target.checked)
            setError("")
          }}
          className="h-4 w-4"
        />{" "}
        Цена ещё не определена
      </label>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        Форму оплаты, НДС и отсрочку можно уточнить в условиях оплаты заказа. Без цены стоимость рейса и документы могут
        быть неполными.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => void save()}
        disabled={saving}
        className="mt-3 min-h-[50px] w-full rounded-xl bg-primary px-3 font-semibold text-primary-foreground disabled:opacity-50"
      >
        {saving ? "Сохраняю…" : "Сохранить согласование"}
      </button>
    </Sheet>
  )
}

/** Шторка правки: цена, телефон клиента, срок. Сохраняем только изменённое. */
function EditSheet({
  open,
  order,
  onClose,
  onSaved,
}: {
  open: boolean
  order: MobileOrder
  onClose: () => void
  onSaved: () => void
}) {
  const [price, setPrice] = useState(String(order.agreedPrice ?? order.price ?? ""))
  const [contact, setContact] = useState(order.clientContact ?? "")
  const [deadline, setDeadline] = useState(order.deadline ? new Date(order.deadline).toISOString().slice(0, 10) : "")
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    const payload: Record<string, unknown> = {
      clientContact: contact.trim(),
    }
    const priceValue = price.replace(/[^\d]/g, "")
    if (priceValue) payload.price = Number(priceValue)
    payload.deadline = deadline ? new Date(`${deadline}T18:00:00`).toISOString() : null

    const result = await apiSend(`/api/orders/${order.id}`, "PATCH", payload)
    setSaving(false)

    if (!result.ok) {
      toast.error(result.error || "Не удалось сохранить")
      return
    }
    toast.success("Заказ обновлён")
    onSaved()
  }

  return (
    <Sheet
      open={open}
      title="Уточнить заказ"
      description="Заполните то, чего не хватает: цена, телефон клиента, срок выгрузки."
      onClose={onClose}
    >
      <div className="space-y-2.5">
        <label className="block">
          <span className="mb-1.5 block text-[12.5px] text-muted-foreground">Цена, ₽</span>
          <input
            value={price}
            onChange={(event) => setPrice(event.target.value.replace(/[^\d]/g, ""))}
            inputMode="numeric"
            placeholder="Сумма"
            className={inputClass}
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[12.5px] text-muted-foreground">Телефон клиента</span>
          <input
            value={contact}
            onChange={(event) => setContact(event.target.value)}
            inputMode="tel"
            placeholder="Имя и телефон для связи"
            className={inputClass}
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[12.5px] text-muted-foreground">Выгрузить до</span>
          <input
            type="date"
            value={deadline}
            onChange={(event) => setDeadline(event.target.value)}
            className={`${inputClass} [color-scheme:dark]`}
          />
        </label>
      </div>

      <button
        type="button"
        disabled={saving}
        onClick={() => void save()}
        className="mt-3 flex min-h-[50px] w-full items-center justify-center rounded-xl bg-primary text-[15px] font-semibold text-primary-foreground active:opacity-70 disabled:opacity-50"
      >
        {saving ? "Сохраняю…" : "Сохранить"}
      </button>
    </Sheet>
  )
}

const inputClass =
  "min-h-[48px] w-full rounded-xl border border-border bg-card px-3.5 text-[15px] text-foreground placeholder:text-muted-foreground/80 focus:border-primary/50 focus:outline-none"

function Row({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="mt-0.5 shrink-0 text-muted-foreground">{icon}</span>
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="ml-auto min-w-0 text-right text-foreground">{value}</span>
    </div>
  )
}
