import { parseOrderText } from "../orders/parse-request-text"

export type ScreenshotFields = Partial<
  Record<
    | "routeFrom"
    | "routeTo"
    | "cargoType"
    | "requirements"
    | "notes"
    | "weight"
    | "volume"
    | "price"
    | "clientName"
    | "clientContact"
    | "clientContact2",
    string
  >
>

/**
 * Разбор текста скриншота в поля заказа.
 *
 * Текст приходит из двух мест: серверной OCR.space (api/orders/parse-screenshot,
 * поле rawText) и браузерного tesseract.js (запасной режим без ключей).
 * Логика одна — иначе два режима заполняли бы форму по-разному.
 * Возвращаем только то, что нашли: пустые поля не затирают уже введённое.
 */
export function parseScreenshotText(text: string): ScreenshotFields {
  const patch: ScreenshotFields = {}
  const allLines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  // После карточки на скриншоте может начинаться следующая заявка. Считаем
  // заголовком только строку с маршрутом и расстоянием/ставкой — обычная
  // строка маршрута внутри первой карточки не является новой заявкой.
  let sawHeading = false
  let sawContacts = false
  let end = allLines.length
  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i]
    const heading = /(?:→|->|\s[-–—]\s)/.test(line) && /\d[\d \t]*(?:км|km|руб|₽)/i.test(line)
    if (heading && (sawHeading || sawContacts)) {
      end = i
      break
    }
    if (heading) sawHeading = true
    if (/^КОНТАКТЫ$/i.test(line)) sawContacts = true
  }
  const lines = allLines.slice(0, end)
  text = lines.join("\n")

  const cleanCity = (s?: string) =>
    (s ?? "")
      .replace(/^[^А-ЯЁA-Z]+/i, "")
      .replace(/[ \t]+\d[\d \t.,]*(?:тыс\.?[ \t]*руб|руб|₽|км|km).*$/i, "")
      .trim()
  const labelValue = (pattern: RegExp) => {
    const index = lines.findIndex((line) => pattern.test(line))
    if (index < 0) return ""
    const match = lines[index].match(pattern)
    const sameLine = match?.[1]?.trim()
    if (sameLine) return cleanCity(sameLine)
    const next = lines[index + 1] || ""
    return /^(?:откуда|куда|погрузка|загрузка|выгрузка|разгрузка|груз|вес|цена)\s*[:—-]/i.test(next)
      ? ""
      : cleanCity(next)
  }
  const routeFromLabel = labelValue(/^(?:откуда|погрузка|загрузка|адрес погрузки)\s*[:—-]\s*(.*)$/i)
  const routeToLabel = labelValue(/^(?:куда|выгрузка|разгрузка|адрес выгрузки)\s*[:—-]\s*(.*)$/i)
  const routeLine = lines.find((line) => {
    if (/^→/.test(line)) return false
    const parts = line.split(/\s*(?:→|->|\s[-–—]\s)\s*/)
    if (parts.length !== 2 || /(?:руб|₽|ндс|км|телефон)/i.test(parts[0])) return false
    const cities = parts.map(cleanCity)
    return cities.every((city) => city && /[А-ЯЁA-Z]/i.test(city) && !/(?:руб|₽|ндс|км|телефон)/i.test(city))
  })
  const routeParts = routeLine?.split(/\s*(?:→|->|\s[-–—]\s)\s*/) ?? []
  const arrowIndex = lines.findIndex((line) => /^→\s*[А-ЯЁA-Z]/i.test(line))
  const beforeArrow = arrowIndex > 0 ? lines[arrowIndex - 1] : ""
  const routeFromAlt =
    cleanCity(routeParts[0]) ||
    (beforeArrow && !/^(?:груз|контакты|заявка|маршрут|вес|цена)(?![А-Яа-яЁёA-Za-z])/i.test(beforeArrow)
      ? cleanCity(beforeArrow)
      : "")
  const routeToAlt =
    cleanCity(routeParts[1]) || cleanCity(arrowIndex >= 0 ? lines[arrowIndex].replace(/^→\s*/, "") : "")
  const tysMatch = text.match(/(\d+(?:[.,]\d+)?)\s*тыс\.?\s*руб/i)
  const rubMatch = text.match(/(\d[\d \t]{2,})[ \t]*(?:₽|руб)/i)
  const weightMatch = text.match(/(\d[\d \t]*(?:[.,]\d+)?)[ \t]*(?:тонн[а-яё]*|т(?![а-яё])|кг)/i)
  const slashMatch = text.match(/(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)\s+([^\n]+)/)
  const volMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:м3|м³|куб)/i)

  const allPhones = Array.from(
    new Set(
      (text.match(/(?:\+7|8)[\s\-()]*\d{3}[\s\-()]*\d{3}[\s\-()]*\d{2}[\s\-()]*\d{2}/g) ?? []).map((p) => p.trim())
    )
  )
  const managerMatch = text.match(
    /(?:\+7|8)[ \t\-()]*\d{3}[ \t\-()]*\d{3}[ \t\-()]*\d{2}[ \t\-()]*\d{2}[, \t]+([А-ЯЁ][а-яё]{2,20})/
  )
  const contactStr = allPhones[0] ? `${allPhones[0]}${managerMatch?.[1] ? ` (${managerMatch[1]})` : ""}` : ""
  const contactStr2 = allPhones[1] ?? ""

  const contactsIdx = lines.findIndex((line) => /^КОНТАКТЫ$/i.test(line))
  const afterContacts = contactsIdx >= 0 ? lines[contactsIdx + 1] : undefined
  const contactFirm =
    afterContacts &&
    /[А-ЯЁA-Z]/i.test(afterContacts) &&
    !/^(?:код|контакт|телефон|написать)\s*[: ]/i.test(afterContacts) &&
    !/(?:\+7|8)[ \t\-()]*\d{3}/.test(afterContacts)
      ? afterContacts
      : undefined
  const firmLine =
    contactFirm ??
    lines.find(
      (line) => /(?:^|\s)(?:ИП|ООО|АО|ПАО)(?![А-ЯЁа-яёA-Za-z])/i.test(line) || /,\s*ИП(?![А-ЯЁа-яёA-Za-z])/i.test(line)
    )

  const refMatch = text.match(/(реф\.?(?:[ \t]*(?:[-+]\d+(?:°[cс]?)?|\d+°[cс]?))?|тент|фургон|изотерм|борт|трал)/i)
  const extraLines = lines
    .filter(
      (l) =>
        /(\d[\d\s.,]*\s*(?:тыс\.?\s*руб|₽|руб).*(?:НДС|нал)|предопл|загр\/выгр|без торга|прям\.дог)/i.test(l) &&
        !/нояб|дек|янв|фев|мар|апр|май|июн|июл|авг|сен|окт|ТракРадар|^\d+\s*т,|м3|м³|МЗ/i.test(l)
    )
    .map((l) => l.replace(/\s+\d+[.,]?\d*\s*руб\/км.*$/i, "").trim())
  const listingDates = text.match(
    /\b\d{1,2}(?:[ \t]*[-–—][ \t]*\d{1,2})?[ \t]+(?:янв|фев|мар|апр|май|июн|июл|авг|сен|окт|нояб|дек)\.?/i
  )
  if (listingDates) extraLines.unshift(`Даты в объявлении: ${listingDates[0]}`)
  const notesVal = Array.from(new Set(extraLines)).slice(0, 6).join("\n")

  let priceVal = ""
  if (tysMatch) {
    priceVal = String(Math.round(parseFloat(tysMatch[1].replace(",", ".")) * 1000))
  } else if (rubMatch) {
    priceVal = rubMatch[1].replace(/\s+/g, "")
  }

  let weightKg = ""
  if (weightMatch) {
    const num = parseFloat(weightMatch[1].replace(/\s/g, "").replace(",", "."))
    weightKg = /кг/i.test(weightMatch[0]) ? String(Math.round(num)) : String(Math.round(num * 1000))
  } else if (slashMatch) {
    weightKg = String(Math.round(parseFloat(slashMatch[1].replace(",", ".")) * 1000))
  }

  const volVal =
    volMatch?.[1]?.replace(",", ".") ??
    (slashMatch?.[2] && /\d/.test(slashMatch[2]) ? slashMatch[2].replace(",", ".") : "")
  const dateCargoMatch = text.match(
    /(?:янв|фев|мар|апр|май|июн|июл|авг|сен|окт|нояб|дек)\.?\s*,?\s*([А-ЯЁа-яё][^\n]{2,40})/
  )
  const baseCargo = (slashMatch?.[3] ?? dateCargoMatch?.[1] ?? "").replace(/\s+\d+[.,]?\d*\s*руб\/км.*$/i, "").trim()

  const parsed = parseOrderText(text).fields
  if (routeFromLabel || routeFromAlt) patch.routeFrom = routeFromLabel || routeFromAlt
  if (routeToLabel || routeToAlt) patch.routeTo = routeToLabel || routeToAlt
  if (weightKg) patch.weight = weightKg
  if (volVal) patch.volume = volVal
  if (priceVal) patch.price = priceVal
  if (firmLine?.trim()) patch.clientName = firmLine.trim()
  if (contactStr) patch.clientContact = contactStr
  if (contactStr2) patch.clientContact2 = contactStr2
  if (parsed.cargoType || baseCargo) patch.cargoType = parsed.cargoType || baseCargo
  if (parsed.requirements || refMatch?.[1]?.trim()) patch.requirements = parsed.requirements || refMatch?.[1]?.trim()
  if (notesVal) patch.notes = notesVal
  return patch
}

/** Поля из внешнего сервиса считаются непроверенными: никаких объектов и NaN в форму. */
export function normalizeScreenshotFields(value: unknown): ScreenshotFields {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const input = value as Record<string, unknown>
  const fields: ScreenshotFields = {}
  const keys: (keyof ScreenshotFields)[] = [
    "routeFrom",
    "routeTo",
    "cargoType",
    "requirements",
    "notes",
    "weight",
    "volume",
    "price",
    "clientName",
    "clientContact",
    "clientContact2",
  ]
  for (const key of keys) {
    const item = input[key]
    if (typeof item !== "string" && typeof item !== "number") continue
    const text = String(item).trim()
    if (!text || text.length > 1000) continue
    if (key === "weight" || key === "volume" || key === "price") {
      const normalized = text.replace(/\s/g, "").replace(",", ".")
      if (!/^\d+(?:\.\d+)?$/.test(normalized) || !Number.isFinite(Number(normalized))) continue
      fields[key] = normalized
    } else fields[key] = text
  }
  return fields
}
