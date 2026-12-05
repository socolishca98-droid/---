// components/logist-mobile/order-card.tsx
//
// Карточка заказа для списков. Главное для логиста на телефоне: куда едем,
// чей груз, за сколько, какой срок и на каком этапе — всё без перехода внутрь.

"use client"

import Link from "next/link"
import { AlertTriangle, ArrowRight, Clock, CornerDownRight } from "lucide-react"
import { orderStatusLabel } from "@/lib/orders/stages"
import { listHint } from "@/lib/logist-mobile/order-flow"
import { paymentTypeLabel } from "@/lib/payments/summary"
import { ORDER_STATUS_STYLES, type MobileOrder } from "@/lib/logist-mobile/types"
import { formatDeadline, formatMoney, formatWeightKg, orderTitle, shortCity } from "@/lib/logist-mobile/format"

/** Цветной чип статуса заказа. */
export function OrderStatusChip({ status, className = "" }: { status: string; className?: string }) {
  const style = ["in_route", "control"].includes(status)
    ? "border-sky-300/20 bg-sky-300/10 text-sky-200"
    : (ORDER_STATUS_STYLES[status] ?? ORDER_STATUS_STYLES.search)
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${style} ${className}`}
    >
      {orderStatusLabel(status)}
    </span>
  )
}

export function OrderCard({ order }: { order: MobileOrder }) {
  const deadline = formatDeadline(order.deadline)
  const price = order.agreedPrice ?? order.price
  const isClosed = ["delivered", "cancelled", "rejected", "expired"].includes(order.status)
  // Подсказка «что дальше» или «что мешает» — одна строка на карточку,
  // чтобы в списке было видно, за что браться, не открывая заказ.
  const hint = listHint(order)

  return (
    <Link
      href={`/lm/orders/${order.id}`}
      className="lm-order-card block rounded-2xl border border-border bg-card p-4 active:opacity-80"
    >
      <div className="flex items-start justify-between gap-3">
        <p
          className={`min-w-0 truncate text-[13px] font-medium ${isClosed ? "text-muted-foreground" : "text-slate-300"}`}
        >
          {orderTitle(order)}
        </p>
        <OrderStatusChip status={order.status} />
      </div>

      <p className="mt-2 flex min-w-0 items-center gap-2 text-[16px] font-semibold leading-snug tracking-[-0.02em] text-foreground">
        <span className="truncate">{shortCity(order.routeFrom)}</span>
        <ArrowRight className="h-4 w-4 shrink-0 text-[#dcb98f]" />
        <span className="truncate">{shortCity(order.routeTo)}</span>
      </p>

      <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
        <span className="font-semibold tabular-nums text-foreground">
          {price ? formatMoney(price) : "цена не задана"}
        </span>
        <span>{order.cargoType || "груз"}</span>
        {order.weight ? <span>{formatWeightKg(order.weight)}</span> : null}
        {order.distance ? <span>{order.distance} км</span> : null}
      </div>

      {!isClosed ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-white/[0.07] pt-2.5 text-[12.5px]">
          <span
            className={`inline-flex items-center gap-1.5 ${deadline.overdue ? "text-rose-300" : deadline.soon ? "text-amber-300" : "text-muted-foreground"}`}
          >
            {deadline.overdue ? (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Clock className="h-3.5 w-3.5 shrink-0" />
            )}
            {deadline.text}
          </span>
          {order.paymentType ? (
            <span className="text-muted-foreground">{paymentTypeLabel(order.paymentType)}</span>
          ) : null}
        </div>
      ) : null}

      {!isClosed && hint ? (
        <div
          className={`mt-2 flex items-start gap-1.5 text-[12.5px] leading-snug ${hint.tone === "warn" ? "text-amber-300" : "text-muted-foreground"}`}
        >
          {hint.tone === "warn" ? (
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <CornerDownRight className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span>{hint.text}</span>
        </div>
      ) : null}
    </Link>
  )
}
