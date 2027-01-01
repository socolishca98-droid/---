import type { EmptyReasons } from "./empty-reasons"
import type { ScanSummary } from "../ati/scan-diagnostics"

export interface BuildDiagnostics {
  cache: number | null
  loaded: number
  pool: number
  eligible: number | null
  selected: number | null
  variants: number
  origin: "server" | "local"
  reasons: EmptyReasons | null
  maxHours: number
  radius: number
  detour: number
  error?: "execution"
}
const n = (x: unknown): string =>
  typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 100000000 ? String(x) : "неизвестно"
const names = {
  beforeAccounting: "до учёта",
  noContact: "нет контакта",
  window: "окно",
  ttl: "актуальность",
  weight: "вес",
  volume: "объём",
  radius: "радиус",
  body: "кузов",
  price: "ставка",
  horizon: "срок",
  other: "другое",
} as const
const scanStates = { complete: "завершён", partial: "частичный", failed: "ошибка" } as const
const scanReasons = {
  auth: "доступ",
  rate: "ограничение",
  captcha: "проверка",
  disabled: "отключён",
  other: "другая ошибка",
} as const

/** Strict allowlist: never concatenate arbitrary provider, address, contact or client text. */
export function routeDiagnosticReport(input: {
  buildHash: string
  scan: { at: string; summary: ScanSummary } | null
  build: BuildDiagnostics | null
}): string {
  const hash = /^(?:[0-9a-f]{7}|[0-9a-f]{40})$/i.test(input.buildHash) ? input.buildHash.slice(0, 12) : "неизвестно"
  const lines = [`Сборка: ${hash}`]
  const scan = input.scan
  const stamp = scan && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(scan.at) ? scan.at : "неизвестно"
  if (scan) {
    const s = scan.summary
    lines.push(
      `Последний сбор: ${stamp}; ${scanStates[s.status] ?? "неизвестно"}; официальный API: ${n(s.boards)}; webapi: ${n(s.exchange)}; добавлено: ${n(s.added)}; обновлено: ${n(s.updated)}; причина: ${s.reason ? (scanReasons[s.reason] ?? "неизвестно") : "не указана"}.`
    )
    if (s.sourceStats) {
      for (const [label, stat] of [
        ["Площадки", s.sourceStats.boards],
        ["Поиск сайта", s.sourceStats.exchange],
      ] as const) {
        lines.push(
          `${label}: вызовов ${n(stat.calls)}, получено после разбора ${n(stat.received)}, вне региона ${n(stat.outsideRegion)}, без ID ${n(stat.missingIdentity)}, повторы ${n(stat.repeatedIdentity)}, отсеяно фильтром ${n(stat.filtered)}, отобрано ${n(stat.selected)}, записано ${n(stat.written)}, код ${stat.errorCode ?? "не указан"}.`
        )
      }
      lines.push(
        "Вызовы площадок — логические вызовы, возможные внутренние повторы не подсчитаны. Поиск сайта: число записей после разбора страниц; часть показателей может быть неизвестна."
      )
    }
  } else lines.push("Последний сбор: нет сведений.")
  if (!input.build) return [...lines, "Сборка маршрута ещё не выполнена."].join("\n")
  const b = input.build
  if (b.origin === "local") lines.push("Серверный расчёт не подтверждён: показан локальный результат или отказ.")
  if (b.error === "execution") lines.push("Ошибка: сборка прервана; подробности не получены.")
  lines.push(`Параметры: срок ${n(b.maxHours)} ч, радиус ${n(b.radius)} км, отклонение ${n(b.detour)} км.`)
  lines.push(
    `Воронка: в кеше ${n(b.cache)}, загружено на экран ${n(b.loaded)}, пул ${n(b.pool)}, допущено клиентом ${n(b.eligible)}, отправлено ${n(b.selected)}, вариантов ${n(b.variants)}.`
  )
  lines.push(
    `Результат: ${b.variants > 0 ? "варианты найдены" : "вариантов нет"}; источник расчёта: ${b.origin === "server" ? "сервер" : "локально"}.`
  )
  if (b.reasons) {
    lines.push(
      `Учтённые исключения: ${Object.entries(names)
        .map(([key, label]) => `${label}: ${n(b.reasons?.counts?.[key as keyof typeof names])}`)
        .join(", ")}.`
    )
    if (b.reasons.incomplete) lines.push("Данные об исключениях неполные; неизвестные этапы не подсчитаны.")
  } else lines.push("Причины исключений не получены.")
  return lines.join("\n")
}

/** Invoked synchronously by the click handler before yielding, including on iOS. */
export async function copyReportToClipboard(
  text: string,
  clipboard: Pick<Clipboard, "writeText"> | null | undefined
): Promise<boolean> {
  if (!clipboard) return false
  try {
    await clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
