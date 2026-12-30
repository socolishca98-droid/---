// lib/routing/builder.ts
//
// Route Builder: построение и материализация транспортных цепочек.
//
// Два уровня:
//
//  1. ПОИСК (синхронный, детерминированный). Модель А — точный динамический
//     программированием по подмножествам с доминированием меток. Это не
//     «жадность с лучом»: перебираются все достижимые наборы заказов и
//     порядки, а лишние состояния отсекаются только тогда, когда одно заведомо
//     не хуже другого (пришло не позже, проехало не больше, заработало не
//     меньше). Поэтому на пуле до 12 заказов результат — оптимум, и это
//     проверяется независимым перебором в тестах.
//
//  2. МАТЕРИАЛИЗАЦИЯ. Выбранная последовательность раскладывается в stops,
//     segments, календарь, профиль загрузки и экономику — один код для модели А
//     и модели Б, чтобы расчёты не разъезжались.
//
// Модель Б (сборные) — отдельный поиск по состояниям «что уже погружено / что
// уже выгружено», с проверкой профиля загрузки на каждом участке.

import { canCarryTogether, capacityProfile, type CapacityMove } from "./capacity"
import { DistanceEngine, type SegmentInfo } from "./distance"
import { computeEconomics, driverPay } from "./economics"
import {
  driveSegment,
  lateBy,
  orderWindowProblem,
  pickupTimeProblem,
  readyFrom,
  readyFromMs,
  windowBoundary,
  type DriveState,
} from "./time"
import { rateStatus } from "../pricing/status"
import type {
  CapacityUse,
  Economics,
  LoadOrder,
  Place,
  PlannedSegment,
  PlannedStop,
  PlanStats,
  ReturnOption,
  RoutePlan,
  Schedule,
  Settings,
  Vehicle,
} from "./types"

export interface BuildContext {
  orders: LoadOrder[]
  vehicle: Vehicle
  settings: Settings
  distance: DistanceEngine
  now: Date
  stats: PlanStats
  /** Server-reconstructed driving history at the beginning of a continuation. */
  startDriveState?: DriveState
}

const MS_HOUR = 3600000

/** One pickup gate shared by all searches and materialization.  `legKm` is
 * the actual approach from the immediately preceding operation (not a
 * straight-line approximation). The full completed route still passes the
 * normal materializer and validator, including delivery and return checks. */
export function pickupFeasibility(
  context: BuildContext,
  input: {
    order: LoadOrder
    first: boolean
    legKm: number
    startAt: Date
    onboard: LoadOrder[]
  }
): string | null {
  const { settings, vehicle, now } = context
  const radius = input.first ? settings.startRadiusKm : settings.pickupDetourKm
  if (radius !== undefined && input.legKm > radius + 1e-6) return "превышен радиус подъезда к погрузке"
  const problem = pickupTimeProblem(input.order, input.startAt)
  if (problem) return problem
  const depart = now.getTime() + settings.preparationHours * MS_HOUR
  if (input.startAt.getTime() - depart > settings.maxRouteHours * MS_HOUR + 1e-6)
    return "погрузка за пределами горизонта рейса"
  const moves: CapacityMove[] = [...input.onboard, input.order].map((order) => ({ kind: "load", order }))
  const capacity = capacityProfile(moves, vehicle, { maxConcurrent: settings.maxConcurrentOrders })
  return capacity.feasible ? null : (capacity.violation ?? "превышение вместимости")
}

/** Часы на погрузку/выгрузку по массе — настраиваемая функция организации. */
export function handlingHours(weightKg: number | null, settings: Settings): number {
  const tons = Math.max(0, (weightKg ?? 0) / 1000)
  return Math.max(settings.minHandlingHours, tons * settings.handlingHoursPerTon)
}

/** Литры на участок: загрузка повышает расход, но не больше чем на 15 %. */
export function fuelLiters(km: number, weightKg: number | null, vehicle: Vehicle): number {
  const base = vehicle.consumptionLPer100 ?? 0
  if (base <= 0 || km <= 0) return 0
  const loadRatio = vehicle.capacityKg > 0 ? Math.min(1, (weightKg ?? 0) / vehicle.capacityKg) : 0
  return (km / 100) * base * (1 + 0.15 * loadRatio)
}

/** Сколько смен водителя занимает рейс по норме организации. */
export function shiftCount(drivingHours: number, limit: number): number {
  return Math.max(1, Math.ceil(drivingHours / Math.max(1, limit)))
}

function samePlaceId(a: string, b: string): boolean {
  return a === b
}

function samePlace(a: Place, b: Place): boolean {
  return (
    samePlaceId(a.id, b.id) ||
    Boolean(
      a.point &&
      b.point &&
      a.point.lat.toFixed(6) === b.point.lat.toFixed(6) &&
      a.point.lng.toFixed(6) === b.point.lng.toFixed(6)
    )
  )
}

/** У городского плеча есть только общий километраж, но нет двух адресов. */
function ambiguousCityLeg(order: LoadOrder): boolean {
  return (
    samePlaceId(order.pickup.id, order.delivery.id) &&
    (order.pickup.precision === "city" ||
      order.delivery.precision === "city" ||
      (!order.pickup.precision && !order.delivery.precision && !order.pickup.id.startsWith("point:")))
  )
}

/** Этот километраж нельзя разложить по участкам с несколькими грузами. */
function needsExclusiveCityLeg(order: LoadOrder): boolean {
  return ambiguousCityLeg(order) && Number.isFinite(order.exchangeKm) && (order.exchangeKm ?? 0) > 0
}

// ---------------------------------------------------------------------------
// Состояние поиска
// ---------------------------------------------------------------------------

interface Label {
  /** Маска взятых заказов */
  mask: number
  /** Индекс последнего заказа (-1 — ещё не выехали) */
  last: number
  /** Текущий момент (UTC, мс) */
  time: number
  state: DriveState
  km: number
  loadedKm: number
  revenue: number
  liters: number
  /** Сколько уже накопилось (с учётом оплаты водителя по сменам) */
  net: number
  waitHours: number
  handleHours: number
  sequence: number[]
}

interface StepResult {
  label: Label
  deadheadKm: number
  loadedKm: number
  segmentSource: PlannedSegment["source"]
  waitingHours: number
  handlingHours: number
  lateWarnings: string[]
}

/**
 * Один переход: взять заказ после текущего состояния.
 *
 * Здесь считается всё, что зависит от времени и денег: подъезд, ожидание окна,
 * погрузка, гружёный путь, выгрузка. Вызывается только поиском; показ
 * маршрута пересчитывает то же самое в `materialize`, но по своей записи
 * событий — так «найденное» и «показанное» сверяются между собой, а не
 * переписываются из одного места в другое.
 */
function takeOrder(context: BuildContext, label: Label, orderIndex: number, maskIndex: number): StepResult | null {
  const { orders, vehicle, settings, distance } = context
  const order = orders[orderIndex]
  const fromPlace = label.last < 0 ? vehicle.homeBase : orders[label.last].delivery

  const deadhead = samePlaceId(fromPlace.id, order.pickup.id)
    ? { km: 0, hours: 0, source: "estimate" as const }
    : distance.segment(fromPlace, order.pickup, "deadhead")

  // Приезд на погрузку
  const driveToPickup = driveSegment(new Date(label.time), deadhead.hours, label.state, settings)
  const ready = readyFrom(driveToPickup.arriveAt, order.pickup, order.window.pickup.from, settings.openingHour)
  const lateWarnings: string[] = []
  if (
    pickupFeasibility(context, {
      order,
      first: label.last < 0,
      legKm: deadhead.km,
      startAt: ready.startAt,
      onboard: [],
    })
  )
    return null

  const handle = handlingHours(order.weightKg, settings)
  const afterLoad = new Date(ready.startAt.getTime() + handle * MS_HOUR)

  // Гружёное плечо: километраж биржи главнее маршрутизатора
  const loaded: SegmentInfo = distance.segment(order.pickup, order.delivery, "loaded", {
    exchangeKm: order.exchangeKm ?? null,
  })
  const loadedKm = loaded.km
  const liters = fuelLiters(loadedKm, order.weightKg, vehicle)
  const driveLoaded = driveSegment(afterLoad, loaded.hours, driveToPickup.state, settings)

  const readyDelivery = readyFrom(
    driveLoaded.arriveAt,
    order.delivery,
    order.window.delivery.from,
    settings.openingHour
  )
  const lateDelivery = lateBy(readyDelivery.startAt, order.window.delivery.to)
  if (lateDelivery !== null) return null
  const unloadEnd = new Date(readyDelivery.startAt.getTime() + handle * MS_HOUR)

  const revenue = order.rate.basis === "perKm" ? order.rate.amount * loadedKm : order.rate.amount
  const addedKm = deadhead.km + loadedKm
  const addedLiters = liters + fuelLiters(deadhead.km, null, vehicle)

  // Деньги этого шага: выручка минус топливо минус километровые статьи минус
  // изменение оплаты водителя при переходе на новую смену.
  const cost = vehicle.cost
  const perKm = cost.maintenancePerKm + cost.tiresPerKm + cost.otherPerKm
  // Подъезд к следующей погрузке тоже может открыть новую смену.
  const shiftsBefore = shiftCount(label.state.drivingHours, settings.drivingLimitHours)
  const shiftsAfter = shiftCount(driveLoaded.state.drivingHours, settings.drivingLimitHours)
  const driverStep = driverPayStep(cost.driverPay, {
    shiftDelta: shiftsAfter - shiftsBefore,
    km: addedKm,
    // Оплачиваются движение, ожидание и операции, но не отдых между ними —
    // как в итоговом расчёте economics. Иначе поиск отсекает выгодный путь.
    hours:
      driveLoaded.state.drivingHours -
      label.state.drivingHours +
      ready.waitingHours +
      readyDelivery.waitingHours +
      handle * 2,
  })
  const net = label.net + revenue - addedLiters * cost.fuelPricePerL - perKm * addedKm - driverStep

  const waitHours = label.waitHours + ready.waitingHours + readyDelivery.waitingHours

  const next: Label = {
    mask: label.mask | (1 << maskIndex),
    last: orderIndex,
    time: unloadEnd.getTime(),
    state: driveLoaded.state,
    km: label.km + addedKm,
    loadedKm: label.loadedKm + loadedKm,
    revenue: label.revenue + revenue,
    liters: label.liters + addedLiters,
    net,
    waitHours,
    handleHours: label.handleHours + handle * 2,
    sequence: [...label.sequence, orderIndex],
  }

  return {
    label: next,
    deadheadKm: deadhead.km,
    loadedKm,
    segmentSource: loaded.source,
    waitingHours: ready.waitingHours + readyDelivery.waitingHours,
    handlingHours: handle * 2,
    lateWarnings,
  }
}

/** Прирост оплаты водителя на шаге — по правилу организации. */
function driverPayStep(
  rule: { kind: string; [key: string]: number | string },
  delta: { shiftDelta: number; km: number; hours: number }
): number {
  switch (rule.kind) {
    case "perShift":
      return Math.max(0, delta.shiftDelta) * Number(rule.perShift ?? 0)
    case "perKm":
      return Number(rule.perKm ?? 0) * delta.km
    case "perHour":
      return Number(rule.perHour ?? 0) * delta.hours
    case "perTrip":
      return 0
    case "mixed":
      return Math.max(0, delta.shiftDelta) * Number(rule.basePerShift ?? 0) + Number(rule.perKm ?? 0) * delta.km
    case "includedInPerKm":
      return 0
    default:
      return 0
  }
}

/**
 * Доминирование: метка A не хуже B, если пришла не позже, проехала не больше
 * часов за рулём, накопила не больше вождения с отдыха и заработала не меньше.
 */
function dominates(a: Label, b: Label, roundingMargin: number): boolean {
  // Рабочие часы = вождение + погрузка/выгрузка + ожидание. Это ровно то, за что
  // организация платит при правиле «за час работы» (этап 4). Без этого условия
  // метка, приехавшая РАНЬШЕ, вытесняла более позднюю, хотя ждала под окно
  // дольше и стоила дороже: раннее прибытие при почасовой оплате — не лучше,
  // а иногда хуже. Разница видна только на почасовых правилах, но правило
  // сравнения должно быть верным всегда, а не при удобной настройке.
  const work = (label: Label) => label.waitHours + label.handleHours + label.state.drivingHours
  // Совпадающие состояния можно удалять и без денежного запаса: это важно
  // для пулов из нескольких грузов на одних и тех же складах.
  if (
    a.time === b.time &&
    a.state.drivingHours === b.state.drivingHours &&
    a.state.sinceRest === b.state.sinceRest &&
    a.km === b.km &&
    a.liters === b.liters &&
    a.revenue === b.revenue &&
    a.net === b.net &&
    a.waitHours === b.waitHours &&
    a.handleHours === b.handleHours
  )
    return true
  return (
    a.time <= b.time &&
    a.state.drivingHours <= b.state.drivingHours + 1e-9 &&
    a.state.sinceRest <= b.state.sinceRest + 1e-9 &&
    work(a) <= work(b) + 1e-9 &&
    a.net >= b.net + roundingMargin
  )
}

// ---------------------------------------------------------------------------
// Материализация: последовательность заказов → маршрут
// ---------------------------------------------------------------------------

export interface MaterializeResult {
  plan: RoutePlan | null
  infeasible: string | null
}

/**
 * Разложить последовательность заказов в готовый маршрут.
 *
 * `moves` — порядок операций (для модели А: погрузка+выгрузка каждого заказа
 * подряд; для модели Б — перемешанные погрузки и выгрузки нескольких заказов).
 */
export function materialize(
  context: BuildContext,
  moves: CapacityMove[],
  options: {
    model: RoutePlan["model"]
    includeReturn: boolean
    exact: boolean
    returnPlace?: Place
    openRouteNoReturnCommitment?: boolean
  }
): MaterializeResult {
  const { vehicle, settings, distance, now, orders } = context
  if (moves.length === 0) return { plan: null, infeasible: "нет заказов" }

  // Защитная проверка для любого вызывающего, в том числе ручной оценки:
  // один заказ нельзя погрузить дважды, выгрузить до погрузки или оставить
  // в кузове при завершении рейса.
  const knownIds = new Set(orders.map((order) => order.id))
  const loadedIds = new Set<string>()
  const deliveredIds = new Set<string>()
  const onboardOrders = new Map<string, LoadOrder>()
  for (const move of moves) {
    const id = move.order.id
    if (!knownIds.has(id)) return { plan: null, infeasible: `заказ ${id} отсутствует в исходных данных` }
    const problem = orderWindowProblem(move.order, now)
    if (problem) return { plan: null, infeasible: `заказ ${id}: ${problem}` }
    if (move.kind === "load") {
      if (loadedIds.has(id) || deliveredIds.has(id)) return { plan: null, infeasible: `заказ ${id} погружен повторно` }
      if (
        onboardOrders.size > 0 &&
        (needsExclusiveCityLeg(move.order) || [...onboardOrders.values()].some(needsExclusiveCityLeg))
      ) {
        return {
          plan: null,
          infeasible: `совместная перевозка: городской путь груза ${id} нельзя разложить без адресов`,
        }
      }
      loadedIds.add(id)
      onboardOrders.set(id, move.order)
    } else {
      if (!loadedIds.delete(id)) return { plan: null, infeasible: `заказ ${id} выгружен до погрузки` }
      onboardOrders.delete(id)
      deliveredIds.add(id)
    }
  }
  if (loadedIds.size > 0) return { plan: null, infeasible: `не выгружены заказы: ${[...loadedIds].join(", ")}` }
  const capacity = capacityProfile(moves, vehicle, { maxConcurrent: settings.maxConcurrentOrders })
  if (!capacity.feasible) return { plan: null, infeasible: capacity.violation ?? "превышение вместимости" }

  const departAt = new Date(now.getTime() + settings.preparationHours * MS_HOUR)
  let clock = departAt
  let place: Place = vehicle.homeBase
  const initialDriveState = context.startDriveState ?? { sinceRest: 0, restHours: 0, drivingHours: 0 }
  let state: DriveState = { ...initialDriveState }
  let km = 0
  let loadedKm = 0
  let liters = 0
  let revenue = 0
  // Подтверждённая часть выручки: только заказы с ценой из источника или с
  // согласованной ценой. Остальное — расчёт Loginex, и это не деньги.
  let confirmedRevenue = 0
  const orderRevenues: NonNullable<RoutePlan["orderRevenues"]> = []
  let waitingHours = 0
  let handlingTotal = 0
  const stops: PlannedStop[] = []
  const segments: PlannedSegment[] = []
  const warnings: string[] = []
  const assumptions: string[] = []
  const timeZoneBreaks: string[] = []
  let previousZone = vehicle.homeBase.timeZone ?? null
  let measured = true
  let pickedCount = 0

  /** Что едет в кузове прямо сейчас. Именно это, а не тип операции, решает,
   *  порожний участок или гружёный, и сколько топлива он съел. */
  const carried = new Map<string, LoadOrder>()
  const carriedDistance = new Map<string, number>()
  const carriedKg = () => [...carried.values()].reduce((sum, item) => sum + (item.weightKg ?? 0), 0)

  const addSegment = (
    to: Place,
    kind: PlannedSegment["kind"],
    orderId: string | null,
    weightKg: number | null
  ): SegmentInfo => {
    const same = samePlaceId(place.id, to.id)
    // `orderId` names the next operation, not necessarily the cargo on this
    // segment: e.g. load C at B's destination before unloading B.  Use the
    // sole actually carried order for its own pickup→delivery distance.
    const directOrder = carried.size === 1 ? Array.from(carried.values())[0] : undefined
    const exchangeKm =
      kind === "loaded" &&
      directOrder &&
      carried.size === 1 &&
      carried.has(directOrder.id) &&
      (carriedDistance.get(directOrder.id) ?? 0) === 0 &&
      samePlaceId(place.id, directOrder.pickup.id) &&
      samePlaceId(to.id, directOrder.delivery.id) &&
      Number.isFinite(directOrder.exchangeKm) &&
      (directOrder.exchangeKm ?? 0) > 0
        ? directOrder.exchangeKm
        : null
    // Одинаковый город не означает, что у груза нет пробега внутри города:
    // километраж конкретного объявления имеет приоритет и в этом случае.
    const info: SegmentInfo =
      same && !exchangeKm
        ? { km: 0, hours: 0, osrmHours: null, source: "estimate", confidence: "measured", tollsRub: null }
        : distance.segment(place, to, kind, { exchangeKm })
    if (info.confidence !== "measured") measured = false
    if (info.km > 0) {
      segments.push({
        from: place,
        to,
        kind,
        orderId,
        km: info.km,
        hours: Math.round(info.hours * 100) / 100,
        source: info.source,
        tollsRub: info.tollsRub,
        weightKg,
        fuelLiters: fuelLiters(info.km, weightKg, vehicle),
      })
      km += info.km
      liters += fuelLiters(info.km, weightKg, vehicle)
      if (kind === "loaded") {
        loadedKm += info.km
        for (const id of carried.keys()) carriedDistance.set(id, (carriedDistance.get(id) ?? 0) + info.km)
      }
    }
    return info
  }

  for (const move of moves) {
    const order = move.order
    const target = move.kind === "load" ? order.pickup : order.delivery
    if (target.timeZone && previousZone && target.timeZone !== previousZone) {
      timeZoneBreaks.push(`${previousZone} → ${target.timeZone}`)
    }
    if (target.timeZone) previousZone = target.timeZone

    // Едем к следующей точке с тем, что уже в кузове.
    const carrying = carried.size > 0
    const info = addSegment(target, carrying ? "loaded" : "deadhead", order.id, carrying ? carriedKg() : null)

    const drive = driveSegment(clock, info.hours, state, settings)
    state = drive.state
    const window = move.kind === "load" ? order.window.pickup : order.window.delivery
    if (
      window.to &&
      !assumptions.includes("Окна ограничивают начало операций; сроки их завершения требуют уточнения.")
    ) {
      assumptions.push("Окна ограничивают начало операций; сроки их завершения требуют уточнения.")
    }
    const ready = readyFrom(drive.arriveAt, target, window.from, settings.openingHour)
    waitingHours += ready.waitingHours
    const late = lateBy(ready.startAt, window.to)
    if (move.kind === "load") {
      const problem = pickupFeasibility(context, {
        order,
        first: pickedCount === 0,
        legKm: info.km,
        startAt: ready.startAt,
        onboard: [...carried.values()],
      })
      if (problem) return { plan: null, infeasible: `погрузка заказа ${order.id}: ${problem}` }
    }
    if (late !== null) {
      return {
        plan: null,
        infeasible: `${move.kind === "load" ? "погрузка" : "выгрузка"} заказа ${order.id} начинается позже окна`,
      }
    }
    const handle = handlingHours(order.weightKg, settings)
    handlingTotal += handle
    const endAt = new Date(ready.startAt.getTime() + handle * MS_HOUR)
    stops.push({
      kind: move.kind,
      orderId: order.id,
      place: target,
      arriveAt: drive.arriveAt,
      startAt: ready.startAt,
      endAt,
      lateByHours: late,
      waitingHours: Math.round(ready.waitingHours * 100) / 100,
      handlingHours: handle,
    })
    clock = endAt
    place = target

    if (move.kind === "load") {
      pickedCount += 1
      carried.set(order.id, order)
    } else {
      carried.delete(order.id)
      if (ambiguousCityLeg(order) && !needsExclusiveCityLeg(order)) {
        measured = false
        warnings.push(
          `расстояние груза ${order.id} внутри города ${order.pickup.city} неизвестно — уточните адреса и время; нулевой пробег не подтверждён`
        )
      }
      // Выручка начисляется один раз — при выгрузке.
      const orderKm = carriedDistance.get(order.id) ?? 0
      const orderRevenue = order.rate.basis === "perKm" ? order.rate.amount * Math.max(orderKm, 0) : order.rate.amount
      revenue += orderRevenue
      orderRevenues.push({
        orderId: order.id,
        amount: orderRevenue,
        rateAmount: order.rate.amount,
        basis: order.rate.basis ?? "perTrip",
        status: rateStatus(order.rate),
        source: order.rate.source,
      })
      if (rateStatus(order.rate) === "CONFIRMED") confirmedRevenue += orderRevenue
    }
  }

  // Возврат на базу
  const returnPlace = options.returnPlace ?? vehicle.returnBase ?? vehicle.homeBase
  let returnLegHours = 0
  const atHome = samePlace(place, returnPlace)
  let returned: ReturnOption = { kind: "loaded", deadheadKm: 0, costRub: 0, satisfiesMode: true }
  if (!options.includeReturn && options.openRouteNoReturnCommitment) {
    returned = { kind: "none", deadheadKm: 0, costRub: 0, satisfiesMode: true }
  } else if (!atHome) {
    const preview = distance.segment(place, returnPlace, "deadhead")
    if (preview.confidence !== "measured") measured = false
    // Цена возврата — теми же статьями, что и настоящий рейс: топливо,
    // километровые расходы И оплата водителя за эти часы.
    //
    // Раньше водителя здесь не было. На почасовом правиле это делало открытый
    // рейс систематически выгоднее: обратная дорога в 8 часов стоит 7 200 ₽
    // оплаты, а «обязательство» её не учитывало — и вариант «уехать и не
    // вернуться» выигрывал сравнение не по делу (найдено независимым перебором
    // на этапе 5).
    returnLegHours = preview.hours
    const returnState = driveSegment(clock, preview.hours, state, settings).state
    const returnDriverPay = driverPayStep(vehicle.cost.driverPay, {
      shiftDelta:
        shiftCount(returnState.drivingHours, settings.drivingLimitHours) -
        shiftCount(state.drivingHours, settings.drivingLimitHours),
      km: preview.km,
      hours: preview.hours,
    })
    const returnCost = Math.round(
      fuelLiters(preview.km, null, vehicle) * vehicle.cost.fuelPricePerL +
        preview.km *
          (vehicle.cost.maintenancePerKm +
            vehicle.cost.tiresPerKm +
            vehicle.cost.tollsPerKm +
            vehicle.cost.otherPerKm) +
        returnDriverPay
    )
    if (options.includeReturn) {
      const info = addSegment(returnPlace, "deadhead", null, null)
      const drive = driveSegment(clock, info.hours, state, settings)
      state = drive.state
      clock = drive.arriveAt
      place = returnPlace
      stops.push({
        kind: "return",
        orderId: null,
        place: returnPlace,
        arriveAt: clock,
        startAt: clock,
        endAt: clock,
        waitingHours: 0,
        handlingHours: 0,
      })
      returned = { kind: "empty", deadheadKm: info.km, costRub: returnCost, satisfiesMode: true }
    } else {
      returned = {
        kind: "none",
        deadheadKm: preview.km,
        costRub: returnCost,
        satisfiesMode: settings.returnMode !== "required",
      }
    }
  }

  const totalHours = (clock.getTime() - departAt.getTime()) / MS_HOUR
  if (totalHours > settings.maxRouteHours) {
    return {
      plan: null,
      infeasible: `не влезает в лимит ${settings.maxRouteHours} ч: получилось ${Math.round(totalHours * 10) / 10} ч`,
    }
  }
  if (settings.returnMode === "required" && !atHome && !options.includeReturn) {
    return {
      plan: null,
      infeasible: "режим «возврат обязателен», а маршрут не возвращается на базу",
    }
  }

  // Неизвестная масса или объём не превращаются в ноль молча: профиль загрузки
  // в этом случае проверен не полностью, и план обязан это сказать, а не
  // показывать «влезает» с уверенностью, которой нет.
  for (const note of capacity.unknown) warnings.push(note)

  const orderIds = [...new Set(moves.map((move) => move.order.id))]
  const initialShifts = shiftCount(initialDriveState.drivingHours, settings.drivingLimitHours) - 1
  const shift = shiftCount(state.drivingHours, settings.drivingLimitHours) - initialShifts
  const schedule: Schedule = {
    events: buildEvents(stops, departAt),
    startAt: departAt,
    endAt: clock,
    drivingHours: Math.round((state.drivingHours - initialDriveState.drivingHours) * 10) / 10,
    restHours: Math.round((state.restHours - initialDriveState.restHours) * 10) / 10,
    waitingHours: Math.round(waitingHours * 10) / 10,
    handlingHours: Math.round(handlingTotal * 10) / 10,
    shifts: shift,
    timeZoneBreaks,
  }

  // Оба остатка считает модель, а не этот файл: netRub — по рейсу как он
  // исполняется, netCommittedRub — минус цена обязательства вернуться на базу.
  // Маршрут без возврата при выключенном возврате обязан быть дороже ровно на
  // эту цену, иначе «уехать и не вернуться» выигрывает сравнение у любого
  // варианта с возвратом (п. 72: не уводить машину далеко без выгоды).
  // Цена обязательства вернуться — РОВНО та же разница, которую дал бы рейс с
  // возвратом, посчитанная теми же округлениями, что и в модели:
  // топливо + километровые статьи на добавленный пробег + изменение оплаты
  // водителя за добавленные часы и смены.
  //
  // Раньше здесь стояла «оценка стоимости возврата» — без водителя, а потом с
  // водителем, но по неокруглённым часам. Из-за округления в 0,1 ч открытый
  // рейс выигрывал у возвратного на десятки рублей, хотя маршрут тот же.
  const returnCommitmentRub = (() => {
    if (options.openRouteNoReturnCommitment || !(returned.kind === "none" && options.includeReturn === false)) return 0
    const kmBase = Math.round(km)
    const kmWith = Math.round(km + returned.deadheadKm)
    const arriveHome = new Date(clock.getTime() + returnLegHours * MS_HOUR)
    const scheduleWith: typeof schedule = {
      ...schedule,
      drivingHours: Math.round((state.drivingHours + returnLegHours - initialDriveState.drivingHours) * 10) / 10,
      // Смены пересчитываются: смена — это тоже статья оплаты (за смену и
      // смешанное правило), и обратная дорога может добавить ещё одну.
      shifts: shiftCount(state.drivingHours + returnLegHours, settings.drivingLimitHours) - initialShifts,
      endAt: arriveHome,
    }
    const money = (value: { totalKm: number; schedule: typeof schedule }) =>
      driverPay(vehicle.cost.driverPay, {
        revenue: 0,
        totalKm: value.totalKm,
        loadedKm,
        fuelLiters: 0,
        tollsRub: null,
        schedule: value.schedule,
        cost: vehicle.cost,
      })
    const driverDelta =
      money({ totalKm: kmWith, schedule: scheduleWith }) - money({ totalKm: kmBase, schedule: { ...schedule } })
    const fuelRub = fuelLiters(returned.deadheadKm, null, vehicle) * vehicle.cost.fuelPricePerL
    const perKmRub =
      (kmWith - kmBase) *
      (vehicle.cost.maintenancePerKm + vehicle.cost.tiresPerKm + vehicle.cost.tollsPerKm + vehicle.cost.otherPerKm)
    return Math.max(0, Math.round(fuelRub + perKmRub + driverDelta))
  })()
  const unknownCityOrders = moves
    .filter((move) => move.kind === "unload" && ambiguousCityLeg(move.order) && !needsExclusiveCityLeg(move.order))
    .map((move) => move.order)
  const economics: Economics = computeEconomics({
    revenue,
    revenueConfirmed: confirmedRevenue,
    totalKm: km,
    loadedKm,
    fuelLiters: liters,
    fuelConsumptionPer100: vehicle.consumptionLPer100,
    fuelConsumptionEstimated: vehicle.consumptionEstimated,
    fuelCapacityKg: vehicle.capacityKg,
    // Разметки платных участков в данных нет: передаём null, а не ноль —
    // economics сам запишет это в gaps и не выдаст остаток за прибыль.
    tollsRub: null,
    returnCommitmentRub,
    schedule,
    cost:
      unknownCityOrders.length === 0
        ? vehicle.cost
        : {
            ...vehicle.cost,
            gaps: [
              ...(vehicle.cost.gaps ?? []),
              ...unknownCityOrders.map((order) => ({
                article: "внутригородский путь",
                reason: `расстояние груза ${order.id} неизвестно — расходы на этот путь не учтены`,
                estimateRub: null,
                inNet: false,
              })),
            ],
          },
  })
  // Экономика округляется до рубля. Распределяем дробные остатки по грузам,
  // чтобы сумма показанных плеч точно совпадала с общей выручкой.
  const rounding = orderRevenues.map((item, index) => ({ index, fraction: item.amount - Math.floor(item.amount) }))
  for (const item of orderRevenues) item.amount = Math.floor(item.amount)
  let remainder = economics.revenue - orderRevenues.reduce((sum, item) => sum + item.amount, 0)
  rounding.sort((a, b) => b.fraction - a.fraction || a.index - b.index)
  for (const item of rounding) {
    if (remainder <= 0) break
    orderRevenues[item.index].amount += 1
    remainder -= 1
  }
  for (const gap of economics.gaps) {
    const note = `${gap.article}: ${gap.reason}`
    if (!assumptions.includes(note)) assumptions.push(note)
  }

  if (vehicle.consumptionEstimated) {
    assumptions.push("расход топлива не задан в карточке машины — взята оценка")
  }
  if (!measured) {
    assumptions.push("часть расстояний оценена без маршрутизатора — возможна погрешность")
  }
  if (options.model === "consolidated") {
    assumptions.push(
      capacity.perSegment.some((use) => use.items.length > 1)
        ? "сборный рейс: несколько грузов одновременно, порядок погрузок и выгрузок проверен"
        : "рейс из нескольких грузов без одновременной загрузки; порядок погрузок и выгрузок проверен"
    )
  }
  // Оптимум нельзя объявлять доказанным, если часть километров — ОЦЕНКА.
  //
  // Это не формальность. На приёмке (этап 7, сценарий 4) поиск уверенно
  // выбрал маршрут через Москву и объявил оптимум доказанным, потому что
  // плечо Тверь → Москва было посчитано оценкой 194 км вместо настоящих 179.
  // Независимый перебор с настоящими километрами находил порядок на 582 ₽
  // выгоднее. Числа, на которых построено «доказательство», сами были
  // догадкой — значит доказательства не было.
  const proven = options.exact && measured
  if (!options.exact) {
    assumptions.push("перебраны не все варианты — оптимум не гарантирован")
  } else if (!measured) {
    assumptions.push("перебор полный, но часть расстояний оценена — оптимум считается только по измеренным")
  }
  if (warnings.length === 0 && returned.kind === "empty") {
    warnings.push(`обратно порожним: ${returned.deadheadKm} км`)
  }

  const reasons: string[] = [
    `${orderIds.length === 1 ? "Одно плечо" : `Цепочка из ${orderIds.length} плеч`}: ` +
      [vehicle.homeBase.city, ...moves.filter((m) => m.kind === "unload").map((m) => m.order.delivery.city)]
        .filter((city, index, all) => index === 0 || city !== all[index - 1])
        .join(" → "),
    `В пути ${Math.round(totalHours)} ч, порожним ${Math.round(economics.emptyShare * 100)} %`,
    returned.kind === "empty"
      ? `Возврат в ${returnPlace.city} порожним: ${returned.deadheadKm} км`
      : returned.kind === "none"
        ? `Возврат в ${returnPlace.city} не включён (${returned.deadheadKm} км обошлись бы в ${returned.costRub} ₽)`
        : `Возврат в ${returnPlace.city} с грузом`,
  ]

  const plan: RoutePlan = {
    id: `plan:${vehicle.id}:${options.model}:${options.includeReturn ? "return" : "open"}:${moves
      .map((m) => `${m.kind}-${m.order.id}`)
      .join(".")}`,
    organisationId: vehicle.organisationId,
    vehicleId: vehicle.id,
    model: options.model,
    orderIds,
    orderRevenues,
    stops,
    segments,
    schedule,
    capacity: capacity.perSegment as CapacityUse[],
    economics,
    returned,
    // Пометка о качестве — одна: proven / best-of-checked. Третье состояние
    // (feasible) ставит вызывающий там, где о качестве не утверждается ничего.
    optimality: proven ? "proven" : "best-of-checked",
    exact: proven,
    confidence: measured ? "measured" : "estimated",
    assumptions,
    warnings,
    reasons,
  }

  return { plan, infeasible: null }
}

function buildEvents(stops: PlannedStop[], departAt: Date): Schedule["events"] {
  const events: Schedule["events"] = [{ at: departAt, kind: "depart", label: "Выезд с базы" }]
  for (const stop of stops) {
    events.push({
      at: stop.arriveAt,
      kind: "arrive",
      label: `Приехали: ${stop.place.city}`,
      place: stop.place,
      timeZone: stop.place.timeZone,
    })
    if (stop.waitingHours > 0) {
      events.push({
        at: stop.arriveAt,
        kind: "wait",
        label: `Ожидание ${Math.round(stop.waitingHours * 10) / 10} ч (окно/часы работы)`,
        place: stop.place,
        timeZone: stop.place.timeZone,
      })
    }
    events.push({
      at: stop.startAt,
      kind: stop.kind === "load" ? "load" : stop.kind === "unload" ? "unload" : "arriveBase",
      label:
        stop.kind === "return"
          ? "Возврат на базу"
          : `${stop.kind === "load" ? "Погрузка" : "Выгрузка"} ${Math.round(stop.handlingHours * 10) / 10} ч`,
      place: stop.place,
      timeZone: stop.place.timeZone,
    })
  }
  return events
}

// ---------------------------------------------------------------------------
// Модель А: точный поиск по подмножествам
// ---------------------------------------------------------------------------

export interface SearchUsage {
  sequential: number
  required: number
  free: number
}
export interface SearchOptions {
  maxResults?: number
  /** Предел заказов для точного перебора */
  exactLimit?: number
  /** Порядок, в котором заказы стоит подробно рассматривать (для сборной модели) */
  ordersByLikelihood?: LoadOrder[]
  /** Согласованные заказы обязательны, а не фильтр уже готовых топ-вариантов. */
  requiredIds?: readonly string[]
  /** Optional shared label budget and forced first load for commercial seeds. */
  stateBudget?: { left: number }
  firstId?: string
  /** Optional measured legacy usage and optional lower internal testing caps. */
  stateUsage?: SearchUsage
  testStateCaps?: { sequential?: number; consolidated?: number }
  /** Seeds only: check the cap before each transition, including within a node. */
  strictSeedBudget?: boolean
  /** Separate return-mode budgets: preferred performs two distinct searches. */
  consolidatedBudgets?: { required: { left: number }; free: { left: number } }
}

export function searchSequential(context: BuildContext, options: SearchOptions = {}): RoutePlan[] {
  const { orders, settings } = context
  // Битовая маска относится к короткому списку кандидатов, не к индексам
  // исходного пула (в JavaScript сдвиги 0 и 32 совпадают).
  const exactLimit = Math.min(20, Math.max(1, Math.floor(options.exactLimit ?? 12)))
  const maxResults = options.maxResults ?? 40
  const n = orders.length
  const required = new Set(options.requiredIds ?? [])
  if (
    n === 0 ||
    required.size > exactLimit ||
    required.size > settings.maxLegs ||
    [...required].some((id) => !orders.some((order) => order.id === id))
  )
    return []

  // На большом пуле оставляем место не только самым дорогим объявлениям,
  // но и достижимому первому грузу и продолжениям после его выгрузки.
  // Это ограниченная эвристика: все кандидаты затем проверяются обычным
  // поиском с календарём, ограничениями и полной экономикой.
  let indices = orders.map((_, index) => index)
  let exact = n <= exactLimit
  if (!exact) indices = sequentialCandidates(context, exactLimit, required)

  const layers = new Map<string, Label[]>()
  const start: Label = {
    mask: 0,
    last: -1,
    time: context.now.getTime() + settings.preparationHours * MS_HOUR,
    state: { ...(context.startDriveState ?? { sinceRest: 0, restHours: 0, drivingHours: 0 }) },
    km: 0,
    loadedKm: 0,
    revenue: 0,
    liters: 0,
    net: 0,
    waitHours: 0,
    handleHours: 0,
    sequence: [],
  }
  layers.set("0|-1", [start])

  // Итог отдельно округляет денежные статьи и три группы рабочих часов.
  // Близкие по стоимости метки нельзя взаимно отбрасывать: после округления
  // более дорогая промежуточная цепочка может оказаться выгоднее в рейсе.
  const roundingMargin =
    6 + (context.vehicle.cost.driverPay.kind === "perHour" ? 0.3 * context.vehicle.cost.driverPay.perHour : 0)
  const completed: Label[] = []
  let guard = 0
  const maxStates = options.testStateCaps?.sequential ?? 400_000
  /**
   * Полнота перебора модели А.
   *
   * Потолок состояний — это ограничение, а не свойство задачи: если в него
   * упёрлись, перебор не был полным, и называть результат оптимумом нельзя.
   * Раньше упор молча оставлял `exact: true` — то есть ровно то, что запрещает
   * правило «не считать маршрут оптимальным без доказательств».
   */
  let truncatedByStateCap = false

  for (let depth = 0; depth <= Math.min(settings.maxLegs, indices.length); depth += 1) {
    const current = [...layers.values()].flat().filter((label) => label.sequence.length === depth)
    if (current.length === 0) break
    for (const label of current) {
      if ((options.stateBudget && options.stateBudget.left <= 0) || guard++ > maxStates) {
        truncatedByStateCap = true
        break
      }
      if (options.stateBudget) options.stateBudget.left -= 1
      if (options.stateUsage) options.stateUsage.sequential += 1
      for (const [maskIndex, index] of indices.entries()) {
        if (label.sequence.length === 0 && options.firstId && orders[index].id !== options.firstId) continue
        if (label.mask & (1 << maskIndex)) continue
        if (label.sequence.length >= settings.maxLegs) break
        const step = takeOrder(context, label, index, maskIndex)
        context.stats.consideredStates += 1
        if (!step) continue
        // Промежуточную точку нельзя отбрасывать по цене и времени
        // немедленного порожнего возврата: следующий груз может вести к
        // финишу, а в режиме preferred допустим и открытый вариант.
        const after = step.label
        const elapsed = (after.time - start.time) / MS_HOUR
        if (elapsed > settings.maxRouteHours + 1e-6) {
          context.stats.prunedStates += 1
          continue
        }
        const key = `${after.mask}|${after.last}`
        const bucket = layers.get(key) ?? []
        let rejected = false
        for (const existing of bucket) {
          if (dominates(existing, after, roundingMargin)) {
            rejected = true
            break
          }
        }
        if (rejected) {
          context.stats.prunedStates += 1
          continue
        }
        const kept = bucket.filter((existing) => !dominates(after, existing, roundingMargin))
        context.stats.prunedStates += bucket.length - kept.length
        kept.push(after)
        layers.set(key, kept)
        completed.push(after)
      }
    }
  }

  // Лучшие завершённые цепочки → материализация
  const unique = new Map<string, Label>()
  for (const label of completed) {
    if (required.size && [...required].some((id) => !label.sequence.some((index) => orders[index].id === id))) continue
    const key = label.sequence.join(">")
    const prev = unique.get(key)
    if (!prev || label.net > prev.net) unique.set(key, label)
  }
  // Сортировка — по деньгам рейса вместе с возвратом на базу: иначе цепочка,
  // бросившая машину за тысячу километров, всегда выглядит выгоднее.
  // Сортировка может многократно сравнивать один и тот же вариант; расчёт
  // возврата и оплаты делаем один раз на каждый вариант и режим.
  const returnScores = new Map<Label, number>()
  const openScores = new Map<Label, number>()
  const committed = (label: Label, open: boolean) => {
    const cache = open ? openScores : returnScores
    const existing = cache.get(label)
    if (existing !== undefined) return existing
    const value = label.net - returnCostFor(context, label, open)
    cache.set(label, value)
    return value
  }
  const ranked = [...unique.values()]
  // Только готовую цепочку проверяем на возврат; учитываем и отдых на этом
  // последнем плече. Недопустимые полные круги не должны занимать все места
  // перед материализацией допустимых кругов. Открытые рассматриваются отдельно.
  const canReturn = (label: Label) => {
    const place = orders[label.last].delivery
    const destination = context.vehicle.returnBase ?? context.vehicle.homeBase
    if (samePlace(place, destination)) return true
    const info = context.distance.segment(place, destination, "deadhead")
    const arrival = driveSegment(new Date(label.time), info.hours, label.state, settings).arriveAt.getTime()
    return (arrival - start.time) / MS_HOUR <= settings.maxRouteHours + 1e-6
  }
  // У открытого рейса обязательство вернуться считается иначе, чем реально
  // выполненный возврат (в частности, оценка платных дорог). Не смешиваем их
  // в одном рейтинге до подробной материализации.
  const returning =
    settings.returnMode === "free"
      ? []
      : ranked.filter(canReturn).sort((a, b) => committed(b, false) - committed(a, false))
  const open =
    settings.returnMode === "required" ? [] : [...ranked].sort((a, b) => committed(b, true) - committed(a, true))
  const limited = returning.length > maxResults || open.length > maxResults
  const ordered = [...new Set([...returning.slice(0, maxResults), ...open.slice(0, maxResults)])]
  if (limited) {
    exact = false
    context.stats.truncations.push(`модель А: детально рассчитаны не все ${ranked.length} цепочек`)
  }

  // Упор в потолок состояний делает перебор неполным — и это переносится на
  // каждый план, а не остаётся в комментарии.
  if (truncatedByStateCap) {
    exact = false
    context.stats.truncations.push("модель А: упёрлись в потолок состояний — перебор неполный")
  }
  if (n > exactLimit) context.stats.truncations.push(`модель А: рассмотрено ${exactLimit} грузов из ${n}`)

  const plans: RoutePlan[] = []
  for (const label of ordered) {
    const moves: CapacityMove[] = []
    for (const orderIndex of label.sequence) {
      const order = orders[orderIndex]
      moves.push({ kind: "load", order }, { kind: "unload", order })
    }
    const includeReturn = settings.returnMode !== "free"
    const result = materialize(context, moves, { model: "sequential", includeReturn, exact })
    if (result.plan) plans.push(result.plan)
    // Режим «предпочтительно»: показываем и вариант без возврата, чтобы логист
    // видел цену возврата.
    if (settings.returnMode === "preferred") {
      const withoutReturn = materialize(context, moves, {
        model: "sequential",
        includeReturn: false,
        exact,
      })
      if (withoutReturn.plan) plans.push(withoutReturn.plan)
    }
  }
  markBestOnly(plans)
  return plans
}

/**
 * «Доказанный оптимум» — это утверждение ОБ ОДНОМ варианте: о лучшем.
 *
 * Остальные варианты — допустимые альтернативы: каждый исполним и посчитан, но
 * утверждать, что он оптимален, нельзя по определению (лучший — другой). Раньше
 * флаг `exact` стоял у всех подряд, и на экране три разных маршрута выглядели
 * одинаково «доказанными».
 */
function markBestOnly(plans: RoutePlan[]): void {
  if (plans.length === 0) return
  let best: RoutePlan | null = null
  for (const plan of plans) {
    if (!best || plan.economics.netCommittedRub > best.economics.netCommittedRub) best = plan
  }
  for (const plan of plans) {
    if (plan === best) continue
    plan.exact = false
    plan.optimality = "feasible"
  }
}

/** Стоимость возврата на базу из конечной точки цепочки (0, если она на базе). */
function returnCostFor(context: BuildContext, label: Label, open: boolean): number {
  const lastOrder = label.last >= 0 ? context.orders[label.last] : null
  const place = lastOrder ? lastOrder.delivery : context.vehicle.homeBase
  const destination = context.vehicle.returnBase ?? context.vehicle.homeBase
  if (samePlace(place, destination)) return 0
  const info = context.distance.segment(place, destination, "deadhead")
  const cost = context.vehicle.cost
  const before = shiftCount(label.state.drivingHours, context.settings.drivingLimitHours)
  const after = shiftCount(label.state.drivingHours + info.hours, context.settings.drivingLimitHours)
  const driver = driverPayStep(cost.driverPay, { shiftDelta: after - before, km: info.km, hours: info.hours })
  return (
    fuelLiters(info.km, null, context.vehicle) * cost.fuelPricePerL +
    info.km * (cost.maintenancePerKm + cost.tiresPerKm + (open ? cost.tollsPerKm : 0) + cost.otherPerKm) +
    driver
  )
}

/** Ограниченный разнообразный пул модели А; это не доказательство оптимума. */
function sequentialCandidates(context: BuildContext, limit: number, required: ReadonlySet<string>): number[] {
  const { orders, vehicle, settings, distance } = context
  const destination = vehicle.returnBase ?? vehicle.homeBase
  const chosen = new Set<number>()
  const indexes = orders.map((_, index) => index)
  for (const i of indexes) if (required.has(orders[i].id)) chosen.add(i)

  // Учитываем цену за километр по предполагаемому гружёному плечу, а не
  // сравниваем её напрямую с полной суммой заказа. Это только приоритет,
  // не подмена итогового расчёта и не гарантия загрузки.
  const perKm =
    vehicle.cost.maintenancePerKm +
    vehicle.cost.tiresPerKm +
    vehicle.cost.otherPerKm +
    (vehicle.cost.driverPay.kind === "perKm" || vehicle.cost.driverPay.kind === "mixed"
      ? vehicle.cost.driverPay.perKm
      : 0)
  const emptyCost = (km: number) => fuelLiters(km, null, vehicle) * vehicle.cost.fuelPricePerL + km * perKm
  const gross = orders.map((order) => {
    const leg = distance.segment(order.pickup, order.delivery, "loaded", { exchangeKm: order.exchangeKm ?? null })
    return (
      (order.rate.basis === "perKm" ? order.rate.amount * leg.km : order.rate.amount) -
      fuelLiters(leg.km, order.weightKg, vehicle) * vehicle.cost.fuelPricePerL -
      leg.km * perKm
    )
  })
  const returnKm = orders.map((order) => distance.segment(order.delivery, destination, "deadhead").km)
  const starts = indexes
    .map((index) => {
      const approach = distance.segment(vehicle.homeBase, orders[index].pickup, "deadhead").km
      return { index, approach, merit: gross[index] - emptyCost(approach) - emptyCost(returnKm[index]) }
    })
    .filter((item) => item.approach <= settings.startRadiusKm + 1e-6)
    .sort((a, b) => b.merit - a.merit || a.approach - b.approach || a.index - b.index)
  const anchorLimit = Math.max(1, Math.floor(limit / 3))
  let anchors = 0
  for (const item of starts) {
    if (chosen.size >= limit || anchors >= anchorLimit) break
    if (!chosen.has(item.index)) {
      chosen.add(item.index)
      anchors += 1
    }
  }

  // После каждой выгрузки рассматриваем достижимую следующую погрузку.
  // Выгода учитывает изменение порожнего возврата: обратка может уступать по
  // ставке дорогому удалённому грузу, но улучшать экономику всего круга.
  const links = Math.max(1, Math.floor(limit / 3))
  for (let step = 0; step < links && chosen.size < limit && chosen.size > 0; step += 1) {
    let best: { index: number; merit: number } | null = null
    for (const index of indexes) {
      if (chosen.has(index)) continue
      for (const prior of chosen) {
        const approach = distance.segment(orders[prior].delivery, orders[index].pickup, "deadhead").km
        if (settings.pickupDetourKm !== undefined && approach > settings.pickupDetourKm + 1e-6) continue
        const merit = gross[index] - emptyCost(approach) - emptyCost(returnKm[index]) + emptyCost(returnKm[prior])
        if (!best || merit > best.merit) best = { index, merit }
      }
    }
    if (!best) break
    chosen.add(best.index)
  }
  // Остаток мест остаётся финансовым кандидатам: география не должна
  // запрещать дальний, но выгодный груз, который можно связать иначе.
  for (const index of [...indexes].sort((a, b) => gross[b] - gross[a] || a - b)) {
    if (chosen.size >= limit) break
    chosen.add(index)
  }
  return [...chosen]
}

/** Оценка заказа «сверху» — только для отбора кандидатов на большом пуле. */
function scoreOrder(order: LoadOrder): number {
  const km = order.exchangeKm && order.exchangeKm > 0 ? order.exchangeKm : 1
  return order.rate.amount / km
}

// ---------------------------------------------------------------------------
// Модель Б: сборные перевозки
// ---------------------------------------------------------------------------
//
// Отличие от модели А. В модели А в кузове всегда один груз: «взял — отвёз —
// взял следующий». В сборной несколько грузов едут одновременно, и появляются
// вопросы, которых в А нет:
//   · влезает ли СУММА грузов на каждом участке (а не каждый по отдельности);
//   · в каком порядке грузить и выгружать (нельзя выгрузить раньше, чем
//     погрузил; нельзя проехать мимо выгрузки, чтобы вернуться за ней потом);
//   · когда какой груз ждёт окно, и сколько это стоит по времени.
//
// Как это ищется. Три шага, и все три видны в статистике плана:
//   1. КАНДИДАТЫ. Не «топ по деньгам за километр» (это отбирало грузы из разных
//      концов страны), а географические группы: грузы, чьи погрузки лежат
//      недалеко друг от друга. Сборка имеет смысл только внутри такой группы.
//   2. НАБОРЫ. Перебираются все подмножества кандидатов до maxConcurrentOrders:
//      сумма массы и объёма должна влезать в кузов хотя бы один раз, иначе
//      набор физически невозможен. Остальные оцениваются сверху (сколько дадут
//      деньги минус неизбежный пробег) — подробно считаются только лучшие.
//   3. ПОРЯДОК. Поиск по состояниям «что погружено / что выгружено / где
//      стоим»: каждый переход — одна операция (погрузка или выгрузка) с
//      проверкой профиля кузова ДО переезда. Для небольших наборов хранится
//      разные варианты операций; бюджет и ограничение числа состояний могут
//      прервать перебор, и тогда оптимум не считается доказанным.
//
// Модель Б не заменяет модель А. Оба поиска идут всегда, варианты сравниваются
// по деньгам с обязательным возвратом, и в объяснении рекомендации прямо
// сказано, какая модель выиграла и на сколько.

/** Сколько заказов вообще рассматривать как кандидатов в сборку. */
const CONSOLIDATED_CANDIDATES = 12
/** Сколько наборов считать подробно. Остальные — только оценка сверху. */
const CONSOLIDATED_GROUP_LIMIT = 200
/** Абсолютный предел грузов в кузове: больше — уже не сборка, а перегруз. */
const CONSOLIDATED_MAX_GROUP = 4
/**
 * Сколько недоминируемых состояний хранить на один узел поиска.
 *
 * Недоминируемые — это «приехал раньше, но проехал больше» и наоборот. Если
 * хранить одно состояние (как было), можно потерять более выгодный порядок.
 * При достижении предела перебор явно помечается неполным.
 */
const PARETO_KEEP = 512
/** При широком переборе сохраняем продолжения, чтобы успеть достроить рейс. */
const CONSOLIDATED_BEAM_LIMIT = 1024
/**
 * Бюджет состояний на одну машину.
 *
 * Требование «ограничение состояний» — не про экономию такта, а про честность:
 * лучше вернуть найденный план с пометкой «оптимум не доказан», чем держать
 * запрос логиста минуту. Замер на худшем пуле (все погрузки в одном коридоре):
 * без бюджета 2,3 с и 2,2 млн состояний, с бюджетом — 0,3 с и «exact: false».
 */
const CONSOLIDATED_STATE_BUDGET = 250_000

/** Сколько готовых порядков материализуется в план (материализация недешёвая). */
const MATERIALIZE_LIMIT = 96

interface ConsolidatedNode {
  pickedMask: number
  doneMask: number
  /** Где стоим: -1 — база, иначе index * 2 (погрузка) / index * 2 + 1 (выгрузка) */
  location: number
  clock: number
  km: number
  /**
   * Из чего сложился пробег. Деньги зависят не только от суммы километров:
   * литр на гружёном километре дороже, чем на порожнем (расход растёт с
   * загрузкой). Без этого разделения поиск сравнивал пути «по километрам» и
   * выбирал порядок, который короче, но дороже по топливу.
   */
  loadedKm: number
  emptyKm: number
  /**
   * Деньги пробега накопительно: км-расходы плюс ТОЧНОЕ топливо по весу в
   * кузове. Именно по этой величине сравниваются состояния: километры и
   * время — разные единицы, а деньги у них общие.
   */
  cost: number
  /**
   * Часы за рулём. Нужны для честного сравнения: оплата водителя считается
   * СМЕНАМИ (ceil(часы/норма)), поэтому состояние «раньше и дешевле, но с
   * большим числом часов за рулём» может стоить дороже. Без этой величины
   * доминирование отбрасывало такие состояния как «не хуже» — и лучший
   * порядок терялся (замер: scattered-113 недобирал 4,5 %).
   */
  drivingHours: number
  sinceRest: number
  restHours: number
  kg: number
  m3: number
  /** Сколько грузов едет в кузове прямо сейчас */
  count: number
  /**
   * Список операций — связным списком, а не копией массива.
   *
   * Копия массива на каждом переходе делает поиск квадратичным по глубине и
   * съедает память: на 12 заказах это была разница между 300 мс и 2,5 с.
   * Здесь операция добавляется за O(1), а массив собирается один раз — когда
   * порядок уже выбран.
   */
  moves: CapacityMove[] | ConsolidatedStep | null
}

/** Один шаг сборного рейса в связном списке. */
interface ConsolidatedStep {
  kind: "load" | "unload"
  order: LoadOrder
  prev: ConsolidatedStep | null
}

/**
 * Кандидаты в сборку: географические группы, а не «самые дорогие грузы».
 *
 * Живой пример, из-за которого это переписано: на пуле из 24 грузов по всей
 * стране в сборку попадали Москва → Казань и Краснодар → Воронеж — по деньгам
 * за километр они лучшие, вместе — бессмысленны. Сборка живёт там, где
 * погрузки рядом: тогда один подъезд обслуживает несколько грузов, а выгрузка
 * одного оказывается рядом с погрузкой другого.
 */
function consolidationCandidates(context: BuildContext, now: Date, required: ReadonlySet<string>): LoadOrder[] {
  const { orders, vehicle, settings, distance } = context
  if (orders.length < 2) return []

  // Радиус группы: насколько далеко могут стоять погрузки одного сборного рейса.
  const radiusKm = Math.max(120, settings.detourBaseKm * 2)
  const base = vehicle.homeBase

  // Расстояние погрузка-погрузка считаем один раз: оно нужно и здесь, и в отборе.
  const between = new Map<string, number>()
  const pairKm = (a: LoadOrder, b: LoadOrder): number => {
    const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`
    const cached = between.get(key)
    if (cached !== undefined) return cached
    const km = distance.segment(a.pickup, b.pickup, "deadhead").km
    between.set(key, km)
    return km
  }

  // Начало окна в прошлом не означает, что окно уже закрыто. Отсекаем
  // только грузы с истекшим концом, как это делает входной фильтр ядра.
  const alive = orders.filter((order) => !orderWindowProblem(order, now))

  // Маленький пул: география не нужна, перебираем всё. Отбор по близости
  // существует ради больших пулов (сотни грузов по стране), а на десятке
  // грузов он только вредит: отброшенный груз мог дать лучшую сборку.
  if (alive.length <= CONSOLIDATED_CANDIDATES) return alive

  // Жадные группы: начинаем с каждого из самых денежных грузов и добавляем
  // ближайшие по погрузке, пока группа не разрастётся или не растянется.
  const seeds = [...alive].sort((a, b) => scoreOrder(b) - scoreOrder(a)).slice(0, 6)
  const maxGroup = Math.min(settings.maxConcurrentOrders, CONSOLIDATED_MAX_GROUP)
  const chosen = new Map<string, LoadOrder>()

  for (const seed of seeds) {
    const group: LoadOrder[] = [seed]
    while (group.length < maxGroup + 2) {
      let best: { order: LoadOrder; score: number } | null = null
      for (const order of alive) {
        if (group.some((item) => item.id === order.id)) continue
        // Насколько близко погрузка к уже собранным: это и есть «один подъезд».
        const nearest = Math.min(...group.map((item) => pairKm(item, order)))
        if (nearest > radiusKm) continue
        // Выгодно, если груз добавляет денег больше, чем стоит его подъезд.
        const score = order.rate.amount / Math.max(50, nearest)
        if (!best || score > best.score) best = { order, score }
      }
      if (!best) break
      group.push(best.order)
    }
    if (group.length < 2) continue
    const spread = group.reduce((max, a) => Math.max(max, ...group.map((b) => pairKm(a, b))), 0)
    if (spread > radiusKm * 1.5) continue
    for (const order of group) chosen.set(order.id, order)
    if (chosen.size >= CONSOLIDATED_CANDIDATES) break
  }

  // Если жадность ничего не собрала (все погрузки разбросаны), в сборку идёт
  // ближайшая к базе пара: дальше отбирать нечего, но честнее попробовать.
  if (chosen.size < 2) {
    const nearestToBase = [...alive].sort(
      (a, b) => distance.segment(base, a.pickup, "deadhead").km - distance.segment(base, b.pickup, "deadhead").km
    )
    for (const order of nearestToBase.slice(0, CONSOLIDATED_CANDIDATES)) chosen.set(order.id, order)
  }

  // Не заполняем весь лимит грузами с соседними погрузками: после выгрузки
  // машина может взять груз совсем в другом городе. Оставляем места для
  // продолжений из точек выгрузки, отдавая при равной близости предпочтение
  // доставке ближе к базе. Это ограниченная эвристика, а не полный перебор.
  const requiredOrders = alive.filter((order) => required.has(order.id))
  const anchors = [...requiredOrders, ...[...chosen.values()].filter((order) => !required.has(order.id))].slice(
    0,
    Math.max(requiredOrders.length, CONSOLIDATED_CANDIDATES - 4)
  )
  const anchorIds = new Set(anchors.map((order) => order.id))
  const continuations = alive
    .filter((order) => !anchorIds.has(order.id))
    .map((order) => ({
      order,
      link: Math.min(...anchors.map((anchor) => distance.segment(anchor.delivery, order.pickup, "deadhead").km)),
      home: distance.segment(order.delivery, base, "deadhead").km,
    }))
    .filter((item) => item.link <= radiusKm)
    .sort((a, b) => a.link - b.link || a.home - b.home || scoreOrder(b.order) - scoreOrder(a.order))
  for (const item of continuations.slice(0, CONSOLIDATED_CANDIDATES - anchorIds.size)) anchorIds.add(item.order.id)
  for (const order of chosen.values()) {
    if (anchorIds.size >= CONSOLIDATED_CANDIDATES) break
    anchorIds.add(order.id)
  }
  return alive.filter((order) => anchorIds.has(order.id))
}

/**
 * Безопасная нижняя оценка расстояний для остова. Маршрутизатор может давать
 * разные пути по направлениям/режимам и не обязан соблюдать неравенство
 * треугольника по КИЛОМЕТРАМ (например, выбирается самый быстрый путь).
 * Симметризуем минимальным расстоянием и замыкаем кратчайшими путями.
 * Любой реальный маршрут не короче дерева по этой оптимистичной матрице.
 */
function lowerBoundDistances(directed: number[][]): number[][] {
  const n = directed.length
  const lower = directed.map((row, a) => row.map((value, b) => (a === b ? 0 : Math.min(value, directed[b][a]))))
  for (let via = 0; via < n; via += 1) {
    for (let a = 0; a < n; a += 1) {
      for (let b = 0; b < n; b += 1) {
        lower[a][b] = Math.min(lower[a][b], lower[a][via] + lower[via][b])
      }
    }
  }
  return lower
}

/** Запас на отдельное округление статей итоговой экономики. */
const ECONOMICS_BOUND_ROUNDING_MARGIN = 5

/**
 * Длина минимального остовного дерева на базе и всех точках набора.
 *
 * Зачем: это нижняя граница любого маршрута, который побывает во всех точках
 * и вернётся на базу. Дешёвая (О(k²)) и, в отличие от «прямых плеч», не
 * наказывает большие наборы — дерево на пяти точках лишь немного длиннее
 * дерева на четырёх.
 */
function spanningKm(pointIndexes: number[], kmOf: (a: number, b: number) => number): number {
  const inTree = new Set<number>()
  const best = new Map<number, number>(pointIndexes.map((index) => [index, Infinity]))
  best.set(pointIndexes[0], 0)
  let total = 0
  for (let step = 0; step < pointIndexes.length; step += 1) {
    let next = -1
    let nextKm = Infinity
    for (const index of pointIndexes) {
      if (inTree.has(index)) continue
      const value = best.get(index) ?? Infinity
      if (value < nextKm) {
        nextKm = value
        next = index
      }
    }
    if (next === -1 || !Number.isFinite(nextKm)) break
    inTree.add(next)
    total += nextKm
    for (const index of pointIndexes) {
      if (inTree.has(index)) continue
      const km = kmOf(next, index)
      if (km < (best.get(index) ?? Infinity)) best.set(index, km)
    }
  }
  return total
}

export function searchConsolidated(context: BuildContext, options: SearchOptions = {}): RoutePlan[] {
  const { orders, settings, vehicle } = context
  if (!settings.consolidationEnabled) return []
  if (settings.returnMode === "preferred") {
    // У закрытого и открытого рейса разные границы и допустимое окончание.
    // Нельзя отбирать порядки только для круга: он может не уложиться в срок,
    // тогда как те же грузы допустимо доставить открытым рейсом.
    const closed = searchConsolidated({ ...context, settings: { ...settings, returnMode: "required" } }, options)
    const closedGroups = context.stats.consideredGroups ?? 0
    const open = searchConsolidated({ ...context, settings: { ...settings, returnMode: "free" } }, options)
    context.stats.consideredGroups = closedGroups + (context.stats.consideredGroups ?? 0)
    const plans = [...closed, ...open]
    const proven = closed[0]?.exact === true && open[0]?.exact === true
    if (!proven) {
      context.stats.truncations.push("модель Б: оптимум с предпочтительным возвратом не доказан для обоих режимов")
      for (const plan of plans) {
        plan.exact = false
        plan.optimality = "best-of-checked"
        plan.assumptions = plan.assumptions.filter((item) => !item.startsWith("перебор полный,"))
        if (!plan.assumptions.includes("перебраны не все варианты — оптимум не гарантирован")) {
          plan.assumptions.push("перебраны не все варианты — оптимум не гарантирован")
        }
      }
    }
    plans.sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub)
    markBestOnly(plans)
    return plans
  }
  // Сколько заказов может быть в сборном рейсе ВСЕГО. Это не то же самое, что
  // «сколько едет одновременно»: одновременно в кузове — по массе и по
  // настройке maxConcurrentOrders, а весь рейс может собрать больше заказов
  // (часть уже выгружена, часть ещё не погружена). Раньше эти два предела
  // были склеены, и сборный рейс из пяти заказов терялся, если одновременно
  // едут не больше четырёх.
  const maxGroup = Math.min(settings.maxLegs, CONSOLIDATED_MAX_GROUP + 2, 6)
  if (maxGroup < 2) return []

  // Отбор кандидатов: география, а не «топ по деньгам».
  const preferred = new Set((options.ordersByLikelihood ?? []).map((order) => order.id))
  const required = new Set(options.requiredIds ?? [])
  if (required.size > maxGroup || [...required].some((id) => !orders.some((order) => order.id === id))) return []
  const candidates = consolidationCandidates(context, context.now, required)
  if ([...required].some((id) => !candidates.some((order) => order.id === id))) return []
  if (candidates.length < orders.length) {
    context.stats.truncations.push(`модель Б: отобрано ${candidates.length} грузов из ${orders.length}`)
  }
  if (candidates.length < 2) return []

  const n = candidates.length
  // Расстояния между точками кандидатов — один раз на весь перебор наборов:
  // 0 — база, 1 + 2i — погрузка, 2 + 2i — выгрузка i-го кандидата.
  const candidatePoints: Place[] = [vehicle.homeBase]
  for (const order of candidates) candidatePoints.push(order.pickup, order.delivery)
  const destinationCandidate = candidatePoints.length
  candidatePoints.push(vehicle.returnBase ?? vehicle.homeBase)
  const candidateKm = candidatePoints.map(() => candidatePoints.map(() => 0))
  for (let a = 0; a < candidatePoints.length; a += 1) {
    for (let b = 0; b < candidatePoints.length; b += 1) {
      if (a === b) continue
      candidateKm[a][b] = Math.min(
        context.distance.segment(candidatePoints[a], candidatePoints[b], "deadhead").km,
        context.distance.segment(candidatePoints[a], candidatePoints[b], "loaded").km
      )
    }
  }

  const candidateLowerBoundKm = lowerBoundDistances(candidateKm)
  const perKm =
    vehicle.cost.maintenancePerKm +
    vehicle.cost.tiresPerKm +
    vehicle.cost.otherPerKm +
    (fuelLiters(100, 0, vehicle) / 100) * vehicle.cost.fuelPricePerL

  // 2. Наборы: перебор подмножеств с физической проверкой и оценкой сверху.
  //
  // Оценка сверху — это не «сколько дадут деньги минус прямые плечи». Такой
  // счёт наказывал большие наборы дважды (по числу пар), и набор из пяти
  // грузов, который в реальности выгоднее четырёх, вылетал из короткого
  // списка ещё до расчёта. Здесь честная нижняя граница пробега: любой
  // замкнутый маршрут через все точки не короче минимального остовного
  // дерева на этих точках. Значит выручка минус дерево — верхняя граница
  // прибыли, и она не отсекает выгодный набор.
  const ranked: Array<{ group: LoadOrder[]; bound: number; boundUnsafe?: boolean }> = []
  for (let mask = 1; mask < 1 << n; mask += 1) {
    const picked: LoadOrder[] = []
    for (let i = 0; i < n; i += 1) if (mask & (1 << i)) picked.push(candidates[i])
    if (picked.length < 2 || picked.length > maxGroup) continue
    if ([...required].some((id) => !picked.some((order) => order.id === id))) continue

    // Проверка вместимости — по УЧАСТКАМ, а не по сумме набора (дефект D1).
    //
    // Было: «сумма масс больше вместимости — набор выбросить». Сумма отвечает
    // не на тот вопрос. Два груза по 4 т в 5-тонник по сумме не проходят, а
    // рейс исполнимо: взял первый, выгрузил, взял второй. Наоборот тоже
    // бывает: сумма проходит, а одновременной перевозки не существует
    // («масса влезает, объём превышен»).
    //
    // Теперь спрашиваем ровно то, что нужно: существует ли порядок погрузок и
    // выгрузок, при котором на каждом участке не больше вместимости
    // (`canCarryTogether`, полный перебор состояний). Решение точное, и модель
    // проверена независимым перебором всех порядков событий:
    // acceptance/capacity-ref.mjs.
    const capacity = canCarryTogether(picked, vehicle, {
      maxConcurrent: settings.maxConcurrentOrders,
    })
    if (!capacity.feasible) {
      context.stats.prunedStates += 1
      continue
    }

    // Выручка набора. Для заказа со ставкой за километр «amount» — это цена
    // КИЛОМЕТРА, а не сумма за рейс: складывать её как выручку значит занизить
    // верхнюю границу, а заниженная граница отсекает выгодные наборы. Такие
    // наборы считаем без отсечения (см. `hasPerKm` ниже).
    const hasPerKm = picked.some((order) => order.rate.basis === "perKm")
    const revenue = picked.reduce((sum, order) => sum + order.rate.amount, 0)
    const indexes = settings.returnMode === "free" ? [0] : [0, destinationCandidate]
    for (const order of picked) {
      const position = candidates.indexOf(order)
      indexes.push(1 + position * 2, 2 + position * 2)
    }
    // Верхняя граница прибыли. Для наборов со ставкой за километр она не
    // годится: выручка зависит от пробега, и «цена километра × 1» не оценка
    // сверху. Такой набор не отсекаем вовсе, но и полным его перебор не
    // объявляем — за это отвечает `boundUnsafe`.
    // Общая матрица дорог не ограничивает снизу маршрут с километражом
    // конкретного объявления: его прямое плечо может оказаться короче.
    const hasExchangeKm = picked.some((order) => Number.isFinite(order.exchangeKm) && (order.exchangeKm ?? 0) > 0)
    const boundUnsafe = hasPerKm || hasExchangeKm
    const bound = boundUnsafe
      ? Number.POSITIVE_INFINITY
      : revenue - spanningKm(indexes, (a, b) => candidateLowerBoundKm[a][b]) * perKm + ECONOMICS_BOUND_ROUNDING_MARGIN
    // Приоритет — наборам, которые модель А уже видит: не в ущерб прочим, но
    // при равенстве границ первыми считаются они.
    const preferredCount = picked.filter((order) => preferred.has(order.id)).length
    ranked.push({
      group: picked,
      bound: (boundUnsafe ? Number.MAX_SAFE_INTEGER : bound) + preferredCount * 1e-3,
      boundUnsafe,
    })
  }

  ranked.sort((a, b) => b.bound - a.bound)
  const shortlist = ranked.slice(0, CONSOLIDATED_GROUP_LIMIT)
  const exactGroups = ranked.length <= CONSOLIDATED_GROUP_LIMIT

  const plans: RoutePlan[] = []
  const seenOrders = new Set<string>()
  // Наборы идут по убыванию верхней границы прибыли. Как только очередная
  // граница опускается ниже уже найденной прибыли, дальнейшие наборы не могут
  // её улучшить — перебор можно прекращать. Это не эвристика: граница
  // (выручка минус минимальный мыслимый пробег) заведомо выше настоящей
  // прибыли, поэтому обрезание не выбрасывает лучший вариант.
  // «Лучшее уже найденное» — именно найденное, а не ноль. Пока ни один набор
  // не посчитан, обрезать нечем: ноль как порог выбрасывал сборку целиком на
  // убыточных пулах (см. комментарий к knownBestNet).
  let bestNetSoFar: number | null = null
  let exhaustive = true
  const completeness = { incomplete: false, ambiguousCityOverlap: false }
  const budget = options.consolidatedBudgets?.[settings.returnMode === "free" ? "free" : "required"] ?? {
    left: options.testStateCaps?.consolidated ?? CONSOLIDATED_STATE_BUDGET,
  }
  context.stats.consideredGroups = 0
  for (const { group, bound, boundUnsafe } of shortlist) {
    // Отсечение по границе допустимо только для БЕЗОПАСНОЙ границы: для наборов
    // со ставкой за километр выручка зависит от пробега, и обычная оценка
    // сверху занижена. Такой набор считается всегда, и перебор из-за него
    // перестаёт быть полным — это и записывается в причины.
    if (boundUnsafe) {
      exhaustive = false
      context.stats.truncations.push(
        "модель Б: ставка за километр или индивидуальный километраж — граница прибыли неприменима, перебор неполный"
      )
    } else if (bestNetSoFar !== null && bound <= bestNetSoFar) {
      // Это НЕ неполнота перебора, а доказательство. Наборы идут по убыванию
      // верхней границы прибыли, и граница (выручка минус остовное дерево по
      // километровым расходам, без учёта топлива и водителя) заведомо не ниже
      // настоящей прибыли. Значит у всех оставшихся наборов прибыль не больше
      // уже найденной, и лучший вариант найден. Раньше здесь ставилось
      // `exhaustive = false`, и модель Б не могла быть признана точной НИКОГДА,
      // хотя перебор был полным по существу.
      context.stats.prunedStates += 1
      break
    }
    const key = group
      .map((order) => order.id)
      .sort()
      .join(",")
    if (seenOrders.has(key)) continue
    seenOrders.add(key)
    context.stats.consideredGroups += 1
    const best = bestConsolidatedOrder(
      context,
      group,
      exactGroups && group.length <= 3,
      bestNetSoFar ?? Number.NEGATIVE_INFINITY,
      budget,
      completeness,
      options.firstId,
      options.strictSeedBudget,
      options.stateUsage,
      settings.returnMode === "free" ? "free" : "required"
    )
    if (!best) continue
    plans.push(best)
    const net = best.economics.netCommittedRub
    if (bestNetSoFar === null || net > bestNetSoFar) bestNetSoFar = net
  }
  // Если перебор прерван по границе, по бюджету состояний или короткий список
  // обрезан — оптимум не доказан, и планы обязаны это честно говорить.
  if (!exactGroups) {
    context.stats.truncations.push(`модель Б: рассмотрено ${CONSOLIDATED_GROUP_LIMIT} наборов из ${ranked.length}`)
  }
  if (budget.left <= 0) {
    context.stats.truncations.push("модель Б: исчерпан бюджет состояний перебора")
  }
  if (completeness.incomplete) {
    context.stats.truncations.push("модель Б: некоторые порядки сборки не проверены полностью")
  }
  if (completeness.ambiguousCityOverlap) {
    // Диагностика остаётся в статистике и признаке неполного перебора. Если
    // последовательный вариант построен, не выводим отдельное сообщение об
    // отброшенной комбинации как ошибку успешно собранного рейса.
    context.stats.truncations.push("модель Б: совместная перевозка городского груза без адресов не оценивалась")
  }
  if (!exhaustive || !exactGroups || budget.left <= 0 || candidates.length < orders.length || completeness.incomplete) {
    for (const plan of plans) {
      plan.exact = false
      plan.optimality = "best-of-checked"
      plan.assumptions = plan.assumptions.filter((item) => !item.startsWith("перебор полный,"))
      if (!plan.assumptions.includes("перебраны не все варианты — оптимум не гарантирован")) {
        plan.assumptions.push("перебраны не все варианты — оптимум не гарантирован")
      }
    }
  }

  // Один и тот же набор заказов может дать несколько порядков — оставляем
  // самый выгодный по каждому набору, а не десять вариаций одного рейса.
  const bySet = new Map<string, RoutePlan>()
  for (const plan of plans) {
    const key = [...plan.orderIds].sort().join(",")
    const previous = bySet.get(key)
    if (!previous || plan.economics.netCommittedRub > previous.economics.netCommittedRub) bySet.set(key, plan)
  }
  const ordered = [...bySet.values()]
    .sort((a, b) => b.economics.netCommittedRub - a.economics.netCommittedRub)
    .slice(0, 10)
  markBestOnly(ordered)
  return ordered
}

/** Эвристика сокращения больших наборов, не доказательство оптимальности. */
function heuristicDominatesConsolidated(a: ConsolidatedNode, b: ConsolidatedNode): boolean {
  if (
    a.clock > b.clock ||
    a.cost > b.cost ||
    a.drivingHours > b.drivingHours + 1e-9 ||
    a.sinceRest > b.sinceRest + 1e-9
  )
    return false
  return (
    a.clock < b.clock || a.cost < b.cost || a.drivingHours < b.drivingHours - 1e-9 || a.sinceRest < b.sinceRest - 1e-9
  )
}

/**
 * Перебор порядков погрузок/выгрузок для выбранного набора заказов.
 *
 * Правила, которые здесь исполняются буквально:
 *   · выгрузить груз можно только если он уже погружен (маски);
 *   · масса и объём в кузове проверяются на каждом переходе — и то, что едет
 *     сейчас, и то, что будет после операции;
 *   · окно погрузки учитывается ожиданием, а не отказом (ждать — нормально);
 *   · переезд считается по расстоянию между точками, с грузом в кузове или без.
 */
/** Развернуть связный список операций в порядок исполнения. */
function stepsOf(node: ConsolidatedNode): CapacityMove[] {
  const out: CapacityMove[] = []
  let step = node.moves as ConsolidatedStep | null
  while (step) {
    out.push({ kind: step.kind, order: step.order })
    step = step.prev
  }
  return out.reverse()
}

function bestConsolidatedOrder(
  context: BuildContext,
  group: LoadOrder[],
  exact: boolean,
  /**
   * Лучшая прибыль, уже найденная на этом пуле (для отсечения ветвей).
   *
   * `-Infinity` по умолчанию — «лучшего ещё нет». Ноль здесь был ошибкой:
   * на пуле, где всё убыточно (база далеко от грузов), отсечение «прибыль не
   * выше нуля — не развиваем» убивало весь поиск, и логист видел самый
   * убыточный одиночный рейс вместо наименее убыточной сборки. Замер (задача
   * scattered-148): ядро −70 733 ₽, независимый перебор −13 043 ₽.
   */
  knownBestNet = Number.NEGATIVE_INFINITY,
  /** Общий бюджет состояний на машину (см. CONSOLIDATED_STATE_BUDGET) */
  budget: { left: number } = { left: CONSOLIDATED_STATE_BUDGET },
  completeness: { incomplete: boolean; ambiguousCityOverlap: boolean } = {
    incomplete: false,
    ambiguousCityOverlap: false,
  },
  firstId?: string,
  strictSeedBudget?: boolean,
  stateUsage?: SearchUsage,
  usageMode: "required" | "free" = "required"
): RoutePlan | null {
  if (!exact) completeness.incomplete = true
  const n = group.length
  const { vehicle, settings, distance } = context
  const allDone = (1 << n) - 1

  // ── Матрица участков ─────────────────────────────────────────────────────
  //
  // Раньше каждый переход спрашивал движок расстояний: строка-ключ, Map,
  // оценка региона. На поиске в сотни тысяч состояний это дороже самого
  // поиска. Здесь все участки между точками набора считаются ОДИН раз
  // (до 11 точек — 121 пара), а поиск работает с числами.
  //
  // Точки: 0 — база, 1 + 2i — погрузка i-го заказа, 2 + 2i — его выгрузка.
  const points: Place[] = [vehicle.homeBase]
  for (const order of group) points.push(order.pickup, order.delivery)
  const destinationIndex = points.length
  points.push(vehicle.returnBase ?? vehicle.homeBase)

  const kmMatrix = points.map(() => points.map(() => 0))
  const emptyKmMatrix = points.map(() => points.map(() => 0))
  const loadedHours = points.map(() => points.map(() => 0))
  const emptyHours = points.map(() => points.map(() => 0))
  for (let a = 0; a < points.length; a += 1) {
    for (let b = 0; b < points.length; b += 1) {
      if (a === b) continue
      const loaded = distance.segment(points[a], points[b], "loaded")
      const empty = distance.segment(points[a], points[b], "deadhead")
      kmMatrix[a][b] = loaded.km
      emptyKmMatrix[a][b] = empty.km
      loadedHours[a][b] = loaded.hours
      emptyHours[a][b] = empty.hours
      // Километраж биржи главнее маршрутизатора там, где он про этот участок:
      // от погрузки к выгрузке своего заказа.
    }
  }

  const boundKm = lowerBoundDistances(kmMatrix.map((row, a) => row.map((km, b) => Math.min(km, emptyKmMatrix[a][b]))))

  // Точка операции: погрузка/выгрузка заказа index
  const pointOf = (index: number, kind: "load" | "unload"): number => (kind === "load" ? 1 + index * 2 : 2 + index * 2)

  // Нижняя граница остатка: минимальное остовное дерево на том, что ещё надо
  // посетить, плюс база. Дешёвая и admissible: любой реальный маршрут не
  // короче дерева. С ней поиск отсекает целые ветки, которые заведомо дороже
  // уже найденного порядка.
  const boundCache = new Map<string, number>()
  /**
   * Нижняя граница оставшегося пробега: минимальное остовное дерево по точкам,
   * которые ещё НУЖНО посетить, плюс база (домой ехать придётся).
   *
   * Тонкость, из-за которой раньше терялся оптимум: «осталось загрузить» и
   * «осталось выгрузить» — разные вещи. Если груз уже в кузове, ехать на его
   * погрузку повторно не надо. Прежняя версия добавляла в дерево оба плеча
   * любого невыгруженного заказа, граница получалась завышенной — и отсечение
   * по деньгам выбрасывало лучшую сборку. Замер: scattered-31 давал −30 569 ₽
   * против −29 964 ₽ у перебора, а весь перебор набора {c1,c3,c4} обрезался
   * до нуля законченных маршрутов.
   *
   * Поэтому в дерево входят:
   *   · база (0) — возврат домой;
   *   · текущая точка `at`;
   *   · груз не взят — обе точки: погрузка и выгрузка;
   *   · груз взят, но не выгружен — только выгрузка;
   *   · груз выгружен — ничего.
   */
  const remainingBound = (picked: number, done: number, at: number): number => {
    const key = `${picked}|${done}|${at}`
    const cached = boundCache.get(key)
    if (cached !== undefined) return cached
    const members: number[] = settings.returnMode === "free" ? [at] : [destinationIndex, at]
    for (let index = 0; index < n; index += 1) {
      const bit = 1 << index
      if (done & bit) continue
      if (picked & bit) members.push(2 + index * 2)
      else members.push(1 + index * 2, 2 + index * 2)
    }
    const unique = [...new Set(members)]
    const inTree = new Set<number>()
    const best = new Map<number, number>(unique.map((m) => [m, Infinity]))
    best.set(at, 0)
    let total = 0
    for (let step = 0; step < unique.length; step += 1) {
      let next = -1
      let nextKm = Infinity
      for (const member of unique) {
        if (inTree.has(member)) continue
        const value = best.get(member) ?? Infinity
        if (value < nextKm) {
          nextKm = value
          next = member
        }
      }
      if (next === -1 || !Number.isFinite(nextKm)) break
      inTree.add(next)
      total += nextKm
      for (const member of unique) {
        if (inTree.has(member)) continue
        const km = boundKm[next][member]
        if (km < (best.get(member) ?? Infinity)) best.set(member, km)
      }
    }
    boundCache.set(key, total)
    return total
  }

  const start: ConsolidatedNode = {
    pickedMask: 0,
    doneMask: 0,
    location: 0,
    clock: context.now.getTime() + settings.preparationHours * MS_HOUR,
    km: 0,
    loadedKm: 0,
    emptyKm: 0,
    cost: 0,
    drivingHours: context.startDriveState?.drivingHours ?? 0,
    sinceRest: context.startDriveState?.sinceRest ?? 0,
    restHours: context.startDriveState?.restHours ?? 0,
    kg: 0,
    m3: 0,
    count: 0,
    moves: null,
  }

  // Состояние → список недоминируемых вариантов (а не один: см. PARETO_KEEP).
  // Ключ состояния — число, а не строка: строковый ключ на каждом переходе
  // (сборка строки + хеш) стоил дороже самого перехода.
  const buckets = new Map<number, ConsolidatedNode[]>()
  const keyOf = (node: ConsolidatedNode) => (node.pickedMask * 4096 + node.doneMask) * 64 + node.location
  buckets.set(keyOf(start), [start])
  let frontier: ConsolidatedNode[] = [start]
  const finished: ConsolidatedNode[] = []

  // Стоимость пробега в деньгах — для ПОРЯДКА перебора, не для отсечения.
  //
  // Зачем: прибыль внутри набора заказов определяется не километрами, а
  // деньгами за километр, а они разные у гружёного и порожнего хода. Раньше
  // готовые порядки сортировались по километрам, и порядок с чуть большим
  // пробегом, но меньшим гружёным плечом оказывался ниже отсечки — замер:
  // scattered-113 давал 55 739 ₽ против 58 396 ₽ у перебора.
  // Километровые расходы без топлива: топливо считается отдельно и точно —
  // по весу в кузове на каждом участке.
  const perKmCost = vehicle.cost.maintenancePerKm + vehicle.cost.tiresPerKm + vehicle.cost.otherPerKm
  const costOf = (node: ConsolidatedNode): number => node.cost

  // Отсечение ветвей по деньгам: «выручка набора минус самый дешёвый
  // возможный пробег». Если это не выше уже найденной прибыли, набор не может
  // её улучшить.
  //
  // Граница должна быть ДОПУСТИМОЙ (никогда не отрезать лучшее):
  //   · расходы берём по нижней оценке `perKmLowerBound` — фактический
  //     километр дороже (расход топлива растёт с загрузкой), поэтому оценка
  //     расходов занижена, а значит условие отсечения срабатывает реже, чем
  //     могло бы;
  //   · выручка за километр (`basis = perKm`) растёт вместе с пробегом, и
  //     считать её фиксированной нельзя — на таких наборах отсечение
  //     выключается совсем. Иначе «длиннее, но выгоднее» отрезалось бы как
  //     заведомо убыточное.
  // Даже для фиксированной выручки дерево по общей матрице может завысить
  // кратчайший путь, если прямое плечо груза задано километражом биржи.
  const revenueFixed = group.every(
    (order) => order.rate.basis !== "perKm" && !(Number.isFinite(order.exchangeKm) && (order.exchangeKm ?? 0) > 0)
  )
  const groupRevenue = group.reduce((sum, order) => sum + order.rate.amount, 0)
  const perKmLowerBound =
    vehicle.cost.maintenancePerKm +
    vehicle.cost.tiresPerKm +
    vehicle.cost.otherPerKm +
    (fuelLiters(100, 0, vehicle) / 100) * vehicle.cost.fuelPricePerL
  // Метрика прогона: лучший полный пробег набора. В отсечении НЕ участвует —
  // см. пояснение в отчёте §15: порядок с большим пробегом может быть выгоднее,
  // потому что гружёный километр дороже порожнего.
  let bestTotalKm = Infinity
  const cannotWin = (projectedKm: number): boolean =>
    revenueFixed && groupRevenue - projectedKm * perKmLowerBound + ECONOMICS_BOUND_ROUNDING_MARGIN <= knownBestNet

  let truncated = false
  let bucketTruncated = false
  let beamTruncated = false
  // Для больших наборов старое сравнение используем только как эвристику:
  // оно не описывает всю экономику и календарь и НЕ доказывает оптимум.
  // Для почасовой оплаты и выручки за километр даже эвристика даёт крупные
  // известные ошибки, поэтому там она не применяется.
  const useHeuristicDominance =
    n > 3 &&
    vehicle.cost.driverPay.kind !== "perHour" &&
    vehicle.cost.driverPay.kind !== "perKm" &&
    vehicle.cost.driverPay.kind !== "mixed" &&
    group.every((item) => item.rate.basis !== "perKm")
  for (let step = 0; step < n * 2; step += 1) {
    if (budget.left <= 0) {
      truncated = true
      break
    }
    const next: ConsolidatedNode[] = []
    for (const node of frontier) {
      if (budget.left <= 0) {
        truncated = true
        break
      }
      // location теперь хранит номер точки матрицы: 0 — база.
      const herePoint = node.location
      for (let index = 0; index < n; index += 1) {
        const bit = 1 << index
        const order = group[index]
        const canLoad = !(node.pickedMask & bit)
        const canUnload = Boolean(node.pickedMask & bit) && !(node.doneMask & bit)
        const kinds: Array<"load" | "unload"> = []
        if (canLoad) kinds.push("load")
        if (canUnload) kinds.push("unload")

        for (const kind of kinds) {
          if (firstId && node.pickedMask === 0 && kind === "load" && order.id !== firstId) continue
          if (kind === "load" && node.count > 0) {
            const onboard = group.filter((_, i) => node.pickedMask & (1 << i) && !(node.doneMask & (1 << i)))
            if (needsExclusiveCityLeg(order) || onboard.some(needsExclusiveCityLeg)) {
              // Не подменяем неизвестные адреса одинаковым центром города:
              // километраж объявления нельзя честно разделить между грузами.
              completeness.incomplete = true
              completeness.ambiguousCityOverlap = true
              context.stats.prunedStates += 1
              continue
            }
          }
          if (strictSeedBudget && budget.left <= 0) {
            truncated = true
            break
          }
          const weightAfter = node.kg + (kind === "load" ? (order.weightKg ?? 0) : -(order.weightKg ?? 0))
          const volumeAfter = node.m3 + (kind === "load" ? (order.volumeM3 ?? 0) : -(order.volumeM3 ?? 0))
          const countAfter = node.count + (kind === "load" ? 1 : -1)
          context.stats.consideredStates += 1
          budget.left -= 1
          if (stateUsage) stateUsage[usageMode] += 1

          const target = pointOf(index, kind)
          // Неизвестные вес и объём не означают пустой кузов.
          const carrying = node.count > 0
          let legKm = carrying ? kmMatrix[herePoint][target] : emptyKmMatrix[herePoint][target]
          let legHours = carrying ? loadedHours[herePoint][target] : emptyHours[herePoint][target]
          // Как и материализация: километраж объявления относится только к
          // прямому плечу именно его груза, когда других грузов в кузове нет.
          // Все остальные участки — общая дорожная матрица, без подмены.
          if (
            kind === "unload" &&
            node.count === 1 &&
            samePlaceId(points[herePoint].id, order.pickup.id) &&
            Number.isFinite(order.exchangeKm) &&
            (order.exchangeKm ?? 0) > 0
          ) {
            const direct = distance.segment(points[herePoint], points[target], "loaded", {
              exchangeKm: order.exchangeKm,
            })
            legKm = direct.km
            legHours = direct.hours
          }

          // Отсечение по границе: если даже при самом коротком продолжении
          // путь выйдет не короче уже найденного — ветку не развиваем.
          // Состояния «взято» и «выгружено» после этой операции считаются
          // честно: уже погруженный груз не требует возврата на погрузку.
          const nextPicked = kind === "load" ? node.pickedMask | bit : node.pickedMask
          const nextDone = kind === "unload" ? node.doneMask | bit : node.doneMask
          const projected = node.km + legKm + remainingBound(nextPicked, nextDone, target)
          if (cannotWin(projected)) {
            context.stats.prunedStates += 1
            continue
          }

          // Ожидание окна считаем только если окно вообще задано или склад
          // открывается позже суток. Иначе — чистая арифметика: проверка
          // местного времени (перевод в часовой пояс) на сотнях тысяч
          // состояний обходится дороже всего остального поиска.
          const window = kind === "load" ? order.window.pickup : order.window.delivery
          const handle = handlingHours(order.weightKg, settings)
          const drive = driveSegment(
            new Date(node.clock),
            legHours,
            { sinceRest: node.sinceRest, restHours: node.restHours, drivingHours: node.drivingHours },
            settings
          )
          const arrivalMs = drive.arriveAt.getTime()
          const startMs =
            window.from || settings.openingHour > 0
              ? readyFromMs(
                  arrivalMs,
                  (kind === "load" ? order.pickup : order.delivery).timeZone,
                  window.from,
                  settings.openingHour
                ).startMs
              : arrivalMs
          const latestStart = windowBoundary(window.to)
          const pickupProblem =
            kind === "load"
              ? pickupFeasibility(context, {
                  order,
                  first: node.pickedMask === 0,
                  legKm,
                  startAt: new Date(startMs),
                  onboard: group.filter((_, i) => Boolean(node.pickedMask & (1 << i)) && !(node.doneMask & (1 << i))),
                })
              : null
          if (
            pickupProblem ||
            (kind === "unload" && latestStart !== null && (!Number.isFinite(latestStart) || startMs > latestStart))
          ) {
            context.stats.prunedStates += 1
            continue
          }
          const clock = startMs + handle * MS_HOUR

          const candidate: ConsolidatedNode = {
            pickedMask: kind === "load" ? node.pickedMask | bit : node.pickedMask,
            doneMask: kind === "unload" ? node.doneMask | bit : node.doneMask,
            location: target,
            clock,
            km: node.km + legKm,
            // Участок гружёный, если в кузове уже что-то едет: «порожний» —
            // это состояние кузова, а не вид остановки, к которой едем.
            loadedKm: node.loadedKm + (node.count > 0 ? legKm : 0),
            emptyKm: node.emptyKm + (node.count > 0 ? 0 : legKm),
            cost:
              node.cost +
              legKm * perKmCost +
              fuelLiters(legKm, node.count > 0 ? node.kg : null, vehicle) * vehicle.cost.fuelPricePerL,
            drivingHours: drive.state.drivingHours,
            sinceRest: drive.state.sinceRest,
            restHours: drive.state.restHours,
            kg: weightAfter,
            m3: volumeAfter,
            count: countAfter,
            moves: { kind, order, prev: node.moves as ConsolidatedStep | null },
          }

          if (candidate.doneMask === allDone) {
            const total = candidate.km + emptyKmMatrix[target][destinationIndex]
            if (total < bestTotalKm) bestTotalKm = total
            finished.push(candidate)
            continue
          }

          const key = keyOf(candidate)
          const bucket = buckets.get(key) ?? []
          if (useHeuristicDominance && bucket.some((other) => heuristicDominatesConsolidated(other, candidate))) {
            context.stats.prunedStates += 1
            completeness.incomplete = true
            continue
          }
          const kept = useHeuristicDominance
            ? bucket.filter((other) => !heuristicDominatesConsolidated(candidate, other))
            : [...bucket]
          if (kept.length !== bucket.length) completeness.incomplete = true
          kept.push(candidate)
          if (kept.length > PARETO_KEEP) {
            bucketTruncated = true
            // Излишек ведра отбрасываем по деньгам пробега, а при равенстве —
            // по времени: раньше ключом был `clock + km*1000`, то есть время
            // и километры в несопоставимых единицах.
            kept.sort((a, b) => {
              const costA = costOf(a)
              const costB = costOf(b)
              return costA !== costB ? costA - costB : a.clock - b.clock
            })
            kept.length = PARETO_KEEP
            context.stats.prunedStates += 1
          }
          buckets.set(key, kept)
          next.push(candidate)
        }
      }
    }
    if (truncated) break
    // В следующий шаг идут только те, что всё ещё в своих списках.
    frontier = next.filter((node) => {
      const bucket = buckets.get(keyOf(node))
      return bucket !== undefined && bucket.includes(node)
    })
    if (!useHeuristicDominance && frontier.length > CONSOLIDATED_BEAM_LIMIT) {
      // Не исчерпываем бюджет на первых шагах, так и не построив маршрут.
      // Это эвристика, поэтому она никогда не выдаётся за полный перебор.
      beamTruncated = true
      frontier.sort((a, b) => a.cost - b.cost || a.clock - b.clock)
      frontier.length = CONSOLIDATED_BEAM_LIMIT
    }
    if (frontier.length === 0) break
  }

  if (bucketTruncated || beamTruncated || truncated || finished.length > MATERIALIZE_LIMIT)
    completeness.incomplete = true
  if (bucketTruncated) {
    context.stats.truncations.push("модель Б: ограничено число состояний в одном узле — перебор неполный")
  }
  if (beamTruncated) {
    context.stats.truncations.push("модель Б: ограничена ширина поиска — перебор неполный")
  }

  // Эвристический отбор готовых порядков по расходам на путь и возврат
  // (для открытого рейса — без возврата). Он не учитывает всю экономику:
  // оплату водителя, ожидание и выручку на каждый километр груза. Если
  // готовых состояний больше лимита, оптимум не считается доказанным.
  const backHomeCost = (node: ConsolidatedNode): number =>
    settings.returnMode === "free"
      ? 0
      : emptyKmMatrix[node.location][destinationIndex] * perKmCost +
        fuelLiters(emptyKmMatrix[node.location][destinationIndex], null, vehicle) * vehicle.cost.fuelPricePerL
  const estimatedDriverCost = (node: ConsolidatedNode): number => {
    const includeReturn = settings.returnMode !== "free"
    const backKm = includeReturn ? emptyKmMatrix[node.location][destinationIndex] : 0
    const backHours = includeReturn ? emptyHours[node.location][destinationIndex] : 0
    const totalKm = node.km + backKm
    const shifts = shiftCount(node.drivingHours + backHours, settings.drivingLimitHours)
    const rule = vehicle.cost.driverPay
    switch (rule.kind) {
      case "perShift":
        return rule.perShift * Math.max(1, shifts)
      case "mixed":
        return rule.basePerShift * Math.max(1, shifts) + rule.perKm * totalKm
      case "perKm":
        return rule.perKm * totalKm
      case "perHour":
        return rule.perHour * Math.max(0, (node.clock - start.clock) / MS_HOUR + backHours)
      case "perTrip":
        return rule.perTrip
      default:
        return 0
    }
  }
  const shortlist = [...finished]
    .sort((a, b) => {
      const costA = costOf(a) + backHomeCost(a) + estimatedDriverCost(a)
      const costB = costOf(b) + backHomeCost(b) + estimatedDriverCost(b)
      return costA !== costB ? costA - costB : a.clock - b.clock
    })
    .slice(0, MATERIALIZE_LIMIT)

  let bestPlan: RoutePlan | null = null
  for (const node of shortlist) {
    const result = materialize(context, stepsOf(node), {
      model: "consolidated",
      includeReturn: settings.returnMode !== "free",
      exact: exact && !truncated && !bucketTruncated && !beamTruncated && finished.length <= MATERIALIZE_LIMIT,
    })
    if (!result.plan) continue
    if (!bestPlan || result.plan.economics.netCommittedRub > bestPlan.economics.netCommittedRub) {
      bestPlan = result.plan
    }
  }
  if (bestPlan) {
    // Явное сравнение моделей в объяснении: логист должен видеть, что выбранная
    // модель победила не «по умолчанию», а по деньгам.
    const loads = bestPlan.orderIds.length
    const shared = bestPlan.capacity.some((use) => use.items.length > 1)
    bestPlan.reasons.push(
      shared
        ? `Сборка: ${loads} груза едут вместе на части маршрута — один подъезд вместо ${loads}`
        : `Сборка: ${loads} груза, но вместе они не едут ни на одном участке — это последовательный рейс`
    )
  }
  return bestPlan
}
