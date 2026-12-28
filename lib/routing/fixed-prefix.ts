/** Fixed chronology stitching. Internal only: callers must resolve tenant data
 * and the original plan before calling; this is not an authorization boundary. */
import { confirmedPrefix } from "./confirmed-prefix"
import { reconstructDriveState } from "./prefix-chronology"
import { capacityProfile, type CapacityMove } from "./capacity"
import { fuelLiters, pickupFeasibility, shiftCount, type BuildContext } from "./builder"
import { computeEconomics } from "./economics"
import { labourAdvisory } from "./labour-advisory"
import { validatePlan } from "./validator"
import { rateStatus } from "../pricing/status"
import type { LoadOrder, PlannedStop, RoutePlan } from "./types"

export const PREFIX_RESTORED_ASSUMPTION =
  "Счётчики восстановлены из хронологии префикса алгоритмом; это не фактические события водителя."
type Failure = {
  ok: false
  code: "confirmed_legs_not_prefix" | "prefix_ends_loaded" | "confirmed_and_rejected_conflict" | "prefix_infeasible"
  issues: string[]
}
type Success = { ok: true; plan: RoutePlan; preserved: string[]; rebuilt: string[] }
const failed = (issues: string[]): Failure => ({ ok: false, code: "prefix_infeasible", issues })
const same = (a: PlannedStop["place"], b: PlannedStop["place"]) =>
  !!a?.point && !!b?.point && a.point.lat === b.point.lat && a.point.lng === b.point.lng
const round = (n: number) => Math.round(n * 10) / 10

/** Does not alter source objects. Reuses the existing economics and validator. */
export function stitchPlan(
  original: RoutePlan,
  confirmed: readonly number[],
  rejected: readonly string[],
  remainder: RoutePlan,
  context: BuildContext
): Failure | Success {
  const pre = confirmedPrefix(original, confirmed, rejected)
  if (!pre.ok) return { ok: false, code: pre.code, issues: pre.ids }
  const { orders, vehicle, settings, now } = context
  if (
    original.organisationId !== vehicle.organisationId ||
    remainder.organisationId !== vehicle.organisationId ||
    original.vehicleId !== vehicle.id ||
    remainder.vehicleId !== vehicle.id ||
    orders.some((o) => o.organisationId !== vehicle.organisationId)
  )
    return failed(["Несовпадение организации или машины"])
  if (remainder.schedule.startAt.getTime() !== pre.boundary.endAt.getTime())
    return failed(["Продолжение начинается не в момент конца префикса"])
  if (remainder.orderIds.some((id) => pre.completedIds.includes(id) || rejected.includes(id)))
    return failed(["Продолжение содержит подтверждённый или исключённый груз"])
  const byId = new Map(orders.map((o) => [o.id, o]))
  if (byId.size !== orders.length) return failed(["Неоднозначные идентификаторы грузов"])
  if (
    [...pre.completedIds, ...remainder.orderIds].some(
      (id) => !byId.has(id) || rateStatus(byId.get(id)!.rate) !== "CONFIRMED"
    )
  )
    return failed(["Нет исходных данных или подтверждённой ставки груза"])
  const stopCount = pre.stops.length
  const prefixMoves: CapacityMove[] = []
  for (const stop of pre.stops) {
    const order = stop.orderId ? byId.get(stop.orderId) : undefined
    if (!order || stop.kind === "return") return failed(["Нет исходных данных остановки"])
    prefixMoves.push({ kind: stop.kind, order })
  }
  const prefixCapacity = capacityProfile(prefixMoves, vehicle, { maxConcurrent: settings.maxConcurrentOrders })
  if (
    !prefixCapacity.feasible ||
    JSON.stringify(prefixCapacity.perSegment) !== JSON.stringify(original.capacity.slice(0, stopCount))
  )
    return failed(["Профиль подтверждённой загрузки не совпадает с исходными грузами"])
  // Associate each saved segment with its destination stop; reject incomplete,
  // ambiguous or disconnected chains instead of silently guessing distances.
  const prefixSegments: RoutePlan["segments"] = []
  let place = vehicle.homeBase,
    segIndex = 0,
    previous = original.schedule.startAt.getTime(),
    first = true
  const aboard = new Map<string, LoadOrder>(),
    distanceByOrder = new Map<string, number>()
  const process = (stops: readonly PlannedStop[], segments: RoutePlan["segments"], prefix: boolean): string | null => {
    let i = prefix ? segIndex : 0
    for (const stop of stops) {
      const order = stop.orderId ? byId.get(stop.orderId) : undefined
      const seg = segments[i]
      const matches = !!seg && seg.orderId === stop.orderId && same(seg.from, place) && same(seg.to, stop.place)
      let km = 0,
        hours = 0
      if (matches) {
        if (
          !Number.isFinite(seg.km) ||
          seg.km <= 0 ||
          !Number.isFinite(seg.hours) ||
          seg.hours < 0 ||
          seg.kind !== (aboard.size ? "loaded" : "deadhead")
        )
          return "Некорректный участок"
        const kg = [...aboard.values()].reduce((a, o) => a + (o.weightKg ?? 0), 0)
        if (seg.kind === "loaded" && seg.weightKg !== undefined && Math.abs((seg.weightKg ?? 0) - kg) > 1e-6)
          return "Масса на участке не соответствует грузам"
        km = seg.km
        hours = seg.hours
        i++
        if (prefix) prefixSegments.push(seg)
        for (const id of aboard.keys()) distanceByOrder.set(id, (distanceByOrder.get(id) ?? 0) + km)
      } else if (!same(place, stop.place)) return "Нет связанного участка к остановке"
      const elapsed = (stop.arriveAt.getTime() - previous) / 3600000
      const rest = settings.restHours > 0 ? Math.round((elapsed - hours) / settings.restHours) : 0
      if (!Number.isFinite(elapsed) || rest < 0 || Math.abs(elapsed - hours - rest * settings.restHours) > 0.03)
        return "Движение не соответствует сохранённой хронологии"
      if (stop.kind === "load") {
        if (!order) return "Неизвестный груз"
        const reason = pickupFeasibility(context, {
          order,
          first,
          legKm: km,
          startAt: stop.startAt,
          onboard: [...aboard.values()],
        })
        if (reason) return `${order.id}: ${reason}`
        first = false
        aboard.set(order.id, order)
      } else if (stop.kind === "unload") {
        if (!order || !aboard.delete(order.id)) return "Некорректная выгрузка"
      } else if (aboard.size) return "Возврат с грузом на борту"
      previous = stop.endAt.getTime()
      place = stop.place
    }
    if (prefix) {
      segIndex = i
      return null
    }
    return i === segments.length ? null : "Лишний или несвязанный участок"
  }
  let issue = process(pre.stops, original.segments, true)
  if (issue) return failed([issue])
  if (aboard.size) return failed(["Кузов не пуст на границе"])
  issue = process(remainder.stops, remainder.segments, false)
  if (issue) return failed([issue])
  if (aboard.size) return failed(["Кузов не пуст в конце маршрута"])
  const stops = [...pre.stops, ...remainder.stops],
    segments = [...prefixSegments, ...remainder.segments]
  // Never allow the continuation to silently start a new driving history.
  const recovered = reconstructDriveState(
    { startAt: original.schedule.startAt, startPlace: vehicle.homeBase, stops, segments },
    settings
  )
  if (!recovered.ok) return failed([recovered.issue])
  const moves: CapacityMove[] = stops.flatMap((stop) => {
    const o = stop.orderId ? byId.get(stop.orderId) : undefined
    return o && stop.kind !== "return" ? [{ kind: stop.kind, order: o }] : []
  })
  const capacity = capacityProfile(moves, vehicle, { maxConcurrent: settings.maxConcurrentOrders })
  if (!capacity.feasible) return failed([capacity.violation ?? "Нарушена вместимость"])
  const orderIds = [...pre.completedIds, ...remainder.orderIds]
  let revenue = 0,
    confirmedRevenue = 0
  const orderRevenues = orderIds.map((id) => {
    const order = byId.get(id)!
    const amount = order.rate.basis === "perKm" ? order.rate.amount * (distanceByOrder.get(id) ?? 0) : order.rate.amount
    revenue += amount
    if (rateStatus(order.rate) === "CONFIRMED") confirmedRevenue += amount
    return {
      orderId: id,
      amount,
      rateAmount: order.rate.amount,
      basis: order.rate.basis,
      status: rateStatus(order.rate),
      source: order.rate.source,
    }
  })
  const totalKm = segments.reduce((s, x) => s + x.km, 0),
    loadedKm = segments.reduce((s, x) => s + (x.kind === "loaded" ? x.km : 0), 0)
  const driving = segments.reduce((s, x) => s + x.hours, 0),
    wait = stops.reduce((s, x) => s + (x.startAt.getTime() - x.arriveAt.getTime()) / 3600000, 0)
  const handling = stops.reduce((s, x) => s + (x.endAt.getTime() - x.startAt.getTime()) / 3600000, 0)
  const schedule = {
    ...original.schedule,
    events: [
      ...original.schedule.events.filter((e) => e.at.getTime() <= pre.boundary.endAt.getTime()),
      ...remainder.schedule.events.filter((e) => e.kind !== "depart"),
    ],
    endAt: remainder.schedule.endAt,
    drivingHours: round(driving),
    restHours: round(recovered.state.restHours),
    waitingHours: round(wait),
    handlingHours: round(handling),
    shifts: shiftCount(driving, settings.drivingLimitHours),
    timeZoneBreaks: [...original.schedule.timeZoneBreaks, ...remainder.schedule.timeZoneBreaks],
  }
  const liters = segments.reduce((s, x) => s + fuelLiters(x.km, x.weightKg ?? null, vehicle), 0)
  let economics: RoutePlan["economics"]
  try {
    economics = computeEconomics({
      revenue,
      revenueConfirmed: confirmedRevenue,
      totalKm,
      loadedKm,
      fuelLiters: liters,
      fuelConsumptionPer100: vehicle.consumptionLPer100,
      fuelConsumptionEstimated: vehicle.consumptionEstimated,
      fuelCapacityKg: vehicle.capacityKg,
      tollsRub: null,
      returnCommitmentRub: remainder.returned.kind === "none" ? remainder.returned.costRub : 0,
      schedule,
      cost: vehicle.cost,
    })
  } catch {
    return failed(["Не удалось рассчитать экономику"])
  }
  // Distribute the same rounded total across orders without inventing revenue.
  let left = economics.revenue - orderRevenues.reduce((s, r) => s + Math.floor(r.amount), 0)
  const sorted = orderRevenues
    .map((r, i) => ({ i, f: r.amount - Math.floor(r.amount) }))
    .sort((a, b) => b.f - a.f || a.i - b.i)
  for (const r of orderRevenues) r.amount = Math.floor(r.amount)
  for (const x of sorted) {
    if (left <= 0) break
    orderRevenues[x.i].amount++
    left--
  }
  const plan: RoutePlan = {
    ...original,
    id: `${original.id}:continuation`,
    orderIds,
    orderRevenues,
    stops,
    segments,
    schedule,
    capacity: capacity.perSegment,
    economics,
    returned: remainder.returned,
    model: original.model === "consolidated" || remainder.model === "consolidated" ? "consolidated" : "sequential",
    exact: false,
    optimality: "feasible",
    confidence: original.confidence === "measured" && remainder.confidence === "measured" ? "measured" : "estimated",
    assumptions: [...new Set([...original.assumptions, ...remainder.assumptions, PREFIX_RESTORED_ASSUMPTION])],
    warnings: [...new Set([...original.warnings, ...remainder.warnings])],
    reasons: ["Подтверждённый префикс сохранён; продолжение рассчитано заново."],
  }
  const validation = validatePlan(plan, orders, vehicle, settings)
  if (!validation.ok) return failed(validation.issues.map((x) => `${x.rule}: ${x.message}`))
  plan.advisory = labourAdvisory(plan, settings, vehicle.homeBase.timeZone ?? "UTC")
  return { ok: true, plan, preserved: pre.completedIds, rebuilt: remainder.orderIds }
}
