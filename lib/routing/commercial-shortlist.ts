/** Cheap ordering of the existing bounded commercial input; no route search. */
import { fuelLiters, handlingHours, shiftCount } from "./builder"
import { computeEconomics } from "./economics"
import type { DistanceEngine } from "./distance"
import type { LoadOrder, RoutePlan, Settings, Vehicle } from "./types"

type Candidate = { order: LoadOrder }
/** Conditional gross payment = configured contribution threshold × loaded km.
 * This is solely a heuristic, not an offer, quote or economic prediction. */
export function rankCommercialCandidates<T extends Candidate>(
  candidates: readonly T[],
  base: RoutePlan,
  vehicle: Vehicle,
  settings: Settings,
  distance: DistanceEngine
): T[] {
  const last = [...base.stops].reverse().find((stop) => stop.kind === "unload")
  if (!last) return [...candidates].sort((a, b) => a.order.id.localeCompare(b.order.id))
  const destination = vehicle.returnBase ?? vehicle.homeBase
  const segment = (
    a: typeof last.place,
    b: typeof last.place,
    kind: "loaded" | "deadhead",
    exchangeKm?: number | null
  ) =>
    a.id === b.id && !(exchangeKm && exchangeKm > 0)
      ? { km: 0, hours: 0 }
      : distance.segment(a, b, kind, { exchangeKm: exchangeKm ?? null })
  const oldReturn = segment(last.place, destination, "deadhead")
  const oldFuel =
    base.economics.fuelLiters ??
    base.segments.reduce((sum, s) => sum + fuelLiters(s.km, s.weightKg ?? null, vehicle), 0)
  const schedule = base.schedule,
    baseArgs = {
      revenue: base.economics.revenue,
      totalKm: base.economics.totalKm,
      loadedKm: base.economics.loadedKm,
      fuelLiters: oldFuel,
      tollsRub: base.economics.tollsRub,
      returnCommitmentRub: base.economics.netRub - base.economics.netCommittedRub,
      schedule,
      cost: vehicle.cost,
    }
  let baseNet: number
  try {
    baseNet = computeEconomics(baseArgs).netCommittedRub
  } catch {
    baseNet = base.economics.netCommittedRub
  }
  const ranked = candidates.map((candidate) => {
    const order = candidate.order
    try {
      const approach = segment(last.place, order.pickup, "deadhead"),
        loaded = segment(order.pickup, order.delivery, "loaded", order.exchangeKm),
        back = segment(order.delivery, destination, "deadhead")
      const removed = base.returned.kind === "empty" ? oldReturn : { km: 0, hours: 0 }
      const deltaKm = approach.km + loaded.km + back.km - removed.km
      const deltaHours = approach.hours + loaded.hours + back.hours - removed.hours
      const pickupAt = last.endAt.getTime() + approach.hours * 3600000
      const from = order.window.pickup.from ? Date.parse(order.window.pickup.from) : NaN
      const to = order.window.pickup.to ? Date.parse(order.window.pickup.to) : NaN
      const wait = Number.isFinite(from) ? Math.max(0, (from - pickupAt) / 3600000) : 0
      const late = Number.isFinite(to) && pickupAt > to ? 1 : 0
      const hours = Math.max(0, schedule.drivingHours + deltaHours)
      const end = new Date(
        schedule.endAt.getTime() + (deltaHours + wait + 2 * handlingHours(order.weightKg, settings)) * 3600000
      )
      const fuel = Math.max(
        0,
        oldFuel +
          fuelLiters(approach.km, null, vehicle) +
          fuelLiters(loaded.km, order.weightKg, vehicle) +
          fuelLiters(back.km, null, vehicle) -
          fuelLiters(removed.km, null, vehicle)
      )
      const projected = computeEconomics({
        ...baseArgs,
        revenue: baseArgs.revenue + Math.max(0, settings.minContributionPerKm) * loaded.km,
        totalKm: Math.max(0, baseArgs.totalKm + deltaKm),
        loadedKm: baseArgs.loadedKm + loaded.km,
        fuelLiters: fuel,
        schedule: {
          ...schedule,
          drivingHours: hours,
          waitingHours: schedule.waitingHours + wait,
          handlingHours: schedule.handlingHours + 2 * handlingHours(order.weightKg, settings),
          shifts: shiftCount(hours, settings.drivingLimitHours),
          endAt: end,
        },
      })
      return {
        candidate,
        late,
        benefit: projected.netCommittedRub - baseNet,
        proximity: approach.km,
        deadline: Number.isFinite(to) ? to : Infinity,
      }
    } catch {
      return { candidate, late: 1, benefit: -Infinity, proximity: Infinity, deadline: Infinity }
    }
  })
  ranked.sort(
    (a, b) =>
      a.late - b.late ||
      b.benefit - a.benefit ||
      a.proximity - b.proximity ||
      a.deadline - b.deadline ||
      a.candidate.order.id.localeCompare(b.candidate.order.id)
  )
  return ranked.map((x) => x.candidate)
}
