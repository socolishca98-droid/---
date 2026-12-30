/** Explanatory metadata only. Does not participate in any financial calculation. */
import type { CostProfile, PayRule } from "./types"

export interface EconomicStrategy {
  name: "server" | "fallback"
  fuel: { rubPerL: number | null; source: string }
  operating: {
    rubPerKm: number | null
    source: string
    combined: boolean
    articles: Array<{ name: string; rubPerKm: number }> | null
  }
  driver: { rule: string; source: string; details: PayRule | null }
  threshold: { rubPerKm: number; source: string; basis: string }
  divergence: string | null
}
export interface StrategySources {
  operating: string
  fuel: string
  driver: string
}
export function serverEconomicStrategy(
  cost: CostProfile,
  threshold: number,
  thresholdSource: string,
  sources: StrategySources
): EconomicStrategy {
  const combined = cost.combinedPerKm === true
  return {
    name: "server",
    fuel: { rubPerL: cost.fuelPricePerL, source: sources.fuel },
    operating: {
      rubPerKm:
        sources.operating === "не задано; в остатке ноль"
          ? null
          : cost.maintenancePerKm + cost.tiresPerKm + cost.otherPerKm,
      source: sources.operating,
      combined,
      articles: combined
        ? null
        : [
            { name: "ТО/износ", rubPerKm: cost.maintenancePerKm },
            { name: "шины", rubPerKm: cost.tiresPerKm },
            { name: "прочее", rubPerKm: cost.otherPerKm },
          ],
    },
    driver: { rule: cost.driverPay.kind, source: sources.driver, details: cost.driverPay },
    threshold: {
      rubPerKm: threshold,
      source: thresholdSource,
      basis: "остаток с обязательством возврата на весь пробег",
    },
    divergence:
      "Локальный fallback использует порог 25 ₽/км по умолчанию на отдельное плечо до вычета работы машины; серверный критерий считается иначе. Значения не прямо сопоставимы.",
  }
}
export function fallbackEconomicStrategy(input: {
  fuelPrice: number | null
  rate: number
  rateSource: string
  threshold: number
  thresholdSource: string
}): EconomicStrategy {
  return {
    name: "fallback",
    fuel: { rubPerL: input.fuelPrice, source: "передано клиенту" },
    operating: { rubPerKm: input.rate, source: input.rateSource, combined: true, articles: null },
    driver: { rule: "в составе единой ставки", source: input.rateSource, details: null },
    threshold: {
      rubPerKm: input.threshold,
      source: input.thresholdSource,
      basis: "плечо после топлива до работы машины",
    },
    divergence:
      "Локальная стратегия и серверный критерий остатка с возвратом отличаются; прямое сравнение порогов невозможно.",
  }
}
