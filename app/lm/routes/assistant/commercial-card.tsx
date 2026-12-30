"use client"

import { useState } from "react"
import { formatMoney } from "@/lib/logist-mobile/format"
import { simulateCommercialRate } from "@/lib/routing/commercial-scenario"
import type { CommercialOpportunity } from "@/lib/routing/commercial"
import { CommercialContact } from "./commercial-contact"
import { RateEstimateLine } from "./rate-estimate"

export function CommercialOpportunityCard({
  opportunity,
  accessScope = "",
}: {
  opportunity: CommercialOpportunity
  accessScope?: string
}) {
  const [value, setValue] = useState("")
  const parsed = /^\d+$/.test(value) ? Number(value) : NaN
  const scenario = simulateCommercialRate(opportunity, parsed)
  const threshold = (amount: number | null) =>
    amount === null
      ? "недоступно"
      : amount <= 0
        ? `дополнительная положительная ставка для этого критерия математически не требуется (порог ${formatMoney(amount)}); это не рекомендация везти бесплатно`
        : `от ${formatMoney(amount)}`
  const signed = (n: number, digits = 0) => `${n > 0 ? "+" : ""}${Number(n.toFixed(digits))}`
  const { base, potential } = opportunity
  return (
    <div className="mt-3 rounded-lg border border-border p-3 text-sm">
      <p className="font-semibold">
        {opportunity.from} → {opportunity.to}
      </p>
      <p>
        {opportunity.exchangeKm == null ? "Расстояние груза не указано" : `${opportunity.exchangeKm} км`} ·{" "}
        {opportunity.weightKg == null ? "масса неизвестна" : `${opportunity.weightKg / 1000} т`} ·{" "}
        {opportunity.volumeM3 == null ? "объём неизвестен" : `${opportunity.volumeM3} м³`}
      </p>
      <p>
        {opportunity.reason}; {opportunity.insertionAfter}.
      </p>
      <p>
        Порожний пробег {signed(potential.emptyKm - base.emptyKm)} км · гружёный{" "}
        {signed(potential.loadedKm - base.loadedKm)} км · общий {signed(potential.distanceKm - base.distanceKm)} км ·
        время {signed(potential.durationHours - base.durationHours, 1)} ч · известные расходы{" "}
        {signed(potential.knownCost - base.knownCost)} ₽.
      </p>
      <p>
        Возврат: исходно{" "}
        {base.returnKind === "none"
          ? `не включён в путь (оценка ${base.returnKm} км)`
          : base.returnKind === "empty"
            ? `порожним ${base.returnKm} км`
            : "с грузом"}
        ; в сценарии{" "}
        {potential.returnKind === "none"
          ? `не включён в путь (оценка ${potential.returnKm} км)`
          : potential.returnKind === "empty"
            ? `порожним ${potential.returnKm} км`
            : "с грузом"}
        .
      </p>
      <p>
        Ожидание {signed(potential.waitingHours - base.waitingHours, 1)} ч · обязательство возврата{" "}
        {signed(potential.commitment - base.commitment)} ₽.
      </p>
      <p>
        Источники участков (база → сценарий): дорожные, включая кеш {base.segmentSources.osrm} →{" "}
        {potential.segmentSources.osrm}; объявления {base.segmentSources.exchange} → {potential.segmentSources.exchange}
        ; геооценка {base.segmentSources.estimate} → {potential.segmentSources.estimate}.
      </p>
      <p className="mt-2 font-medium">Для сохранения эффективности:</p>
      <p>За рейс: {threshold(opportunity.thresholds.trip)}.</p>
      <p>На километр: {threshold(opportunity.thresholds.perKm)}.</p>
      <p>На час: {threshold(opportunity.thresholds.perHour)}.</p>
      {opportunity.thresholdReason ? <p>{opportunity.thresholdReason}</p> : null}
      {opportunity.rateEstimate && <RateEstimateLine estimate={opportunity.rateEstimate} />}
      <ul className="mt-1 list-disc pl-5">
        {opportunity.requirements.map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
      <CommercialContact identity={opportunity.identity} accessScope={accessScope} />
      <label className="mt-3 block">
        Предложенная ставка за груз, ₽/рейс
        <input
          className="ml-2 w-36 rounded border border-border bg-background px-2 py-1"
          inputMode="numeric"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      {value && !scenario ? <p>Введите положительное целое число рублей.</p> : null}
      {scenario ? (
        <div className="mt-2">
          <p>
            Выручка {formatMoney(scenario.revenue)} · известные расходы {formatMoney(scenario.knownCost)}.
          </p>
          <p>
            Остаток: было {formatMoney(base.netCommitted)}, станет {formatMoney(scenario.net)} ({signed(scenario.delta)}{" "}
            ₽).
          </p>
          <p>
            На км: было{" "}
            {scenario.baselinePerKm === null ? "недоступно" : formatMoney(Math.round(scenario.baselinePerKm))}, станет{" "}
            {scenario.perKm === null ? "недоступно" : formatMoney(Math.round(scenario.perKm))}.
          </p>
          <p>
            На час: было{" "}
            {scenario.baselinePerHour === null ? "недоступно" : formatMoney(Math.round(scenario.baselinePerHour))},
            станет {scenario.perHour === null ? "недоступно" : formatMoney(Math.round(scenario.perHour))}.
          </p>
          <p>
            Критерии: рейс — {parsed >= opportunity.thresholds.trip ? "выполнен" : "не выполнен"}; км —{" "}
            {opportunity.thresholds.perKm === null
              ? "недоступен"
              : parsed >= opportunity.thresholds.perKm
                ? "выполнен"
                : "не выполнен"}
            ; час —{" "}
            {opportunity.thresholds.perHour === null
              ? "недоступен"
              : parsed >= opportunity.thresholds.perHour
                ? "выполнен"
                : "не выполнен"}
            .
          </p>
        </div>
      ) : null}
      <p className="mt-2 text-xs text-muted-foreground">
        Это сценарное моделирование, не рыночная оценка и не подтверждение сделки. Введённая сумма не сохраняется и не
        оформляет перевозку.
      </p>
    </div>
  )
}
