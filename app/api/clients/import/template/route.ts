// app/api/clients/import/template/route.ts
//
// Шаблон для импорта клиентской базы.
//
// GET /api/clients/import/template
//
// Таблица с нужными колонками и двумя примерами: скачал → заполнил в Excel →
// «Клиенты → Импорт базы» → готово. ИНН у примеров валидны (контрольная
// сумма сходится), чтобы первый прогон не упирался в предупреждения.
// Данных в файле нет — шаблон один на всех, но пусть лежит за staff-сессией
// вместе со всеми инструментами базы.

import { NextRequest, NextResponse } from "next/server"

import { requireStaffAuth } from "@/lib/api-auth"

export const dynamic = "force-dynamic"

// Колонки шаблона — подмножество выгрузки: импорт читает свои IMPORT_FIELDS,
// остальное (техника оплаты, реквизиты) дополняется в карточках.
const TEMPLATE_COLUMNS = [
  "Название",
  "ИНН",
  "КПП",
  "Адрес",
  "Контактное лицо",
  "Телефон",
  "E-mail",
  "Оплата",
  "НДС",
  "Отсрочка",
  "Примечание",
] as const

// Примеры выдуманные; ИНН 10-значный и 12-значный, оба с корректной
// контрольной суммой.
const EXAMPLE_ROWS = [
  [
    "ООО «Северный путь»",
    "7712345671",
    "771201001",
    "Москва, ул. Примерная, 1",
    "Иван Сергеевич",
    "+7 495 123-45-67",
    "zakaz@example.ru",
    "Безнал",
    "НДС 22%",
    "14",
    "Позвонить за час",
  ],
  [
    "ИП Кузнецов А. В.",
    "771234567859",
    "",
    "Домодедово, мкр. Северный, 5",
    "Алексей",
    "+7 903 123-45-67",
    "",
    "Нал",
    "Без НДС",
    "0",
    "Любит звонки утром",
  ],
] as const

function csvCell(value: string): string {
  if (/[";\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

function buildTemplateCsv(): string {
  const lines = [TEMPLATE_COLUMNS.map(csvCell).join(";")]
  for (const row of EXAMPLE_ROWS) {
    lines.push(row.map(csvCell).join(";"))
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`
}

export async function GET(request: NextRequest) {
  const auth = await requireStaffAuth(request)
  if (auth.error) return auth.error

  return new NextResponse(buildTemplateCsv(), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="clients-import-template.csv"',
    },
  })
}
