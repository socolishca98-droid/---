// app/api/clients/import/route.ts
//
// POST /api/clients/import — импорт клиентской базы.
//
// Тело: { text?, rows?, mode?: "merge" | "add", delimiter?, headerRow?, mapping?, apply? }.
//   text — вставленный или CSV-файл как есть; rows — ячейки Excel-файла,
//          разобранные на клиенте (таблица не должна превращаться в CSV обратно).
//   apply не задано → предпросмотр: что распозналось и что будет сделано
//   apply = true    → сам импорт: карточки создаются/дополняются,
//                     существующие заказы по имени автоматически не связываются.
// В обоих случаях ответ: { success, applied, preview, plan, result? }.

import { NextRequest, NextResponse } from "next/server"

import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization } from "@/lib/org"
import { importClients, previewClientImport } from "@/lib/clients/service"
import { IMPORT_FIELDS, type ImportField, type ImportMode } from "@/lib/clients/import"

export const dynamic = "force-dynamic"

const MAX_ROWS = 5000
const MAX_COLUMNS = 64
const MAX_CELL = 500

/**
 * Привести присланные строки из Excel к безопасному виду:
 * массив из ≤ MAX_ROWS массивов длины ≤ MAX_COLUMNS, клетки — строки
 * длины ≤ MAX_CELL. Возвращает undefined, если прислано не то.
 */
function sanitizeRows(input: unknown): string[][] | undefined {
  if (!Array.isArray(input) || input.length === 0) return undefined
  const rows: string[][] = []
  for (const raw of input.slice(0, MAX_ROWS)) {
    if (!Array.isArray(raw)) return undefined
    const row: string[] = []
    for (const cell of raw.slice(0, MAX_COLUMNS)) {
      const value =
        cell === null || cell === undefined
          ? ""
          : typeof cell === "string" || typeof cell === "number" || typeof cell === "boolean"
            ? String(cell)
            : ""
      row.push(
        value
          .replace(/\r\n|\r|\n/g, " ")
          .trim()
          .slice(0, MAX_CELL)
      )
    }
    rows.push(row)
  }
  return rows
}

export async function POST(request: NextRequest) {
  const auth = await requireStaffAuth(request)
  if (auth.error) return auth.error

  const org = requireStaffOrganization(auth.user)
  if (!org.ok) return org.response

  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) {
      return NextResponse.json({ success: false, error: "Некорректное тело запроса" }, { status: 400 })
    }

    const text = typeof body.text === "string" ? body.text : ""

    // Готовые строки из Excel: валидируем размер и типы, клетки обрезаем
    const rows = sanitizeRows(body.rows)

    if (!rows && !text.trim()) {
      return NextResponse.json(
        { success: false, error: "Файл пуст: вставьте данные или выберите файл" },
        { status: 400 }
      )
    }

    const mode: ImportMode = body.mode === "add" ? "add" : "merge"

    // Переназначение колонок — только «поле → колонка», только числа
    let mapping: Partial<Record<ImportField, number>> | undefined
    if (body.mapping && typeof body.mapping === "object" && !Array.isArray(body.mapping)) {
      mapping = {}
      for (const [field, column] of Object.entries(body.mapping as Record<string, unknown>)) {
        if (!IMPORT_FIELDS.includes(field as ImportField)) continue
        const index = Number(column)
        if (Number.isInteger(index) && index >= 0) mapping[field as ImportField] = index
      }
    }

    const headerRowRaw = Number(body.headerRow)
    // -1 — «в файле нет заголовков»: колонки распознали по содержимому
    const headerRow = Number.isInteger(headerRowRaw) && headerRowRaw >= -1 ? headerRowRaw : undefined
    const delimiter = typeof body.delimiter === "string" && body.delimiter ? body.delimiter : undefined

    if (body.apply === true) {
      const { result, preview } = await importClients({
        organizationId: org.organizationId,
        text: rows ? undefined : text,
        rows,
        mode,
        delimiter,
        headerRow,
        mapping,
      })
      return NextResponse.json({
        success: true,
        applied: true,
        preview,
        plan: result.plan,
        result: {
          created: result.created,
          updated: result.updated,
          skipped: result.skipped,
          linkedOrders: result.linkedOrders,
        },
      })
    }

    const { preview, plan } = await previewClientImport({
      organizationId: org.organizationId,
      text: rows ? undefined : text,
      rows,
      mode,
      delimiter,
      headerRow,
      mapping,
    })
    return NextResponse.json({ success: true, applied: false, preview, plan })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось импортировать клиентов"
    console.error("[Clients Import API] POST error:", message)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}
