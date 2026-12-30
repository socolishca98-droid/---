/** Reconstruction from server-produced chronology, not actual driver history. */
import { driveSegment, type DriveState } from "./time"
import type { PlannedStop, PlannedSegment, Place, Settings } from "./types"

const same = (a: Place, b: Place) =>
  !!a?.point && !!b?.point && a.point.lat === b.point.lat && a.point.lng === b.point.lng
/** Segments store hours rounded to 0.01. Recover elapsed driving from the
 * actual interval, like labour-advisory, then verify with the time engine. */
export function reconstructDriveState(
  input: { startAt: Date; startPlace: Place; stops: readonly PlannedStop[]; segments: readonly PlannedSegment[] },
  settings: Settings
): { ok: true; state: DriveState } | { ok: false; issue: string } {
  if (!(settings.drivingLimitHours > 0) || !(settings.restHours > 0))
    return { ok: false, issue: "Недостаточно настроек для восстановления отдыха" }
  let previous = input.startAt.getTime(),
    place = input.startPlace,
    index = 0
  let state: DriveState = { sinceRest: 0, restHours: 0, drivingHours: 0 }
  if (!Number.isFinite(previous)) return { ok: false, issue: "Некорректное время начала" }
  for (const stop of input.stops) {
    const arrival = stop.arriveAt.getTime(),
      end = stop.endAt.getTime(),
      segment = input.segments[index]
    if (!Number.isFinite(arrival) || !Number.isFinite(end) || arrival < previous || end < arrival)
      return { ok: false, issue: "Некорректная хронология остановок" }
    if (segment && segment.orderId === stop.orderId && same(segment.from, place) && same(segment.to, stop.place)) {
      const span = (arrival - previous) / 3600000
      const rests = Math.round((span - segment.hours) / settings.restHours)
      if (
        !Number.isFinite(segment.hours) ||
        rests < 0 ||
        Math.abs(span - rests * settings.restHours - segment.hours) > 0.03
      )
        return { ok: false, issue: "Часы участка не соответствуют хронологии и отдыху" }
      const driving = span - rests * settings.restHours
      if (driving < 0) return { ok: false, issue: "Отрицательное время движения" }
      const computed = driveSegment(new Date(previous), driving, state, settings)
      if (
        Math.abs(computed.arriveAt.getTime() - arrival) > 1000 ||
        Math.abs(computed.restAdded - rests * settings.restHours) > 0.001
      )
        return { ok: false, issue: "Отдых не соответствует восстановленным счётчикам" }
      state = computed.state
      index++
    } else if (!same(place, stop.place) || Math.abs(arrival - previous) > 1000)
      return { ok: false, issue: "Нет связанного участка или нарушена хронология" }
    previous = end
    place = stop.place
  }
  if (index !== input.segments.length) return { ok: false, issue: "Лишние участки в хронологии" }
  return { ok: true, state }
}
