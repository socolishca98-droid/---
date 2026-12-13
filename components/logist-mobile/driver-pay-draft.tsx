"use client"

import { useState } from "react"
import { calculatePayDraft, formatPayKopecks, type PayDraftKind, type PayDraftLine } from "@/lib/payroll/draft"

const KINDS: Array<{ id: PayDraftKind; label: string }> = [
  { id: "fixed", label: "Фиксированная сумма / оклад" },
  { id: "km", label: "За километр" },
  { id: "hour", label: "За час" },
  { id: "shift", label: "За смену" },
  { id: "trip", label: "За рейс" },
  { id: "percent", label: "Процент от суммы" },
  { id: "deduction", label: "Удержание или уменьшение" },
]
const UNITS: Partial<Record<PayDraftKind, string>> = {
  km: "Километров",
  hour: "Часов",
  shift: "Смен",
  trip: "Рейсов",
  percent: "Процент, %",
}
type Line = PayDraftLine & { key: number }

export function DriverPayDraft() {
  const [lines, setLines] = useState<Line[]>([{ key: 0, kind: "fixed", amount: "", quantity: "" }])
  const [nextKey, setNextKey] = useState(1)
  const [touched, setTouched] = useState(false)
  const outcome = calculatePayDraft(lines)
  const update = (key: number, patch: Partial<PayDraftLine>) => {
    setTouched(true)
    setLines((old) => old.map((item) => (item.key === key ? { ...item, ...patch } : item)))
  }
  const inputClass =
    "mt-1 min-h-[44px] w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground"
  return (
    <section aria-label="Черновик расчёта зарплаты" className="space-y-3">
      <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4">
        <h2 className="text-sm font-semibold">Черновик расчёта</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Это только калькулятор: данные не сохраняются, начисления и выплаты не создаются и в отчёты не попадают. При
          закрытии или обновлении страницы черновик исчезнет.
        </p>
      </div>
      <details className="rounded-xl border border-border px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        <summary className="cursor-pointer text-foreground">Как заполнить</summary>
        <p className="mt-2">
          Добавьте строки по условиям водителя. Часы, километры и другие основания введите вручную после проверки.
          Процент считается от суммы, которую вы укажете, не от всех заказов автоматически. Налоги и взносы не
          рассчитываются.
        </p>
      </details>
      {lines.map((line, index) => (
        <div key={line.key} className="space-y-3 rounded-2xl border border-border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold">Строка {index + 1}</p>
            {lines.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setTouched(true)
                  setLines((old) => old.filter((item) => item.key !== line.key))
                }}
                className="min-h-[44px] px-2 text-xs text-muted-foreground underline"
                aria-label={`Удалить строку ${index + 1}`}
              >
                Удалить
              </button>
            )}
          </div>
          <label className="block text-xs text-muted-foreground">
            Способ расчёта
            <select
              className={inputClass}
              value={line.kind}
              onChange={(e) => update(line.key, { kind: e.target.value as PayDraftKind, amount: "", quantity: "" })}
            >
              {KINDS.map((kind) => (
                <option key={kind.id} value={kind.id}>
                  {kind.label}
                </option>
              ))}
            </select>
          </label>
          <div className={`grid gap-3 ${UNITS[line.kind] ? "grid-cols-2" : "grid-cols-1"}`}>
            <label className="min-w-0 text-xs text-muted-foreground">
              {line.kind === "percent"
                ? "База, ₽"
                : line.kind === "fixed" || line.kind === "deduction"
                  ? "Сумма, ₽"
                  : "Ставка, ₽"}
              <input
                className={inputClass}
                type="text"
                inputMode="decimal"
                value={line.amount}
                onChange={(e) => update(line.key, { amount: e.target.value })}
                placeholder="0,00"
              />
            </label>
            {UNITS[line.kind] && (
              <label className="min-w-0 text-xs text-muted-foreground">
                {UNITS[line.kind]}
                <input
                  className={inputClass}
                  type="text"
                  inputMode="decimal"
                  value={line.quantity}
                  onChange={(e) => update(line.key, { quantity: e.target.value })}
                  placeholder="0"
                />
              </label>
            )}
          </div>
          {outcome.result && (
            <p className="text-right text-xs text-muted-foreground">
              {line.kind === "deduction" ? "−" : "+"} {formatPayKopecks(outcome.result.lineKopecks[index])}
            </p>
          )}
        </div>
      ))}
      <button
        type="button"
        disabled={lines.length >= 20}
        onClick={() => {
          setLines((old) => [...old, { key: nextKey, kind: "fixed", amount: "", quantity: "" }])
          setNextKey((key) => key + 1)
        }}
        className="min-h-[44px] w-full rounded-xl border border-border px-3 text-sm font-medium disabled:opacity-50"
      >
        + Добавить строку
      </button>
      {outcome.result ? (
        <div className="space-y-2 rounded-2xl border border-primary/30 bg-card p-4 text-sm" aria-live="polite">
          <p className="flex justify-between gap-3">
            <span className="text-muted-foreground">Начисления</span>
            <strong className="whitespace-nowrap">{formatPayKopecks(outcome.result.accrualKopecks)}</strong>
          </p>
          <p className="flex justify-between gap-3">
            <span className="text-muted-foreground">Удержания</span>
            <strong className="whitespace-nowrap">{formatPayKopecks(outcome.result.deductionKopecks)}</strong>
          </p>
          <p className="flex justify-between gap-3 border-t border-border pt-3">
            <span>Предварительный итог</span>
            <strong className="whitespace-nowrap">{formatPayKopecks(outcome.result.netKopecks)}</strong>
          </p>
          {outcome.result.netKopecks < BigInt("0") && (
            <p className="text-xs text-amber-500">Удержания больше начислений — проверьте данные.</p>
          )}
        </div>
      ) : touched ? (
        <p role="status" className="text-xs text-amber-500">
          {outcome.error}
        </p>
      ) : null}
    </section>
  )
}
