// lib/routing/time.ts
//
// Time Engine: календарное расписание рейса.
//
// Что здесь считается и чего не было в старом сборщике:
//   · ожидание окна погрузки и выгрузки — отдельной статьёй, а не «как-нибудь
//     внутри часов»;
//   · рабочие часы точки погрузки (склад не начинает в 3 ночи);
//   · отдых водителя по норме КОНКРЕТНОЙ организации (не зашитые 9/11);
//   · местное время каждой точки и переходы часовых поясов: рейс из
//     Екатеринбурга в Красноярск идёт через два пояса, и «погрузка в 9 утра» —
//     это время склада, а не сервера;
//   · разделение «время в движении» и «календарная длительность» — логист
//     планирует машину по календарю.
//
// Модуль чистый: ни базы, ни сети, ни текущего времени «из системы» — всё
// приходит аргументами, поэтому расписание воспроизводимо.

import type { LoadOrder, Place, Settings, TimeWindow } from "./types"

/** ISO boundary; null means omitted, NaN means explicitly malformed. */
export function windowBoundary(value: string | null | undefined): number | null {
  if (value == null || value === "") return null
  if (typeof value !== "string") return NaN
  // A civil date/time without an offset is not an unambiguous instant.
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/.exec(value)
  if (!match) return NaN
  const year = Number(match[1]),
    month = Number(match[2]),
    day = Number(match[3])
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > days[month - 1] ||
    Number(match[4] ?? 0) > 23 ||
    Number(match[5] ?? 0) > 59 ||
    Number(match[6] ?? 0) > 59 ||
    (match[8] && match[8] !== "Z" && (Number(match[8].slice(1, 3)) > 23 || Number(match[8].slice(4, 6)) > 59))
  )
    return NaN
  return Date.parse(value)
}

/** Validate before planning. `to` limits the operation start in this routing
 * contract; it does not prove that completion is within a source deadline.
 * A missing end is not expiry.
 */
export function windowProblem(window: TimeWindow, label: string, now?: Date): string | null {
  const from = windowBoundary(window.from),
    to = windowBoundary(window.to)
  if ((from !== null && !Number.isFinite(from)) || (to !== null && !Number.isFinite(to)))
    return `некорректная граница окна ${label}`
  if (from !== null && to !== null && from > to) return `обратный интервал ${label}`
  if (now && to !== null && to < now.getTime()) return `окно ${label} уже закончилось`
  return null
}

export function orderWindowProblem(order: LoadOrder, now: Date): string | null {
  return (
    order.temporalInputProblems?.join("; ") ||
    windowProblem(order.window.pickup, "погрузки", now) ||
    windowProblem(order.window.delivery, "выгрузки")
  )
}

export interface TimeEngineInput {
  /** Момент выезда (UTC) */
  departAt: Date
  settings: Pick<Settings, "drivingLimitHours" | "restHours" | "openingHour" | "preparationHours">
}

/**
 * Форматтеры кешируются: создание `Intl.DateTimeFormat` — самая дорогая
 * операция в расчёте расписания (десятки микросекунд, а вызывается она на
 * каждой точке каждого варианта). Кеш на часовой пояс, а не на вызов.
 */
const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone)
  if (cached) return cached
  const created = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
  formatters.set(timeZone, created)
  return created
}

/**
 * Смещение хранится по минуте UTC, а не по суткам: в день перевода часов
 * один и тот же пояс может иметь разные смещения. Минутная точность совпадает
 * с публичным форматом смещения в этом модуле.
 */
const offsetCache = new Map<string, number>()

/** Смещение часового пояса в минутах для конкретного момента. */
export function zoneOffsetMinutes(date: Date, timeZone: string | null | undefined): number {
  return zoneOffsetMinutesAtMs(date.getTime(), timeZone)
}

/**
 * То же по миллисекундам: объект `Date` создаётся только при промахе кеша.
 * В переборе цепочек эта функция вызывается на каждом переходе, и лишняя
 * аллокация на вызов — это и время, и работа сборщика мусора.
 */
export function zoneOffsetMinutesAtMs(ms: number, timeZone: string | null | undefined): number {
  if (!timeZone) return 0
  const minute = Math.floor(ms / 60_000)
  const key = `${timeZone}|${minute}`
  const cached = offsetCache.get(key)
  if (cached !== undefined) return cached
  const computed = computeZoneOffsetMinutes(new Date(minute * 60_000), timeZone)
  if (offsetCache.size >= 20_000) offsetCache.clear()
  offsetCache.set(key, computed)
  return computed
}

function computeZoneOffsetMinutes(date: Date, timeZone: string): number {
  try {
    const parts = formatterFor(timeZone).formatToParts(date)
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0)
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"))
    return Math.round((asUtc - date.getTime()) / 60000)
  } catch {
    return 0
  }
}

/** Местное время точки: часы и минуты. */
export function localClock(date: Date, timeZone: string | null | undefined): { hour: number; minute: number } {
  const offset = zoneOffsetMinutes(date, timeZone)
  const local = new Date(date.getTime() + offset * 60000)
  return { hour: local.getUTCHours(), minute: local.getUTCMinutes() }
}

/** Подпись «02.11, 09:40 (Moscow)» — для таймлайна на экране. */
export function formatLocal(date: Date, place: Place | null): string {
  const offset = zoneOffsetMinutes(date, place?.timeZone)
  const local = new Date(date.getTime() + offset * 60000)
  const day = String(local.getUTCDate()).padStart(2, "0")
  const month = String(local.getUTCMonth() + 1).padStart(2, "0")
  const hh = String(local.getUTCHours()).padStart(2, "0")
  const mm = String(local.getUTCMinutes()).padStart(2, "0")
  const zone = place?.timeZone ? ` (${place.timeZone.split("/").pop()})` : ""
  return `${day}.${month}, ${hh}:${mm}${zone}`
}

/**
 * Ближайший момент наступления местного часа. Повторяющийся час выбирается
 * по фактическому моменту: ближайшее наступление после прибытия. Если час
 * пропущен при переводе часов вперёд, открытие — первый существующий момент
 * после скачка, а не несуществующее местное время.
 */
function atLocalHourMs(startMs: number, timeZone: string | null | undefined, hour: number): number {
  const offset = zoneOffsetMinutesAtMs(startMs, timeZone)
  const localStart = startMs + offset * 60_000
  const dayStart = Math.floor(localStart / 86_400_000) * 86_400_000

  // Сегодня или завтра: обычно достаточно одной итерации. Рассматриваем оба
  // смещения вокруг даты, чтобы не потерять повторяющееся местное время.
  for (let day = 0; day <= 2; day += 1) {
    const target = dayStart + day * 86_400_000 + hour * 3_600_000
    const guess = target - offset * 60_000
    const offsets = new Set([
      offset,
      zoneOffsetMinutesAtMs(guess - 36 * 3_600_000, timeZone),
      zoneOffsetMinutesAtMs(guess + 36 * 3_600_000, timeZone),
      zoneOffsetMinutesAtMs(guess, timeZone),
    ])
    const candidates = [...offsets].map((candidateOffset) => {
      const instant = target - candidateOffset * 60_000
      return { instant, local: instant + zoneOffsetMinutesAtMs(instant, timeZone) * 60_000 }
    })
    const exact = candidates.filter((candidate) => candidate.local === target)
    const future = exact.filter((candidate) => candidate.instant >= startMs)
    if (future.length) return Math.min(...future.map((candidate) => candidate.instant))

    // Нет ни одного точного совпадения: местный час попал в пропуск при
    // переходе. Находим сам момент скачка, а не прибавляем длительность
    // пропуска: например, на Lord Howe переход составляет 30 минут.
    if (!exact.length) {
      const lower = candidates.filter((candidate) => candidate.local < target).sort((a, b) => b.instant - a.instant)[0]
      const upper = candidates.filter((candidate) => candidate.local > target).sort((a, b) => a.instant - b.instant)[0]
      if (lower && upper && lower.instant < upper.instant) {
        let left = lower.instant
        let right = upper.instant
        while (right - left > 1) {
          const middle = Math.floor((left + right) / 2)
          const local = middle + zoneOffsetMinutesAtMs(middle, timeZone) * 60_000
          if (local >= target) right = middle
          else left = middle
        }
        if (right >= startMs) return right
      }
    }
  }
  // Для невалидных настроек/поясов сохраняем прежний нейтральный fallback.
  return startMs
}

export function atLocalHour(date: Date, timeZone: string | null | undefined, hour: number): Date {
  return new Date(atLocalHourMs(date.getTime(), timeZone, hour))
}

export interface DriveState {
  /** Часы за рулём с последнего отдыха */
  sinceRest: number
  /** Сколько отдыха уже добавлено в календарь */
  restHours: number
  /** Часы вождения всего */
  drivingHours: number
}

/**
 * Движение по участку с нормами отдыха.
 *
 * Возвращает момент прибытия и обновлённое состояние. Отдых не «съедается»
 * молча: он добавляется в календарь, иначе «успеваем» будет ложью.
 */
export function driveSegment(
  start: Date,
  hours: number,
  state: DriveState,
  settings: TimeEngineInput["settings"]
): { arriveAt: Date; state: DriveState; restAdded: number } {
  const limit = Math.max(1, settings.drivingLimitHours)
  const rest = Math.max(0, settings.restHours)
  let remaining = Math.max(0, hours)
  let sinceRest = state.sinceRest
  let clock = start.getTime()
  let restAdded = 0
  let guard = 0
  while (remaining > 1e-9 && guard++ < 500) {
    const available = limit - sinceRest
    if (remaining <= available + 1e-9) {
      clock += remaining * 3600000
      sinceRest += remaining
      remaining = 0
      break
    }
    // Доехали до предела вождения — обязательный отдых.
    clock += available * 3600000
    remaining -= available
    clock += rest * 3600000
    restAdded += rest
    sinceRest = 0

    // Не обрывать длинное плечо на защитном лимите цикла. Обычно эта ветка
    // не нужна: сроки интерфейса намного короче 500 смен. При аномально
    // большом плече считаем полные смены арифметически, оставляя последнюю
    // для обычного кода (на точной границе лишний отдых не добавляется).
    if (guard === 1 && Number.isFinite(remaining) && Number.isFinite(limit) && remaining > 498 * limit) {
      const fullCycles = Math.max(0, Math.ceil((remaining - 1e-9) / limit) - 1)
      clock += fullCycles * (limit + rest) * 3600000
      restAdded += fullCycles * rest
      remaining -= fullCycles * limit
    }
  }
  if (remaining > 1e-9) {
    throw new RangeError("Не удалось рассчитать весь участок движения")
  }
  return {
    arriveAt: new Date(clock),
    state: {
      sinceRest,
      restHours: state.restHours + restAdded,
      drivingHours: state.drivingHours + Math.max(0, hours),
    },
    restAdded,
  }
}

/** Начало работы точки: не раньше открытия и не раньше окна. */
export function readyFrom(
  arrival: Date,
  place: Place,
  windowFrom: string | null | undefined,
  openingHour: number
): { startAt: Date; waitingHours: number } {
  const ready = readyFromMs(arrival.getTime(), place.timeZone, windowFrom, openingHour)
  return { startAt: new Date(ready.startMs), waitingHours: ready.waitingHours }
}

/**
 * То же, что `readyFrom`, но принимает и возвращает миллисекунды.
 *
 * Зачем: в переборе цепочек эта функция вызывается на каждом переходе (сотни
 * тысяч раз). Объекты и поиск возможных смещений нужны только если приходится
 * ждать открытия; обычный проход остаётся простой арифметикой.
 */
export function readyFromMs(
  arrivalMs: number,
  timeZone: string | null | undefined,
  windowFrom: string | null | undefined,
  openingHour: number
): { startMs: number; waitingHours: number } {
  let startMs = arrivalMs
  if (windowFrom) {
    const windowMs = Date.parse(windowFrom)
    if (!Number.isNaN(windowMs) && windowMs > startMs) startMs = windowMs
  }
  if (openingHour > 0) {
    const offset = zoneOffsetMinutesAtMs(startMs, timeZone)
    const localMs = startMs + offset * 60000
    const localHour = Math.floor((localMs - Math.floor(localMs / 86_400_000) * 86_400_000) / 3_600_000)
    if (localHour < openingHour) {
      startMs = atLocalHourMs(startMs, timeZone, openingHour)
    }
  }
  return { startMs, waitingHours: Math.max(0, (startMs - arrivalMs) / 3_600_000) }
}

/** Позже окна — опоздание: это предупреждение, а не отказ. */
/** The same pickup-time check is used by sequential and shared materialization. */
export function pickupTimeProblem(order: LoadOrder, startAt: Date): string | null {
  if (lateBy(startAt, order.window.pickup.to) !== null) return "окно погрузки закрыто"
  if (order.availabilityExpiresAt) {
    const expires = order.availabilityExpiresAt.getTime()
    if (!Number.isFinite(expires) || expires <= startAt.getTime()) return "срок актуальности груза истёк"
  }
  return null
}

export function lateBy(startAt: Date, windowTo: string | null | undefined): number | null {
  if (!windowTo) return null
  const to = new Date(windowTo)
  if (Number.isNaN(to.getTime())) return null
  const hours = (startAt.getTime() - to.getTime()) / 3600000
  return hours > 0 ? Math.round(hours * 10) / 10 : null
}
