// app/api/payments/route.ts
//
// Оплаты по заказам (задача 6). Отдельной модели «платёж» нет: оплата — это
// состояние заказа (isPaid / paidAt / dueDate / deferredDays / paymentType).
//
// GET   — список оплат со статистикой и должниками по клиентам.
// PATCH — отметить оплату, снять отметку, поправить форму оплаты, НДС, отсрочку.
// POST  — напоминание о просрочке: создаёт настоящие уведомления логистам
//         (Notification), а не просто текст в ответе. Напоминание по одному
//         заказу или по всем просроченным сразу; повтор в тот же день не плодится.

import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { independentOrderContact } from "@/lib/ati/contact-policy"
import { linkedOrderCaches } from "@/lib/ati/linked-order-caches"
import { linkedOrderClientPhones } from "@/lib/clients/order-contacts"
import { notify } from "@/lib/notifications/create"
import { requireStaff } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { ensureOrderClient } from "@/lib/clients/service"
import { loadLedgerForClassification } from "@/lib/payments/ledger-safety"
import { loadLedgerOverview, sumRecordedLedger, type LedgerOverview } from "@/lib/payments/ledger-overview"
import { DATE_KEY_PATTERN, endOfLocalDay, parseDateValue } from "@/lib/dates"
import {
  buildDebtors,
  buildPaymentsSummary,
  buildPaymentRow,
  isOverdueRow,
  isVisiblePayment,
  isNonPayableStatus,
  isVisiblePaymentOrReview,
  needsPossiblePrepaymentReview,
  withPaymentLedger,
  normalizePaymentType,
  overdueReminderText,
  type PaymentRow,
  type ReminderInfo,
} from "@/lib/payments/summary"

export const dynamic = "force-dynamic"

const TABS = ["all", "pending", "deferred", "overdue", "paid", "planned", "review"] as const
type Tab = (typeof TABS)[number]

const REMINDER_TYPE = "payment_overdue"

const ORDER_SELECT = {
  id: true,
  organizationId: true,
  atiCacheId: true,
  clientId: true,
  clientName: true,
  clientContact: true,
  routeFrom: true,
  routeTo: true,
  distance: true,
  cargoType: true,
  weight: true,
  routeId: true,
  status: true,
  createdAt: true,
  deadline: true,
  deliveredAt: true,
  price: true,
  agreedPrice: true,
  paymentType: true,
  vatType: true,
  deferredDays: true,
  dueDate: true,
  isPaid: true,
  paidAt: true,
  client: { select: { id: true, name: true, inn: true } },
} as const

type OrderRow = Parameters<typeof buildPaymentRow>[0] & { organizationId: string | null; atiCacheId: string | null }

async function paymentOrderContacts(organizationId: string, orders: OrderRow[]) {
  const caches = await linkedOrderCaches(organizationId, orders)
  const phones = await linkedOrderClientPhones(organizationId, orders)
  return orders.map((order) => ({
    ...order,
    clientContact:
      phones.get(order.id) ??
      independentOrderContact(order, {
        organizationId,
        linkedCache: order.atiCacheId ? caches.get(order.atiCacheId) : null,
      }),
  }))
}

/**
 * Напоминания, уже отправленные по заказам.
 *
 * Читаются из уведомлений (тип payment_overdue), поэтому «напомнили 2 раза,
 * последний — 24.09» видно в списке, а не только в момент отправки.
 */
async function loadReminders(organizationId: string | null): Promise<Map<string, ReminderInfo>> {
  const notifications = (await prisma.notification.findMany({
    where: scopedWhere(organizationId, { type: REMINDER_TYPE }),
    select: { orderId: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: 2000,
  })) as { orderId: string | null; createdAt: Date }[]

  const map = new Map<string, ReminderInfo>()

  for (const notification of notifications) {
    if (!notification.orderId) continue
    const current = map.get(notification.orderId)
    if (!current) {
      map.set(notification.orderId, { lastAt: notification.createdAt, count: 1 })
      continue
    }
    current.count += 1
    if (notification.createdAt > (current.lastAt ?? new Date(0))) {
      current.lastAt = notification.createdAt
    }
  }

  return map
}

function applyTab(rows: PaymentRow[], tab: Tab): PaymentRow[] {
  switch (tab) {
    case "pending":
      return rows.filter((row) => row.bucket === "pending")
    case "deferred":
      return rows.filter((row) => row.bucket === "pending" && row.isDeferred)
    case "overdue":
      return rows.filter((row) => isOverdueRow(row))
    case "paid":
      return rows.filter((row) => row.bucket === "paid" || row.bucket === "settled")
    case "planned":
    case "review":
      return rows.filter((row) => row.bucket === tab)
    default:
      return rows
  }
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireStaff(request)
    if (!auth.ok) return auth.response
    const org = requireOrganization(auth.value)
    if (!org.ok) return org.response

    const { searchParams } = new URL(request.url)
    const tabParam = (searchParams.get("tab") || "all") as Tab
    const tab: Tab = (TABS as readonly string[]).includes(tabParam) ? tabParam : "all"
    const query = searchParams.get("q")?.trim().toLowerCase() ?? ""
    const clientId = searchParams.get("clientId")
    const from = searchParams.get("from")
    const to = searchParams.get("to")

    // Границы фильтра — календарные дни: «2026-10-01» читаем как начало
    // местных суток, «2026-10-05» — как их конец (lib/dates.ts). Раньше `from`
    // был полуночью UTC и в Москве отрезал первые три часа первого дня, а
    // полное ISO-значение в `to` не разбиралось вовсе.
    const createdAt: Record<string, Date> = {}
    const fromDate = parseDateValue(from)
    if (fromDate) createdAt.gte = fromDate
    const toDate = parseDateValue(to)
    if (toDate) {
      createdAt.lte = DATE_KEY_PATTERN.test((to ?? "").trim()) ? endOfLocalDay(toDate) : toDate
    }

    const rawOrders = (await prisma.order.findMany({
      where: scopedWhere(org.organizationId, {
        ...(Object.keys(createdAt).length > 0 ? { createdAt } : {}),
      }),
      select: ORDER_SELECT,
      orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
    })) as OrderRow[]
    const orders = await paymentOrderContacts(org.organizationId, rawOrders)

    const now = new Date()
    const reminders = await loadReminders(org.organizationId)

    // Журнал независим от исторического флага. При недоступной схеме явно сообщаем об этом.
    let ledgerAvailable = false
    let ledger = new Map<string, LedgerOverview>()
    if (/^postgres(?:ql)?:\/\//i.test(process.env.DATABASE_URL ?? "") && process.env.PAYMENT_LEDGER_DISABLED !== "1") {
      try {
        ledger = await loadLedgerOverview(prisma, org.organizationId)
        ledgerAvailable = true
      } catch {
        console.error("[payments] ledger overview unavailable")
      }
    }
    const allRows = orders
      .map((order) => ({
        ...withPaymentLedger(
          buildPaymentRow(order, now, reminders.get(order.id)),
          ledger.get(order.id) ?? null,
          now,
          ledgerAvailable
        ),
      }))
      .filter(isVisiblePaymentOrReview)
      .filter((row) => row.amount > 0 || row.bucket === "review" || needsPossiblePrepaymentReview(row) || row.ledger)

    let filtered = applyTab(allRows, tab)

    if (query) {
      filtered = filtered.filter((row) =>
        [row.clientName, row.routeFrom, row.routeTo, row.id, row.inn ?? ""].join(" ").toLowerCase().includes(query)
      )
    }

    if (clientId) filtered = filtered.filter((row) => row.clientId === clientId)

    return NextResponse.json({
      success: true,
      orders: filtered,
      stats: buildPaymentsSummary(allRows),
      ledgerAvailable,
      ledgerTotals: ledgerAvailable
        ? sumRecordedLedger(allRows.flatMap((row) => (row.ledger ? [row.ledger] : [])))
        : null,
      debtors: buildDebtors(allRows),
      tab,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Ошибка получения данных по оплатам"
    console.error("[api/payments GET] Error:", message)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}

/** Поля заказа, которые можно править из оплат. */
const EDITABLE_FIELDS = ["isPaid", "paymentType", "vatType", "deferredDays", "dueDate", "price", "agreedPrice"] as const

export async function PATCH(request: NextRequest) {
  try {
    const auth = await requireStaff(request)
    if (!auth.ok) return auth.response
    const org = requireOrganization(auth.value)
    if (!org.ok) return org.response

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) {
      return NextResponse.json({ success: false, error: "Некорректное тело запроса" }, { status: 400 })
    }

    const orderId = typeof body.orderId === "string" ? body.orderId : null
    if (!orderId) {
      return NextResponse.json({ success: false, error: "orderId обязателен" }, { status: 400 })
    }

    const unknown = Object.keys(body).filter(
      (key) => key !== "orderId" && !(EDITABLE_FIELDS as readonly string[]).includes(key)
    )
    if (unknown.length > 0) {
      return NextResponse.json(
        { success: false, error: `Неизвестные поля оплаты: ${unknown.join(", ")}` },
        { status: 400 }
      )
    }

    const existing = (await prisma.order.findFirst({
      where: scopedWhere(org.organizationId, { id: orderId }),
      select: {
        id: true,
        createdAt: true,
        deliveredAt: true,
        deadline: true,
        price: true,
        agreedPrice: true,
        deferredDays: true,
        dueDate: true,
      },
    })) as {
      id: string
      createdAt: Date
      deliveredAt: Date | null
      deadline: Date | null
      price: number | null
      agreedPrice: number | null
      deferredDays: number | null
      dueDate: Date | null
    } | null

    if (!existing) {
      return NextResponse.json({ success: false, error: "Заказ не найден" }, { status: 404 })
    }

    const data: Record<string, unknown> = {}

    if (typeof body.isPaid === "boolean") {
      data.isPaid = body.isPaid
      data.paidAt = body.isPaid ? new Date() : null
    }

    if ("paymentType" in body) {
      const raw = body.paymentType
      if (raw === null || raw === "") data.paymentType = null
      else if (typeof raw === "string") data.paymentType = normalizePaymentType(raw) ?? raw.trim()
      else {
        return NextResponse.json({ success: false, error: "Форма оплаты указана неверно" }, { status: 400 })
      }
    }

    if ("vatType" in body) {
      const raw = body.vatType
      data.vatType = raw === null || raw === "" ? null : typeof raw === "string" ? raw.trim() : null
    }

    if ("price" in body) {
      const price = Number(body.price)
      if (!Number.isFinite(price) || price < 0) {
        return NextResponse.json({ success: false, error: "Сумма заказа указана неверно" }, { status: 400 })
      }
      data.price = Math.round(price)
    }

    if ("agreedPrice" in body) {
      if (body.agreedPrice === null || body.agreedPrice === "") data.agreedPrice = null
      else {
        const agreed = Number(body.agreedPrice)
        if (!Number.isFinite(agreed) || agreed < 0) {
          return NextResponse.json({ success: false, error: "Согласованная сумма указана неверно" }, { status: 400 })
        }
        data.agreedPrice = Math.round(agreed)
      }
    }

    if ("deferredDays" in body) {
      if (body.deferredDays === null || body.deferredDays === "") {
        data.deferredDays = null
        if (!("dueDate" in body) && existing.dueDate && (existing.deferredDays ?? 0) !== 0) {
          return NextResponse.json(
            { success: false, error: "При изменении отсрочки подтвердите или очистите срок оплаты." },
            { status: 400 }
          )
        }
      } else {
        const days = Number(body.deferredDays)
        if (!Number.isInteger(days) || days < 0 || days > 365) {
          return NextResponse.json(
            { success: false, error: "Отсрочка — целое число дней от 0 до 365" },
            { status: 400 }
          )
        }
        data.deferredDays = days
        // Не записываем вычисленную дату в поле ручного срока: старые записи уже
        // могли быть рассчитаны от даты создания, и источник нельзя различить.
        if (!("dueDate" in body) && existing.dueDate && days !== (existing.deferredDays ?? 0)) {
          return NextResponse.json(
            { success: false, error: "При изменении отсрочки подтвердите или очистите срок оплаты." },
            { status: 400 }
          )
        }
      }
    }

    if ("dueDate" in body) {
      if (body.dueDate === null || body.dueDate === "") data.dueDate = null
      else {
        // Срок оплаты приходит из <input type="date"> — читаем как местный день
        const due = parseDateValue(String(body.dueDate))
        if (!due) {
          return NextResponse.json({ success: false, error: "Срок оплаты указан неверно" }, { status: 400 })
        }
        data.dueDate = due
      }
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ success: false, error: "Нечего сохранять" }, { status: 400 })
    }

    // org-audit: ok — заказ найден выше через scopedWhere(organizationId)
    const updated = await prisma.order.update({
      where: { id: orderId },
      data,
      select: ORDER_SELECT,
    })

    const [safeUpdated] = await paymentOrderContacts(org.organizationId, [updated as OrderRow])

    // Клиентская база: платёжные условия, которые логист только что ввёл,
    // дозаполняют карточку клиента — если её там нет (владелец: «любую
    // информацию об организации — в базу, если её там нет»). Сбой не роняет.
    let clientWarning: string | undefined
    if ("paymentType" in data || "vatType" in data || "deferredDays" in data) {
      try {
        const row = safeUpdated as unknown as {
          clientId?: string | null
          clientName?: string | null
          clientContact?: string | null
        }
        await ensureOrderClient({
          organizationId: org.organizationId,
          orderId,
          clientId: row.clientId ?? null,
          clientName: row.clientName ?? null,
          clientContact: row.clientContact ?? null,
          paymentType: "paymentType" in data ? (data.paymentType as string | null) : undefined,
          vatType: "vatType" in data ? (data.vatType as string | null) : undefined,
          deferredDays: "deferredDays" in data ? (data.deferredDays as number | null) : undefined,
        })
      } catch (clientSyncError) {
        console.error("[api/payments] не удалось дополнить карточку клиента:", clientSyncError)
        clientWarning =
          "Условия оплаты сохранены в заказе, но карточка клиента не обновлена. Проверьте привязку клиента."
      }
    }

    const reminders = await loadReminders(org.organizationId)
    const ledger = await loadLedgerForClassification(prisma, org.organizationId)
    const now = new Date()
    const row = withPaymentLedger(
      buildPaymentRow(safeUpdated, now, reminders.get(orderId)),
      ledger?.get(orderId) ?? null,
      now,
      ledger !== null
    )

    return NextResponse.json({ success: true, order: row, ...(clientWarning ? { warning: clientWarning } : {}) })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось обновить оплату"
    console.error("[api/payments PATCH] Error:", message)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}

/** Сколько заказов упомянуто в напоминании: один или все просроченные. */
type ReminderResult = {
  created: number
  skipped: number
  orders: { orderId: string; clientName: string; amount: number; overdueDays: number }[]
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireStaff(request)
    if (!auth.ok) return auth.response
    const org = requireOrganization(auth.value)
    if (!org.ok) return org.response

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const orderId = typeof body?.orderId === "string" ? body.orderId : null
    const allOverdue = body?.allOverdue === true

    if (!orderId && !allOverdue) {
      return NextResponse.json({ success: false, error: "Укажите orderId или allOverdue: true" }, { status: 400 })
    }

    const now = new Date()

    const rawOrders = (await prisma.order.findMany({
      where: scopedWhere(org.organizationId, orderId ? { id: orderId } : { isPaid: false }),
      select: ORDER_SELECT,
    })) as OrderRow[]

    const orders = await paymentOrderContacts(org.organizationId, rawOrders)
    if (orderId && orders.length === 0) {
      return NextResponse.json({ success: false, error: "Заказ не найден" }, { status: 404 })
    }

    const reminders = await loadReminders(org.organizationId)
    // Старые напоминания считают цену заказа долгом и не знают о частичных оплатах.
    // Не отправляем их по заказам с журналом до перехода напоминаний на журнал.
    const ledger = await loadLedgerForClassification(prisma, org.organizationId)
    if (!ledger) {
      return NextResponse.json(
        { success: false, error: "Журнал платежей недоступен; напоминания остановлены." },
        { status: 503 }
      )
    }
    const overdueRows = orders
      .filter(isVisiblePayment)
      .map((order) => buildPaymentRow(order, now, reminders.get(order.id)))
      .filter((row) => row.amount > 0 && isOverdueRow(row) && !ledger.has(row.id))

    if (overdueRows.length === 0) {
      return NextResponse.json({
        success: true,
        created: 0,
        skipped: 0,
        orders: [],
        message: "Просроченных оплат нет — напоминать не о чем",
      })
    }

    const result: ReminderResult = { created: 0, skipped: 0, orders: [] }

    for (const row of overdueRows) {
      // Повтор в тот же день не нужен: логист уже видел это напоминание.
      const lastAt = row.remindedAt
      const remindedToday = lastAt !== null && lastAt.toDateString() === now.toDateString()

      if (remindedToday) {
        result.skipped += 1
        continue
      }

      const { title, message } = overdueReminderText(row)

      await notify({
        organizationId: org.organizationId,
        // напоминание для всех логистов и админов организации — так же,
        // как это делает SOS от водителя
        userId: "all_logists",
        userRole: "logist",
        type: REMINDER_TYPE,
        title,
        message,
        orderId: row.id,
        priority: row.overdueDays >= 7 ? "high" : "normal",
      })

      result.created += 1
      result.orders.push({
        orderId: row.id,
        clientName: row.clientName,
        amount: row.amount,
        overdueDays: row.overdueDays,
      })
    }

    const total = result.orders.reduce((sum, item) => sum + item.amount, 0)

    return NextResponse.json({
      success: true,
      ...result,
      totalAmount: total,
      message:
        result.created > 0
          ? `Напоминаний отправлено: ${result.created} на сумму ${total.toLocaleString("ru-RU")} ₽`
          : "Сегодня по этим заказам уже напоминали",
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось отправить напоминание"
    console.error("[api/payments POST] Error:", message)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}
