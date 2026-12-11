"use client"

// Журнал хранит операции отдельно от старых отметок оплаты и сводок.
import { useCallback, useEffect, useRef, useState } from "react"
import { ChevronRight, WalletCards, X } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogClose,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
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
  const [open, setOpen] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [error, setError] = useState("")
  const [storageError, setStorageError] = useState("")
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [storageReady, setStorageReady] = useState(false)
  const [kind, setKind] = useState<"payment" | "refund">("payment")
  const [amount, setAmount] = useState("")
  const [occurred, setOccurred] = useState("")
  const [reference, setReference] = useState("")
  const [confirmed, setConfirmed] = useState(false)
  const flight = useRef(false)
  const loadVersion = useRef(0)
  const storageKey = `payment-ledger-pending:${orderId}`

  const reload = useCallback(async () => {
    const version = ++loadVersion.current
    setData(null)
    try {
      const response = await fetch(`/api/payments/ledger?orderId=${encodeURIComponent(orderId)}`, { cache: "no-store" })
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.error || "Не удалось загрузить журнал")
      if (version === loadVersion.current) setData(body)
    } catch (err) {
      if (version !== loadVersion.current) return
      setData(null)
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
        setStorageError("Хранилище недоступно: запись операций отключена, чтобы не создать дубликат.")
      }
      void reload()
    })
    return () => {
      active = false
    }
  }, [orderId, storageKey, reload])

  useEffect(() => {
    if (window.location.hash !== "#payment-ledger") return
    let active = true
    void Promise.resolve().then(() => {
      if (!active) return
      document.getElementById("payment-ledger")?.scrollIntoView({ block: "center" })
      setOpen(true)
    })
    return () => {
      active = false
    }
  }, [orderId])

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
      if (operation.action === "payment" || operation.action === "refund") setFormOpen(false)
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

  const cancelled = data && normalizeOrderStatus(data.orderStatus) === "cancelled"
  const refundAttention = cancelled && (data.position.refundDue === null || BigInt(data.position.refundDue) > BigInt(0))

  return (
    <section id="payment-ledger" className="mt-2 scroll-mt-24" aria-label="Платежи по заказу">
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (next) {
            setError("")
            void reload()
          }
        }}
      >
        <DialogTrigger asChild>
          <button
            type="button"
            className="flex min-h-[56px] w-full items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-2.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <WalletCards className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-foreground">Платежи и возвраты</span>
              <span
                className={`block text-xs ${pending || error || storageError || refundAttention ? "text-amber-500" : "text-muted-foreground"}`}
              >
                {pending
                  ? "Операция ожидает подтверждения"
                  : storageError
                    ? "Запись временно недоступна"
                    : error
                      ? data
                        ? "Проверьте журнал"
                        : "Не удалось загрузить журнал"
                      : refundAttention
                        ? "Проверьте возврат"
                        : data
                          ? data.entries.length
                            ? `Записей в истории: ${data.entries.length}`
                            : "Записей пока нет"
                          : "Открыть журнал"}
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        </DialogTrigger>
        <DialogContent showCloseButton={false} className="gap-4 p-4 sm:p-6">
          <DialogClose
            className="absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Закрыть"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </DialogClose>
          <DialogHeader className="pr-7 text-left">
            <DialogTitle>Платежи и возвраты</DialogTitle>
            <DialogDescription>
              Записывайте только уже выполненные операции. Программа не переводит деньги.
            </DialogDescription>
          </DialogHeader>
          {storageError && (
            <p role="alert" className="text-sm text-destructive">
              {storageError}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {pending && (
            <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              <p>Нет подтверждения операции {pending.eventId}. Проверьте журнал: повтор использует тот же ключ.</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={busy || !storageReady} onClick={() => void send(pending)}>
                  Повторить сохранение
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Отменить ожидание? Операция могла уже сохраниться. Проверьте журнал до нового ввода."
                      )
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
            </div>
          )}
          {!data && (
            <div className="text-sm text-muted-foreground">
              {error ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setError("")
                    void reload()
                  }}
                >
                  Попробовать снова
                </Button>
              ) : (
                "Загружаем журнал…"
              )}
            </div>
          )}
          {data && (
            <>
              <div className="rounded-xl border border-border bg-card p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium">
                    История {data.position.historyComplete ? "сверена" : "не сверена"}
                  </span>
                  <span className="text-muted-foreground">Только записанные операции</span>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">Поступило</dt>
                    <dd className="mt-1 break-words font-semibold tabular-nums [overflow-wrap:anywhere]">
                      {money(data.position.recordedPayments)}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">Возвращено</dt>
                    <dd className="mt-1 break-words font-semibold tabular-nums [overflow-wrap:anywhere]">
                      {money(data.position.recordedRefunds)}
                    </dd>
                  </div>
                </dl>
                <div className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">
                  {["cancelled", "rejected", "expired"].includes(
                    normalizeOrderStatus(data.orderStatus) ?? ""
                  ) ? null : (
                    <p>Осталось оплатить: {money(data.position.amountToPay)}</p>
                  )}
                  {cancelled && <p className="mt-1">Осталось вернуть при отмене: {money(data.position.refundDue)}</p>}
                  {!data.position.historyComplete && (
                    <p className="mt-1">
                      Остаток неизвестен, пока история не сверена по документам. Отметка «оплачен» не подтверждает
                      сумму.
                    </p>
                  )}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="justify-self-start"
                disabled={busy || !!pending || !storageReady}
                onClick={() => submitReview(data.position.historyComplete ? "reopen" : "complete")}
              >
                {data.position.historyComplete ? "Пометить как несверенную" : "Отметить историю сверенной"}
              </Button>
              {!formOpen ? (
                <Button
                  type="button"
                  className="justify-self-start"
                  disabled={busy || !!pending || !storageReady}
                  onClick={() => setFormOpen(true)}
                >
                  Добавить операцию
                </Button>
              ) : (
                <fieldset
                  disabled={busy || !!pending || !storageReady}
                  className="min-w-0 space-y-3 rounded-xl border border-border p-3"
                >
                  <legend className="px-1 text-sm font-semibold">Новая операция</legend>
                  <label className="block space-y-1 text-sm">
                    <span>Операция</span>
                    <select
                      className="min-h-11 w-full min-w-0 rounded-md border border-border bg-secondary px-3 text-sm text-foreground"
                      value={kind}
                      onChange={(event) => setKind(event.target.value as "payment" | "refund")}
                    >
                      <option value="payment">Получена предоплата / оплата</option>
                      <option value="refund">Возврат уже выполнен</option>
                    </select>
                  </label>
                  <label className="block space-y-1 text-sm">
                    <span>Сумма, ₽</span>
                    <Input
                      className="h-11 border-border bg-secondary text-foreground"
                      value={amount}
                      onChange={(event) => setAmount(event.target.value)}
                      placeholder="Например, 30000,50"
                      inputMode="decimal"
                    />
                  </label>
                  <label className="block space-y-1 text-sm">
                    <span>Дата и время операции</span>
                    <Input
                      className="h-11 min-w-0 max-w-full border-border bg-secondary text-foreground [color-scheme:dark]"
                      type="datetime-local"
                      value={occurred}
                      onChange={(event) => setOccurred(event.target.value)}
                    />
                  </label>
                  <label className="block space-y-1 text-sm">
                    <span>Номер документа (не реквизиты карты)</span>
                    <Input
                      className="h-11 border-border bg-secondary text-foreground"
                      value={reference}
                      onChange={(event) => setReference(event.target.value)}
                      maxLength={200}
                    />
                  </label>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      className="mt-0.5 h-4 w-4 shrink-0"
                      type="checkbox"
                      checked={confirmed}
                      onChange={(event) => setConfirmed(event.target.checked)}
                    />
                    Операция действительно выполнена и сверена с документом
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" onClick={submitPayment}>
                      Зафиксировать операцию
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setFormOpen(false)}>
                      Свернуть
                    </Button>
                  </div>
                </fieldset>
              )}
              {data.entries.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">История операций</h3>
                  <ul className="space-y-2">
                    {data.entries.map((entry) => (
                      <li key={entry.eventId} className="rounded-xl border border-border p-3 text-sm">
                        <div className="flex flex-wrap justify-between gap-2">
                          <strong>{entry.kind === "payment" ? "Поступление" : "Возврат"}</strong>
                          <span className="break-words font-semibold tabular-nums [overflow-wrap:anywhere]">
                            {money(entry.amountKopecks)}
                          </span>
                        </div>
                        <p className="mt-1 break-words text-xs text-muted-foreground">
                          {new Date(entry.occurredAt).toLocaleString("ru-RU")}{" "}
                          {entry.reference && `· ${entry.reference}`}
                        </p>
                        {entry.voidedAt ? (
                          <p className="mt-1 break-words text-xs text-destructive">
                            Аннулировано: {entry.voidReason} · {new Date(entry.voidedAt).toLocaleString("ru-RU")} ·{" "}
                            {entry.voidActorId}
                          </p>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="mt-1 -ml-2"
                            disabled={busy || !!pending || !storageReady}
                            onClick={() => submitVoid(entry)}
                          >
                            Аннулировать запись
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-xs leading-relaxed text-muted-foreground">
                Другие сводки пока не учитывают этот журнал. Сверяйте остатки с документами.
              </p>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
