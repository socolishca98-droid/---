import type { CommercialSeedBudgetReport } from "./index"
// Bounded, read-only comparison of a validated base plan with one unpriced
// insertion. No network, persistence, price prediction or execution authority.
import { materialize, type BuildContext } from "./builder"
import { rankCommercialCandidates } from "./commercial-shortlist"
import { compatible } from "./compatibility"
import { DistanceEngine } from "./distance"
import { orderWindowProblem } from "./time"
import { validatePlan } from "./validator"
import type { CapacityMove } from "./capacity"
import type { LoadOrder, PlanStats, RegionParams, RoutePlan, Settings, Vehicle } from "./types"
import { rateStatus } from "../pricing/status"

export interface CommercialCandidate {
  order: LoadOrder
  identity: { kind: "cache" | "order" | "manual_import"; internalId: string }
  /** null for independent Order; cache retention must be current. */
  expiresAt: Date | null
}
export interface CommercialSnapshot {
  revenue: number
  knownCost: number
  netCommitted: number
  commitment: number
  returnKind: "loaded" | "empty" | "none"
  returnKm: number
  distanceKm: number
  loadedKm: number
  emptyKm: number
  durationHours: number
  waitingHours: number
  segmentSources: { osrm: number; exchange: number; estimate: number }
}
export interface CommercialOpportunity {
  rateEstimate?: import("./rate-estimate").RateEstimate
  identity: CommercialCandidate["identity"]
  loadId: string
  basePlanId: string
  from: string
  to: string
  weightKg: number | null
  volumeM3: number | null
  exchangeKm: number | null
  reason: string
  insertionAfter: string
  base: CommercialSnapshot
  potential: CommercialSnapshot
  thresholds: { trip: number; perKm: number | null; perHour: number | null }
  thresholdReason: string | null
  requirements: string[]
}
export interface CommercialReport {
  candidates: number
  shortlisted: number
  checked: number
  attempts: number
  elapsedMs: number
  baseElapsedMs?: number
  commercialSeedError?: { code: "commercial_seed_failed"; message: string }
  seedBudget?: CommercialSeedBudgetReport
  /** Local selection counts, not a claim about loads outside this screen. */
  clientSelection?: { eligible: number; unpriced: number; selected: number; selectedUnpriced: number }
  incomplete: boolean
  reason: string | null
  available: Array<{ identity: CommercialCandidate["identity"]; loadId: string; from: string; to: string }>
  opportunities: CommercialOpportunity[]
}

// Compute using unrounded distance/time; model net values are already rounded
// once by computeEconomics. Cross-multiplication tests the actual inequality,
// preventing a rounded ₽/km or floating point ceil from losing a ruble.
export function minimumRate(n0: number, n1: number, d0 = 1, d1 = 1): number | null {
  if (![n0, n1, d0, d1].every(Number.isFinite) || d0 <= 0 || d1 <= 0) return null
  const target = n0 * d1
  const x = n0 * (d1 / d0) - n1
  if (!Number.isFinite(target) || !Number.isFinite(x) || Math.abs(x) > Number.MAX_SAFE_INTEGER - 2) return null
  let result = Math.ceil(x)
  const meets = (rate: number) => Number.isFinite((n1 + rate) * d0) && (n1 + rate) * d0 >= target
  // Bound adjustment work even for extreme floating-point input.
  for (let i = 0; i < 3 && !meets(result); i++) result++
  for (let i = 0; i < 3 && meets(result - 1); i++) result--
  return Number.isSafeInteger(result) && meets(result) && !meets(result - 1) ? result : null
}

function snapshot(plan: RoutePlan): CommercialSnapshot {
  const e = plan.economics
  const distanceKm = plan.segments.reduce((sum, s) => sum + s.km, 0)
  const loadedKm = plan.segments.filter((s) => s.kind === "loaded").reduce((sum, s) => sum + s.km, 0)
  return {
    revenue: e.revenue,
    knownCost: e.knownCostRub,
    netCommitted: e.netCommittedRub,
    commitment: e.netRub - e.netCommittedRub,
    returnKind: plan.returned.kind,
    returnKm: plan.returned.deadheadKm,
    distanceKm,
    loadedKm,
    emptyKm: distanceKm - loadedKm,
    durationHours: (plan.schedule.endAt.getTime() - plan.schedule.startAt.getTime()) / 3600000,
    waitingHours: plan.stops.reduce(
      (sum, stop) => sum + (stop.startAt.getTime() - stop.arriveAt.getTime()) / 3600000,
      0
    ),
    segmentSources: {
      osrm: plan.segments.filter((s) => s.source === "osrm").length,
      exchange: plan.segments.filter((s) => s.source === "exchange").length,
      estimate: plan.segments.filter((s) => s.source === "estimate").length,
    },
  }
}
function emptyStats(): PlanStats {
  return {
    consideredStates: 0,
    prunedStates: 0,
    distanceCalls: 0,
    distanceCacheHits: 0,
    elapsedMs: 0,
    exact: false,
    exactSequential: false,
    exactConsolidated: false,
    exactLimit: 0,
    truncations: [],
  }
}

export function commercialOpportunities(input: {
  base: RoutePlan | null
  orders: LoadOrder[]
  candidates: CommercialCandidate[]
  vehicle: Vehicle
  settings: Settings
  regions: RegionParams[]
  now: Date
  /** The engine used for the selected vehicle's base plan, within this calculation only. */
  distance?: DistanceEngine
  /** Trusted server clock, not the client planning time. */
  availabilityNow: () => number
  candidateLimit?: number
  attemptLimit?: number
  maxMs?: number
  /** Internally generated and revalidated commercial-only seed routes. */
  seedPlans?: ReadonlyMap<string, RoutePlan>
}): CommercialReport {
  const start = performance.now()
  const report: CommercialReport = {
    candidates: input.candidates.length,
    shortlisted: 0,
    checked: 0,
    attempts: 0,
    elapsedMs: 0,
    incomplete: false,
    reason: null,
    available: input.candidates
      .filter(
        (c) =>
          c.order.organisationId === input.vehicle.organisationId &&
          (c.identity.kind === "order" || (c.expiresAt !== null && c.expiresAt.getTime() > input.availabilityNow()))
      )
      .slice(0, 24)
      .map((c) => ({ identity: c.identity, loadId: c.order.id, from: c.order.pickup.city, to: c.order.delivery.city })),
    opportunities: [],
  }
  const finish = () => {
    report.elapsedMs = Math.round((performance.now() - start) * 10) / 10
    return report
  }
  const base = input.base
  if (!base) {
    report.reason = "Нет допустимого базового маршрута: сравнительная оценка не построена."
    return finish()
  }
  if (base.vehicleId !== input.vehicle.id || base.organisationId !== input.vehicle.organisationId) {
    report.reason = "Базовый маршрут и машина не совпадают."
    return finish()
  }
  const byId = new Map(input.orders.map((order) => [order.id, order]))
  if (byId.size !== input.orders.length || base.orderIds.some((id) => !byId.has(id))) {
    report.reason = "Неоднозначная идентичность грузов базового маршрута."
    return finish()
  }
  const baseMoves: CapacityMove[] = []
  for (const stop of base.stops) {
    if (stop.kind === "return") continue
    const order = stop.orderId ? byId.get(stop.orderId) : undefined
    if (!order || (stop.kind !== "load" && stop.kind !== "unload")) {
      report.reason = "Не удалось восстановить базовые операции."
      return finish()
    }
    baseMoves.push({ kind: stop.kind, order })
  }
  // Never guess when the legacy distance engine's ID-only cache could alias
  // different coordinates or regions. In particular, do not reuse a road
  // measurement for a different physical point which happens to share an ID.
  const placeKeys = new Map<string, string>()
  const conflicting = new Set<string>()
  for (const place of [
    input.vehicle.homeBase,
    input.vehicle.returnBase,
    ...input.orders.flatMap((o) => [o.pickup, o.delivery]),
    ...input.candidates.flatMap(({ order }) => [order.pickup, order.delivery]),
  ]) {
    if (!place) continue
    const key = JSON.stringify([place.point.lat, place.point.lng, place.region])
    if (placeKeys.has(place.id) && placeKeys.get(place.id) !== key) conflicting.add(place.id)
    else placeKeys.set(place.id, key)
  }
  if (
    [input.vehicle.homeBase, input.vehicle.returnBase, ...base.stops.map((stop) => stop.place)].some(
      (place) => place && conflicting.has(place.id)
    )
  ) {
    report.incomplete = true
    report.reason =
      "Одинаковый идентификатор точки соответствует разным координатам или регионам; сравнение небезопасно."
    return finish()
  }
  // Snapshot the planner's per-vehicle engine. No prefetch is initiated here:
  // cached road/cache values and driving times remain exactly those used by
  // the base; unknown pairs get the engine's explicitly labelled estimate.
  const distance = input.distance?.forkLocal() ?? new DistanceEngine({ regions: input.regions, requestBudget: 0 })
  const context: BuildContext = {
    orders: base.orderIds.map((id) => byId.get(id)!),
    vehicle: input.vehicle,
    settings: input.settings,
    distance,
    now: input.now,
    stats: emptyStats(),
  }
  const options = { model: base.model, includeReturn: base.returned.kind !== "none", exact: false } as const
  const reconstructed = materialize(context, baseMoves, options).plan
  if (
    !reconstructed ||
    !validatePlan(reconstructed, context.orders, input.vehicle, input.settings).ok ||
    reconstructed.economics.netCommittedRub !== base.economics.netCommittedRub ||
    reconstructed.economics.revenue !== base.economics.revenue ||
    reconstructed.economics.knownCostRub !== base.economics.knownCostRub ||
    reconstructed.schedule.startAt.getTime() !== base.schedule.startAt.getTime() ||
    reconstructed.schedule.endAt.getTime() !== base.schedule.endAt.getTime() ||
    reconstructed.segments.length !== base.segments.length ||
    reconstructed.segments.some(
      (s, i) =>
        s.km !== base.segments[i].km ||
        s.source !== base.segments[i].source ||
        s.hours !== base.segments[i].hours ||
        s.kind !== base.segments[i].kind ||
        s.from.id !== base.segments[i].from.id ||
        s.to.id !== base.segments[i].to.id
    )
  ) {
    report.incomplete = true
    report.reason = "Базовый маршрут не воспроизведён с теми же участками, временем и экономикой; сравнение недоступно."
    return finish()
  }
  const original = snapshot(base)
  const limit = Math.max(0, Math.min(24, input.candidateLimit ?? 24))
  const budget = Math.max(0, Math.min(160, input.attemptLimit ?? 160))
  const maxMs = Math.max(0, Math.min(500, input.maxMs ?? 500))
  const validPoint = (point: { lat: number; lng: number } | null | undefined) =>
    !!point &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    Math.abs(point.lat) <= 90 &&
    Math.abs(point.lng) <= 180 &&
    (point.lat !== 0 || point.lng !== 0)
  if (input.candidates.some(({ order }) => conflicting.has(order.pickup.id) || conflicting.has(order.delivery.id))) {
    report.incomplete = true
    report.reason = "Часть грузов исключена: одинаковый идентификатор точки имеет разные координаты или регионы."
  }
  const eligible = input.candidates.filter(
    ({ order, identity, expiresAt }) =>
      !conflicting.has(order.pickup.id) &&
      !conflicting.has(order.delivery.id) &&
      validPoint(order.pickup.point) &&
      validPoint(order.delivery.point) &&
      order.organisationId === input.vehicle.organisationId &&
      !base.orderIds.includes(order.id) &&
      (rateStatus(order.rate) === "ESTIMATED" ||
        (order.rate.amount === 0 &&
          (rateStatus(order.rate) === "UNKNOWN" || rateStatus(order.rate) === "NEGOTIATION_REQUIRED"))) &&
      !orderWindowProblem(order, input.now) &&
      compatible(order, input.vehicle).fits &&
      (identity.kind === "order" || (expiresAt !== null && expiresAt.getTime() > input.availabilityNow()))
  )
  const ranked = rankCommercialCandidates(eligible, base, input.vehicle, input.settings, distance)
  const selected = ranked.slice(0, limit)
  report.shortlisted = selected.length
  if (selected.length < ranked.length) report.incomplete = true
  for (const candidate of selected) {
    if (report.attempts >= budget || performance.now() - start >= maxMs) {
      report.incomplete = true
      break
    }
    // UNKNOWN zero is used only in this private fixed-sequence materialization;
    // the candidate never enters the ordinary optimizer or the returned revenue.
    const order: LoadOrder = { ...candidate.order, rate: { amount: 0, basis: "perTrip", status: "UNKNOWN" } }
    const contextWithCandidate = { ...context, orders: [...context.orders, order] }
    let best: { plan: RoutePlan; insertion: number } | null = null
    report.checked++
    for (let i = 0; i <= baseMoves.length; i++) {
      if (report.attempts >= budget || performance.now() - start >= maxMs) {
        report.incomplete = true
        break
      }
      if (base.orderIds.length + 1 > input.settings.maxLegs) break
      // Insert a complete pickup→delivery, preserving every original operation.
      const moves: CapacityMove[] = [
        ...baseMoves.slice(0, i),
        { kind: "load", order },
        { kind: "unload", order },
        ...baseMoves.slice(i),
      ]
      report.attempts++
      let result: RoutePlan | null = null
      try {
        result = materialize(contextWithCandidate, moves, options).plan
        if (!result || !validatePlan(result, contextWithCandidate.orders, input.vehicle, input.settings).ok) continue
      } catch {
        report.incomplete = true
        report.reason = "Часть вариантов не удалось проверить; основной маршрут сохранён."
        continue
      }
      // Enforce the existing pickup approach limits, also after insertion.
      const stops = result.stops.filter((s) => s.kind !== "return")
      let failed = false
      let current = input.vehicle.homeBase
      let picked = 0
      let onboard = 0
      let segmentIndex = 0
      for (const stop of stops) {
        const segment = result.segments[segmentIndex]
        const matches =
          segment &&
          segment.from.id === current.id &&
          segment.to.id === stop.place.id &&
          segment.orderId === stop.orderId &&
          segment.kind === (onboard > 0 ? "loaded" : "deadhead")
        let approach = 0
        if (matches) {
          approach = segment.km
          segmentIndex++
        } else if (
          current.id !== stop.place.id &&
          (current.point.lat !== stop.place.point.lat || current.point.lng !== stop.place.point.lng)
        ) {
          failed = true
          break
        }
        if (stop.kind === "load") {
          const cap = picked === 0 ? input.settings.startRadiusKm : input.settings.pickupDetourKm
          if (cap !== undefined && approach > cap + 1e-6) {
            failed = true
            break
          }
          picked++
          onboard++
        } else onboard--
        current = stop.place
      }
      if (failed) continue
      const snap = snapshot(result)
      if (
        !best ||
        snap.distanceKm < snapshot(best.plan).distanceKm ||
        (snap.distanceKm === snapshot(best.plan).distanceKm && snap.durationHours < snapshot(best.plan).durationHours)
      )
        best = { plan: result, insertion: i }
    }
    // A seed can reorder or replace the priced continuation, unlike inserting
    // into the frozen base. Revalidate against the server-resolved pool.
    const seed = input.seedPlans?.get(order.id)
    if (
      !best &&
      seed &&
      seed.orderIds[0] === order.id &&
      seed.stops[0]?.kind === "load" &&
      seed.stops[0]?.orderId === order.id &&
      !seed.stops.some((stop) => conflicting.has(stop.place.id)) &&
      seed.organisationId === input.vehicle.organisationId &&
      seed.vehicleId === input.vehicle.id &&
      validatePlan(seed, [...input.orders.filter((o) => o.id !== order.id), order], input.vehicle, input.settings).ok
    ) {
      best = { plan: seed, insertion: -1 }
    }
    if (
      !best ||
      (candidate.identity.kind !== "order" &&
        (!candidate.expiresAt || candidate.expiresAt.getTime() <= input.availabilityNow()))
    )
      continue
    const potential = snapshot(best.plan)
    const trip = minimumRate(original.netCommitted, potential.netCommitted)
    if (
      trip === null ||
      ![original.distanceKm, original.durationHours, potential.distanceKm, potential.durationHours].every(
        Number.isFinite
      )
    )
      continue
    const open = base.returned.kind === "none" || best.plan.returned.kind === "none"
    const perKm = open
      ? null
      : minimumRate(original.netCommitted, potential.netCommitted, original.distanceKm, potential.distanceKm)
    const perHour = open
      ? null
      : minimumRate(original.netCommitted, potential.netCommitted, original.durationHours, potential.durationHours)
    const compatibility = compatible(candidate.order, input.vehicle)
    report.opportunities.push({
      identity: candidate.identity,
      loadId: candidate.order.id,
      basePlanId: base.id,
      from: candidate.order.pickup.city,
      to: candidate.order.delivery.city,
      weightKg: candidate.order.weightKg,
      volumeM3: candidate.order.volumeM3,
      exchangeKm: candidate.order.exchangeKm,
      reason:
        rateStatus(candidate.order.rate) === "ESTIMATED"
          ? "Есть только оценочная ставка; она не включена в выручку и требует согласования."
          : "Ставка не указана или не распознана",
      insertionAfter:
        best.insertion < 0
          ? "первым грузом в новой цепочке"
          : best.insertion === 0
            ? "до первого груза"
            : `после операции ${best.insertion}`,
      base: original,
      potential,
      thresholds: { trip, perKm, perHour },
      thresholdReason: open
        ? "Открытый маршрут: пробег и время обязательного возврата несопоставимы."
        : perKm === null || perHour === null
          ? "Недостаточно корректных данных пробега или времени для удельного порога."
          : null,
      requirements: [
        ...compatibility.unknown,
        ...(candidate.order.weightKg !== null && candidate.order.weightKg <= 0
          ? ["Масса груза требует уточнения."]
          : []),
        ...(candidate.order.volumeM3 !== null && candidate.order.volumeM3 <= 0
          ? ["Объём груза требует уточнения."]
          : []),
        ...(input.vehicle.capacityKg <= 0 || input.vehicle.capacityM3 <= 0
          ? ["Вместимость машины требует уточнения."]
          : []),
        "Доступность и возможность погрузки требуют подтверждения.",
        ...(!candidate.order.window.pickup.from && !candidate.order.window.pickup.to
          ? ["Время погрузки неизвестно."]
          : []),
        "Платные дороги и незаданные расходы требуют уточнения.",
        ...(best.plan.confidence !== "measured" ? ["Часть расстояний оценена без маршрутизатора."] : []),
      ],
    })
  }
  return finish()
}
