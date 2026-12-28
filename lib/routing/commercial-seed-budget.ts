/** Remainder after the unmodified ordinary search, including overshoot. */
export function remainingCommercialSeedBudget(nominal: number, used: number): number {
  if (!Number.isSafeInteger(nominal) || nominal < 0 || !Number.isSafeInteger(used) || used < 0)
    throw new RangeError("invalid_state_budget")
  return Math.max(0, nominal - used)
}
