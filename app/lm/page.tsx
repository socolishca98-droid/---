// app/lm/page.tsx — главный экран мобильной панели (логист и админ).
//
// Задача 2 чек-листа: экран отвечает на один вопрос — «что сделать сейчас».
// Порядок блоков именно такой:
//   1. Дела (только то, что требует решения, и только если оно есть);
//   2. четыре цифры — общая картина;
//   3. одно главное действие и два быстрых перехода;
//   4. два коротких списка: что подгорает и что едет.
//
// Убрано лишнее: блок «Администрирование» (он в «Ещё»), «Свежие заказы»
// (дублируют вкладку «Заказы») и подсказка про полную версию (тоже в «Ещё»).
// Экраны админа и логиста совпадают: и данные, и права проверяет API.

"use client"

import Link from "next/link"
import { useState, type ComponentType } from "react"
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  FileText,
  Package,
  Plus,
  Route as RouteIcon,
  Truck,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react"

import { AnimatedNumber } from "@/components/visual/animated-number"

import { LogistHeader } from "@/components/logist-mobile/app-header"
import { OrderCard } from "@/components/logist-mobile/order-card"
import { PullToRefresh } from "@/components/logist-mobile/pull-to-refresh"
import { EmptyState, ErrorState, KpiCard, ListSkeleton, SectionTitle } from "@/components/logist-mobile/ui"
import { useJsonApi } from "@/hooks/use-json-api"
import { useStaffSession } from "@/hooks/use-staff-session"
import {
  ATTENTION_STATUSES,
  ROUTE_STATUS_META,
  type MobileDriver,
  type MobileOrder,
  type MobileRoute,
} from "@/lib/logist-mobile/types"
import { formatDateShort, formatDeadline, plural, routeTitle, shortRef } from "@/lib/logist-mobile/format"
import { overdueHomePayments, routesWithDocumentIssues, type HomePayment } from "@/lib/logist-mobile/home-attention"

/**
 * Ответ дежурного — только то, что нужно главному экрану: работает ли он,
 * есть ли что смотреть и одной фразой что именно.
 */
/** Строка «что сделать» — показываем только когда есть что делать */
interface HomeAction {
  key: string
  href: string
  icon: ComponentType<{ className?: string }>
  /** Готовая фраза: «2 заявки на доступ» — для aria-label */
  title: string
  hint: string
  tone: "danger" | "warn" | "default"
  /** Число — крупной цифрой на плитке */
  count: number
  /** Подпись под цифрой: «заказов просрочено» */
  caption: string
  details?: Array<{ id: string; href: string; title: string; detail: string }>
  detailsLabel?: string
  disclaimer?: string
}

export default function LogistHomePage() {
  const { user, isLoading: sessionLoading } = useStaffSession()
  // Дежурный смотрит биржу сам; главный экран лишь показывает, есть ли от него
  // что-то новое. Никаких сканов здесь — только накопленное состояние.

  const orders = useJsonApi<{ orders: MobileOrder[] }>(user ? "/api/orders?limit=200" : null)
  // includeClosed=1: завершённые рейсы нужны для пункта «рейс закрыт, а для
  // документов не хватает данных» — без флага API отрезает их из списка.
  const routes = useJsonApi<{ routes: MobileRoute[]; hasMore?: boolean }>(
    user ? "/api/routes?limit=50&includeClosed=1" : null
  )
  const payments = useJsonApi<{ orders: HomePayment[] }>(user ? "/api/payments?tab=overdue" : null)
  const [openAction, setOpenAction] = useState<string | null>(null)
  const drivers = useJsonApi<{ drivers: MobileDriver[] }>(user ? "/api/drivers" : null)
  // Заявки на доступ видят и логист, и админ — решение принимает API (пункт 2.4)
  const staff = useJsonApi<{ pendingCount: number }>(user ? "/api/auth/users?status=pending&pageSize=1" : null)

  const orderList = orders.data?.orders ?? []
  const routeList = routes.data?.routes ?? []
  const driverList = drivers.data?.drivers ?? []
  const pendingCount = staff.data?.pendingCount ?? 0

  const activeOrders = orderList.filter(
    (order) => !["delivered", "cancelled", "rejected", "expired"].includes(order.status)
  )
  const overdueOrders = activeOrders.filter((order) => formatDeadline(order.deadline).overdue)
  const attentionOrders = activeOrders
    .filter((order) => ATTENTION_STATUSES.includes(order.status) || formatDeadline(order.deadline).overdue)
    .sort((a, b) => {
      const aTime = a.deadline ? new Date(a.deadline).getTime() : Number.MAX_SAFE_INTEGER
      const bTime = b.deadline ? new Date(b.deadline).getTime() : Number.MAX_SAFE_INTEGER
      return aTime - bTime
    })
  const unassignedOrders = activeOrders.filter((order) => !order.assignedDriverId)

  const activeRoutes = routeList.filter((route) => !["completed", "cancelled"].includes(route.status))
  const routesWithoutDriver = activeRoutes.filter((route) => !route.driver)
  const freeDrivers = driverList.filter((driver) => driver.status === "available")

  // Показываем проверку данных, не утверждая, что документы не выданы.
  // На главном экране API отдаёт до 50 последних рейсов; при неполной выборке
  // явно указываем её границу и не выдаём цифру за итог всей истории.
  const routesAwaitingDocuments = routesWithDocumentIssues(routeList)
  const overduePayments = overdueHomePayments(payments.data?.orders ?? [])
  const overduePaymentsSum = overduePayments.reduce((sum, order) => sum + order.amount, 0)

  const loading = sessionLoading || orders.loading || routes.loading || drivers.loading || payments.loading
  const routesLoading = sessionLoading || routes.loading
  const driversLoading = sessionLoading || drivers.loading
  const ordersLoading = sessionLoading || orders.loading
  const paymentsLoading = sessionLoading || payments.loading
  const anyError = orders.error || routes.error || drivers.error || payments.error
  const staffLoading = sessionLoading || staff.loading

  // «Сделать сейчас»: сначала то, что остановит работу (просрочка, заявки),
  // потом то, что нужно распределить. Пустые пункты не показываем.
  const actions: HomeAction[] = (
    [
      {
        key: "pending",
        href: "/lm/users",
        icon: UserPlus,
        title: `${pendingCount} ${plural(pendingCount, ["заявка", "заявки", "заявок"])} на доступ`,
        hint: "ждут одобрения",
        tone: "warn",
        count: pendingCount,
        caption: `${plural(pendingCount, ["заявка", "заявки", "заявок"])} на доступ`,
      },
      {
        key: "overdue",
        href: "/lm/orders",
        icon: AlertTriangle,
        title: `${overdueOrders.length} ${plural(overdueOrders.length, ["заказ", "заказа", "заказов"])} ${plural(overdueOrders.length, ["просрочен", "просрочено", "просрочено"])}`,
        hint: "срок уже прошёл",
        tone: "danger",
        count: overdueOrders.length,
        caption: `${plural(overdueOrders.length, ["заказ", "заказа", "заказов"])} ${plural(overdueOrders.length, ["просрочен", "просрочено", "просрочено"])}`,
      },
      {
        key: "unassigned",
        href: "/lm/orders",
        icon: Truck,
        title: `${unassignedOrders.length} ${plural(unassignedOrders.length, ["заказ", "заказа", "заказов"])} без водителя`,
        hint: "нужно назначить",
        tone: "warn",
        count: unassignedOrders.length,
        caption: `${plural(unassignedOrders.length, ["заказ", "заказа", "заказов"])} без водителя`,
      },
      {
        key: "routes",
        href: "/lm/routes",
        icon: RouteIcon,
        title: `${routesWithoutDriver.length} ${plural(routesWithoutDriver.length, ["рейс", "рейса", "рейсов"])} без водителя`,
        hint: "рейс не поедет",
        tone: "warn",
        count: routesWithoutDriver.length,
        caption: `${plural(routesWithoutDriver.length, ["рейс", "рейса", "рейсов"])} без водителя`,
      },
      {
        key: "docs-missing",
        href: "/lm/routes",
        icon: FileText,
        title: "Проверить данные для документов",
        hint: routes.data?.hasMore
          ? "Среди последних 50 рейсов есть незаполненные данные."
          : "В завершённых рейсах есть незаполненные данные.",
        tone: "warn",
        count: routesAwaitingDocuments.length,
        caption: `${plural(routesAwaitingDocuments.length, ["рейс", "рейса", "рейсов"])}: проверьте данные для счетов и актов`,
        detailsLabel: "Показать рейсы",
        disclaimer: `${routes.data?.hasMore ? "Проверены последние 50 рейсов. " : ""}Это проверка данных, а не статуса отправки документов.`,
        details: routesAwaitingDocuments.map(({ route, missing }) => ({
          id: route.id,
          href: `/lm/routes/${encodeURIComponent(route.id)}#documents`,
          title: `${route.name ? `${route.name} · ` : ""}${routeTitle(route.orders[0]?.routeFrom, route.orders[route.orders.length - 1]?.routeTo)}`,
          detail: `Рейс ${shortRef(route.id)}${route.completedAt ? ` · завершён ${formatDateShort(route.completedAt)}` : ""}. ${missing.map((item) => item.label).join("; ")}`,
        })),
      },
      {
        key: "payments-overdue",
        href: "/lm/payments",
        icon: Wallet,
        title: "Проверить оплаты",
        hint: `Срок прошёл, оплата не отмечена: ${overduePaymentsSum.toLocaleString("ru-RU").replace(/\u00a0/g, " ")} ₽.`,
        tone: "danger",
        count: overduePayments.length,
        caption: `${plural(overduePayments.length, ["оплата", "оплаты", "оплат"])}: проверьте поступление`,
        detailsLabel: "Показать заказы",
        disclaimer:
          "Проверьте поступление у клиента или в банке. Если деньги пришли, отметьте оплату на странице заказа.",
        details: overduePayments.map((order) => ({
          id: order.id,
          href: `/lm/payments?orderId=${encodeURIComponent(order.id)}`,
          title: `${order.clientName || "Клиент не указан"} · ${routeTitle(order.routeFrom, order.routeTo)}`,
          detail: `Заказ ${shortRef(order.id)} · ${order.amount.toLocaleString("ru-RU")} ₽${order.dueDate ? ` · срок ${formatDateShort(order.dueDate)}` : ""} · ${order.overdueDays} ${plural(order.overdueDays, ["день", "дня", "дней"])} после срока`,
        })),
      },
    ] as HomeAction[]
  )
    .filter((action) => {
      if (action.key === "pending") return !staffLoading && pendingCount > 0
      if (action.key === "docs-missing") return !routesLoading && !routes.error && routesAwaitingDocuments.length > 0
      if (action.key === "payments-overdue") return !paymentsLoading && !payments.error && overduePayments.length > 0
      if (ordersLoading || routesLoading) return false
      // Убираем строки с нулём: «0 просрочено» — это шум, а не дело
      return !action.title.startsWith("0 ")
    })
    .slice(0, 6)

  const today = new Date().toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    weekday: "long",
  })
  const hour = new Date().getHours()
  const greeting = hour < 5 ? "Доброй ночи" : hour < 12 ? "Доброе утро" : hour < 18 ? "Добрый день" : "Добрый вечер"

  const refresh = () => {
    orders.reload()
    routes.reload()
    drivers.reload()
    staff.reload()
    payments.reload()
  }

  return (
    <>
      <LogistHeader title={greeting} subtitle={today} userName={user?.name} />

      <PullToRefresh onRefresh={refresh} className="px-4 pt-4">
        {/* Карточка дежурного убрана вместе с экраном: возвращаемся к нему
            позже, когда будет ясно, каким он должен быть. Наблюдение за
            биржей живёт в помощнике сборки — там же, где принимают решение. */}

        <section className="lm-home-hero" aria-labelledby="home-overview-title">
          <div className="lm-hero-orbit" aria-hidden="true">
            <svg viewBox="0 0 280 180" fill="none">
              <path d="M7 132C72 139 72 42 143 54S212 146 280 72" />
              <circle cx="143" cy="54" r="4" />
              <circle cx="7" cy="132" r="3" />
              <circle cx="280" cy="72" r="3" />
            </svg>
          </div>
          <div className="relative">
            <p className="lm-eyebrow">
              <span className="lm-live-dot" /> Обзор работы
            </p>
            <h2 id="home-overview-title" className="mt-2 text-[25px] font-semibold tracking-[-0.035em] text-white">
              Картина дня
            </h2>
            <div className="lm-home-metrics mt-4 grid grid-cols-2">
              <KpiCard label="Заказов в работе" value={activeOrders.length} loading={ordersLoading} href="/lm/orders" />
              <KpiCard
                label="Требуют внимания"
                value={attentionOrders.length}
                loading={ordersLoading}
                tone={attentionOrders.length > 0 ? "warn" : "good"}
                href="/lm/orders"
              />
              <KpiCard label="Активных рейсов" value={activeRoutes.length} loading={routesLoading} href="/lm/routes" />
              <KpiCard
                label="Машин свободно"
                value={`${freeDrivers.length} из ${driverList.length}`}
                loading={driversLoading}
                href="/lm/drivers"
              />
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
              <Link
                href="/lm/orders/new"
                className="lm-hero-primary flex min-h-[46px] items-center justify-center gap-2 whitespace-nowrap rounded-xl px-2 text-[13px] font-semibold"
              >
                <Plus className="h-4 w-4" /> Новый заказ
              </Link>
              <Link
                href="/lm/routes/assistant"
                className="lm-hero-secondary flex min-h-[46px] items-center justify-center gap-2 whitespace-nowrap rounded-xl px-2 text-[13px] font-semibold"
              >
                Собрать маршрут
              </Link>
            </div>
          </div>
        </section>

        <SectionTitle title="Сделать сейчас" />
        {loading ? (
          <ListSkeleton rows={2} />
        ) : actions.length === 0 && !anyError ? (
          <div className="flex min-h-[56px] items-center gap-3 rounded-xl border border-success/25 bg-success/[0.07] px-4">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-success" />
            <span className="text-[13.5px] text-success">
              {routes.data?.hasMore ? "Среди загруженных данных срочных действий не найдено" : "Нет срочных действий"}
            </span>
          </div>
        ) : actions.length > 0 ? (
          <div className="lm-stagger space-y-2.5">
            {actions.map((action) => {
              const Icon = action.icon
              const tileTone = action.tone === "danger" ? "lm-tile lm-tile-danger" : "lm-tile lm-tile-warn"

              const expanded = openAction === action.key
              const content = (
                <>
                  <span className="lm-tile-badge">
                    <Icon className="h-5.5 w-5.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline gap-x-2.5">
                      <AnimatedNumber value={action.count} className="lm-tile-count" startFromValue />
                      <span className="lm-tile-caption">{action.caption}</span>
                    </span>
                    <span className="lm-tile-hint block">{action.hint}</span>
                    {action.details && (
                      <span className="mt-1 block text-[12px] font-semibold underline underline-offset-2">
                        {expanded ? "Свернуть" : action.detailsLabel}
                      </span>
                    )}
                  </span>
                  {action.details ? (
                    <ChevronDown
                      className={`h-4.5 w-4.5 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}
                    />
                  ) : (
                    <ArrowRight className="h-4.5 w-4.5 shrink-0 opacity-80" />
                  )}
                </>
              )
              return (
                <div key={action.key}>
                  {action.details ? (
                    <button
                      type="button"
                      className={`${tileTone} w-full text-left active:opacity-90`}
                      data-count={action.count}
                      aria-expanded={expanded}
                      aria-controls={`action-${action.key}`}
                      onClick={() => setOpenAction(expanded ? null : action.key)}
                    >
                      {content}
                    </button>
                  ) : (
                    <Link
                      href={action.href}
                      aria-label={`${action.title}. ${action.hint}`}
                      data-count={action.count}
                      className={`${tileTone} active:opacity-90`}
                    >
                      {content}
                    </Link>
                  )}
                  {action.details && expanded && (
                    <div id={`action-${action.key}`} className="mt-2 rounded-xl border border-border bg-card p-3">
                      <p className="text-[12.5px] leading-relaxed text-muted-foreground">{action.disclaimer}</p>
                      <div className="mt-2 max-h-[360px] space-y-2 overflow-y-auto overscroll-contain">
                        {action.details.map((detail) => (
                          <Link
                            key={detail.id}
                            href={detail.href}
                            className="block rounded-lg border border-border/70 bg-background/60 px-3 py-2.5 active:opacity-70"
                          >
                            <span className="flex items-start gap-2 text-[13.5px] font-semibold text-foreground">
                              <span className="min-w-0 flex-1 break-words">{detail.title}</span>
                              <ArrowRight className="mt-0.5 h-4 w-4 shrink-0" />
                            </span>
                            <span className="mt-1 block text-[12px] leading-relaxed text-muted-foreground">
                              {detail.detail}
                            </span>
                            <span className="mt-1.5 block text-[12px] font-semibold text-amber-400">
                              {action.key === "docs-missing" ? "Открыть документы рейса" : "Открыть оплату заказа"} →
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : null}

        <Link
          href="/lm/documents"
          className="mt-3 flex min-h-[52px] items-center gap-3 rounded-xl border border-border bg-card px-4 text-[13.5px] font-semibold text-foreground active:opacity-70"
        >
          <FileText className="h-5 w-5 shrink-0 text-amber-400" />{" "}
          <span className="flex-1">Проверить отправку счетов и актов</span>
          <ArrowRight className="h-4 w-4" />
        </Link>

        {routes.data?.hasMore && !routes.error ? (
          <p className="mt-2 text-[12px] text-muted-foreground">
            Данные для документов проверены среди последних 50 рейсов.
          </p>
        ) : null}
        {anyError ? (
          <div className="mt-6">
            <ErrorState message={anyError} onRetry={refresh} />
          </div>
        ) : null}

        <div className="panel-rise panel-rise-delay-2">
          <SectionTitle title="Требуют внимания" action={{ label: "Все заказы", href: "/lm/orders" }} />
          {ordersLoading ? (
            <ListSkeleton rows={2} />
          ) : attentionOrders.length === 0 ? (
            <EmptyState icon={<Package className="h-6 w-6" />} title="Заказов, требующих внимания, нет" />
          ) : (
            <div className="space-y-2.5">
              {attentionOrders.slice(0, 3).map((order) => (
                <OrderCard key={order.id} order={order} />
              ))}
            </div>
          )}
        </div>
        <div className="panel-rise panel-rise-delay-3">
          <SectionTitle title="Активные рейсы" action={{ label: "Все рейсы", href: "/lm/routes" }} />
          {routesLoading ? (
            <ListSkeleton rows={2} />
          ) : activeRoutes.length === 0 ? (
            <EmptyState icon={<RouteIcon className="h-6 w-6" />} title="Активных рейсов нет" />
          ) : (
            <div className="space-y-2.5">
              {activeRoutes.slice(0, 3).map((route) => {
                const meta = ROUTE_STATUS_META[route.status] ?? ROUTE_STATUS_META.planned
                const first = route.orders?.[0]
                const last = route.orders?.[route.orders.length - 1]
                return (
                  <Link
                    key={route.id}
                    href={`/lm/routes/${route.id}`}
                    className="block rounded-xl border border-border bg-card shadow-sm p-4 active:opacity-70"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="min-w-0 flex-1 truncate text-[15px] font-semibold text-foreground">
                        {route.name || (first ? routeTitle(first.routeFrom, last?.routeTo) : "Рейс")}
                      </p>
                      <span
                        className={`inline-flex shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium ${meta.style}`}
                      >
                        {meta.label}
                      </span>
                    </div>
                    <p className="mt-1.5 flex items-center gap-1.5 truncate text-[13px] text-muted-foreground">
                      <Users className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      {route.driver?.name || "водитель не назначен"}
                      {route.vehicle?.plate ? (
                        <span className="text-muted-foreground">· {route.vehicle.plate}</span>
                      ) : null}
                    </p>
                    {route.orders?.length ? (
                      <p className="mt-1 flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                        <Package className="h-3.5 w-3.5" />
                        {route.orders.length} {plural(route.orders.length, ["заказ", "заказа", "заказов"])}
                        <ArrowRight className="ml-auto h-3.5 w-3.5" />
                      </p>
                    ) : null}
                  </Link>
                )
              })}
            </div>
          )}
        </div>

        {/* Метка сборки: если она не совпадает с последней — версия
            не долетела до телефона, и дело в доставке, не в правках */}
        <p className="lm-build" data-build="и84">
          <span className="lm-build-dot" aria-hidden />
          сборка и84
        </p>
      </PullToRefresh>
    </>
  )
}
