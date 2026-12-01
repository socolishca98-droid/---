// lib/clients/export.ts
//
// Выгрузка клиентской базы в CSV для бухгалтерии и сверки.
//
// Модуль чистый (без Prisma и Next.js): проверяется тестами без базы.
// Файл открывается в Excel как есть: разделитель «;», BOM в начале,
// даты ДД.ММ.ГГГГ, числа без тысячных разделителей — Excel сам
// превратит их в числа (для локали с запятой-разделителем дробной части).

import { paymentTypeLabel, vatLabel } from "../payments/summary"

import type { ClientWithStats } from "./service"

/** Колонки выгрузки. Названия — русские: файл открывают люди, а не парсер. */
export const CLIENT_EXPORT_COLUMNS = [
  "Клиент",
  "ИНН",
  "КПП",
  "Адрес",
  "Контактное лицо",
  "Телефоны",
  "E-mail",
  "Оплата",
  "НДС",
  "Отсрочка, дн.",
  "Заказов",
  "В работе",
  "Выручка, ₽",
  "Получено, ₽",
  "Долг, ₽",
  "Просрочено, ₽",
  "Надёжность, %",
  "Последний заказ",
  "Примечание",
] as const

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value)
  if (/[";\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`
  return text
}

function csvDate(value: Date | string | null | undefined): string {
  if (!value) return ""
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  const day = String(date.getDate()).padStart(2, "0")
  const month = String(date.getMonth() + 1).padStart(2, "0")
  return `${day}.${month}.${date.getFullYear()}`
}

function wholeRubles(value: number | null | undefined): number {
  return Math.round(value ?? 0)
}

/** Строит CSV со всеми клиентами организации (уже отобранными снаружи). */
export function buildClientsCsv(clients: ClientWithStats[]): string {
  const lines: string[] = [CLIENT_EXPORT_COLUMNS.join(";")]

  for (const client of clients) {
    const stats = client.stats
    const phones =
      Array.isArray(client.phones) && client.phones.length > 0
        ? client.phones.join(", ")
        : client.phone ?? ""

    const values: Array<string | number> = [
      client.name,
      client.inn ?? "",
      client.kpp ?? "",
      client.address ?? "",
      client.contactName ?? "",
      phones,
      client.email ?? "",
      client.paymentType ? paymentTypeLabel(client.paymentType) : "",
      client.vatType ? (vatLabel(client.vatType) ?? "") : "",
      client.deferredDays ?? "",
      stats?.total ?? 0,
      stats?.active ?? 0,
      wholeRubles(stats?.revenueRub),
      wholeRubles(stats?.paidRub),
      wholeRubles(stats?.unpaidRub),
      wholeRubles(stats?.overdueRub),
      stats?.reliabilityPercent ?? "",
      csvDate(stats?.lastOrderAt ?? null),
      client.notes ?? "",
    ]

    lines.push(values.map(csvCell).join(";"))
  }

  return `\uFEFF${lines.join("\r\n")}\r\n`
}
