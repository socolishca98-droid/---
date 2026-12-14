/** Точка из старого объявления пригодна только пока его пункт не изменился. */
export function keepCachePoint(
  current: unknown,
  previous: unknown,
  newAddress: string | null,
  oldAddress: string
): unknown {
  return current ?? (!newAddress || newAddress === oldAddress ? previous : null) ?? null
}
