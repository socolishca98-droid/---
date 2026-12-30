import type { RoutePlan, Settings } from "./types"

// Advisory reference values only; their legal applicability is not established.
export const LABOUR_REFERENCES = {
  dailyHours: 9,
  extendedDailyHours: 10,
  extendedDaysPerWeek: 2,
  weeklyHours: 56,
  twoWeekHours: 90,
  continuousHours: 4.5,
  breakMinutes: 45,
  dailyRestHours: 11,
} as const

export interface LabourAdvisory {
  status: "estimated" | "unavailable"
  notice: string
  timeZone: string
  daily: Array<{ date: string; drivingHours: number }>
  maxDaily: { date: string; drivingHours: number } | null
  calendarWeeks: Array<{ monday: string; drivingHours: number }>
  rolling7Hours: number | null
  longestContinuousHours: number | null
  rests: Array<{ start: string; end: string; hours: number }>
  violations: Array<{ reference: string; actual: number; limit: number; excess: number; period?: string }>
}
const H = 3_600_000
const NOTICE =
  "Оценка по восстановленной хронологии, не фактические события водителя и не юридическая проверка; применимость норм, другие перерывы и история вне маршрута неизвестны."
const round = (n: number) => Math.round(n * 100) / 100
const at = (d: Date) => new Date(d).getTime()
const same = (a: RoutePlan["stops"][number]["place"], b: RoutePlan["stops"][number]["place"]) =>
  a.id === b.id ||
  Boolean(
    a.point &&
    b.point &&
    a.point.lat.toFixed(6) === b.point.lat.toFixed(6) &&
    a.point.lng.toFixed(6) === b.point.lng.toFixed(6)
  )

/** Pure estimate; never used to validate, select or rank a route. */
export function labourAdvisory(plan: RoutePlan, settings: Settings, timeZone = "UTC"): LabourAdvisory {
  const unavailable = (): LabourAdvisory => ({
    status: "unavailable",
    notice: NOTICE + " Недостаточно данных для восстановления.",
    timeZone,
    daily: [],
    maxDaily: null,
    calendarWeeks: [],
    rolling7Hours: null,
    longestContinuousHours: null,
    rests: [],
    violations: [],
  })
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    const dayOf = (t: number) => {
      const parts = formatter.formatToParts(new Date(t))
      const p = (kind: string) => parts.find((x) => x.type === kind)?.value ?? ""
      return `${p("year")}-${p("month")}-${p("day")}`
    }
    const weekOf = (day: string) => {
      const d = new Date(`${day}T00:00:00.000Z`)
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
      return d.toISOString().slice(0, 10)
    }
    if (!(settings.drivingLimitHours > 0 && settings.restHours > 0)) return unavailable()
    const chunks: Array<{ start: number; end: number }> = []
    const rests: LabourAdvisory["rests"] = []
    let previous = at(plan.schedule.startAt),
      since = 0,
      index = 0
    if (!Number.isFinite(previous)) return unavailable()
    for (const stop of plan.stops) {
      const arrival = at(stop.arriveAt),
        end = at(stop.endAt),
        segment = plan.segments[index]
      if (!Number.isFinite(arrival) || !Number.isFinite(end) || arrival < previous - 1000) return unavailable()
      if (segment && segment.orderId === stop.orderId && same(segment.to, stop.place)) {
        index += 1
        const span = (arrival - previous) / H
        const count = Math.round((span - segment.hours) / settings.restHours)
        if (count < 0 || Math.abs(span - count * settings.restHours - segment.hours) > 0.03) return unavailable()
        let clock = previous,
          left = span - count * settings.restHours,
          reconstructed = 0
        while (left > 1e-8) {
          let available = settings.drivingLimitHours - since
          if (available < 1e-7) {
            const finish = clock + settings.restHours * H
            rests.push({
              start: new Date(clock).toISOString(),
              end: new Date(finish).toISOString(),
              hours: settings.restHours,
            })
            clock = finish
            since = 0
            reconstructed += 1
            available = settings.drivingLimitHours
          }
          const driven = Math.min(available, left)
          chunks.push({ start: clock, end: clock + driven * H })
          clock += driven * H
          since += driven
          left -= driven
        }
        if (reconstructed !== count || Math.abs(clock - arrival) > 1000) return unavailable()
      } else if (Math.abs(arrival - previous) > 1000) return unavailable()
      previous = end
    }
    if (index !== plan.segments.length) return unavailable()
    const dailyMap = new Map<string, number>()
    for (const interval of chunks) {
      let cursor = interval.start
      while (cursor < interval.end - 0.01) {
        const end = Math.min(interval.end, (Math.floor(cursor / 60_000) + 1) * 60_000)
        const day = dayOf(cursor)
        dailyMap.set(day, (dailyMap.get(day) ?? 0) + (end - cursor) / H)
        cursor = end
      }
    }
    const daily = [...dailyMap]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, hours]) => ({ date, drivingHours: round(hours) }))
    const weeks = new Map<string, number>()
    const extensions = new Map<string, number>()
    for (const [date, hours] of dailyMap) {
      const monday = weekOf(date)
      weeks.set(monday, (weeks.get(monday) ?? 0) + hours)
      if (hours > LABOUR_REFERENCES.dailyHours + 1e-6) extensions.set(monday, (extensions.get(monday) ?? 0) + 1)
    }
    const calendarWeeks = [...weeks]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([monday, h]) => ({ monday, drivingHours: round(h) }))
    const rolling = (hours: number) => {
      const window = hours * H
      let max = 0
      for (const end of chunks.flatMap((x) => [x.start, x.end, x.start + window, x.end + window])) {
        const value =
          chunks.reduce((sum, x) => sum + Math.max(0, Math.min(end, x.end) - Math.max(end - window, x.start)), 0) / H
        max = Math.max(max, value)
      }
      return max
    }
    // Consecutive driving intervals without any stop count as one interval.
    let longest = 0,
      runStart = 0,
      runEnd = 0
    for (const x of chunks) {
      if (Math.abs(x.start - runEnd) > 1) runStart = x.start
      runEnd = x.end
      longest = Math.max(longest, (runEnd - runStart) / H)
    }
    const violations: LabourAdvisory["violations"] = []
    const report = (reference: string, actual: number, limit: number, period?: string) => {
      if (actual > limit + 1e-6)
        violations.push({
          reference,
          actual: round(actual),
          limit,
          excess: round(actual - limit),
          ...(period ? { period } : {}),
        })
    }
    for (const [date, hours] of dailyMap)
      report("daily_extended_hours", hours, LABOUR_REFERENCES.extendedDailyHours, date)
    for (const [week, count] of extensions)
      report("weekly_extended_days", count, LABOUR_REFERENCES.extendedDaysPerWeek, week)
    for (const [week, hours] of weeks) report("calendar_week_hours", hours, LABOUR_REFERENCES.weeklyHours, week)
    report("rolling_14_days_observed", rolling(336), LABOUR_REFERENCES.twoWeekHours)
    report("continuous_without_modeled_break", longest, LABOUR_REFERENCES.continuousHours)
    for (const rest of rests)
      if (rest.hours < LABOUR_REFERENCES.dailyRestHours)
        violations.push({
          reference: "daily_rest_hours",
          actual: rest.hours,
          limit: LABOUR_REFERENCES.dailyRestHours,
          excess: round(LABOUR_REFERENCES.dailyRestHours - rest.hours),
          period: rest.start,
        })
    return {
      status: "estimated",
      notice: NOTICE,
      timeZone,
      daily,
      maxDaily: daily.reduce<LabourAdvisory["maxDaily"]>(
        (best, x) => (!best || x.drivingHours > best.drivingHours ? x : best),
        null
      ),
      calendarWeeks,
      rolling7Hours: round(rolling(168)),
      longestContinuousHours: round(longest),
      rests,
      violations,
    }
  } catch {
    return unavailable()
  }
}

/** Optional pre-ranking estimate. Unknown reconstruction is reported, not
 * presented as compliance; only the three specified exceeded values exclude. */
export function filterLabourPlans<T extends RoutePlan>(plans: readonly T[], settings: Settings, zone: string) {
  const counts = { excluded: 0, daily: 0, weekly: 0, twoWeeks: 0, unavailable: 0 }
  const accepted = plans.filter((plan) => {
    const advisory = labourAdvisory(plan, settings, zone)
    if (advisory.status === "unavailable") {
      counts.unavailable++
      return true
    }
    const refs = new Set(advisory.violations.map((item) => item.reference))
    const daily = refs.has("daily_extended_hours"),
      weekly = refs.has("calendar_week_hours"),
      twoWeeks = refs.has("rolling_14_days_observed")
    if (!(daily || weekly || twoWeeks)) return true
    counts.excluded++
    counts.daily += Number(daily)
    counts.weekly += Number(weekly)
    counts.twoWeeks += Number(twoWeeks)
    return false
  })
  return { accepted, counts }
}
