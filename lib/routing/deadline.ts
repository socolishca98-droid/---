/** Deadlines are absolute instants, never ambiguous server-local timestamps. */
export function parseRouteDeadline(value: unknown): Date | null {
  if (
    typeof value !== "string" ||
    value.length > 40 ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  )
    return null
  const [year, month, day] = value.slice(0, 10).split("-").map(Number)
  const [hour, minute] = value.slice(11, 16).split(":").map(Number)
  const calendar = new Date(0)
  calendar.setUTCFullYear(year, month - 1, day)
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59
  )
    return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

/** Remaining journey time after accounting for preparation before departure. */
export function hoursUntilDeadline(deadline: Date, now: Date, preparationHours: number): number {
  return (deadline.getTime() - now.getTime()) / 3600000 - preparationHours
}
