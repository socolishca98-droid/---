// Независимые правила нового журнала оплат. Пока не подключены к API/БД:
// старая отметка isPaid не содержит ни суммы, ни истории возвратов.
import { normalizeOrderStatus } from "../orders/stages"

/** API и БД должны хранить целое количество копеек без потери точности. */
export const MAX_MONEY_KOPECKS = BigInt("9007199254740991")

export type LedgerEntry = {
  /** Идемпотентный ключ действия, сохранённый до первого запроса. */
  eventId: string
  kind: "payment" | "refund"
  amountKopecks: bigint
  /** Дата реального платежа/возврата, а не время записи в программу. */
  occurredAt: string
}

export type LedgerSummary = {
  recordedPayments: bigint
  recordedRefunds: bigint
  recordedBalance: bigint
  /** null означает «неизвестно или неприменимо», а не нулевой долг. */
  refundDue: bigint | null
  historyComplete: boolean
}

export class LedgerError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message)
    this.name = "LedgerError"
  }
}

function validateEntry(entry: LedgerEntry): void {
  if (typeof entry.eventId !== "string" || !/^[a-zA-Z0-9_-]{8,128}$/.test(entry.eventId)) {
    throw new LedgerError("invalid_event_id", "Некорректный идентификатор операции")
  }
  if (entry.kind !== "payment" && entry.kind !== "refund") {
    throw new LedgerError("invalid_kind", "Неизвестный вид операции")
  }
  if (
    typeof entry.amountKopecks !== "bigint" ||
    entry.amountKopecks <= BigInt(0) ||
    entry.amountKopecks > MAX_MONEY_KOPECKS
  ) {
    throw new LedgerError("invalid_amount", "Сумма должна быть положительным целым числом копеек")
  }
  if (typeof entry.occurredAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.occurredAt)) {
    throw new LedgerError("invalid_date", "Дата операции должна быть UTC в формате ISO")
  }
  const parsed = new Date(entry.occurredAt)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== entry.occurredAt) {
    throw new LedgerError("invalid_date", "Некорректная дата операции")
  }
}

/** Суммы журнала известны; полнота старой истории должна подтверждаться отдельно. */
export function summarizeLedger(params: {
  entries: readonly LedgerEntry[]
  orderStatus: string | null | undefined
  historyComplete: boolean
}): LedgerSummary {
  let recordedPayments = BigInt(0)
  let recordedRefunds = BigInt(0)
  const ids = new Set<string>()
  for (const entry of params.entries) {
    validateEntry(entry)
    if (ids.has(entry.eventId)) throw new LedgerError("duplicate_event", "Повтор операции в журнале")
    ids.add(entry.eventId)
    if (entry.kind === "payment") recordedPayments += entry.amountKopecks
    else recordedRefunds += entry.amountKopecks
    if (recordedPayments > MAX_MONEY_KOPECKS || recordedRefunds > MAX_MONEY_KOPECKS) {
      throw new LedgerError("amount_overflow", "Сумма операций превышает допустимую")
    }
  }
  if (recordedRefunds > recordedPayments) {
    throw new LedgerError("invalid_balance", "Зафиксированных возвратов больше, чем полученных оплат")
  }
  const recordedBalance = recordedPayments - recordedRefunds
  const isCancelled = normalizeOrderStatus(params.orderStatus) === "cancelled"
  return {
    recordedPayments,
    recordedRefunds,
    recordedBalance,
    refundDue: isCancelled && params.historyComplete ? recordedBalance : null,
    historyComplete: params.historyComplete,
  }
}

/**
 * Проверка перед сохранением. Её и запись обязательно выполнять в одной
 * сериализуемой транзакции; эта чистая функция сама не предотвращает гонки.
 */
export function validateLedgerAppend(params: {
  entries: readonly LedgerEntry[]
  entry: LedgerEntry
  orderStatus: string | null | undefined
  historyComplete: boolean
}): { duplicate: boolean; summary: LedgerSummary } {
  validateEntry(params.entry)
  const existing = params.entries.find((entry) => entry.eventId === params.entry.eventId)
  if (existing) {
    if (
      existing.kind !== params.entry.kind ||
      existing.amountKopecks !== params.entry.amountKopecks ||
      existing.occurredAt !== params.entry.occurredAt
    ) {
      throw new LedgerError("idempotency_conflict", "Ключ уже используется для другой операции")
    }
    return { duplicate: true, summary: summarizeLedger(params) }
  }
  if (params.entry.kind === "refund") {
    if (normalizeOrderStatus(params.orderStatus) !== "cancelled") {
      throw new LedgerError("not_cancelled", "Возврат по отмене можно отметить только для отменённого заказа")
    }
    const current = summarizeLedger(params)
    if (params.entry.amountKopecks > current.recordedBalance) {
      throw new LedgerError("refund_exceeds_recorded", "Возврат превышает сумму подтверждённых оплат в журнале")
    }
  }
  return {
    duplicate: false,
    summary: summarizeLedger({ ...params, entries: [...params.entries, params.entry] }),
  }
}

export type PaymentPosition = LedgerSummary & {
  contractKopecks: bigint | null
  /** null: цена или история неизвестна либо оплата заказа не требуется. */
  amountToPay: bigint | null
  /** Для действующего заказа: переплата по подтверждённой полной истории. */
  overpaid: bigint | null
}

/** Вычисляет остаток только по подтверждённой полной истории, не по флагу isPaid. */
export function summarizePaymentPosition(params: {
  entries: readonly LedgerEntry[]
  orderStatus: string | null | undefined
  historyComplete: boolean
  contractKopecks: bigint | null
}): PaymentPosition {
  const amount = params.contractKopecks
  if (amount !== null && (typeof amount !== "bigint" || amount < BigInt(0) || amount > MAX_MONEY_KOPECKS)) {
    throw new LedgerError("invalid_contract_amount", "Некорректная цена заказа")
  }
  const summary = summarizeLedger(params)
  const status = normalizeOrderStatus(params.orderStatus)
  const nonPayable = status === "cancelled" || status === "rejected" || status === "expired"
  if (!params.historyComplete || amount === null || status === null || nonPayable) {
    return { ...summary, contractKopecks: amount, amountToPay: null, overpaid: null }
  }
  const difference = amount - summary.recordedBalance
  return {
    ...summary,
    contractKopecks: amount,
    amountToPay: difference > BigInt(0) ? difference : BigInt(0),
    overpaid: difference < BigInt(0) ? -difference : BigInt(0),
  }
}
