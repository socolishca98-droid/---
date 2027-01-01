"use client"

import { ChevronDown } from "lucide-react"
import { formatMoney } from "@/lib/logist-mobile/format"
import type { BuiltRoute } from "@/lib/logist-mobile/route-builder"

/** Route detail presentation; optional v20 fields may be absent on older servers. */
export function EconomicsDetails({ route }: { route: BuiltRoute }) {
  return (
    <>
      {route.economicsDetails ? (
        (() => {
          const detail = route.economicsDetails
          const e = detail.economics
          const duration = (route.homeAt.getTime() - route.departAt.getTime()) / 3600000
          const hours = (value: number | null | undefined) =>
            typeof value === "number" && Number.isFinite(value) ? `${Math.round(value * 10) / 10} ч` : "неизвестно"
          const dailyValue = Number.isFinite(duration) && duration > 0 ? (e.netCommittedRub * 24) / duration : NaN
          const daily = Number.isFinite(dailyValue) ? Math.round(dailyValue) : null
          const origin = {
            advertisement: "из объявления",
            order: "из заказа",
            order_agreed: "в заказе указана как согласованная",
            user_entered: "введена пользователем — требуется подтверждение",
            estimate: "расчётная оценка",
          } as const
          return (
            <details className="assistant-breakdown mt-4">
              <summary>
                Экономика маршрута <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />
              </summary>
              <div className="space-y-2 pb-3 text-sm">
                <div aria-label="Расчёт остатка">
                  <p>Ставки: {formatMoney(e.revenue)}</p>
                  <p>− Топливо: {formatMoney(e.fuelRub)}</p>
                  <p>
                    − Прочие известные расходы:{" "}
                    {Number.isFinite(e.knownCostRub) && Number.isFinite(e.fuelRub)
                      ? formatMoney(e.knownCostRub - e.fuelRub)
                      : "неизвестно"}
                  </p>
                  {e.netRub !== e.netCommittedRub && (
                    <p>− Обязательство возврата: {formatMoney(e.netRub - e.netCommittedRub)}</p>
                  )}
                  <p>= Остаток, не прибыль: {formatMoney(e.netCommittedRub)}</p>
                  <p>Неизвестные расходы в остаток не включены.</p>
                </div>
                <p>
                  Остаток рейса: {formatMoney(e.netRub)} · с обязательством возврата: {formatMoney(e.netCommittedRub)}
                </p>
                <p>
                  Пробег: {e.totalKm} км, гружёный {e.loadedKm} км, порожний {e.emptyKm} км (
                  {Math.round(e.emptyShare * 100)}%).
                </p>
                <details>
                  <summary>Участки и источники расстояний</summary>
                  <ul>
                    {detail.segments.map((segment, index) => (
                      <li key={index}>
                        {segment.from} → {segment.to}: {segment.km} км,{" "}
                        {segment.kind === "loaded" ? "с грузом" : "порожний"}; источник {segment.source}; масса{" "}
                        {segment.kind === "deadhead"
                          ? "порожний"
                          : segment.weightKg == null
                            ? "неизвестна"
                            : `${segment.weightKg} кг`}
                        {segment.fuelLiters == null ? "" : `; ${Math.round(segment.fuelLiters * 100) / 100} л`}.
                      </li>
                    ))}
                  </ul>
                </details>
                <p>
                  Возврат:{" "}
                  {detail.returned.kind === "none"
                    ? `не включён; дополнительное обязательство ${formatMoney(e.netRub - e.netCommittedRub)}`
                    : detail.returned.kind === "empty"
                      ? `включён порожним: ${detail.returned.deadheadKm} км`
                      : "включён с грузом"}
                  .
                </p>
                <p>
                  На км: {e.netPerKm === null ? "неизвестно" : formatMoney(e.netPerKm)} · на час:{" "}
                  {e.netPerHour === null ? "неизвестно" : formatMoney(e.netPerHour)} · на 24 часа этого маршрута:{" "}
                  {daily === null ? "неизвестно" : formatMoney(daily)}.
                </p>
                <p>Продолжительность: {hours(duration)}. Это не прогноз месячной прибыли.</p>
                <details>
                  <summary>Подробнее о ставках</summary>
                  <ul>
                    {detail.orderRevenues.map((item) => (
                      <li key={item.orderId}>
                        {item.orderId}: {formatMoney(item.amount)};{" "}
                        {item.rateAmount != null
                          ? `${formatMoney(item.rateAmount)} ${item.basis === "perKm" ? "/км" : "/рейс"}`
                          : "единица ставки неизвестна"}
                        ; {item.source ? origin[item.source] : "источник неизвестен"}; статус{" "}
                        {item.status ?? "неизвестен"}.
                      </li>
                    ))}
                  </ul>
                  <p>Ставка из объявления не означает согласование с заказчиком.</p>
                </details>
                <details>
                  <summary>Подробнее о расходах</summary>
                  <p>
                    Топливо:{" "}
                    {typeof e.fuelLiters === "number" && Number.isFinite(e.fuelLiters)
                      ? `${Math.round(e.fuelLiters * 100) / 100} л`
                      : "литры неизвестны"}
                    {typeof e.fuelPricePerL === "number" ? ` × ${e.fuelPricePerL} ₽/л` : ""} = {formatMoney(e.fuelRub)}.
                  </p>
                  <p>
                    Применённый базовый расход:{" "}
                    {e.fuelConsumptionPer100 != null
                      ? `${e.fuelConsumptionPer100} л/100 км${e.fuelConsumptionEstimated ? " (оценка)" : ""}`
                      : "неизвестен"}
                    ; поправка на загрузку — до 15% пропорционально массе относительно грузоподъёмности.
                  </p>
                  <p>
                    {e.appliedCost?.combinedPerKm
                      ? `Единая ставка работы машины: ${formatMoney(e.maintenanceRub)}; отдельной разбивки на ТО, шины и прочее нет.${e.driverPayKind === "includedInPerKm" ? " Водитель включён в ставку." : e.driverPayKind == null || e.driverPayKind === "unknown" ? " Оплата водителя неизвестна." : ` Водитель отдельно: ${formatMoney(e.driverRub)}.`}`
                      : `Водитель: ${e.driverPayKind == null || e.driverPayKind === "unknown" ? "неизвестно" : formatMoney(e.driverRub)}; ТО/работа машины: ${formatMoney(e.maintenanceRub)}; шины: ${formatMoney(e.tiresRub)}; прочее: ${formatMoney(e.otherRub)}.`}
                  </p>
                  <p>
                    Платные дороги:{" "}
                    {e.tollsRub === null
                      ? "нет данных об отдельных участках; отсутствие платы не подтверждено"
                      : formatMoney(e.tollsRub)}
                    . Постоянные расходы: покрытие{" "}
                    {e.fixedContributionRub == null ? "неизвестно" : formatMoney(e.fixedContributionRub)}, не вычитается
                    из остатка; незаданные обязательства не учтены.
                  </p>
                  {e.gaps.map((gap, i) => (
                    <p key={`${gap.article}-${i}`}>
                      {gap.article}: {gap.reason}
                      {gap.inNet ? "" : " (не вычтено)"}.
                    </p>
                  ))}
                  <p>Налоги, финансирование и другие незаданные расходы не добавлены.</p>
                </details>
                <details>
                  <summary>Подробнее о времени</summary>
                  <p>
                    Движение {hours(detail.drivingHours)} · ожидание {hours(detail.waitingHours)} · погрузка{" "}
                    {hours(detail.loadingHours)} · выгрузка {hours(detail.unloadingHours)} · отдых{" "}
                    {hours(detail.restHours)}.
                  </p>
                  <p>
                    Часы округлены; общая продолжительность берётся по времени начала и конца, а не суммированием строк.
                  </p>
                </details>
              </div>
            </details>
          )
        })()
      ) : (
        <p className="mt-3 text-xs text-amber-700">
          Локальный упрощённый расчёт: его экономическая модель отличается от серверной, подробной серверной разбивки
          нет.
        </p>
      )}
    </>
  )
}
