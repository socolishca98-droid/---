/** Explanations only: each observed excluded ID is counted at most once. */
export type ExclusionKind =
  "beforeAccounting" | "noContact" | "window" | "ttl" | "weight" | "volume" | "radius" | "body" | "other"
export interface EmptyReasons {
  total: number
  counts: Record<ExclusionKind, number>
  incomplete: boolean
}
const empty = (): EmptyReasons["counts"] => ({
  beforeAccounting: 0,
  noContact: 0,
  window: 0,
  ttl: 0,
  weight: 0,
  volume: 0,
  radius: 0,
  body: 0,
  other: 0,
})
export function exclusionKind(text: string): ExclusionKind {
  const s = text.toLocaleLowerCase("ru")
  if (/контакт|телефон/.test(s)) return "noContact"
  if (/актуальност|срок хранения|ttl|ист[её]к|просроч/.test(s)) return "ttl"
  if (/окн|дата|время погруз|срок погруз/.test(s)) return "window"
  if (/масс|вес|грузоподъ[её]мн|в кузове\s+[\d.,]+\s*т(?:\s|$)/.test(s)) return "weight"
  if (/объ[её]м|кубатур|в кузове\s+[\d.,]+\s*м[³3]/.test(s)) return "volume"
  if (/радиус|подъезд.*км|дальше.*км/.test(s)) return "radius"
  if (/кузов|тип транспорта/.test(s)) return "body"
  return "other"
}
export function emptyReasons(input: {
  beforeAccounting?: readonly string[]
  withoutContact: readonly string[]
  skipped: readonly { id: string; problems: string[] }[]
  rejected: readonly { orderId: string; reason: string }[]
  incomplete: boolean
}): EmptyReasons {
  const seen = new Map<string, ExclusionKind>()
  for (const id of input.withoutContact) if (id && !seen.has(id)) seen.set(id, "noContact")
  for (const item of input.skipped)
    if (item.id && !seen.has(item.id)) seen.set(item.id, exclusionKind(item.problems[0] ?? ""))
  for (const item of input.rejected)
    if (item.orderId && !seen.has(item.orderId)) seen.set(item.orderId, exclusionKind(item.reason))
  for (const id of input.beforeAccounting ?? []) if (id && !seen.has(id)) seen.set(id, "beforeAccounting")
  const counts = empty()
  for (const kind of seen.values()) counts[kind]++
  return { total: seen.size, counts, incomplete: input.incomplete }
}
export function formatEmptyReasons(reasons: EmptyReasons): string {
  const labels: Record<ExclusionKind, string> = {
    beforeAccounting: "отсеяно до учёта",
    noContact: "без подтверждённого контакта",
    window: "окно",
    ttl: "истёкший или неизвестный срок",
    weight: "масса",
    volume: "объём",
    radius: "радиус",
    body: "кузов",
    other: "другие причины",
  }
  const parts = (Object.keys(labels) as ExclusionKind[])
    .filter((k) => reasons.counts[k] > 0)
    .map((k) => `${reasons.counts[k]} — ${labels[k]}`)
  return reasons.total
    ? `Не показано ${reasons.total} грузов по учтённым причинам: ${parts.join(", ")}.${reasons.incomplete ? " Выборка неполная." : ""}`
    : `Учтённых исключений нет; причина отсутствия маршрута может быть в других ограничениях.${reasons.incomplete ? " Выборка неполная." : ""}`
}
