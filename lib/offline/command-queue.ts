// lib/offline/command-queue.ts
//
// Очередь команд водителя на случай отсутствия сети (задача: офлайн-режим).
//
// Зачем: водитель нажимает «Выгрузка завершена» там, где связи нет — на
// площадке, в подвале, на трассе. Без очереди запрос падал, отметка терялась,
// и водитель либо жал кнопку по кругу, либо довозил рейс по памяти. Здесь
// команда кладётся в IndexedDB (не в localStorage: там только строки и ~5 МБ)
// и уходит на сервер сама, как только связь вернулась.
//
// Почему тот же паттерн, что и у очереди фото (lib/offline/photo-queue.ts):
// очередь — это обещание водителю, а обещания проверяются тестами. Логика
// отделена от браузера: очередь принимает хранилище и функцию отправки,
// поэтому поведение проверяется без IndexedDB и сервера
// (tests/command-queue.test.mjs).
//
// Про честность: команда НЕ считается выполненной, пока сервер не ответил
// успехом. Время выполнения на этапе (applyMark) — момент нажатия водителем,
// он передаётся в clientIssuedAt: иначе отметка «Выгрузка завершена в 14:00»,
// досланная в 14:40, превратилась бы в «14:40» и исказила статистику ETA.
//
// Про безвозвратные отказы: если сервер осознанно отклонил команду (4xx —
// этап уже закрыт, рейс завершён), повторять её бесполезно — она уходит из
// очереди и попадает в onRejected, чтобы экран честно показал причину.
// Ошибки сети и 5xx — временные, команда остаётся и уходит с задержкой.

export type QueuedCommand = {
  /** id события: он же clientEventId — сервер дедуплицирует по нему повторы */
  id: string
  routeId: string
  command: string
  note: string | null
  stageIndex: number | null
  /** Момент нажатия водителем (ISO). Уходит на сервер как clientIssuedAt;
   *  для прямого живого тапа не отправляется вовсе — сервер берёт своё время */
  clientIssuedAt?: string
  createdAt: number
  attempts: number
  lastAttemptAt: number | null
  status: "pending" | "sending"
  lastError: string | null
}

export type NewQueuedCommand = {
  /** Свой clientEventId — для досылки команды, которую сервер мог, но не успел
   *  принять при живом тапе (ответ потерялся). Иначе id создастся очередью */
  id?: string
  routeId: string
  command: string
  note?: string | null
  stageIndex?: number | null
  /**
   * Момент неудачной попытки, если команду кладут в очередь после прямой
   * отправки. Тогда очередь не бьёт в сеть сразу же второй раз.
   */
  attemptedAt?: number | null
  initialError?: string | null
}

export type CommandSuccess = { ok: true; message?: string; duplicate?: boolean }
export type CommandFailure = {
  ok: false
  error: string
  /** true — сервер осознанно отклонил (4xx); повторять бессмысленно */
  permanent?: boolean
}
export type CommandResult = CommandSuccess | CommandFailure

export type QueueStorage = {
  list(): Promise<QueuedCommand[]>
  put(item: QueuedCommand): Promise<void>
  remove(id: string): Promise<void>
}

export type CommandQueueOptions = {
  storage: QueueStorage
  send: (item: QueuedCommand) => Promise<CommandResult>
  now?: () => number
  /** Идентификатор для новых записей (в тестах — предсказуемый) */
  createId?: () => string
  /** Пауза перед повторной попыткой: по умолчанию 15 сек × 2^n, но не больше 5 минут */
  retryDelayMs?: (attempts: number) => number
}

const MAX_BACKOFF_MS = 5 * 60 * 1000

function defaultRetryDelay(attempts: number): number {
  return Math.min(15_000 * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS)
}

function defaultCreateId(): string {
  const random = Math.random().toString(36).slice(2, 8)
  return `cmd-${Date.now().toString(36)}-${random}`
}

export type CommandQueue = {
  /** Положить команду в очередь и вернуть запись */
  enqueue(command: NewQueuedCommand): Promise<QueuedCommand>
  /** Отправить всё, что ждёт (учитывая задержку между попытками) */
  process(): Promise<{ sent: number; pending: number; failed: number; rejected: number }>
  /** Что лежит в очереди (сначала старые) */
  list(): Promise<QueuedCommand[]>
  pendingCount(): Promise<number>
  /** Удалить запись вручную (водитель отменил действие) */
  remove(id: string): Promise<void>
  /** Очистить всё: выход из аккаунта или смена водителя */
  clear(): Promise<void>
  /** Подписка на изменения: возвращает функцию отписки */
  subscribe(listener: (items: QueuedCommand[]) => void): () => void
  /** Ушедшие успешно — чтобы экран показал «команда отправлена» и обновился */
  onSent(listener: (item: QueuedCommand, result: CommandSuccess) => void): () => void
  /** Безвозвратно отклонённые сервером — чтобы экран показал причину */
  onRejected(listener: (item: QueuedCommand, result: CommandFailure) => void): () => void
}

export function createCommandQueue(options: CommandQueueOptions): CommandQueue {
  const {
    storage,
    send,
    now = () => Date.now(),
    createId = defaultCreateId,
    retryDelayMs = defaultRetryDelay,
  } = options

  const listeners = new Set<(items: QueuedCommand[]) => void>()
  const sentListeners = new Set<(item: QueuedCommand, result: CommandSuccess) => void>()
  const rejectedListeners = new Set<(item: QueuedCommand, result: CommandFailure) => void>()

  let inFlight: Promise<{ sent: number; pending: number; failed: number; rejected: number }> | null = null

  async function snapshot(): Promise<QueuedCommand[]> {
    const items = await storage.list()
    return items.sort((a, b) => a.createdAt - b.createdAt)
  }

  async function notify(): Promise<void> {
    const items = await snapshot()
    for (const listener of listeners) listener(items)
  }

  async function enqueue(command: NewQueuedCommand): Promise<QueuedCommand> {
    const created = now()
    const item: QueuedCommand = {
      id: command.id ?? createId(),
      routeId: command.routeId,
      command: command.command,
      note: command.note ?? null,
      stageIndex: command.stageIndex ?? null,
      // Время нажатия, а не время постановки в очередь: если команду положили
      // в очередь после прямой неудачной попытки, нажатие всё равно раньше
      clientIssuedAt: new Date(command.attemptedAt ?? created).toISOString(),
      createdAt: created,
      attempts: command.attemptedAt ? 1 : 0,
      lastAttemptAt: command.attemptedAt ?? null,
      status: "pending",
      lastError: command.initialError ?? null,
    }

    await storage.put(item)
    await notify()
    return item
  }

  function isReady(item: QueuedCommand, time: number): boolean {
    // Первая попытка — сразу, дальше с задержкой: сеть могла ещё не вернуться
    if (!item.lastAttemptAt) return true
    return time - item.lastAttemptAt >= retryDelayMs(item.attempts)
  }

  async function sendItem(item: QueuedCommand, time: number): Promise<"sent" | "retry" | "rejected"> {
    await storage.put({ ...item, status: "sending", lastAttemptAt: time })

    let result: CommandResult
    try {
      result = await send(item)
    } catch (error) {
      result = {
        ok: false,
        error: error instanceof Error ? error.message : "не удалось отправить команду",
      }
    }

    if (result.ok) {
      await storage.remove(item.id)
      for (const listener of sentListeners) listener(item, result)
      await notify()
      return "sent"
    }

    if (result.permanent) {
      // Сервер осознанно отклонил: ретрай только создаст дубли в истории
      await storage.remove(item.id)
      for (const listener of rejectedListeners) listener(item, result)
      await notify()
      return "rejected"
    }

    // Команда остаётся в очереди: водитель не должен нажимать кнопку заново
    await storage.put({
      ...item,
      status: "pending",
      attempts: item.attempts + 1,
      lastAttemptAt: time,
      lastError: result.error,
    })
    await notify()
    return "retry"
  }

  async function process(): Promise<{ sent: number; pending: number; failed: number; rejected: number }> {
    // Параллельные вызовы (онлайн-событие + нажатие кнопки) не должны слать одно и то же дважды
    if (inFlight) return inFlight

    inFlight = (async () => {
      const time = now()
      const items = (await snapshot()).filter((item) => item.status === "pending")

      let sent = 0
      let failed = 0
      let rejected = 0

      for (const item of items) {
        if (!isReady(item, time)) continue
        const outcome = await sendItem(item, time)
        if (outcome === "sent") sent += 1
        else if (outcome === "rejected") rejected += 1
        else failed += 1
      }

      const rest = await snapshot()
      return { sent, pending: rest.length, failed, rejected }
    })()

    try {
      return await inFlight
    } finally {
      inFlight = null
    }
  }

  async function pendingCount(): Promise<number> {
    return (await snapshot()).length
  }

  async function remove(id: string): Promise<void> {
    await storage.remove(id)
    await notify()
  }

  async function clear(): Promise<void> {
    const items = await snapshot()
    for (const item of items) await storage.remove(item.id)
    await notify()
  }

  return {
    enqueue,
    process,
    list: snapshot,
    pendingCount,
    remove,
    clear,
    subscribe(listener) {
      listeners.add(listener)
      void notify()
      return () => listeners.delete(listener)
    },
    onSent(listener) {
      sentListeners.add(listener)
      return () => {
        sentListeners.delete(listener)
      }
    },
    onRejected(listener) {
      rejectedListeners.add(listener)
      return () => {
        rejectedListeners.delete(listener)
      }
    },
  }
}

/** Хранилище в памяти — для тестов и для серверного рендера. */
export function createMemoryStorage(initial: QueuedCommand[] = []): QueueStorage {
  const items = new Map<string, QueuedCommand>()
  for (const item of initial) items.set(item.id, item)

  return {
    async list() {
      return Array.from(items.values()).map((item) => ({ ...item }))
    },
    async put(item) {
      items.set(item.id, { ...item })
    },
    async remove(id) {
      items.delete(id)
    },
  }
}

// ---------------------------------------------------------------------------
// Браузерная часть: IndexedDB и отправка на сервер
// ---------------------------------------------------------------------------

const DB_NAME = "loginex-offline"
const DB_STORE = "command-queue"
const DB_VERSION = 2

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onupgradeneeded = () => {
      const db = request.result
      // Версия повышается с 1 до 2: v1 умел только store очереди фото,
      // v2 добавляет store команд. Существующие фото не трогаем.
      if (!db.objectStoreNames.contains("photo-queue")) {
        db.createObjectStore("photo-queue", { keyPath: "id" })
      }
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE, { keyPath: "id" })
      }
    }

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("IndexedDB недоступна"))
  })
}

/** Хранилище в IndexedDB: переживает перезагрузку страницы и закрытие приложения. */
export function createIndexedDbStorage(): QueueStorage {
  async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await openDatabase()
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(DB_STORE, mode)
      const request = run(transaction.objectStore(DB_STORE))

      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error("Ошибка IndexedDB"))
      transaction.oncomplete = () => db.close()
    })
  }

  return {
    async list() {
      const rows = await withStore<QueuedCommand[]>("readonly", (store) => store.getAll())
      return Array.isArray(rows) ? rows : []
    },
    async put(item) {
      await withStore("readwrite", (store) => store.put(item))
    },
    async remove(id) {
      await withStore("readwrite", (store) => store.delete(id))
    },
  }
}

/** Отправка одной команды: тот же endpoint, что и обычный тап по кнопке. */
export async function sendQueuedCommand(item: QueuedCommand): Promise<CommandResult> {
  try {
    const response = await fetch("/api/m/route/stage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        routeId: item.routeId,
        command: item.command,
        stageIndex: item.stageIndex,
        note: item.note ?? undefined,
        clientEventId: item.id,
        ...(item.clientIssuedAt ? { clientIssuedAt: item.clientIssuedAt } : {}),
      }),
    })
    const payload = await response.json().catch(() => ({}))

    if (response.ok) {
      return {
        ok: true,
        message: typeof payload?.message === "string" ? payload.message : undefined,
        duplicate: Boolean(payload?.duplicate),
      }
    }

    // 4xx — осознанный отказ сервера (этап закрыт, рейс завершён): повторять
    // бессмысленно. Сеть и 5xx — временные, их повторим позже.
    const permanent = response.status >= 400 && response.status < 500
    return {
      ok: false,
      error: payload?.error || `код ${response.status}`,
      ...(permanent ? { permanent: true } : {}),
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "нет связи",
    }
  }
}

/**
 * Очередь приложения: одна на браузер. Создаётся только на клиенте — на
 * сервере (SSR) IndexedDB нет. Повторы запускают возвращение связи,
 * появление вкладки и собственный таймер.
 */
let browserQueue: CommandQueue | null = null

export function getCommandQueue(): CommandQueue | null {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") return null

  if (!browserQueue) {
    browserQueue = createCommandQueue({
      storage: createIndexedDbStorage(),
      send: sendQueuedCommand,
    })

    const process = () => {
      void browserQueue?.process()
    }

    window.addEventListener("online", process)
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) process()
    })
    window.setInterval(process, 60_000)
    process()
  }

  return browserQueue
}

/**
 * Очистить очередь при выходе из аккаунта или смене водителя.
 * Иначе команды ушли бы от имени следующего человека на этом телефоне.
 */
export async function clearCommandQueue(): Promise<void> {
  const queue = getCommandQueue()
  if (!queue) return
  await queue.clear()
}

/**
 * Отправить команду сейчас; если связи нет — положить в очередь (без потери
 * действия). Возвращает, что произошло, чтобы экран показал честный текст.
 */
export async function sendCommandOrQueue(
  command: NewQueuedCommand
): Promise<
  | { sent: true; message?: string; duplicate?: boolean }
  | { sent: false; queued: true; error?: string }
  | { sent: false; queued: false; error: string }
> {
  const direct = await sendQueuedCommand(toQueuedCommand(command, "direct"))

  if (direct.ok) {
    return { sent: true, message: direct.message, duplicate: direct.duplicate }
  }

  // Осознанный отказ сервера (4xx) — не ставим в очередь, пусть экран покажет причину
  if (!direct.permanent) {
    const queue = getCommandQueue()
    if (queue) {
      // Команда уже не потерять: она в IndexedDB, попытки продолжатся сами
      await queue.enqueue({
        ...command,
        attemptedAt: Date.now(),
        initialError: direct.error,
      })
      return { sent: false, queued: true, error: direct.error }
    }
  }

  return { sent: false, queued: false, error: direct.error }
}

function toQueuedCommand(command: NewQueuedCommand, id: string): QueuedCommand {
  return {
    id,
    routeId: command.routeId,
    command: command.command,
    note: command.note ?? null,
    stageIndex: command.stageIndex ?? null,
    createdAt: Date.now(),
    attempts: 0,
    lastAttemptAt: null,
    status: "pending",
    lastError: null,
  }
}
