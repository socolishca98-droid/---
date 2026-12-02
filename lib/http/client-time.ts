// lib/http/client-time.ts
//
// Разбор метки времени, присланной клиентом (clientIssuedAt / capturedAt).
//
// Зачем: события доехавшие не в момент нажатия (офлайн-очередь команд,
// буфер GPS) должны получить время нажатия/съёмки, а не время доставки —
// иначе отметки этапов и «свежесть» позиции водителя искажаются.
//
// Доверять часам телефона можно лишь с оговорками: в будущее не забегаем
// дальше 5 минут (клампим к серверному «сейчас»), старше 7 дней метку
// отметаем — это уже другое время и другая достоверность. Всё остальное
// считается невалидным — вызывающий использует серверное время.

const FIVE_MINUTES_MS = 5 * 60 * 1000
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

/**
 * ISO-строка → Date, если она в допустимых границах; иначе null.
 * Будущее более чем на 5 минут — null (вызывающий возьмёт серверное время).
 */
export function parseClientIssuedAt(raw: unknown): Date | null {
  if (!raw || typeof raw !== "string") return null
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return null

  const serverNow = Date.now()
  if (parsed.getTime() > serverNow + FIVE_MINUTES_MS) return null
  if (parsed.getTime() < serverNow - SEVEN_DAYS_MS) return null
  return parsed
}
