import type { CommercialOpportunity } from "./commercial"

/** Local scenario only. The amount is never persisted or marked agreed. */
export function simulateCommercialRate(opportunity: CommercialOpportunity, rate: number) {
  if (!Number.isSafeInteger(rate) || rate <= 0 || rate > 2147483647) return null
  const { base, potential, thresholds } = opportunity
  const net = potential.netCommitted + rate
  const revenue = potential.revenue + rate
  if (![net, revenue, base.netCommitted, potential.knownCost].every(Number.isFinite)) return null
  const ratio = (value: number, denominator: number): number | null => {
    const result = value / denominator
    return denominator > 0 && Number.isFinite(result) ? result : null
  }
  return {
    revenue,
    knownCost: potential.knownCost,
    net,
    delta: net - base.netCommitted,
    perKm: thresholds.perKm === null ? null : ratio(net, potential.distanceKm),
    baselinePerKm: thresholds.perKm === null ? null : ratio(base.netCommitted, base.distanceKm),
    perHour: thresholds.perHour === null ? null : ratio(net, potential.durationHours),
    baselinePerHour: thresholds.perHour === null ? null : ratio(base.netCommitted, base.durationHours),
  }
}
