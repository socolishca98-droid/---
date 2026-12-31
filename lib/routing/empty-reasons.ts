/** Explanations only: each observed excluded ID is counted at most once. */
export type ExclusionKind =
  | "beforeAccounting"
  | "noContact"
  | "window"
  | "ttl"
  | "weight"
  | "volume"
  | "radius"
  | "body"
  | "price"
  | "horizon"
  | "other"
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
  price: 0,
  horizon: 0,
  other: 0,
})
export function exclusionKind(text: string): ExclusionKind {
  const s = text.toLocaleLowerCase("ru")
  if (/цен[аыуе]|ставк/.test(s)) return "price"
  if (/лимит.*\sч(?:\s|:|$)|горизонт|лимит.*час/.test(s)) return "horizon"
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
    price: "нет подтверждённой ставки",
    horizon: "срок маршрута",
    other: "другие причины",
  }
  const parts = (Object.keys(labels) as ExclusionKind[])
    .filter((k) => reasons.counts[k] > 0)
    .map((k) => `${reasons.counts[k]} — ${labels[k]}`)
  return reasons.total
    ? `В расчёте учтены исключения для ${reasons.total} грузов: ${parts.join(", ")}.${reasons.incomplete ? " Выборка неполная." : ""}`
    : `Учтённых исключений нет; причина отсутствия маршрута может быть в других ограничениях.${reasons.incomplete ? " Выборка неполная." : ""}`
}

/** Largest observed category, not a claim about exclusions outside this sample. */
export function emptyReasonHeadline(reasons: EmptyReasons, rejected: readonly { reason: string }[] = []): string {
  const actions: Record<ExclusionKind, string> = {
    beforeAccounting: "Проверьте выбранные грузы и обновите поиск.",
    noContact: "Проверьте контакты или снимите фильтр контактов.",
    window: "Проверьте даты и окна погрузки.",
    ttl: "Обновите биржу и проверьте актуальность грузов.",
    weight: "Проверьте грузоподъёмность машины.",
    volume: "Проверьте объём кузова.",
    radius: "Проверьте радиус подачи машины.",
    body: "Проверьте тип кузова машины и требования груза.",
    price: "Согласуйте ставку с грузовладельцем.",
    horizon: "Попробуйте увеличить срок маршрута и проверить даты погрузки.",
    other: "Проверьте ограничения маршрута и выбранные грузы.",
  }
  const labels: Record<ExclusionKind, string> = {
    beforeAccounting: "отсеяны до учёта",
    noContact: "нет подтверждённого контакта",
    window: "окно погрузки",
    ttl: "актуальность",
    weight: "масса",
    volume: "объём",
    radius: "радиус",
    body: "тип кузова",
    price: "нет подтверждённой ставки",
    horizon: "срок маршрута",
    other: "другие причины",
  }
  const keys = Object.keys(actions) as ExclusionKind[]
  const max = Math.max(...keys.map((key) => reasons.counts[key] ?? 0))
  if (max === 0) return "Причина по имеющимся данным не определена. Проверьте даты и ограничения маршрута."
  const leaders = keys.filter((key) => (reasons.counts[key] ?? 0) === max)
  const example = leaders.includes("horizon")
    ? rejected.flatMap(({ reason }) => {
        const match = /лимит\s+([\d.,]+)\s*ч\s*:\s*получилось\s+([\d.,]+)\s*ч/i.exec(reason)
        if (!match) return []
        const limit = Number(match[1].replace(",", ".")),
          actual = Number(match[2].replace(",", "."))
        const excess = Math.round((actual - limit) * 10) / 10
        return Number.isFinite(excess) && excess > 0 ? [excess] : []
      })[0]
    : undefined
  const detail = example ? ` Например, одному грузу не хватило ${String(example).replace(".", ",")} ч.` : ""
  return `Среди учтённых отказов чаще: ${leaders.map((key) => `${labels[key]} — ${max}`).join(", ")}.${detail} ${actions[leaders[0]]}${reasons.incomplete ? " Данные неполные, общая причина может отличаться." : ""}`
}
