/** The amounts shown immediately before dispatch, not a client-supplied price. */
export type ExpectedQuote = {
  revenue: number
  knownCostRub: number
  netCommittedRub: number
  totalKm: number
  status: string
}

export function expectedQuote(economics: ExpectedQuote): ExpectedQuote {
  return {
    revenue: Math.round(economics.revenue),
    knownCostRub: Math.round(economics.knownCostRub),
    netCommittedRub: Math.round(economics.netCommittedRub),
    totalKm: Math.round(economics.totalKm),
    status: economics.status,
  }
}

/** A fresh server calculation must still match what the dispatcher confirmed. */
export function matchesExpectedQuote(expected: unknown, actual: ExpectedQuote): boolean {
  if (!expected || typeof expected !== "object") return false
  const current = expectedQuote(actual)
  const input = expected as Record<string, unknown>
  return (
    ["revenue", "knownCostRub", "netCommittedRub", "totalKm"].every(
      (key) =>
        typeof input[key] === "number" &&
        Number.isFinite(input[key]) &&
        input[key] === current[key as keyof ExpectedQuote]
    ) && input.status === current.status
  )
}
