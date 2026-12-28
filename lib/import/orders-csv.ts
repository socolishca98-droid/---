/** In-memory, UTF-8-only CSV import. No persistence, networking, or logging. */
import { createHash } from "node:crypto"
import type { Place } from "../routing/types"

export const ORDERS_CSV_MAX_BYTES = 2 * 1024 * 1024
export const ORDERS_CSV_MAX_ROWS = 2000
export const ORDERS_CSV_MAX_FIELD_CHARS = 4096
/** Retention of an imported snapshot, not a promised pickup-window end. */
export const MANUAL_IMPORT_TTL_MS = 48 * 60 * 60 * 1000

export interface ManualImportLoad {
  id: string
  source: "manual_import"
  organizationId: string
  routeFrom: string
  routeTo: string
  pickup: Place
  delivery: Place
  loadingDate: string
  loadingEnd: string | null
  weight: number | null // kg
  volume: number | null // m³
  truckType: string | null
  price: number | null
  priceStatus: "CONFIRMED" | "UNKNOWN"
  customer: string | null
  externalId: string | null
  comment: string | null
  scannedAt: string
  expiresAt: string
  duplicate: boolean
}
export interface CsvIssue {
  строка: number
  поле: string
  причина: string
}
export interface CsvWarning {
  id: string
  code: "UNKNOWN_PICKUP_END" | "DUPLICATE"
  reason: string
}
export interface OrdersCsvResult {
  accepted: ManualImportLoad[]
  rejected: CsvIssue[]
  warnings: CsvWarning[]
}
export type CityResolution = Place | { lat: number; lng: number }
export type CityResolver = (city: string) => CityResolution | null | Promise<CityResolution | null>

const headings: Record<string, string[]> = {
  from: ["откуда", "from", "origin", "from_city", "pickup city"],
  to: ["куда", "to", "destination", "to_city", "delivery city"],
  start: [
    "дата погрузки с",
    "loading from",
    "loading date from",
    "pickup from",
    "pickup date from",
    "pickup_date_from",
    "pickup_start",
  ],
  end: [
    "дата погрузки по",
    "loading to",
    "loading date to",
    "pickup to",
    "pickup date to",
    "pickup_date_to",
    "pickup_end",
  ],
  weight: ["вес т", "вес (т)", "weight", "weight t", "weight (t)", "weight_t", "weight tons", "weight tonnes"],
  volume: [
    "объём м³",
    "объем м3",
    "объем м³",
    "объём м3",
    "объем (м³)",
    "объём (м³)",
    "volume",
    "volume m3",
    "volume m³",
    "volume (m3)",
    "volume_m3",
  ],
  body: ["тип кузова", "body type", "body_type"],
  price: ["ставка ₽", "ставка руб", "rate", "rate rub", "rate (rub)", "rate_rub", "price", "price rub"],
  customer: ["заказчик", "customer"],
  external: ["внешний номер", "external number", "external_id"],
  comment: ["комментарий", "comment"],
}
const normalize = (s: string) => s.trim().toLocaleLowerCase("ru-RU").replace(/\s+/g, " ")
const issue = (row: number, field: string, reason: string): CsvIssue => ({ строка: row, поле: field, причина: reason })

/** Escape untrusted values before placing them into a spreadsheet CSV. */
export function escapeCsvCell(value: unknown): string {
  let text = value == null ? "" : String(value)
  if (/^[\s\uFEFF]*[=+\-@]/u.test(text)) text = "'" + text
  return /[",;\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** RFC 4180 quoting, with a single consistently detected delimiter. */
function records(text: string, delimiter: string): Array<{ row: number; cells: string[] }> {
  const out: Array<{ row: number; cells: string[] }> = []
  let cells: string[] = [],
    field = "",
    quoted = false,
    closed = false,
    row = 1,
    start = 1
  const pushField = () => {
    if (field.length > ORDERS_CSV_MAX_FIELD_CHARS) throw new Error("поле превышает допустимую длину")
    cells.push(field)
    field = ""
    closed = false
  }
  const pushRow = () => {
    pushField()
    if (cells.some((x) => x !== "")) out.push({ row: start, cells })
    cells = []
    if (out.length > ORDERS_CSV_MAX_ROWS + 1) throw new Error("слишком много строк")
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          quoted = false
          closed = true
        }
      } else {
        field += c
        if (c === "\n") row++
      }
      continue
    }
    if (c === '"') {
      if (field || closed) throw new Error("неверные кавычки CSV")
      quoted = true
      continue
    }
    if (c === delimiter) {
      pushField()
      continue
    }
    if (c === "\r" || c === "\n") {
      if (c === "\r" && text[i + 1] === "\n") i++
      pushRow()
      row++
      start = row
      continue
    }
    if (closed) throw new Error("символ после закрывающей кавычки")
    field += c
  }
  if (quoted) throw new Error("незакрытые кавычки CSV")
  if (field || cells.length || closed) pushRow()
  return out
}
function delimiterOf(text: string): string {
  let quoted = false,
    commas = 0,
    semis = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') i++
      else quoted = !quoted
      continue
    }
    if (!quoted && (c === "\n" || c === "\r")) break
    if (!quoted && c === ",") commas++
    if (!quoted && c === ";") semis++
  }
  if (commas === semis) throw new Error("не удалось однозначно определить разделитель")
  return commas > semis ? "," : ";"
}
function date(value: string): string | null {
  if (!value) return null
  const v = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(v)) return null
  const ms = Date.parse(v)
  if (!Number.isFinite(ms)) return null
  // Reject calendar overflows such as 2026-02-30 rather than normalising them.
  const [y, m, d] = v.slice(0, 10).split("-").map(Number),
    check = new Date(Date.UTC(y, m - 1, d))
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null
  return new Date(ms).toISOString()
}
function number(value: string): number | null {
  const text = value.trim().replace(",", ".")
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null
  const result = Number(text)
  return Number.isFinite(result) && result > 0 && result <= 2147483647 ? result : null
}
function resolvedPlace(city: string, value: CityResolution | null): Place | null {
  if (!value || typeof value !== "object") return null
  const place = "point" in value ? value : null
  const point = place ? place.point : (value as { lat: number; lng: number })
  if (
    !point ||
    typeof point.lat !== "number" ||
    !Number.isFinite(point.lat) ||
    Math.abs(point.lat) > 90 ||
    typeof point.lng !== "number" ||
    !Number.isFinite(point.lng) ||
    Math.abs(point.lng) > 180 ||
    (point.lat === 0 && point.lng === 0)
  )
    return null
  const id = place ? place.id : city,
    name = place ? place.city : city
  const region = place?.region ?? null,
    timeZone = place?.timeZone ?? null
  if (
    typeof id !== "string" ||
    !id ||
    id.length > 200 ||
    typeof name !== "string" ||
    !name ||
    name.length > 200 ||
    (region !== null && (typeof region !== "string" || region.length > 200)) ||
    (timeZone !== null && typeof timeZone !== "string")
  )
    return null
  if (timeZone !== null) {
    try {
      new Intl.DateTimeFormat("en", { timeZone }).format()
    } catch {
      return null
    }
  }
  return { id, city: name, point: { lat: point.lat, lng: point.lng }, region, timeZone }
}
export async function importOrdersCsv(
  bytes: Uint8Array,
  organizationId: string,
  resolver: CityResolver,
  now = new Date()
): Promise<OrdersCsvResult> {
  const result: OrdersCsvResult = { accepted: [], rejected: [], warnings: [] }
  const rejectFile = (field: string, reason: string) => {
    result.rejected.push(issue(0, field, reason))
    return result
  }
  if (!(bytes instanceof Uint8Array)) return rejectFile("encoding", "Ожидаются байты UTF-8")
  if (bytes.byteLength > ORDERS_CSV_MAX_BYTES) return rejectFile("file", "Превышен лимит байтов")
  if (
    typeof organizationId !== "string" ||
    !organizationId.trim() ||
    !(now instanceof Date) ||
    !Number.isFinite(now.getTime())
  )
    return rejectFile("context", "Нужны организация и корректное время")
  let text: string
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "")
  } catch {
    return rejectFile("encoding", "Ожидается UTF-8; Windows-1251 не поддерживается")
  }
  let rows: ReturnType<typeof records>
  try {
    rows = records(text, delimiterOf(text))
  } catch (error) {
    return rejectFile("csv", error instanceof Error ? error.message : "Некорректный CSV")
  }
  if (!rows.length) return rejectFile("header", "Заголовок отсутствует")
  const header = rows[0].cells.map(normalize),
    columns: Record<string, number> = {}
  for (const [key, aliases] of Object.entries(headings)) {
    const indices = header.flatMap((h, i) => (aliases.includes(h) ? [i] : []))
    if (indices.length > 1) return rejectFile(key, "Повторный заголовок")
    columns[key] = indices[0] ?? -1
  }
  for (const key of ["from", "to", "start"])
    if (columns[key] < 0) result.rejected.push(issue(1, key, "Обязательная колонка отсутствует"))
  if (columns.weight < 0 && columns.volume < 0)
    result.rejected.push(issue(1, "weight/volume", "Нужна колонка веса или объёма"))
  if (result.rejected.length) return result
  const get = (cells: string[], key: string) => (columns[key] < 0 ? "" : (cells[columns[key]] ?? "").trim())
  for (const record of rows.slice(1)) {
    const { cells, row } = record,
      errors: CsvIssue[] = []
    if (cells.length !== header.length) {
      result.rejected.push(issue(row, "csv", "Число полей не соответствует заголовку"))
      continue
    }
    const from = get(cells, "from"),
      to = get(cells, "to"),
      startText = get(cells, "start"),
      endText = get(cells, "end")
    const start = date(startText),
      end = date(endText),
      w = get(cells, "weight"),
      v = get(cells, "volume"),
      priceText = get(cells, "price")
    const weight = w ? number(w) : null,
      volume = v ? number(v) : null,
      price = priceText ? number(priceText) : null
    if (!from) errors.push(issue(row, "from", "Обязательное поле"))
    if (!to) errors.push(issue(row, "to", "Обязательное поле"))
    if (!start) errors.push(issue(row, "start", "Нужна корректная дата ISO с часовым поясом или YYYY-MM-DD"))
    if (endText && !end) errors.push(issue(row, "end", "Некорректная дата"))
    if (start && end && end < start) errors.push(issue(row, "end", "Конец раньше начала"))
    if (!w && !v) errors.push(issue(row, "weight/volume", "Нужен вес или объём"))
    if (w && (!weight || weight * 1000 > 2147483647)) errors.push(issue(row, "weight", "Некорректный вес"))
    if (v && !volume) errors.push(issue(row, "volume", "Некорректный объём"))
    if (priceText && (!price || !Number.isSafeInteger(price))) errors.push(issue(row, "price", "Некорректная ставка"))
    let pickup: Place | null = null,
      delivery: Place | null = null
    if (from) {
      try {
        pickup = resolvedPlace(from, await resolver(from))
      } catch {
        pickup = null
      }
      if (!pickup) errors.push(issue(row, "from", "Город не найден"))
    }
    if (to) {
      try {
        delivery = resolvedPlace(to, await resolver(to))
      } catch {
        delivery = null
      }
      if (!delivery) errors.push(issue(row, "to", "Город не найден"))
    }
    if (errors.length || !pickup || !delivery || !start) {
      result.rejected.push(...errors)
      continue
    }
    const core = {
      source: "manual_import" as const,
      organizationId,
      routeFrom: from,
      routeTo: to,
      pickup,
      delivery,
      loadingDate: start,
      loadingEnd: end,
      weight: weight === null ? null : weight * 1000,
      volume,
      truckType: get(cells, "body") || null,
      price,
      priceStatus: price === null ? ("UNKNOWN" as const) : ("CONFIRMED" as const),
      customer: get(cells, "customer") || null,
      externalId: get(cells, "external") || null,
      comment: get(cells, "comment") || null,
      scannedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + MANUAL_IMPORT_TTL_MS).toISOString(),
    }
    const hash = createHash("sha256").update(JSON.stringify(core)).digest("hex")
    result.accepted.push({ id: `manual:${hash}`, ...core, duplicate: false })
  }
  result.accepted.sort((a, b) => a.id.localeCompare(b.id))
  const ext = new Map<string, number>(),
    physical = new Map<string, number>()
  const key = (x: ManualImportLoad) =>
    JSON.stringify([normalize(x.routeFrom), normalize(x.routeTo), x.loadingDate, x.weight])
  for (const x of result.accepted) {
    if (x.externalId) ext.set(normalize(x.externalId), (ext.get(normalize(x.externalId)) ?? 0) + 1)
    physical.set(key(x), (physical.get(key(x)) ?? 0) + 1)
  }
  const repeats = new Map<string, number>()
  for (const x of result.accepted) {
    const base = x.id,
      n = (repeats.get(base) ?? 0) + 1
    repeats.set(base, n)
    if (n > 1) x.id = `${base}:${n}`
    x.duplicate = (!!x.externalId && (ext.get(normalize(x.externalId)) ?? 0) > 1) || (physical.get(key(x)) ?? 0) > 1
    if (!x.loadingEnd)
      result.warnings.push({
        id: x.id,
        code: "UNKNOWN_PICKUP_END",
        reason: `Конец окна неизвестен; TTL снимка ${MANUAL_IMPORT_TTL_MS / 3600000} ч`,
      })
    if (x.duplicate) result.warnings.push({ id: x.id, code: "DUPLICATE", reason: "Возможный дубликат не удалён" })
  }
  return result
}

/** Only CSV serializer provided by this module; every cell is escaped. */
export function exportOrdersCsv(loads: readonly ManualImportLoad[]): string {
  const columns = [
    "откуда",
    "куда",
    "дата погрузки с",
    "дата погрузки по",
    "вес т",
    "объём м³",
    "тип кузова",
    "ставка ₽",
    "заказчик",
    "внешний номер",
    "комментарий",
  ]
  const lines = loads.map((x) => [
    x.routeFrom,
    x.routeTo,
    x.loadingDate,
    x.loadingEnd,
    x.weight === null ? null : x.weight / 1000,
    x.volume,
    x.truckType,
    x.price,
    x.customer,
    x.externalId,
    x.comment,
  ])
  return [columns, ...lines].map((line) => line.map(escapeCsvCell).join(";")).join("\r\n") + "\r\n"
}
