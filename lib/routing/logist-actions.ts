/** Read-only actions derived from already validated plans. No replanning or price guesses. */
import type { LoadOrder, RoutePlan } from "./types"
import { rateStatus } from "../pricing/status"

export const ACTION_PICKUP_MARGIN_MS = 6 * 60 * 60 * 1000
export const ACTION_LOW_EFFICIENCY_RUB_PER_KM = 12
export type LoadState = "economic" | "contactable" | "agreed" | "pickup_confirmed"
export interface LogistAction {
  planId: string
  kind: "clarify_rate" | "confirm_pickup" | "obtain_contact" | "agree_manually" | "strengthen_leg"
  orderId: string | null
  what: string
  states: LoadState[]
  netIfDone: number | null
  netIfRefused: number | null
  impactRub: number | null
  alternativePlanId: string | null
  alternativeOrderIds: string[]
  confirmedLegsRemaining: string[]
}
export interface ActionsInput {
  plan: RoutePlan
  alternatives: readonly RoutePlan[]
  orders: readonly LoadOrder[]
  agreedIds?: readonly string[]
  confirmedPickupIds?: readonly string[]
  contactableIds?: readonly string[]
  unpricedIds?: readonly string[]
  rejectedIds?: readonly string[]
  now: Date
}
function sameLeg(a: RoutePlan, b: RoutePlan, id: string): boolean {
  const stops = (p: RoutePlan) =>
    p.stops
      .filter((s) => s.orderId === id)
      .map((s) => [s.kind, s.place.id, s.arriveAt.getTime(), s.startAt.getTime(), s.endAt.getTime()])
  const segments = (p: RoutePlan) =>
    p.segments
      .filter((s) => s.orderId === id)
      .map((s) => [s.kind, s.from.id, s.to.id, s.km, s.hours, s.source, s.weightKg ?? null])
  const left = stops(a),
    right = stops(b),
    leftSegments = segments(a),
    rightSegments = segments(b)
  return (
    left.length === 2 &&
    right.length === 2 &&
    leftSegments.length > 0 &&
    JSON.stringify(left) === JSON.stringify(right) &&
    JSON.stringify(leftSegments) === JSON.stringify(rightSegments)
  )
}
export function logistActions(input: ActionsInput): LogistAction[] {
  const { plan, now } = input,
    orders = new Map(input.orders.map((o) => [o.id, o])),
    agreed = new Set(input.agreedIds ?? [])
  const confirmed = new Set((input.confirmedPickupIds ?? []).filter((id) => plan.orderIds.includes(id))),
    contacts = new Set(input.contactableIds ?? [])
  const output: LogistAction[] = []
  const states = (id: string): LoadState[] => [
    "economic" as const,
    ...(contacts.has(id) ? ["contactable" as const] : []),
    ...(agreed.has(id) ? ["agreed" as const] : []),
    ...(confirmed.has(id) ? ["pickup_confirmed" as const] : []),
  ]
  const base = plan.economics.netCommittedRub
  const push = (kind: LogistAction["kind"], id: string | null, what: string, netDone: number | null = base) => {
    const other =
      id === null
        ? null
        : (input.alternatives
            .filter(
              (p) =>
                p.id !== plan.id &&
                p.vehicleId === plan.vehicleId &&
                !p.orderIds.includes(id) &&
                [...confirmed].filter((x) => x !== id).every((x) => sameLeg(plan, p, x))
            )
            .slice()
            .sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub || a.id.localeCompare(b.id))[0] ??
          null)
    const refused = id !== null && !plan.orderIds.includes(id) ? base : (other?.economics.netCommittedRub ?? null)
    output.push({
      planId: plan.id,
      kind,
      orderId: id,
      what,
      states: id ? states(id) : [],
      netIfDone: netDone,
      netIfRefused: refused,
      impactRub: netDone !== null && refused !== null ? netDone - refused : null,
      alternativePlanId: other?.id ?? null,
      alternativeOrderIds: other?.orderIds ?? [],
      confirmedLegsRemaining: other ? [...confirmed].filter((x) => x !== id && sameLeg(plan, other, x)).sort() : [],
    })
  }
  for (const id of plan.orderIds) {
    const order = orders.get(id)
    if (!order) continue
    const stop = plan.stops.find((s) => s.orderId === id && s.kind === "load")
    const boundaries = [
      order.availabilityExpiresAt?.getTime(),
      order.window.pickup.to ? Date.parse(order.window.pickup.to) : undefined,
    ].filter((value): value is number => typeof value === "number" && Number.isFinite(value))
    if (
      stop &&
      boundaries.some(
        (t) => t - stop.startAt.getTime() < ACTION_PICKUP_MARGIN_MS || t - now.getTime() < ACTION_PICKUP_MARGIN_MS
      )
    )
      push("confirm_pickup", id, "Подтвердить возможность погрузки: запас окна или TTL мал")
    if (contacts.has(id)) push("obtain_contact", id, "Использовать подтверждённый по политике контакт")
    if (!agreed.has(id)) push("agree_manually", id, "Согласовать условия перевозки вручную")
  }
  // A rejected candidate may be picked up after the shown route's last stop. This
  // is a risk notice, not proof of why every search path rejected that candidate.
  const end = plan.stops.reduce((latest, stop) => Math.max(latest, stop.endAt.getTime()), -Infinity)
  for (const id of input.rejectedIds ?? []) {
    const order = orders.get(id),
      expires = order?.availabilityExpiresAt?.getTime()
    if (
      order &&
      !plan.orderIds.includes(id) &&
      typeof expires === "number" &&
      Number.isFinite(expires) &&
      expires <= end
    )
      push(
        "confirm_pickup",
        id,
        "Перепроверить груз перед погрузкой: срок актуальности истекает не позднее окончания маршрута; после истечения погрузка недопустима",
        null
      )
  }
  for (const id of input.unpricedIds ?? []) {
    const order = orders.get(id)
    if (!order || plan.orderIds.includes(id)) continue
    if (["UNKNOWN", "NEGOTIATION_REQUIRED", "ESTIMATED"].includes(rateStatus(order.rate)))
      push("clarify_rate", id, "Уточнить ставку; до согласования остаток неизвестен", null)
  }
  if (
    plan.segments.some((s) => s.kind === "deadhead" && s.km > 0) ||
    (plan.economics.netPerKm !== null && plan.economics.netPerKm < ACTION_LOW_EFFICIENCY_RUB_PER_KM)
  )
    push("strengthen_leg", null, "Рассмотреть усиление порожнего или низкоэффективного участка")
  return output.sort((a, b) => {
    const av = a.impactRub === null ? -Infinity : Math.abs(a.impactRub),
      bv = b.impactRub === null ? -Infinity : Math.abs(b.impactRub)
    return bv - av || a.kind.localeCompare(b.kind) || (a.orderId ?? "").localeCompare(b.orderId ?? "")
  })
}
