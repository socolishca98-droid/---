import type { ShiftSegment } from "./timeline"

/** Ожидание рейса — не ожидание на точке. Последнее остаётся рабочим временем. */
const isRestInterval = (status: string) => status === "waiting" || status === "resting" || status === "sleeping"

/** Подсказка по записанным статусам, не медицинское или юридическое заключение. */
export function restFromTimeline(params: {
  segments: readonly ShiftSegment[]
  status: string
  limitMin: number
  minBreakMin: number
  historyIncomplete: boolean
}) {
  let drivenSeconds = 0
  let breakSeconds = 0
  for (const segment of params.segments) {
    if (isRestInterval(segment.status)) {
      breakSeconds += Math.max(0, segment.seconds)
      if (breakSeconds >= params.minBreakMin * 60) drivenSeconds = 0
    } else {
      breakSeconds = 0
      if (segment.status === "driving") drivenSeconds += Math.max(0, segment.seconds)
    }
  }
  const resting = params.status === "resting" || params.status === "sleeping"
  const waitingRest = params.status === "waiting"
  const breakActive = resting || waitingRest
  const currentBreakMin = breakActive ? Math.floor(breakSeconds / 60) : 0
  return {
    resting,
    waitingRest,
    historyIncomplete: params.historyIncomplete,
    restDue: !breakActive && drivenSeconds >= params.limitMin * 60,
    drivingMinutes: Math.floor(drivenSeconds / 60),
    drivingSeconds: drivenSeconds,
    minutesToRest: Math.max(0, Math.ceil((params.limitMin * 60 - drivenSeconds) / 60)),
    currentBreakMin,
    breakCounts: breakActive && breakSeconds >= params.minBreakMin * 60,
    limitMin: params.limitMin,
    minBreakMin: params.minBreakMin,
  }
}
