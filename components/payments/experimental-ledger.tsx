"use client"

// Журнал хранит операции отдельно от старых отметок оплаты и сводок.
import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { normalizeOrderStatus } from "@/lib/orders/stages"
import { formatLedgerKopecks as money, parseLedgerRubles as kopecks } from "@/lib/payments/ledger-money"

type Entry = {
  eventId: string
  kind: "payment" | "refund"
  amountKopecks: string
  occurredAt: string
  recordedAt: string
  reference: string | null
  voidedAt?: string | null
  voidReason?: string | null
  voidActorId?: string | null
}
type Ledger = {
  success: true
  orderStatus: string
  position: {
    recordedPayments: string
    recordedRefunds: string
    recordedBalance: string
    refundDue: string | null
    contractKopecks: string | null
    amountToPay: string | null
    overpaid: string | null
    historyComplete: boolean
  }
  entries: Entry[]
}
type Pending = {
  action: "payment" | "refund" | "complete" | "reopen" | "void"
  orderId: string
  eventId: string
  confirmed: true
  amountKopecks?: string
  occurredAt?: string
  reference?: string
  targetEventId?: string
  reason?: string
}

export function ExperimentalLedger({ orderId }: { orderId: string }) {
  const [data, setData] = useState<Ledger | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [storageReady, setStorageReady] = useState(false)
  const [kind, setKind] = useState<"payment" | "refund">("payment")
  const [amount, setAmount] = useState("")
  const [occurred, setOccurred] = useState("")
  const [reference, setReference] = useState("")
  const [confirmed, setConfirmed] = useState(false)
  const flight = useRef(false)
  const storageKey = `payment-ledger-pending:${orderId}`

  const reload = useCallback(async () => {
    try {
      const response = await fetch(`/api/payments/ledger?orderId=${encodeURIComponent(orderId)}`, { cache: "no-store" })
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.error || "Не удалось загрузить журнал")
      setData(body)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка загрузки")
    }
  }, [orderId])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (!active) return
      try {
        const value = sessionStorage.getItem(storageKey)
        if (value) {
          const parsed = JSON.parse(value) as Pending
          if (
            !parsed ||
            parsed.orderId !== orderId ||
            parsed.confirmed !== true ||
            typeof parsed.eventId !== "string" ||
            !/^[a-zA-Z0-9_-]{8,128}$/.test(parsed.eventId) ||
            !["payment", "refund", "complete", "reopen", "void"].includes(parsed.action) ||
            ((parsed.action === "payment" || parsed.action === "refund") &&
              (typeof parsed.amountKopecks !== "string" || typeof parsed.occurredAt !== "string")) ||
            (parsed.action === "void" &&
              (typeof parsed.targetEventId !== "string" || typeof parsed.reason !== "string"))
          )
            throw new Error("Невозможно восстановить операцию")
          setPending(parsed)
        }
        setStorageReady(true)
      } catch {
        setError("Хранилище недоступно: запись операций отключена, чтобы не создать дубликат.")
      }
      void reload()
    })
    return () => {
      active = false
    }
  }, [orderId, storageKey, reload])

  async function send(operation: Pending) {
    if (flight.current || !storageReady) return
    flight.current = true
    setBusy(true)
    setError("")
    try {
      // До первого запроса сохраняем тот же ключ для повтора после обрыва сети.
      sessionStorage.setItem(storageKey, JSON.stringify(operation))
      if (sessionStorage.getItem(storageKey) !== JSON.stringify(operation))
        throw new Error("Не удалось сохранить ключ повтора")
      setPending(operation)
      const response = await fetch("/api/payments/ledger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(operation),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok || !result?.success) {
        // 400 и 404 возвращаются до коммита или после отката транзакции.
        if (
          response.status === 400 ||
          response.status === 404 ||
          (response.status === 409 && result?.code !== "retry")
        ) {
          sessionStorage.removeItem(storageKey)
          setPending(null)
        }
        throw new Error(result?.error || "Нет подтверждения. Повторите с тем же ключом.")
      }
      sessionStorage.removeItem(storageKey)
      setPending(null)
      setAmount("")
      setReference("")
      setConfirmed(false)
      await reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Нет подтверждения. Повторите с тем же ключом.")
    } finally {
      flight.current = false
      setBusy(false)
    }
  }

  function eventId(): string | null {
    try {
      if (typeof crypto.randomUUID === "function") return crypto.randomUUID()
      return Array.from(crypto.getRandomValues(new Uint8Array(16)), (part) => part.toString(16).padStart(2, "0")).join(
        ""
      )
    } catch {
      setError("Не удалось создать безопасный ключ операции; запись не отправлена.")
      return null
    }
  }

  function submitPayment() {
    if (!confirmed) return setError("Подтвердите, что операция уже состоялась.")
    const cents = kopecks(amount)
    const date = new Date(occurred)
    if (!cents || !occurred || Number.isNaN(date.getTime())) return setError("Укажите сумму и дату операции.")
    const id = eventId()
    if (!id) return
    void send({
      action: kind,
      orderId,
      eventId: id,
      confirmed: true,
      amountKopecks: cents,
      occurredAt: date.toISOString(),
      reference: reference.trim(),
    })
  }

  function submitReview(action: "complete" | "reopen") {
    const text =
      action === "complete"
        ? "Подтвердить, что ВСЯ история платежей и возвратов сверена по документам?"
        : "Снова пометить историю как несверенную? Остаток станет неизвестным."
    if (!window.confirm(text)) return
    const id = eventId()
    if (id) void send({ action, orderId, eventId: id, confirmed: true })
  }

  function submitVoid(entry: Entry) {
    const reason = window
      .prompt("Укажите причину аннулирования ошибочной записи (от 3 символов). Это не перевод денег.")
      ?.trim()
    if (!reason) return
    if (reason.length < 3 || reason.length > 500) return setError("Укажите причину от 3 до 500 символов.")
    if (
      !window.confirm(
        "Аннулировать именно запись в программе? Деньги при этом не переводятся. Историю придётся сверить заново."
      )
    )
      return
    const id = eventId()
    if (id) void send({ action: "void", orderId, eventId: id, confirmed: true, targetEventId: entry.eventId, reason })
  }

  return (
    <section className="mt-4 space-y-3 rounded-xl border border-amber-500/50 p-4 text-sm" aria-label="Журнал расчётов">
      <h2 className="font-semibold">Журнал предоплат и возвратов</h2>
      <p>
        Это только запись уже совершённого платежа или возврата. Деньги программа не переводит. Остальные сводки пока
        этот журнал не учитывают.
      </p>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {pending && (
        <div className="space-y-2 rounded border border-amber-500/50 p-2">
          <p>Нет подтверждения операции {pending.eventId}. Повтор использует тот же ключ; сначала проверьте журнал.</p>
          <Button type="button" size="sm" disabled={busy} onClick={() => void send(pending)}>
            Повторить сохранение
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm("Отменить ожидание? Операция могла уже сохраниться. Проверьте журнал до нового ввода.")
              ) {
                sessionStorage.removeItem(storageKey)
                setPending(null)
                void reload()
              }
            }}
          >
            Снять ожидание после сверки
          </Button>
        </div>
      )}
      {data && (
        <>
          <p>
            История: <strong>{data.position.historyComplete ? "сверена" : "не сверена"}</strong>. Для старых заказов
            отметка «оплачен» не считается историей платежей.
          </p>
          <ul className="space-y-1">
            <li>Записано поступлений: {money(data.position.recordedPayments)}</li>
            <li>Записано возвратов: {money(data.position.recordedRefunds)}</li>
            <li>
              Осталось оплатить:{" "}
              {["cancelled", "rejected", "expired"].includes(normalizeOrderStatus(data.orderStatus) ?? "")
                ? "не применяется"
                : money(data.position.amountToPay)}
            </li>
            <li>
              Осталось вернуть при отмене:{" "}
              {normalizeOrderStatus(data.orderStatus) === "cancelled"
                ? money(data.position.refundDue)
                : "не применяется"}
            </li>
          </ul>
          <ul className="space-y-1">
            {data.entries.map((entry) => (
              <li key={entry.eventId}>
                {entry.kind === "payment" ? "Поступление" : "Возврат"}: {money(entry.amountKopecks)} ·{" "}
                {new Date(entry.occurredAt).toLocaleString("ru-RU")} {entry.reference && `· ${entry.reference}`}
                {entry.voidedAt ? (
                  <span className="text-destructive">
                    {" "}
                    · Аннулировано: {entry.voidReason} · {new Date(entry.voidedAt).toLocaleString("ru-RU")} ·{" "}
                    {entry.voidActorId}
                  </span>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy || !!pending || !storageReady}
                    onClick={() => submitVoid(entry)}
                  >
                    Аннулировать запись
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy || !!pending || !storageReady || data.position.historyComplete}
              onClick={() => submitReview("complete")}
            >
              История сверена
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy || !!pending || !storageReady || !data.position.historyComplete}
              onClick={() => submitReview("reopen")}
            >
              Повторная сверка
            </Button>
          </div>
          <fieldset disabled={busy || !!pending || !storageReady} className="space-y-2">
            <label className="block">
              Операция{" "}
              <select
                className="ml-2 rounded border bg-background p-2"
                value={kind}
                onChange={(event) => setKind(event.target.value as "payment" | "refund")}
              >
                <option value="payment">Получена предоплата / оплата</option>
                <option value="refund">Возврат уже выполнен</option>
              </select>
            </label>
            <label className="block">
              Сумма, ₽
              <Input
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder="Например, 30000,50"
                inputMode="decimal"
              />
            </label>
            <label className="block">
              Дата и время операции
              <Input type="datetime-local" value={occurred} onChange={(event) => setOccurred(event.target.value)} />
            </label>
            <label className="block">
              Номер документа (не реквизиты карты)
              <Input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={200} />
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
              Операция действительно выполнена и сверена с документом
            </label>
            <Button type="button" size="sm" onClick={submitPayment}>
              Зафиксировать операцию
            </Button>
          </fieldset>
        </>
      )}
    </section>
  )
}
