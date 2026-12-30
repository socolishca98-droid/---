// lib/routing/index.ts
//
// Точка входа нового расчётного ядра: «спланируй рейсы этой организации».
//
// Конвейер: Order Filter → Compatibility → Distance (prefetch) → Route Builder
// (модели А и Б) → Optimizer → (валидатор вызывается тестами и API отдельно).
//
// Ядро работает только с переданными данными: ни Prisma, ни fetch к базе, ни
// чтения окружения внутри. Поэтому один и тот же вход гарантирует один и тот же
// результат — воспроизводимость, которой не было у расчёта в браузере.

import { materialize, searchConsolidated, searchSequential, type BuildContext } from "./builder"
import { compatible } from "./compatibility"
import { DistanceEngine, straightKm, type DistanceCacheStore, type RouterEndpoint } from "./distance"
import { rankVariants, explainRejections } from "./optimizer"
import { validatePlan, type ValidationResult } from "./validator"
import { orderWindowProblem } from "./time"
import { sharedContinuations } from "./shared-continuations"
import { insertionBeam } from "./insertion-beam"
import { remainingCommercialSeedBudget } from "./commercial-seed-budget"
import { sequentialCommercialSeeds, consolidatedCommercialSeeds } from "./commercial-sequential-seeds"
import type { CommercialCandidate } from "./commercial"
import { filterLabourPlans } from "./labour-advisory"
import { rateStatus } from "../pricing/status"
import type { LoadOrder, Place, PlanResult, PlanStats, RegionParams, RoutePlan, Settings, Vehicle } from "./types"

export * from "./types"
export { DistanceEngine, straightKm, regionKey } from "./distance"
export type { DistanceCacheStore, DistanceEngineOptions, RouterEndpoint, SegmentInfo } from "./distance"
export { compatible, acceptedBodies, bodyClass } from "./compatibility"
export { capacityProfile, canCarryTogether } from "./capacity"
export type { CapacityCheck, CapacityStep } from "./capacity"
export { computeEconomics, driverPay, workingHours } from "./economics"
export { validatePlan } from "./validator"
export { rankVariants, explainRejections } from "./optimizer"
// Эталон качества — только для проверок: полный перебор без отсечений.
export { referencePlan, referenceSequential, referenceConsolidated, type ReferenceResult } from "./reference"
export { materialize, searchSequential, searchConsolidated, handlingHours, fuelLiters } from "./builder"
export { zoneOffsetMinutes, localClock, formatLocal, atLocalHour } from "./time"

/** Настройки по умолчанию — нейтральные, без единого города и региона. */
export const DEFAULT_SETTINGS: Settings = {
  returnMode: "preferred",
  maxRouteHours: 72,
  maxLegs: 8,
  drivingLimitHours: 9,
  restHours: 11,
  detourBaseKm: 150,
  detourShare: 0.15,
  minContributionPerKm: 0,
  preparationHours: 2,
  startRadiusKm: 300,
  /**
   * Норма погрузки/выгрузки — 9 минут на тонну. Здесь было 0,6 ч/т, а адаптер
   * организации уже считал 0,15: два разных значения одной нормы в одном ядре.
   * Держим одно — то, что прошло проверку календаря (10,8 ч на 18 тонн давали
   * половину суток на одну операцию).
   */
  handlingHoursPerTon: 0.15,
  minHandlingHours: 1.5,
  openingHour: 8,
  consolidationEnabled: true,
  maxConcurrentOrders: 3,
  ranking: "profit",
}

export interface PlanInput {
  orders: LoadOrder[]
  vehicles: Vehicle[]
  settings: Settings
  regions: RegionParams[]
  now: Date
  /** Optional empty-vehicle start for a continuation. The caller must bound
   * the remaining horizon and validate the combined route separately. */
  startState?: { place: Place; availableAt: Date; driveState?: import("./time").DriveState }
  /** Адрес СВОЕГО OSRM; пусто — своего сервера нет */
  osrmUrl?: string | null
  /**
   * Запасные БЕСПЛАТНЫЕ точки входа маршрутизатора (порядок важен).
   * Платные сервисы сюда не подставляются автоматически: их включает владелец.
   */
  fallbackEndpoints?: RouterEndpoint[]
  /** Постоянный кэш расстояний между расчётами */
  store?: DistanceCacheStore | null
  /** Предел сетевых запросов на расчёт (вежливость к публичным серверам) */
  requestBudget?: number
  /** Предел заказов, при котором перебор точный */
  exactLimit?: number
  /** Обязательные согласованные заказы в каждом предлагаемом варианте. */
  requiredIds?: readonly string[]
  /** Internal opt-in; this estimate is not a legal compliance judgement. */
  labourEnforce?: boolean
  fetchImpl?: typeof fetch
  /** Internal, per-calculation handoff. Never serialized or persisted. */
  onDistanceReady?: (vehicleId: string, distance: DistanceEngine) => void
  /** Optional internal search diagnostics, no effect on the candidate set. */
  onSearchDiagnostics?: (diagnostics: {
    sequential: { states: number; candidates: number }
    consolidated: { states: number; candidates: number; groups: number }
  }) => void
  /** Internal commercial-only inputs; never from the public API directly. */
  commercialSeedCandidates?: CommercialCandidate[]
  commercialAvailabilityNow?: () => number
  /** Internal test-only caps, never parsed from a public request. */
  testStateCaps?: { sequential?: number; consolidated?: number }
  onCommercialSeedResults?: (vehicleId: string, result: CommercialSeedResults) => void
}

export interface CommercialSeedBudgetReport {
  ordinaryByPass: number[]
  seedUsed: number
  totalPerPass: number
  selected: number
  checked: number
  consolidatedOrdinaryByPass: Array<{ required: number; free: number }>
  consolidatedSeedUsed: { required: number; free: number }
  seedCap: number
  consolidatedSeedCap: { required: number; free: number }
  consolidatedTotalPerPass: number
  commercialSeedsSkipped?: Array<{
    generator: string
    returnMode: string
    reason: string
    used: number
    budget: number
  }>
}
export interface CommercialSeedResults extends CommercialSeedBudgetReport {
  plans: Map<string, RoutePlan>
  seedFailed?: boolean
}

export interface FleetPlan {
  organisationId: string
  perVehicle: PlanResult[]
  /** Все валидные варианты одним списком — для карты «кто что везёт» */
  plans: RoutePlan[]
  validations: Array<{ planId: string; result: ValidationResult }>
  stats: PlanStats
}

function emptyStats(exactLimit = 12): PlanStats {
  return {
    consideredStates: 0,
    prunedStates: 0,
    distanceCalls: 0,
    distanceCacheHits: 0,
    elapsedMs: 0,
    exact: true,
    exactSequential: true,
    exactConsolidated: true,
    exactLimit,
    truncations: [],
  }
}

/** Отбор заказов организации: только свои, только не просроченные по дате. */
export function filterOrders(orders: LoadOrder[], organisationId: string, now: Date): LoadOrder[] {
  return orders.filter((order) => {
    if (order.organisationId !== organisationId) return false
    return !orderWindowProblem(order, now)
  })
}

/**
 * Расстояния, которые заведомо понадобятся: все пары «база/точка — точка».
 * Предзагрузка идёт до поиска, чтобы внутри поиска не было сети.
 */
function likelyPairs(orders: LoadOrder[], vehicles: Vehicle[]) {
  const pairs: Array<{ a: LoadOrder["pickup"]; b: LoadOrder["pickup"]; mode: "loaded" | "deadhead" }> = []
  for (const vehicle of vehicles) {
    for (const order of orders) {
      pairs.push({ a: vehicle.homeBase, b: order.pickup, mode: "deadhead" })
      pairs.push({ a: order.pickup, b: order.delivery, mode: "loaded" })
      pairs.push({ a: order.delivery, b: vehicle.returnBase ?? vehicle.homeBase, mode: "deadhead" })
      for (const other of orders) {
        if (other.id === order.id) continue
        pairs.push({ a: order.delivery, b: other.pickup, mode: "deadhead" })
      }
    }
  }
  return pairs
}

/** План для одной машины. */
export async function planVehicle(input: PlanInput, vehicle: Vehicle): Promise<PlanResult> {
  if (input.startState) {
    const { place, availableAt, driveState } = input.startState
    if (!place || !(availableAt instanceof Date) || !Number.isFinite(availableAt.getTime()))
      throw new Error("invalid_start_state")
    // A continuation must carry a coherent server-reconstructed state. An
    // impossible sinceRest could otherwise make driveSegment move backwards.
    if (
      driveState &&
      (![driveState.sinceRest, driveState.restHours, driveState.drivingHours].every(Number.isFinite) ||
        driveState.sinceRest < 0 ||
        driveState.restHours < 0 ||
        driveState.drivingHours < 0 ||
        driveState.sinceRest > Math.max(1, input.settings.drivingLimitHours) + 1e-9 ||
        driveState.sinceRest > driveState.drivingHours + 1e-9)
    )
      throw new Error("invalid_start_drive_state")
    // Preserve the actual destination when the continuation starts elsewhere.
    vehicle = { ...vehicle, homeBase: place, returnBase: vehicle.returnBase ?? vehicle.homeBase }
    input = { ...input, now: availableAt, settings: { ...input.settings, preparationHours: 0 } }
  }
  const startedAt = Date.now()
  const exactLimit = Math.min(20, Math.max(1, Math.floor(input.exactLimit ?? 12)))
  const stats = emptyStats(exactLimit)
  const orders = filterOrders(input.orders, vehicle.organisationId, input.now)

  // 0. Цена. Неизвестная или оценочная ставка НЕ идёт в оптимизацию: ноль в ставке
  //    означал бы «бесплатно», и рейс выглядел бы убыточным по причине,
  //    которой нет. Такой груз возвращается отдельным списком — логист видит
  //    его, звонит и вводит цену. Молча выбросить его было бы хуже: груз
  //    «исчезает» из выдачи без объяснения.
  const details = new Map<string, string[]>()
  const priced: LoadOrder[] = []
  const unpriced: PlanResult["unpriced"] = []
  for (const order of orders) {
    const status = rateStatus(order.rate)
    if (status === "CONFIRMED") {
      priced.push(order)
      continue
    }
    unpriced.push({
      orderId: order.id,
      status,
      reason:
        status === "UNKNOWN"
          ? "цена в источнике не распознана — нужен звонок перевозчику"
          : status === "ESTIMATED"
            ? "цена оценочная — согласуйте ставку с фрахтователем"
            : "цена не указана — согласуйте ставку с фрахтователем",
    })
  }

  // 1–2. Совместимость
  const compatibleOrders: LoadOrder[] = []
  for (const order of priced) {
    const result = compatible(order, vehicle)
    if (result.fits) compatibleOrders.push(order)
    else details.set(order.id, result.reasons)
  }

  // 3. Расстояния: предзагрузка (OSRM, если настроен)
  const distance = new DistanceEngine({
    osrmUrl: input.osrmUrl ?? null,
    fallbackEndpoints: input.fallbackEndpoints ?? [],
    store: input.store ?? null,
    requestBudget: input.requestBudget,
    regions: input.regions,
    fetchImpl: input.fetchImpl,
  })
  await distance.prefetch(likelyPairs(compatibleOrders, [vehicle]))

  const context: BuildContext = {
    orders: compatibleOrders,
    vehicle,
    settings: input.settings,
    distance,
    now: input.now,
    stats,
    ...(input.startState?.driveState ? { startDriveState: { ...input.startState.driveState } } : {}),
  }

  // 4. Поиск: модель А (точно) и модель Б (сборные)
  //
  // Поиск делается в два прохода. Первый считает по тем плечам, которые были
  // предзагружены (наиболее вероятные). Но выбранный маршрут может содержать
  // плечи, которых в предзагрузке не было, — и тогда его километры оценочные,
  // хотя маршрутизатор жив. На приёмке это видно прямо: в сборном рейсе
  // (сценарий 5) 4 из 6 плеч были оценены при нулевых отказах маршрутизатора.
  // Поэтому второй проход: измеряем недостающие плечи ИМЕННО выбранных
  // вариантов и пересчитываем. Не больше одного лишнего прохода — расчёт не
  // должен зависеть от того, как долго отвечает сеть.
  const byLikelihood = [...compatibleOrders].sort((a, b) => scoreForConsolidation(b) - scoreForConsolidation(a))
  const seedEnabled = (input.commercialSeedCandidates?.length ?? 0) > 0 && !!input.onCommercialSeedResults
  const sequentialNominal = input.testStateCaps?.sequential ?? 400_000
  const ordinaryByPass: number[] = []
  const consolidatedOrdinaryByPass: Array<{ required: number; free: number }> = []
  const consolidatedNominal = input.testStateCaps?.consolidated ?? 250_000
  const runSearch = () => {
    const usage = { sequential: 0, required: 0, free: 0 }
    // Preserve the original 40 candidates per return mode; the combined
    // pre-ranking budget is applied only after shared candidates are added.
    const beforeSequential = stats.consideredStates
    const sequential = searchSequential(context, {
      exactLimit,
      requiredIds: input.requiredIds,
      maxResults: 40,
      ...(seedEnabled ? { stateUsage: usage } : {}),
      ...(input.testStateCaps ? { testStateCaps: input.testStateCaps } : {}),
    })
    const sequentialStates = stats.consideredStates - beforeSequential
    if (seedEnabled) ordinaryByPass.push(usage.sequential)
    const beforeConsolidated = stats.consideredStates
    const consolidated = searchConsolidated(context, {
      ordersByLikelihood: byLikelihood,
      requiredIds: input.requiredIds,
      ...(seedEnabled ? { stateUsage: usage } : {}),
      ...(input.testStateCaps ? { testStateCaps: input.testStateCaps } : {}),
    })
    const consolidatedStates = stats.consideredStates - beforeConsolidated
    input.onSearchDiagnostics?.({
      sequential: { states: sequentialStates, candidates: sequential.length },
      consolidated: {
        states: consolidatedStates,
        candidates: consolidated.length,
        groups: stats.consideredGroups ?? 0,
      },
    })
    if (seedEnabled) consolidatedOrdinaryByPass.push({ required: usage.required, free: usage.free })
    const shared = sharedContinuations(context, sequential)
    const inserted = insertionBeam(context, [sequential, consolidated, shared], byLikelihood)
    return { sequential, consolidated: [...consolidated, ...shared, ...inserted] }
  }
  let search = runSearch()
  // Проходов не больше трёх. Измеряем ровно те плечи, которые ПОНАДОБИЛИСЬ
  // ПОИСКУ, а не только попавшие в готовый маршрут: поиск сравнивает варианты
  // между собой, и оценка на одном из них искажает само сравнение.
  for (let pass = 0; pass < 3; pass += 1) {
    const misses = distance.takeEstimateMisses()
    if (misses.length === 0) break
    const measured = await distance.prefetch(misses, { refreshEstimates: true })
    // Пересчёт только если появилось настоящее измерение: иначе следующий
    // проход ничего не изменит, а время съест.
    if (measured <= 0) break
    search = runSearch()
  }
  // Если после уточняющих проходов остались плечи, которые поиск видел как
  // ОЦЕНКУ (сеть недоступна, бюджет исчерпан), оптимум не доказан: сравнение
  // вариантов шло по числам, часть которых — догадка. Об этом говорится прямо.
  const leftoverEstimates = distance.takeEstimateMisses()
  if (leftoverEstimates.length > 0) {
    stats.truncations.push(`часть расстояний осталась оценкой (${leftoverEstimates.length} плеч) — оптимум не доказан`)
    for (const plan of [...search.sequential, ...search.consolidated]) {
      if (plan.exact) {
        plan.exact = false
        plan.optimality = "best-of-checked"
      }
    }
  }
  const candidates = [...search.sequential, ...search.consolidated]
  // Same committed-net criterion used to shortlist sequential materializations.
  // Stable ties preserve search order. No candidate type receives reserved slots.
  let all =
    candidates.length <= 100
      ? candidates
      : [...candidates].sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub).slice(0, 100)
  if (all.length < candidates.length) {
    stats.truncations.push(`до ранжирования: оставлено ${all.length} из ${candidates.length} по остатка с возвратом`)
  }
  if (input.labourEnforce) {
    const filtered = filterLabourPlans(all, input.settings, vehicle.homeBase.timeZone ?? "UTC")
    all = filtered.accepted
    const counts = filtered.counts
    stats.labourFilter = counts
    stats.truncations.push(
      `оценка вождения: исключено ${counts.excluded}; сутки ${counts.daily}, неделя ${counts.weekly}, 14 дней ${counts.twoWeeks}; не восстановлено ${counts.unavailable}; не юридическая проверка`
    )
  }
  const sequential = all.filter((plan) => plan.model === "sequential")
  const consolidated = all.filter((plan) => plan.model === "consolidated")

  // 5. Сравнение моделей — ДО ранжирования, чтобы рекомендация могла сказать,
  // почему выбрана именно эта модель, а не «так вышло».
  //
  // Логисту нужно не «вот маршрут», а «почему этот»: сборка из четырёх грузов
  // может быть выгоднее четырёх отдельных рейсов, а может — нет, и в обоих
  // случаях он должен видеть разницу словами.
  const comparison = compareModels(sequential, consolidated)
  if (comparison) {
    for (const plan of all) {
      if (plan.model === comparison.winner && plan.economics.netCommittedRub === comparison.winnerNet) {
        plan.reasons.push(comparison.text)
      }
    }
  }

  // 6. Ранжирование
  const { variants, recommended } = rankVariants(all, input.settings)

  if (seedEnabled && input.onCommercialSeedResults) {
    // Only the final ordinary pass shares its per-generator nominal cap with seeds.
    const ordinary = ordinaryByPass.at(-1) ?? 0
    const consolidatedOrdinary = consolidatedOrdinaryByPass.at(-1) ?? { required: 0, free: 0 }
    const seedCap = remainingCommercialSeedBudget(sequentialNominal, ordinary)
    const consolidatedSeedCap = {
      required: remainingCommercialSeedBudget(consolidatedNominal, consolidatedOrdinary.required),
      free: remainingCommercialSeedBudget(consolidatedNominal, consolidatedOrdinary.free),
    }
    const budget = { left: seedCap }
    const consolidatedBudgets = {
      required: { left: consolidatedSeedCap.required },
      free: { left: consolidatedSeedCap.free },
    }
    const skipped: Array<{ generator: string; returnMode: string; reason: string; used: number; budget: number }> = []
    if (!seedCap)
      skipped.push({
        generator: "sequential",
        returnMode: input.settings.returnMode,
        reason: "бюджет исчерпан обычным поиском",
        used: ordinary,
        budget: sequentialNominal,
      })
    for (const mode of (input.settings.returnMode === "free"
      ? ["free"]
      : input.settings.returnMode === "required"
        ? ["required"]
        : ["required", "free"]) as Array<"required" | "free">)
      if (input.settings.consolidationEnabled && !consolidatedSeedCap[mode])
        skipped.push({
          generator: "consolidated",
          returnMode: mode,
          reason: "бюджет исчерпан обычным поиском",
          used: consolidatedOrdinary[mode],
          budget: consolidatedNominal,
        })
    const report = () => ({
      ordinaryByPass,
      seedUsed: seedCap - budget.left,
      totalPerPass: sequentialNominal,
      seedCap,
      consolidatedSeedCap,
      consolidatedTotalPerPass: consolidatedNominal,
      consolidatedOrdinaryByPass,
      consolidatedSeedUsed: {
        required: consolidatedSeedCap.required - consolidatedBudgets.required.left,
        free: consolidatedSeedCap.free - consolidatedBudgets.free.left,
      },
      ...(skipped.length ? { commercialSeedsSkipped: skipped } : {}),
    })
    try {
      const found = recommended
        ? sequentialCommercialSeeds(
            { ...context, distance: distance.forkLocal() },
            recommended,
            input.commercialSeedCandidates ?? [],
            budget,
            input.commercialAvailabilityNow ?? Date.now,
            input.requiredIds
          )
        : { plans: new Map<string, RoutePlan>(), selected: 0, checked: 0 }
      const sharedFound =
        recommended && input.settings.consolidationEnabled
          ? consolidatedCommercialSeeds(
              { ...context, distance: distance.forkLocal() },
              recommended,
              input.commercialSeedCandidates ?? [],
              consolidatedBudgets,
              input.commercialAvailabilityNow ?? Date.now,
              input.requiredIds
            )
          : { plans: new Map<string, RoutePlan>(), selected: 0, checked: 0 }
      for (const [id, plan] of sharedFound.plans) {
        const previous = found.plans.get(id)
        if (!previous || plan.economics.netCommittedRub > previous.economics.netCommittedRub) found.plans.set(id, plan)
      }
      input.onCommercialSeedResults(vehicle.id, { ...found, ...report() })
    } catch {
      // Log only a stable public code: dependency errors may contain secrets.
      console.warn("[routing] commercial seed search failed", { code: "commercial_seed_failed" })
      // Commercial suggestions are optional. Never fail the ordinary route.
      // Report incomplete even if the observer itself was the failing code.
      try {
        input.onCommercialSeedResults(vehicle.id, {
          plans: new Map(),
          ...report(),
          selected: 0,
          checked: 0,
          seedFailed: true,
        })
      } catch {
        /* optional observer */
      }
    }
  }

  // «Оптимум модели доказан» = лучший вариант этой модели помечен proven.
  //
  // Было: `sequential.every((plan) => plan.exact)`. У пустого массива `every`
  // даёт true — модель, которая ничего не нашла, объявлялась «оптимум доказан».
  // Затем наоборот: `every` требовал точности ото ВСЕХ альтернатив, хотя
  // доказанным может быть только лучший вариант (этап 5, `markBestOnly`).
  // Правильный вопрос один: доказан ли оптимум у победителя модели.
  const bestOf = (plans: RoutePlan[]): RoutePlan | null => {
    let best: RoutePlan | null = null
    for (const plan of plans) {
      if (!best || plan.economics.netCommittedRub > best.economics.netCommittedRub) best = plan
    }
    return best
  }
  const bestSequential = bestOf(sequential)
  const bestConsolidated = bestOf(consolidated)
  const exactSequential =
    compatibleOrders.length > 0 && compatibleOrders.length <= exactLimit && bestSequential?.exact === true
  const exactConsolidated = bestConsolidated?.exact === true
  stats.exactSequential = exactSequential
  stats.exactConsolidated = exactConsolidated
  // «Оптимум рекомендации доказан» — это утверждение ОБО ВСЕХ вариантах,
  // которые могли бы её обойти, а не только о той модели, что победила.
  //
  // Было: если победила модель А, бралась точность модели А. Но модель Б в этот
  // момент могла быть не перебрана до конца — и тогда более выгодный сборный
  // рейс просто не нашёлся, а экран говорил «оптимум доказан». Проверка на
  // независимом переборе это поймала: движок «доказывал» 38 646 ₽ там, где
  // полный перебор находил 46 026 ₽.
  stats.exact = exactSequential && exactConsolidated
  if (recommended && recommended.model === "sequential" && !exactConsolidated) {
    stats.truncations.push("модель Б перебрана не полностью — рекомендация может быть не лучшей из возможных")
  }
  if (recommended && recommended.model === "consolidated" && !exactSequential) {
    stats.truncations.push("модель А перебрана не полностью — рекомендация может быть не лучшей из возможных")
  }
  // Откуда километры. Считается по ВАРИАНТАМ, которые увидит логист: доли
  // измеренного и оценённого в том, что реально показано.
  let measuredSegments = 0
  let estimatedSegments = 0
  for (const plan of variants) {
    for (const segment of plan.segments) {
      if (segment.source === "estimate") estimatedSegments += 1
      else measuredSegments += 1
    }
  }
  stats.router = {
    providers: distance.routerStats.map((item) => ({
      name: item.name,
      requests: item.requests,
      failures: item.failures,
    })),
    storeHits: distance.storeHits,
    measuredSegments,
    estimatedSegments,
  }
  stats.distanceCalls = distance.calls
  stats.distanceCacheHits = distance.hits
  stats.elapsedMs = Date.now() - startedAt
  input.onDistanceReady?.(vehicle.id, distance)

  return {
    organisationId: vehicle.organisationId,
    vehicleId: vehicle.id,
    variants,
    recommended,
    unpriced,
    rejected: [
      ...input.orders.flatMap((order) => {
        if (order.organisationId !== vehicle.organisationId) return []
        const reason = orderWindowProblem(order, input.now)
        return reason ? [{ orderId: order.id, reason }] : []
      }),
      ...explainRejections(
        priced,
        all,
        new Set(compatibleOrders.map((order) => order.id)),
        details,
        // Одиночный рейс по этому грузу — чтобы отказ был с цифрой, а не
        // «не окупает пробег». Материализация одного груза дешёвая, и считается
        // только для грузов, которые в план не попали.
        (orderId) => {
          const order = compatibleOrders.find((item) => item.id === orderId)
          if (!order) return null
          // Радиус относится к НАЧАЛУ маршрута — и в объяснении отказа тоже.
          // Метрика — та же, что у фильтра перебора (builder.takeOrder):
          // ДОРОЖНОЕ расстояние от базы до погрузки. Раньше здесь была прямая
          // («дорога не короче прямой»), но у границы радиуса дорога длиннее
          // прямой на 10–15 %, и заказ, отрезанный фильтром (Ярославль: 312 км
          // по дороге при радиусе 300), получал бессмысленное «даёт меньше
          // других цепочек» вместо настоящей причины.
          const fromBaseKm =
            vehicle.homeBase.id === order.pickup.id
              ? 0
              : context.distance.segment(vehicle.homeBase, order.pickup, "deadhead").km
          if (fromBaseKm > input.settings.startRadiusKm + 1e-6) {
            return {
              reason:
                `погрузка в ${Math.round(fromBaseKm)} км от базы — дальше радиуса ` +
                `${Math.round(input.settings.startRadiusKm)} км`,
            }
          }
          const single = materialize(
            context,
            [
              { kind: "load", order },
              { kind: "unload", order },
            ],
            {
              model: "sequential",
              includeReturn: input.settings.returnMode !== "free",
              exact: true,
            }
          )
          if (!single.plan) {
            // Одиночный рейс не собирается вовсе (не влезает в горизонт, окно
            // позже срока) — так и говорим, а не «не окупает пробег».
            return { reason: single.infeasible ?? "рейс не собирается по времени" }
          }
          return {
            netRub: single.plan.economics.netCommittedRub,
            totalKm: Math.round(single.plan.economics.totalKm),
            emptyKm: Math.round(single.plan.economics.emptyKm),
          }
        }
      ),
    ],
    stats,
  }
}

/**
 * Сравнение моделей А и Б по деньгам с обязательным возвратом.
 *
 * Возвращает победителя и формулировку для объяснения. Если выгода меньше
 * 1 % — это не выгода, а округление, и сравнение не навязывается.
 */
function compareModels(
  sequential: RoutePlan[],
  consolidated: RoutePlan[]
): { winner: "sequential" | "consolidated"; winnerNet: number; text: string } | null {
  if (sequential.length === 0 || consolidated.length === 0) return null
  const bestSequential = sequential.reduce((best, plan) =>
    plan.economics.netCommittedRub > best.economics.netCommittedRub ? plan : best
  )
  const bestConsolidated = consolidated.reduce((best, plan) =>
    plan.economics.netCommittedRub > best.economics.netCommittedRub ? plan : best
  )
  const difference = bestConsolidated.economics.netCommittedRub - bestSequential.economics.netCommittedRub
  const scale = Math.max(1, Math.abs(bestSequential.economics.netCommittedRub))
  if (Math.abs(difference) / scale < 0.01) {
    return {
      winner:
        bestConsolidated.economics.netCommittedRub >= bestSequential.economics.netCommittedRub
          ? "consolidated"
          : "sequential",
      winnerNet: Math.max(bestConsolidated.economics.netCommittedRub, bestSequential.economics.netCommittedRub),
      text: "Сборная и последовательная схемы дают практически одинаковый результат — выбирайте по удобству для клиента",
    }
  }
  if (difference > 0) {
    return {
      winner: "consolidated",
      winnerNet: bestConsolidated.economics.netCommittedRub,
      text:
        `Сборка выгоднее последовательных рейсов на ${Math.round(difference)} ₽ ` +
        `(${bestConsolidated.orderIds.length} груза в одном кузове против ${bestSequential.orderIds.length} по очереди)`,
    }
  }
  return {
    winner: "sequential",
    winnerNet: bestSequential.economics.netCommittedRub,
    text:
      `Последовательная схема выгоднее сборки на ${Math.round(-difference)} ₽: ` +
      "грузы слишком далеко друг от друга, чтобы делить кузов",
  }
}

/** Порядок рассмотрения для сборной модели: деньги за километр прямого плеча. */
function scoreForConsolidation(order: LoadOrder): number {
  const km = order.exchangeKm && order.exchangeKm > 0 ? order.exchangeKm : 1
  return order.rate.amount / km
}

/** План на весь автопарк организации. */
export async function planFleet(input: PlanInput): Promise<FleetPlan> {
  const startedAt = Date.now()
  const organisationId = input.vehicles[0]?.organisationId ?? ""
  // Только свои машины и только те, что не в ремонте. Чужая машина в расчёт
  // попасть не может: организация — не параметр запроса, а свойство машины.
  const vehicles = input.vehicles.filter(
    (vehicle) => vehicle.organisationId === organisationId && vehicle.status !== "maintenance"
  )

  const perVehicle: PlanResult[] = []
  for (const vehicle of vehicles) {
    perVehicle.push(await planVehicle(input, vehicle))
  }

  const plans = perVehicle.flatMap((result) => result.variants)
  const validations = plans.map((plan) => ({
    planId: plan.id,
    result: validatePlan(plan, input.orders, vehicleById(vehicles, plan.vehicleId), input.settings),
  }))

  const stats = emptyStats(input.exactLimit ?? 12)
  stats.consideredStates = perVehicle.reduce((sum, item) => sum + item.stats.consideredStates, 0)
  stats.prunedStates = perVehicle.reduce((sum, item) => sum + item.stats.prunedStates, 0)
  stats.distanceCalls = perVehicle.reduce((sum, item) => sum + item.stats.distanceCalls, 0)
  stats.distanceCacheHits = perVehicle.reduce((sum, item) => sum + item.stats.distanceCacheHits, 0)
  stats.exact = perVehicle.every((item) => item.stats.exact)
  stats.exactSequential = perVehicle.every((item) => item.stats.exactSequential)
  stats.exactConsolidated = perVehicle.every((item) => item.stats.exactConsolidated)
  stats.elapsedMs = Date.now() - startedAt

  return { organisationId, perVehicle, plans, validations, stats }
}

function vehicleById(vehicles: Vehicle[], id: string): Vehicle {
  return vehicles.find((vehicle) => vehicle.id === id) ?? vehicles[0]
}
