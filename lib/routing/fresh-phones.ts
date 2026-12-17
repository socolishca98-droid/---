/** A newer cache observation can invalidate a phone held by an older plan. */
export function phonesForRoute<T extends { id: string; contactPhone: string | null; scannedAt?: string | Date | null }>(
  routeLoads: readonly T[],
  currentLoads: readonly T[],
  opened: Readonly<Record<string, string>>,
  openedAt: Readonly<Record<string, string | Date | null>> = {}
): Record<string, string> {
  const result = { ...opened }
  const current = new Map(currentLoads.map((load) => [load.id, load]))
  const observed = (value: string | Date | null | undefined): number => {
    if (!value) return -Infinity
    const time = new Date(value).getTime()
    return Number.isFinite(time) ? time : -Infinity
  }
  for (const previous of routeLoads) {
    const currentLoad = current.get(previous.id)
    const latest =
      currentLoad && observed(currentLoad.scannedAt) > observed(previous.scannedAt) ? currentLoad : previous
    const openedFor = openedAt[previous.id]
    const openedIsStale = previous.id in openedAt && observed(latest.scannedAt) > observed(openedFor)
    const planIsStale = latest !== previous && !(previous.id in openedAt)
    if (openedIsStale || planIsStale) {
      // Empty string intentionally masks both a remembered and a plan phone.
      result[previous.id] = latest.contactPhone ?? ""
    }
  }
  return result
}
