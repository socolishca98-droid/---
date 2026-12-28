import { loadPrice, type BuilderLoad } from "../logist-mobile/route-builder"
import { extractPhones } from "../clients/normalize"

/** Shared ordering for already-eligible UI and diagnostic-script candidates. */
export function prioritizeSelectedLoads<T extends BuilderLoad>(
  loads: readonly T[],
  options: { keepIds?: readonly string[]; preferredIds?: readonly string[]; contactableOnly?: boolean } = {}
): T[] {
  const preferredRank = new Map((options.preferredIds ?? []).map((id, index) => [id, index]))
  return [...loads].sort((a, b) => {
    const priority =
      Number((options.keepIds ?? []).includes(b.id)) * 8 +
      Number(options.contactableOnly === true && extractPhones(b.contactPhone).length > 0) * 4 +
      Number(preferredRank.has(b.id)) * 2 +
      Number(b.isOwnOrder === true) -
      (Number((options.keepIds ?? []).includes(a.id)) * 8 +
        Number(options.contactableOnly === true && extractPhones(a.contactPhone).length > 0) * 4 +
        Number(preferredRank.has(a.id)) * 2 +
        Number(a.isOwnOrder === true))
    return (
      priority ||
      Number(loadPrice(b) > 0) - Number(loadPrice(a) > 0) ||
      (preferredRank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (preferredRank.get(b.id) ?? Number.MAX_SAFE_INTEGER)
    )
  })
}
