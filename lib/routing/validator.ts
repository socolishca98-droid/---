// lib/routing/validator.ts
//
// Независимый валидатор маршрута.
//
// Намеренно не использует поиск и материализацию: он получает готовый маршрут
// и независимо проверяет его по правилам логистики. Если валидатор и сборщик
// используют один и тот же код, они ошибаются одинаково — и проверка ничего не
// доказывает.
//
// Восемь правил:
//   1. каждый заказ взят не более одного раза;
//   2. погрузка раньше выгрузки;
//   3. на каждом участке масса и объём в пределах вместимости;
//   4. окна погрузки и выгрузки соблюдены (или помечены);
//   5. вождение между отдыхами не больше нормы;
//   6. календарное время не больше лимита;
//   7. режим возврата соблюдён;
//   8. деньги сходятся: статьи минус выручка равны остатку.

import type { LoadOrder, Place, RoutePlan, Settings, Vehicle } from "./types"
import { localClock, windowBoundary, windowProblem } from "./time"

export interface ValidationIssue {
  rule: string
  message: string
}

export interface ValidationResult {
  ok: boolean
  issues: ValidationIssue[]
}

const MS_HOUR = 3600000

function samePlace(a: Place, b: Place): boolean {
  return (
    a.id === b.id ||
    Boolean(
      a.point &&
      b.point &&
      a.point.lat.toFixed(6) === b.point.lat.toFixed(6) &&
      a.point.lng.toFixed(6) === b.point.lng.toFixed(6)
    )
  )
}

function cityOnlyLeg(order: LoadOrder): boolean {
  return (
    order.pickup.id === order.delivery.id &&
    (order.pickup.precision === "city" ||
      order.delivery.precision === "city" ||
      (!order.pickup.precision && !order.delivery.precision && !order.pickup.id.startsWith("point:")))
  )
}

export function validatePlan(
  plan: RoutePlan,
  orders: LoadOrder[],
  vehicle: Vehicle,
  settings: Settings
): ValidationResult {
  const issues: ValidationIssue[] = []
  const byId = new Map(orders.map((order) => [order.id, order]))

  // 1. Заказы не повторяются
  const seen = new Set<string>()
  for (const id of plan.orderIds) {
    if (seen.has(id)) issues.push({ rule: "уникальность", message: `заказ ${id} взят дважды` })
    if (!byId.has(id)) issues.push({ rule: "порядок", message: `заказ ${id} отсутствует в исходных данных` })
    seen.add(id)
  }

  // 2. Порядок операций и 3. профиль загрузки
  const loaded = new Set<string>()
  const inTruck = new Map<string, LoadOrder>()
  const maxConcurrent = Math.max(1, Math.floor(settings.maxConcurrentOrders))
  let previousEnd = plan.schedule.startAt.getTime()
  for (const [index, stop] of plan.stops.entries()) {
    const arrival = stop.arriveAt.getTime()
    const start = stop.startAt.getTime()
    const end = stop.endAt.getTime()
    if (
      ![arrival, start, end].every(Number.isFinite) ||
      arrival < previousEnd - 1 ||
      start < arrival - 1 ||
      end < start - 1 ||
      end > plan.schedule.endAt.getTime() + 1
    ) {
      issues.push({ rule: "календарь", message: `нарушен порядок времени на остановке ${index + 1}` })
    }
    previousEnd = end
    if (stop.kind === "return") {
      if (index !== plan.stops.length - 1 || inTruck.size > 0) {
        issues.push({ rule: "возврат", message: "возврат должен быть последней остановкой после выгрузки грузов" })
      }
      continue
    }
    const order = stop.orderId ? byId.get(stop.orderId) : undefined
    if (!order || !seen.has(order.id)) {
      issues.push({ rule: "порядок", message: `остановка относится к неизвестному заказу ${stop.orderId ?? "без id"}` })
      continue
    }
    const expectedPlace = stop.kind === "load" ? order.pickup : order.delivery
    if (!samePlace(stop.place, expectedPlace)) {
      issues.push({
        rule: "место",
        message: `${stop.kind === "load" ? "погрузка" : "выгрузка"} ${order.id} не в указанной точке`,
      })
    }
    if (stop.kind === "load") {
      if (loaded.has(order.id)) {
        issues.push({ rule: "порядок", message: `заказ ${order.id} погружен дважды` })
      }
      const cityLegWithDeclaredKm = (item: LoadOrder) =>
        cityOnlyLeg(item) && Number.isFinite(item.exchangeKm) && (item.exchangeKm ?? 0) > 0
      if (inTruck.size > 0 && (cityLegWithDeclaredKm(order) || [...inTruck.values()].some(cityLegWithDeclaredKm))) {
        issues.push({
          rule: "расстояние",
          message: `совместная перевозка ${order.id}: городской километраж нельзя разложить без адресов`,
        })
      }
      loaded.add(order.id)
      inTruck.set(order.id, order)
      if (inTruck.size > maxConcurrent) {
        issues.push({
          rule: "вместимость",
          message: `одновременно ${inTruck.size} грузов при пределе ${maxConcurrent}`,
        })
      }
      const kg = [...inTruck.values()].reduce((sum, item) => sum + (item.weightKg ?? 0), 0)
      const m3 = [...inTruck.values()].reduce((sum, item) => sum + (item.volumeM3 ?? 0), 0)
      if (
        inTruck.size > 1 &&
        (!(vehicle.capacityKg > 0) ||
          !(vehicle.capacityM3 > 0) ||
          [...inTruck.values()].some(
            (item) =>
              item.weightKg == null ||
              item.weightKg <= 0 ||
              item.volumeM3 == null ||
              item.volumeM3 <= 0 ||
              !Number.isFinite(item.weightKg) ||
              !Number.isFinite(item.volumeM3)
          ))
      ) {
        issues.push({
          rule: "вместимость",
          message: `после погрузки ${order.id} совместную загрузку нельзя проверить без веса и объёма всех грузов и вместимости машины`,
        })
      }
      if (kg > vehicle.capacityKg + 1e-6) {
        issues.push({
          rule: "вместимость",
          message: `после погрузки ${order.id} в кузове ${Math.round(kg / 1000)} т при ${Math.round(
            vehicle.capacityKg / 1000
          )} т`,
        })
      }
      if (vehicle.capacityM3 > 0 && m3 > vehicle.capacityM3 + 1e-6) {
        issues.push({
          rule: "вместимость",
          message: `после погрузки ${order.id} объём ${Math.round(m3)} м³ при ${vehicle.capacityM3} м³`,
        })
      }
    } else {
      if (!inTruck.has(order.id)) {
        issues.push({ rule: "порядок", message: `выгрузка ${order.id} раньше погрузки` })
      }
      inTruck.delete(order.id)
    }
  }

  for (const id of seen) {
    if (!loaded.has(id)) issues.push({ rule: "порядок", message: `заказ ${id} не погружен` })
    else if (inTruck.has(id)) issues.push({ rule: "порядок", message: `заказ ${id} не выгружен` })
    const order = byId.get(id)
    if (
      order &&
      cityOnlyLeg(order) &&
      !(Number.isFinite(order.exchangeKm) && (order.exchangeKm ?? 0) > 0) &&
      !plan.warnings.some((warning) => warning.startsWith(`расстояние груза ${id} внутри города `))
    ) {
      issues.push({ rule: "расстояние", message: `неизвестное внутригородское расстояние ${id} не отмечено` })
    }
  }

  // 4. Окна: погрузка не раньше начала окна
  for (const stop of plan.stops) {
    const order = stop.orderId ? byId.get(stop.orderId) : undefined
    if (!order) continue
    const window = stop.kind === "load" ? order.window.pickup : order.window.delivery
    const label = stop.kind === "load" ? "погрузки" : "выгрузки"
    const problem = order.temporalInputProblems?.join("; ") || windowProblem(window, label)
    if (problem) {
      issues.push({ rule: "окна", message: `заказ ${order.id}: ${problem}` })
      continue
    }
    const from = windowBoundary(window.from),
      to = windowBoundary(window.to)
    const start = stop.startAt.getTime()
    if (Number.isFinite(start) && localClock(stop.startAt, stop.place.timeZone).hour < settings.openingHour) {
      issues.push({ rule: "окна", message: `${label} ${order.id} до открытия склада` })
    }
    const requiredHours = Math.max(
      settings.minHandlingHours,
      Math.max(0, (order.weightKg ?? 0) / 1000) * settings.handlingHoursPerTon
    )
    if (stop.endAt.getTime() - start + 1 < requiredHours * MS_HOUR) {
      issues.push({ rule: "календарь", message: `${label} ${order.id}: недостаточная продолжительность операции` })
    }
    if (from !== null && start < from) {
      issues.push({ rule: "окна", message: `${label} ${order.id} раньше окна` })
    }
    if (to !== null && start > to) {
      issues.push({ rule: "окна", message: `${label} ${order.id} позже окна` })
    }
  }

  // 5. Число необходимых отдыхов считаем независимо от schedule. В движке
  // ожидание/погрузка не сбрасывают норму вождения. Небольшой допуск нужен,
  // поскольку часы сегментов и итоги расписания округляются для отображения.
  const limit = Math.max(1, settings.drivingLimitHours)
  const segmentHours = plan.segments.reduce((sum, segment) => sum + segment.hours, 0)
  const roundingTolerance = 0.06 + plan.segments.length * 0.0051
  const restsNeeded = Math.max(0, Math.ceil(Math.max(0, segmentHours - roundingTolerance) / limit) - 1)
  const requiredRest = restsNeeded * Math.max(0, settings.restHours)
  if (plan.schedule.restHours + 0.06 < requiredRest) {
    issues.push({ rule: "отдых", message: `отдых ${plan.schedule.restHours} ч меньше необходимых ${requiredRest} ч` })
  }
  if (Math.abs(plan.schedule.drivingHours - segmentHours) > roundingTolerance) {
    issues.push({ rule: "календарь", message: "часы движения не совпадают с участками" })
  }

  // 6. Длительность должна включать движение, отдых, ожидание и операции.
  const elapsed = (plan.schedule.endAt.getTime() - plan.schedule.startAt.getTime()) / MS_HOUR
  const accounted =
    plan.schedule.drivingHours + plan.schedule.restHours + plan.schedule.waitingHours + plan.schedule.handlingHours
  if (!Number.isFinite(elapsed) || elapsed + 0.21 < accounted) {
    issues.push({ rule: "календарь", message: `длительность ${elapsed} ч меньше учтённых ${accounted} ч` })
  }
  if (elapsed > settings.maxRouteHours) {
    issues.push({
      rule: "лимит времени",
      message: `${Math.round(elapsed * 10) / 10} ч при лимите ${settings.maxRouteHours} ч`,
    })
  }

  // 7. Возврат
  const homeStop = plan.stops[plan.stops.length - 1]
  const destination = vehicle.returnBase ?? vehicle.homeBase
  const atHome = Boolean(
    homeStop &&
    (homeStop.place.id === destination.id ||
      (homeStop.place.point &&
        destination.point &&
        homeStop.place.point.lat.toFixed(6) === destination.point.lat.toFixed(6) &&
        homeStop.place.point.lng.toFixed(6) === destination.point.lng.toFixed(6)))
  )
  if (settings.returnMode === "required" && !atHome) {
    issues.push({ rule: "возврат", message: "режим «обязательно вернуться», а маршрут не на базе" })
  }

  // 8. Деньги
  //
  // Тождества проверяются независимо от того, как их посчитала модель: если
  // статьи не складываются в остаток, значит где-то двойной учёт или потеря.
  const e = plan.economics
  const sum = e.fuelRub + e.driverRub + e.maintenanceRub + e.tiresRub + (e.tollsRub ?? 0) + e.otherRub
  if (Math.abs(e.revenue - sum - e.netRub) > 1) {
    issues.push({
      rule: "экономика",
      message: `выручка − расходы ≠ остаток: ${e.revenue} − ${sum} ≠ ${e.netRub}`,
    })
  }
  if (Math.abs(e.knownCostRub - sum) > 1) {
    issues.push({
      rule: "экономика",
      message: `известные расходы ${e.knownCostRub} ≠ сумма статей ${sum}`,
    })
  }
  // Остаток с обязательством вернуться не может быть БОЛЬШЕ остатка рейса:
  // обязательство только уменьшает. Разница должна совпадать с ценой возврата.
  if (e.netCommittedRub > e.netRub + 1) {
    issues.push({
      rule: "экономика",
      message: `остаток с возвратом ${e.netCommittedRub} больше остатка рейса ${e.netRub}`,
    })
  }
  const commitment = e.netRub - e.netCommittedRub
  const expected = plan.returned.kind === "none" ? plan.returned.costRub : 0
  if (Math.abs(commitment - expected) > 1) {
    issues.push({
      rule: "экономика",
      message: `скидка за обязательство вернуться ${commitment} ₽ не равна цене возврата ${expected} ₽`,
    })
  }
  // Неполный расчёт нельзя выдавать за прибыль — но и прятать его в предупреждение
  // тоже нельзя: статус обязан быть проставлен моделью.
  if (e.status === "complete" && (e.gaps?.length ?? 0) > 0) {
    issues.push({ rule: "экономика", message: "статус «полный», а пробелы расчёта есть" })
  }
  if (e.status === "insufficient" && !(e.gaps?.length ?? 0)) {
    issues.push({ rule: "экономика", message: "статус «неполный», но пробелы не названы" })
  }
  if (e.totalKm !== e.loadedKm + e.emptyKm) {
    issues.push({
      rule: "экономика",
      message: `пробег ${e.totalKm} ≠ гружёный ${e.loadedKm} + порожний ${e.emptyKm}`,
    })
  }

  return { ok: issues.length === 0, issues }
}
