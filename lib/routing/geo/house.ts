// A house may contain a building/corpus. Keep these parts in the key: 12к2
// must never match 12к3, 12/2, or merely the neighbouring building 12.
export const HOUSE_AT_END =
  /(?:^|[\s,])(?:дом\s*|д\.?\s*)?(\d+[а-яa-z]?(?:[/-]\d+[а-яa-z]?)?(?:\s*[, ]*\s*(?:корпус|корп\.?|к\.?|строение|стр\.?|с\.?)\s*\d+[а-яa-z]?)*)\s*$/i

export function normalizeHouse(value: string): string {
  return value
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/(?:корпус|корп\.?|к\.?)/g, "к")
    .replace(/(?:строение|стр\.?|с\.?)/g, "с")
    .replace(/[\s,.]/g, "")
}

/** An address has a house number at the end, after a non-empty name. */
export function hasExplicitHouse(value: string | null): boolean {
  if (!value) return false
  const found = value.match(HOUSE_AT_END)
  return !!found && /[a-zа-яё]/i.test(value.slice(0, found.index))
}
