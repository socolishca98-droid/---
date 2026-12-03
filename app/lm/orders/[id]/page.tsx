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
  Check,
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
import { SendEmailDialog } from "@/components/orders/send-email-dialog"
import { OrderStatusChip } from "@/components/logist-mobile/order-card"
import { ConfirmSheet, Sheet } from "@/components/logist-mobile/sheet"
import { ActionButton, Card, ErrorState, ListSkeleton } from "@/components/logist-mobile/ui"
import { apiSend, useJsonApi } from "@/hooks/use-json-api"
import { useStaffSession } from "@/hooks/use-staff-session"
import {
  allowedOrderStatuses,
  orderStageLabel,
  orderStatusLabel,
  isOrderClosed,
  type OrderStatus,
} from "@/lib/orders/stages"
import {
  MOBILE_STAGE_TITLES,
  STATUS_CHANGE_HINTS,
  nextStep,
  orderChecks,
  orderSteps,
  progressLabel,
  type CheckFix,
} from "@/lib/logist-mobile/order-flow"
import { paymentTypeLabel } from "@/lib/payments/summary"
import { type MobileDriver, type MobileOrder, type MobileVehicle } from "@/lib/logist-mobile/types"
import {
  formatDateShort,
  formatDateTime,
  formatDeadline,
  formatMoney,
  formatWeightKg,
  mapsHref,
  routeMapsHref,
  shortCity,
  displayCity,
  shortRef,
  telHref,
  whatsappHref,
  orderHeaderSubtitle,
  clientContactLine,
} from "@/lib/logist-mobile/format"

const FINAL = ["delivered", "cancelled", "rejected", "expired"]

function isFinal(status: string): boolean {
  return FINAL.includes(status)
}

export default function LogistOrderPage() {
  const params = useParams<{ id: string }>()
  const orderId = params?.id
  const { user } = useStaffSession()

  const orderState = useJsonApi<{ order: MobileOrder }>(orderId ? `/api/orders/${orderId}` : null)
  const driversState = useJsonApi<{ drivers: MobileDriver[] }>(user ? "/api/drivers" : null)
  const vehiclesState = useJsonApi<{ vehicles: MobileVehicle[] }>(user ? "/api/vehicles" : null)

  const [busy, setBusy] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<OrderStatus | null>(null)
  const [assignOpen, setAssignOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)

  const order = orderState.data?.order ?? null
  const drivers = driversState.data?.drivers ?? []
  const vehicles = vehiclesState.data?.vehicles ?? []

  const driver = useMemo(
    () => drivers.find((item) => item.id === order?.assignedDriverId) ?? null,
    [drivers, order?.assignedDriverId]
  )
  const vehicle = useMemo(
    () => vehicles.find((item) => item.id === order?.assignedVehicleId) ?? null,
    [vehicles, order?.assignedVehicleId]
  )

  const step = order ? nextStep(order.status) : null
  const checks = order ? orderChecks(order) : []
  const transitions = order ? allowedOrderStatuses(order.status) : []
  const others = transitions.filter((item) => item !== step?.status && !["cancelled", "rejected"].includes(item))
  const closing = transitions.filter((item) => ["cancelled", "rejected"].includes(item))

  const steps = order ? orderSteps(order.status) : []
  const currentStep = steps.find((item) => item.state === "current")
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
    const result = await apiSend(`/api/orders/${orderId}`, "PATCH", { status: target })
    setBusy(null)
    setConfirm(null)

    if (!result.ok) {
      toast.error(result.error || "Не удалось изменить статус")
      return
    }
    // После смены сразу говорим, что делать дальше — чтобы не искать глазами
    const after = nextStep(target)
    toast.success(
      after
        ? `${orderStatusLabel(target)} · дальше: ${after.title.toLowerCase()}`
        : `${orderStatusLabel(target)} — работа закрыта`
    )
    orderState.reload()
  }

  async function assign(driverId: string | null, vehicleId: string | null) {
    if (!orderId) return
    // Подсказка в списке обещает «машина подставляется вместе с водителем»,
    // а на деле после выбора водителя машина оставалась пустой. Берём машину,
    // за которой водитель закреплён, если у заказа своей ещё нет.
    const picked = driverId ? drivers.find((item) => item.id === driverId) : null
    const resolvedVehicleId = vehicleId ?? picked?.vehicleId ?? null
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
    toast.success(
      driverId && resolvedVehicleId && !vehicleId
        ? "Назначение обновлено: водитель и его машина"
        : "Назначение обновлено"
    )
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
            {isFinal(order.status) ? (
              <Card className="border-success/25 bg-success/10">
                <p className="flex items-center gap-2 text-[15px] font-semibold text-success">
                  <CheckCircle2 className="h-4.5 w-4.5" />
                  Заказ закрыт: {orderStatusLabel(order.status).toLowerCase()}
                </p>
                <p className="mt-1 text-[13px] text-success/70">
                  Вернуть в работу можно из полной версии — на телефоне закрытые заказы не правят.
                </p>
              </Card>
            ) : step ? (
              <Card className="border-primary/25 bg-primary/[0.06]">
                <p className="text-[12px] uppercase tracking-wide text-primary/70">Что дальше</p>
                <p className="mt-1 text-[15px] font-semibold leading-snug text-foreground">{step.title}</p>
                <p className="mt-1 text-[13px] leading-relaxed text-foreground/90">{step.why}</p>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => setConfirm(step.status)}
                  className={`mt-3 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl text-[15px] font-semibold disabled:opacity-50 ${
                    step.tone === "success"
                      ? "bg-success/90 text-primary-foreground active:opacity-70-600"
                      : "bg-primary text-primary-foreground active:opacity-70"
                  }`}
                >
                  {step.tone === "success" ? <Check className="h-5 w-5" /> : null}
                  {step.title}
                </button>

                {others.length > 0 || closing.length > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setMoreOpen((value) => !value)}
                      aria-expanded={moreOpen}
                      className="mt-2 flex min-h-[40px] w-full items-center justify-center gap-1.5 text-[13px] font-medium text-muted-foreground active:text-foreground"
                    >
                      Другие действия
                      <ChevronDown className={`h-4 w-4 transition-transform ${moreOpen ? "rotate-180" : ""}`} />
                    </button>

                    {moreOpen ? (
                      <div className="mt-1 space-y-2 border-t border-border pt-3">
                        {others.map((item) => (
                          <button
                            key={item}
                            type="button"
                            disabled={busy !== null}
                            onClick={() => setConfirm(item)}
                            className="flex min-h-[44px] w-full items-center justify-between rounded-xl bg-secondary px-3.5 text-left text-[14px] text-foreground active:opacity-70 disabled:opacity-40"
                          >
                            {orderStatusLabel(item)}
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

            {/* 3. Этапы: где заказ сейчас */}
            <Card className="mt-3">
              {/* Заголовок и состояние — в две строки, а не по краям одной.
                  «Этап 1 из 6 · Ищем машину» не влезало рядом с «Ход заказа»
                  и обрезалось о край карточки: логист видел «Ищем машин». */}
              <div>
                <p className="text-[14px] font-semibold text-foreground">Ход заказа</p>
                <p className="mt-0.5 text-[12.5px] text-muted-foreground">{progressLabel(order.status)}</p>
              </div>
              <ol className="mt-3 flex items-center">
                {steps.map((item, index) => (
                  <li key={item.stage} className="flex flex-1 items-center last:flex-none">
                    <span
                      title={item.title}
                      aria-label={item.title}
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-[10px] ${
                        item.state === "done"
                          ? "border-primary/40 bg-primary/20 text-primary"
                          : item.state === "current"
                            ? "border-primary bg-primary text-primary-foreground"
                            : item.state === "closed"
                              ? "border-border bg-secondary text-muted-foreground"
                              : "border-border bg-card shadow-sm text-muted-foreground/80"
                      }`}
                    >
                      {item.state === "done" ? <Check className="h-3.5 w-3.5" /> : index + 1}
                    </span>
                    {index < 5 ? (
                      <span className={`h-px flex-1 ${item.state === "done" ? "bg-primary/40" : "bg-secondary"}`} />
                    ) : null}
                  </li>
                ))}
              </ol>
              <p className="mt-2.5 text-[12.5px] text-muted-foreground">
                {currentStep
                  ? `Этап «${currentStep.title}» — дальше: ${step ? step.title.toLowerCase() : "работа завершена"}`
                  : "Заказ закрыт — этапы пройдены"}
              </p>
            </Card>

            {/* 4. Клиент: звонок, WhatsApp, навигатор */}
            <Card className="mt-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-foreground">
                    {order.clientName?.trim() || "Клиент не указан"}
                  </p>
                  {/* Вторая строка — только когда есть что сказать. Раньше под
                      «Клиент не указан» стояло ещё «контакт не указан»: две
                      строки об одном и том же, и обе бесполезны. */}
                  <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                    {clientContactLine(order.clientName, order.clientContact)}
                  </p>
                </div>
                <OrderStatusChip status={order.status} />
              </div>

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
              <SendEmailDialog
                orderId={order.id}
                triggerLabel="Написать клиенту"
                triggerClassName="mt-2 flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 text-[13px] font-medium text-sky-300 active:opacity-70"
              />
              <Link
                href={`/lm/routes/manual?orderId=${order.id}`}
                className="mt-2 flex min-h-[44px] w-full items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-[13.5px] font-semibold text-amber-300 active:opacity-70"
              >
                Собрать маршрут →
              </Link>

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
                <Row
                  icon={<Banknote className="h-4 w-4" />}
                  label="Оплата"
                  value={order.isPaid ? "оплачен" : "не оплачен"}
                />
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
                  {closed ? null : (
                    <button
                      type="button"
                      onClick={() => setAssignOpen((value) => !value)}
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
                    <Row icon={<Package className="h-4 w-4" />} label="Рейс" value={`№ ${shortRef(order.routeId)}`} />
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

                {assignOpen ? (
                  <div className="mt-3 space-y-3 border-t border-border pt-3">
                    <p className="text-[12.5px] leading-relaxed text-muted-foreground">
                      Свободные водители сверху. Машина подставляется вместе с водителем, но её можно выбрать отдельно.
                    </p>
                    <div>
                      <p className="mb-1.5 text-[12.5px] text-muted-foreground">Водитель</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void assign(null, order.assignedVehicleId)}
                          className="rounded-md border border-border px-3 py-1.5 text-[13px] text-foreground/90"
                        >
                          снять
                        </button>
                        {[...drivers]
                          .sort((a, b) => Number(a.status === "offline") - Number(b.status === "offline"))
                          .map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => void assign(item.id, order.assignedVehicleId)}
                              className={`rounded-md border px-3 py-1.5 text-[13px] ${
                                item.id === order.assignedDriverId
                                  ? "border-primary/40 bg-primary/15 text-primary"
                                  : "border-border text-foreground"
                              }`}
                            >
                              {/* Имя, а не госномер: логист выбирает человека,
                                а номер машины он уже выбрал строкой ниже.
                                «Иванов · А421ВС750» читалось как «Иванов-машина». */}
                              {item.name}
                              {item.status === "offline" ? " · не на связи" : ""}
                            </button>
                          ))}
                      </div>
                    </div>

                    {order.assignedDriverId
                      ? (() => {
                          const assigned = drivers.find((item) => item.id === order.assignedDriverId)
                          const locked = Boolean(assigned?.vehicleId) && assigned?.vehicleId === order.assignedVehicleId
                          return (
                            <div className="flex items-center gap-2 rounded-xl border border-border bg-secondary/40 px-3 py-2">
                              <button
                                type="button"
                                onClick={() => void toggleDriverLock(order.assignedDriverId!)}
                                disabled={busy !== null}
                                aria-label={locked ? "Отвязать водителя от машины" : "Закрепить водителя за машиной"}
                                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                                  locked ? "bg-primary/20 text-primary" : "bg-secondary text-muted-foreground"
                                } disabled:opacity-50`}
                              >
                                {locked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
                              </button>
                              <p className="text-[12px] leading-snug text-muted-foreground">
                                {locked
                                  ? `Водитель закреплён за машиной: ${assigned?.name ?? "выбран"}. Нажмите замок, чтобы отвязать.`
                                  : "Замок закрепит водителя за этой машиной — в следующий раз он будет предложен с ней. Отвязать можно тем же замком."}
                              </p>
                            </div>
                          )
                        })()
                      : null}

                    <div>
                      <p className="mb-1.5 text-[12.5px] text-muted-foreground">Машина</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void assign(order.assignedDriverId, null)}
                          className="rounded-md border border-border px-3 py-1.5 text-[13px] text-foreground/90"
                        >
                          снять
                        </button>
                        {vehicles
                          .filter((item) => item.status !== "maintenance")
                          .map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => void assign(order.assignedDriverId, item.id)}
                              className={`rounded-md border px-3 py-1.5 text-[13px] ${
                                item.id === order.assignedVehicleId
                                  ? "border-primary/40 bg-primary/15 text-primary"
                                  : "border-border text-foreground"
                              }`}
                            >
                              {item.plate}
                            </button>
                          ))}
                      </div>
                    </div>
                    {busy === "assign" ? <p className="text-[12.5px] text-muted-foreground">Сохраняю…</p> : null}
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
          confirm
            ? // Кнопка «Взять в работу» открывала окно «Перевести в
              // “Согласование”?» — человек жал одно, а его спрашивали про
              // другое. Главный шаг подтверждаем его же словами.
              step && step.status === confirm
              ? `${step.title}?`
              : `Перевести в «${orderStatusLabel(confirm)}»?`
            : ""
        }
        description={confirm ? STATUS_CHANGE_HINTS[confirm] : undefined}
        confirmLabel="Да, перевести"
        tone={
          confirm && ["cancelled", "rejected"].includes(confirm)
            ? "danger"
            : confirm === "delivered"
              ? "success"
              : "primary"
        }
        busy={busy !== null}
        onConfirm={() => confirm && void changeStatus(confirm)}
        onClose={() => setConfirm(null)}
      />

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
    if (deadline) payload.deadline = new Date(`${deadline}T18:00:00`).toISOString()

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
