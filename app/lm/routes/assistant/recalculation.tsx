"use client"
import { useEffect, useRef, useState } from "react"
import type { BuiltRoute } from "../../../../lib/logist-mobile/route-builder"
import type { ServerPlan } from "../../../../lib/routing/view"

type Data = NonNullable<BuiltRoute["recalculation"]>
type Answer = {
  ok?: boolean
  code?: string
  issues?: string[]
  shifts?: Array<{ orderId: string; field: string; claimed: string; actual: string; deltaMs: number | null }>
  before?: { net: number; emptyKm: number }
  after?: { net: number; emptyKm: number }
  preserved?: string[]
  rebuilt?: string[]
  assumptions?: string[]
  plan?: ServerPlan
  clientRateSources?: Array<{ id: string; amount: number; source: string }>
  received?: string | null
  now?: string
  earliest?: string
  latest?: string
}
const messages: Record<string, string> = {
  confirmed_legs_not_prefix: "Подтверждайте плечи по порядку.",
  prefix_ends_loaded: "В кузове остаётся груз: подтверждайте рейс целиком.",
  confirmed_and_rejected_conflict: "Подтверждённый груз нельзя исключить.",
  confirmed_leg_time_shifted: "Время изменилось при серверной проверке.",
  prefix_infeasible: "Не удалось безопасно восстановить префикс.",
  no_valid_remainder: "Допустимое продолжение не найдено.",
  leg_recalc_disabled: "Пересчёт отключён.",
  plan_start_untrusted: "Время начала плана за пределами допустимого окна.",
}
export function useRecalculation(data: Data | undefined, fetcher: typeof fetch = fetch, scope?: string | null) {
  const [confirmed, setConfirmed] = useState(0),
    [rejected, setRejected] = useState<string[]>([]),
    [busy, setBusy] = useState(false)
  const [answer, setAnswer] = useState<Answer | null>(null),
    [error, setError] = useState("")
  const current = useRef({ data, scope })
  current.current = { data, scope }
  useEffect(() => {
    setConfirmed(0)
    setRejected([])
    setAnswer(null)
    setError("")
    setBusy(false)
  }, [data, scope])
  async function submit(count: number, excluded: string[]) {
    if (!data || busy) return
    if (count <= 0) {
      setError("Сначала подтвердите первое завершённое плечо.")
      return
    }
    const prefix = data.operations.slice(0, count),
      aboard = new Set<string>()
    for (const op of prefix) op.kind === "load" ? aboard.add(op.orderId) : aboard.delete(op.orderId)
    if (aboard.size) {
      setError(`В кузове остаются ${[...aboard].join(", ")}. Подтверждайте рейс целиком.`)
      return
    }
    setBusy(true)
    setError("")
    setAnswer(null)
    const requestScope = scope,
      requestData = data
    try {
      const response = await fetcher("/api/logist/routing/recalculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planStartAt: data.planStartAt,
          planOptions: data.planOptions,
          ...(data.agreedPrices?.length ? { keepIds: data.keepIds, agreedPrices: data.agreedPrices } : {}),
          vehicleId: data.vehicleId,
          selectedIds: data.selectedIds,
          includeReturn: data.includeReturn,
          operations: data.operations.map(({ kind, orderId }) => ({ kind, orderId })),
          confirmed: prefix,
          rejectedIds: excluded,
        }),
      })
      const result = (await response.json()) as Answer
      if (current.current.scope !== requestScope || current.current.data !== requestData) return
      setAnswer(result)
      if (response.ok && result.ok) {
        setConfirmed(count)
        setRejected(excluded)
      } else setError(messages[result.code ?? ""] ?? "Пересчёт не выполнен.")
    } catch {
      if (current.current.scope === requestScope && current.current.data === requestData)
        setError("Не удалось связаться с сервером.")
    } finally {
      if (current.current.scope === requestScope && current.current.data === requestData) setBusy(false)
    }
  }
  function confirm(id: string) {
    if (!data) return
    const next = data.operations.findIndex((op, i) => i >= confirmed && op.kind === "unload")
    if (next < 0 || data.operations[next].orderId !== id) {
      setError("Подтверждайте плечи по порядку.")
      return
    }
    void submit(next + 1, rejected)
  }
  function reject(id: string) {
    if (!data) return
    if (data.operations.slice(0, confirmed).some((op) => op.orderId === id)) {
      setError(messages.confirmed_and_rejected_conflict)
      return
    }
    void submit(confirmed, [...new Set([...rejected, id])])
  }
  function accept(apply: (plan: ServerPlan) => boolean) {
    if (!answer?.ok || !answer.plan) return
    try {
      if (!apply(answer.plan)) setError("Не удалось полностью отобразить новый план; исходный план сохранён.")
    } catch {
      setError("Не удалось полностью отобразить новый план; исходный план сохранён.")
    }
  }
  return { data, confirmed, rejected, busy, answer, error, confirm, reject, accept }
}
export type RecalculationControl = ReturnType<typeof useRecalculation>
export function RecalculationPanel({
  control,
  title = "Пересчёт маршрута",
  onAccept,
}: {
  control: RecalculationControl
  title?: string
  onAccept?: (plan: ServerPlan) => boolean
}) {
  const { data, busy, error, answer } = control
  if (!data) return null
  const ids = [...new Set(data.operations.filter((op) => op.kind === "unload").map((op) => op.orderId))]
  return (
    <section aria-label={title}>
      <h3>{title}</h3>
      <p>Подтверждайте рейс целиком, если в кузове одновременно несколько грузов.</p>
      <ul>
        {ids.map((id) => (
          <li key={id}>
            {id}{" "}
            <button type="button" disabled={busy} onClick={() => control.confirm(id)}>
              Подтвердить плечо
            </button>{" "}
            <button type="button" disabled={busy} onClick={() => control.reject(id)}>
              Отказ по грузу
            </button>
          </li>
        ))}
      </ul>
      {busy && <p role="status">Пересчитываем…</p>}
      {error && <p role="alert">{error}</p>}
      {answer?.code === "plan_start_untrusted" && (
        <p>
          Прислано: {answer.received ?? "не указано"}; серверное время: {answer.now}; границы: {answer.earliest} —{" "}
          {answer.latest}.
        </p>
      )}
      {answer?.clientRateSources?.map((item) => (
        <p key={item.id}>
          {item.id}: {item.amount} ₽ — {item.source}.
        </p>
      ))}
      {answer?.issues?.length ? <p>{answer.issues.join(", ")}</p> : null}
      {answer?.shifts?.map((shift, i) => (
        <p key={i}>
          {shift.orderId}: {shift.field}, было {shift.claimed}, стало {shift.actual}, Δ {shift.deltaMs} мс
        </p>
      ))}
      {answer?.ok && answer.before && answer.after && (
        <div role="status">
          <p>
            Остаток: {answer.before.net} → {answer.after.net} ₽; порожний пробег: {answer.before.emptyKm} →{" "}
            {answer.after.emptyKm} км.
          </p>
          <p>
            Сохранено: {answer.preserved?.join(", ") || "—"}; перестроено: {answer.rebuilt?.join(", ") || "—"}.
          </p>
          <p>Новый план: {answer.plan?.orderIds.join(" → ")}</p>
          {answer.assumptions?.map((item, i) => (
            <p key={i}>{item}</p>
          ))}
          <p>До принятия исходный маршрут не меняется.</p>
          {onAccept && answer.plan && (
            <button type="button" disabled={busy} onClick={() => control.accept(onAccept)}>
              Принять новый план
            </button>
          )}
        </div>
      )}
    </section>
  )
}
