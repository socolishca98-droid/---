/** Parse an external business date without inventing a calendar day or epoch. */
export function parseCacheDate(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null
  const text = value.trim()
  if (/^[+-]?\d+(?:\.\d+)?$/.test(text)) return null
  // A year and month alone do not identify a day; Date would invent the first.
  if (/^\d{4}[-/.]\d{1,2}$/.test(text)) return null
  // Date normalizes invalid calendar days even for some numeric date formats.
  // Preserve supported valid formats, but do not silently change their day.
  const yearFirst = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?=$|T|\s)/.exec(text)
  const monthFirst = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?=$|\s)/.exec(text)
  if (yearFirst || monthFirst) {
    const year = Number(yearFirst ? yearFirst[1] : monthFirst![3])
    const month = Number(yearFirst ? yearFirst[2] : monthFirst![1])
    const date = Number(yearFirst ? yearFirst[3] : monthFirst![2])
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    if (month < 1 || month > 12 || date < 1 || date > days[month - 1]) return null
  }
  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}
