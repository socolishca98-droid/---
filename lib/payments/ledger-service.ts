// Сервис ручного журнала: записи не инициируют денежные переводы.
import {
  LedgerError,
  MAX_MONEY_KOPECKS,
  summarizePaymentPosition,
  summarizeLedger,
  validateLedgerAppend,
  type LedgerEntry,
} from "./ledger"

export type StoredLedgerEntry = LedgerEntry & {
  reference: string | null
  actorId: string
  recordedAt: string
  voidedAt?: string | null
  voidReason?: string | null
  voidActorId?: string | null
}

export type LedgerLockedOrder = {
  status: string
  priceRub: number | null
  agreedPriceRub: number | null
}

export type LedgerLockedState = { historyComplete: boolean }
export type LedgerReview = {
  eventId: string
  kind: "complete" | "reopen"
  actorId: string
  recordedAt: string
}

/**
 * Контракт адаптера: оба lock метода удерживают блокировки ДО КОММИТА.
 * lockOrder обязан проверять организацию из сессии, а не входящего тела.
 * insertEntry и bumpRevision должны исполняться в той же транзакции.
 */
export interface LedgerTransaction {
  lockOrder(organizationId: string, orderId: string): Promise<LedgerLockedOrder | null>
  lockOrCreateState(organizationId: string, orderId: string): Promise<LedgerLockedState>
  getState(organizationId: string, orderId: string): Promise<LedgerLockedState | null>
  listEntries(organizationId: string, orderId: string, limit: number): Promise<StoredLedgerEntry[]>
  insertEntry(organizationId: string, orderId: string, entry: StoredLedgerEntry): Promise<void>
  findVoid(
    organizationId: string,
    orderId: string,
    eventId: string
  ): Promise<{ targetEventId: string; reason: string } | null>
  insertVoid(
    organizationId: string,
    orderId: string,
    input: { eventId: string; targetEventId: string; reason: string; actorId: string; recordedAt: string }
  ): Promise<void>
  findReview(organizationId: string, orderId: string, eventId: string): Promise<LedgerReview | null>
  insertReview(organizationId: string, orderId: string, review: LedgerReview): Promise<void>
  setHistoryState(
    organizationId: string,
    orderId: string,
    complete: boolean,
    actorId: string,
    at: string
  ): Promise<void>
  bumpRevision(organizationId: string, orderId: string): Promise<void>
}

/** Сериализуемая транзакция с откатом при любом исключении. */
export interface LedgerStore {
  transaction<T>(work: (tx: LedgerTransaction) => Promise<T>): Promise<T>
}

export const MAX_LEDGER_ENTRIES = 1000

export type RecordLedgerInput = {
  /** Берутся из проверенной серверной сессии, никогда из JSON клиента. */
  organizationId: string
  actorId: string
  orderId: string
  eventId: string
  kind: "payment" | "refund"
  /** Строка целых копеек: не допускаем неточного JSON-числа. */
  amountKopecks: string
  occurredAt: string
  /** Необязательный номер документа/платежа, не реквизиты банковской карты. */
  reference?: string | null
}

export type LedgerPositionJson = {
  recordedPayments: string
  recordedRefunds: string
  recordedBalance: string
  refundDue: string | null
  contractKopecks: string | null
  amountToPay: string | null
  overpaid: string | null
  historyComplete: boolean
}

export type RecordLedgerResult = {
  duplicate: boolean
  position: LedgerPositionJson
}

function amountFromRubles(rubles: number | null): bigint | null {
  if (rubles === null) return null
  if (!Number.isSafeInteger(rubles) || rubles < 0)
    throw new LedgerError("invalid_order_amount", "Некорректная цена заказа")
  const result = BigInt(rubles) * BigInt(100)
  if (result > MAX_MONEY_KOPECKS) throw new LedgerError("invalid_order_amount", "Цена заказа слишком велика")
  return result
}

function jsonMoney(value: bigint | null): string | null {
  return value === null ? null : value.toString()
}

/**
 * Валидирует и фиксирует одну ручную операцию. Сам перевод НЕ выполняется.
 * Ключ повтора требует совпадения суммы, даты, вида и номера документа.
 */
export async function recordLedgerEntry(store: LedgerStore, input: RecordLedgerInput): Promise<RecordLedgerResult> {
  if (
    typeof input.organizationId !== "string" ||
    !input.organizationId ||
    typeof input.actorId !== "string" ||
    !input.actorId ||
    typeof input.orderId !== "string" ||
    !input.orderId
  ) {
    throw new LedgerError("invalid_context", "Не определены организация, сотрудник или заказ")
  }
  if (typeof input.amountKopecks !== "string" || !/^[1-9]\d{0,15}$/.test(input.amountKopecks)) {
    throw new LedgerError("invalid_amount", "Укажите положительную сумму целым числом копеек")
  }
  const amountKopecks = BigInt(input.amountKopecks)
  if (amountKopecks > MAX_MONEY_KOPECKS) throw new LedgerError("invalid_amount", "Сумма слишком велика")
  if (input.reference !== null && input.reference !== undefined && typeof input.reference !== "string") {
    throw new LedgerError("invalid_reference", "Некорректный номер документа")
  }
  const reference = input.reference?.trim() || null
  if (reference && reference.length > 200) throw new LedgerError("invalid_reference", "Слишком длинный номер документа")
  const entry: LedgerEntry = {
    eventId: input.eventId,
    kind: input.kind,
    amountKopecks,
    occurredAt: input.occurredAt,
  }

  return store.transaction(async (tx) => {
    const order = await tx.lockOrder(input.organizationId, input.orderId)
    if (!order) throw new LedgerError("order_not_found", "Заказ не найден")
    const state = await tx.lockOrCreateState(input.organizationId, input.orderId)
    const entries = await tx.listEntries(input.organizationId, input.orderId, MAX_LEDGER_ENTRIES + 1)
    if (entries.length > MAX_LEDGER_ENTRIES) {
      throw new LedgerError("too_many_entries", "История слишком велика для расчёта: обратитесь к администратору")
    }
    const activeEntries = entries.filter((existing) => !existing.voidedAt)
    const previous = entries.find((existing) => existing.eventId === entry.eventId)
    if (previous && previous.reference !== reference) {
      throw new LedgerError("idempotency_conflict", "Ключ уже используется с другим номером документа")
    }
    if (
      previous?.voidedAt &&
      (previous.kind !== entry.kind ||
        previous.amountKopecks !== entry.amountKopecks ||
        previous.occurredAt !== entry.occurredAt)
    ) {
      throw new LedgerError("idempotency_conflict", "Ключ уже используется для другой операции")
    }
    const result = previous?.voidedAt
      ? { duplicate: true }
      : validateLedgerAppend({
          entries: activeEntries,
          entry,
          orderStatus: order.status,
          historyComplete: state.historyComplete,
        })
    if (!result.duplicate) {
      if (entries.length >= MAX_LEDGER_ENTRIES) {
        throw new LedgerError("too_many_entries", "Достигнут лимит операций по заказу")
      }
      await tx.insertEntry(input.organizationId, input.orderId, {
        ...entry,
        reference,
        actorId: input.actorId,
        recordedAt: new Date().toISOString(),
      })
      await tx.bumpRevision(input.organizationId, input.orderId)
    }
    const position = summarizePaymentPosition({
      entries: result.duplicate ? activeEntries : [...activeEntries, entry],
      orderStatus: order.status,
      historyComplete: state.historyComplete,
      contractKopecks: amountFromRubles(order.agreedPriceRub ?? order.priceRub),
    })
    return {
      duplicate: result.duplicate,
      position: {
        recordedPayments: position.recordedPayments.toString(),
        recordedRefunds: position.recordedRefunds.toString(),
        recordedBalance: position.recordedBalance.toString(),
        refundDue: jsonMoney(position.refundDue),
        contractKopecks: jsonMoney(position.contractKopecks),
        amountToPay: jsonMoney(position.amountToPay),
        overpaid: jsonMoney(position.overpaid),
        historyComplete: position.historyComplete,
      },
    }
  })
}

/** Явная сверка истории или её повторное открытие. Никаких предположений из isPaid. */
export async function reviewLedgerHistory(
  store: LedgerStore,
  input: {
    organizationId: string
    actorId: string
    orderId: string
    eventId: string
    kind: "complete" | "reopen"
    /** Пользователь подтвердил, что проверил платёжные документы. */
    confirmed: boolean
  }
): Promise<{ duplicate: boolean; historyComplete: boolean }> {
  if (
    typeof input.organizationId !== "string" ||
    !input.organizationId ||
    typeof input.actorId !== "string" ||
    !input.actorId ||
    typeof input.orderId !== "string" ||
    !input.orderId
  )
    throw new LedgerError("invalid_context", "Не определены организация, сотрудник или заказ")
  if (typeof input.eventId !== "string" || !/^[a-zA-Z0-9_-]{8,128}$/.test(input.eventId)) {
    throw new LedgerError("invalid_event_id", "Некорректный идентификатор сверки")
  }
  if (input.kind !== "complete" && input.kind !== "reopen")
    throw new LedgerError("invalid_kind", "Некорректная операция сверки")
  if (input.confirmed !== true) throw new LedgerError("confirmation_required", "Необходимо подтвердить проверку")
  return store.transaction(async (tx) => {
    const order = await tx.lockOrder(input.organizationId, input.orderId)
    if (!order) throw new LedgerError("order_not_found", "Заказ не найден")
    const state = await tx.lockOrCreateState(input.organizationId, input.orderId)
    const previous = await tx.findReview(input.organizationId, input.orderId, input.eventId)
    if (previous) {
      if (previous.kind !== input.kind)
        throw new LedgerError("idempotency_conflict", "Ключ уже использован для другого действия")
      return { duplicate: true, historyComplete: state.historyComplete }
    }
    const complete = input.kind === "complete"
    if (state.historyComplete === complete)
      throw new LedgerError("unchanged_review", "История уже находится в этом состоянии")
    if (complete) {
      const entries = await tx.listEntries(input.organizationId, input.orderId, MAX_LEDGER_ENTRIES + 1)
      if (entries.length > MAX_LEDGER_ENTRIES) throw new LedgerError("too_many_entries", "История слишком велика")
      // Перед отметкой о сверке не позволяем подтвердить повреждённый журнал.
      summarizeLedger({
        entries: entries.filter((entry) => !entry.voidedAt),
        orderStatus: order.status,
        historyComplete: false,
      })
    }
    const now = new Date().toISOString()
    await tx.insertReview(input.organizationId, input.orderId, {
      eventId: input.eventId,
      kind: input.kind,
      actorId: input.actorId,
      recordedAt: now,
    })
    await tx.setHistoryState(input.organizationId, input.orderId, complete, input.actorId, now)
    await tx.bumpRevision(input.organizationId, input.orderId)
    return { duplicate: false, historyComplete: complete }
  })
}

/** Чтение не создаёт запись и не считает несверенную историю нулём. */
export async function readLedger(store: LedgerStore, organizationId: string, orderId: string) {
  if (!organizationId || !orderId) throw new LedgerError("invalid_context", "Не указана организация или заказ")
  return store.transaction(async (tx) => {
    const order = await tx.lockOrder(organizationId, orderId)
    if (!order) throw new LedgerError("order_not_found", "Заказ не найден")
    const state = await tx.getState(organizationId, orderId)
    const entries = state ? await tx.listEntries(organizationId, orderId, MAX_LEDGER_ENTRIES + 1) : []
    if (entries.length > MAX_LEDGER_ENTRIES) throw new LedgerError("too_many_entries", "История слишком велика")
    const position = summarizePaymentPosition({
      entries: entries.filter((entry) => !entry.voidedAt),
      orderStatus: order.status,
      historyComplete: state?.historyComplete ?? false,
      contractKopecks: amountFromRubles(order.agreedPriceRub ?? order.priceRub),
    })
    return {
      orderStatus: order.status,
      position: {
        recordedPayments: position.recordedPayments.toString(),
        recordedRefunds: position.recordedRefunds.toString(),
        recordedBalance: position.recordedBalance.toString(),
        refundDue: jsonMoney(position.refundDue),
        contractKopecks: jsonMoney(position.contractKopecks),
        amountToPay: jsonMoney(position.amountToPay),
        overpaid: jsonMoney(position.overpaid),
        historyComplete: position.historyComplete,
      },
      entries: entries.map((entry) => ({ ...entry, amountKopecks: entry.amountKopecks.toString() })),
    }
  })
}

/** Аннулирует ошибочную запись; это исправление учёта, не денежный возврат. */
export async function voidLedgerEntry(
  store: LedgerStore,
  input: {
    organizationId: string
    actorId: string
    orderId: string
    eventId: string
    targetEventId: string
    reason: string
    confirmed: boolean
  }
): Promise<{ duplicate: boolean }> {
  if (!input.organizationId || !input.actorId || !input.orderId)
    throw new LedgerError("invalid_context", "Не определены организация, сотрудник или заказ")
  if (
    typeof input.eventId !== "string" ||
    !/^[a-zA-Z0-9_-]{8,128}$/.test(input.eventId) ||
    typeof input.targetEventId !== "string" ||
    !/^[a-zA-Z0-9_-]{8,128}$/.test(input.targetEventId)
  ) {
    throw new LedgerError("invalid_event_id", "Некорректный идентификатор операции")
  }
  const reason = typeof input.reason === "string" ? input.reason.trim() : ""
  if (reason.length < 3 || reason.length > 500)
    throw new LedgerError("invalid_reason", "Укажите причину от 3 до 500 символов")
  if (input.confirmed !== true) throw new LedgerError("confirmation_required", "Подтвердите исправление")
  return store.transaction(async (tx) => {
    const order = await tx.lockOrder(input.organizationId, input.orderId)
    if (!order) throw new LedgerError("order_not_found", "Заказ не найден")
    const state = await tx.getState(input.organizationId, input.orderId)
    if (!state) throw new LedgerError("entry_not_found", "Запись не найдена")
    const prior = await tx.findVoid(input.organizationId, input.orderId, input.eventId)
    if (prior) {
      if (prior.targetEventId !== input.targetEventId || prior.reason !== reason)
        throw new LedgerError("idempotency_conflict", "Ключ уже используется для другого исправления")
      return { duplicate: true }
    }
    const entries = await tx.listEntries(input.organizationId, input.orderId, MAX_LEDGER_ENTRIES + 1)
    if (entries.length > MAX_LEDGER_ENTRIES) throw new LedgerError("too_many_entries", "История слишком велика")
    const target = entries.find((entry) => entry.eventId === input.targetEventId)
    if (!target) throw new LedgerError("entry_not_found", "Запись не найдена")
    if (target.voidedAt) throw new LedgerError("already_voided", "Запись уже аннулирована")
    const remaining = entries.filter((entry) => !entry.voidedAt && entry.eventId !== target.eventId)
    try {
      summarizeLedger({ entries: remaining, orderStatus: order.status, historyComplete: false })
    } catch (error) {
      if (error instanceof LedgerError && error.code === "invalid_balance")
        throw new LedgerError(
          "void_breaks_balance",
          "Сначала исправьте зависимые возвраты: после аннулирования возвратов стало бы больше поступлений"
        )
      throw error
    }
    const now = new Date().toISOString()
    await tx.insertVoid(input.organizationId, input.orderId, {
      eventId: input.eventId,
      targetEventId: input.targetEventId,
      reason,
      actorId: input.actorId,
      recordedAt: now,
    })
    if (state.historyComplete) {
      await tx.insertReview(input.organizationId, input.orderId, {
        eventId: input.eventId,
        kind: "reopen",
        actorId: input.actorId,
        recordedAt: now,
      })
      await tx.setHistoryState(input.organizationId, input.orderId, false, input.actorId, now)
    }
    await tx.bumpRevision(input.organizationId, input.orderId)
    return { duplicate: false }
  })
}
