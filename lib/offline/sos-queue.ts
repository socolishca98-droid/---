// lib/offline/sos-queue.ts
//
// Очередь SOS на случай отсутствия сети (офлайн-режим).
//
// Зачем: водитель нажал «Поломка»/«Плохое самочувствие» там, где связи нет,
// и поехал чиниться сам / ждать помощь. Раньше сигнал просто не уходил —
// на экране была лишь ошибка, и логист ничего не знал. Теперь сигнал
// сохраняется на телефон и уходит сам, как только появится сеть.
//
// Честность превыше всего: водитель ОБЯЗАН понимать, что сигнал не
// доставлен, пока сервер не ответил. Поэтому на экране — явное
// «SOS отправится при появлении сети», а не молчаливый «успех». Сигнал
// содержит момент нажатия (clientIssuedAt/sentAt) — по нему в таймлайне
// рейса видно, когда именно он был отдан.
//
// Ограничения web-приложения: пока вкладка/PWA закрыта, телефон ничего
// не делает сам — буфер сработает при следующем открытии приложения или
// появлении сети с открытым окном. Для экстренных ситуаций это не замена
// звонку 112 (кнопка есть рядом) — это лучшее, что может web на личном
// телефоне без фоновых разрешений.
//
// Приватность (личный телефон): в буфер кладём только то, что человек
// сам отправил бы SOS-кнопкой: тип, имя заказа, координаты в момент
// нажатия. Буфер чистится после успешной отправки и при выходе из аккаунта.

export type QueuedSos = {
  /** id события: он же sosClientId на сервере — для мягкой дедупликации */
  id: string
  orderId: string | null
  type: string
  message: string | null
  latitude: number | null
  longitude: number | null
  /** true — GPS не дал координаты; водителю не отказали, а нужно знать,
   *  что точка не настоящем месте (0,0 — техническая заглушка для схемы БД) */
  locationUnavailable: boolean
  /** Момент нажатия водителем (мс) */
  capturedAt: number
  attempts: number
  lastAttemptAt: number | null
  status: "pending" | "sending"
  lastError: string | null
}

export type NewQueuedSos = {
  orderId?: string | null
  type: string
  message?: string | null
  latitude?: number | null
  longitude?: number | null
  locationUnavailable?: boolean
  /** Момент нажатия до получения GPS. */
  capturedAt?: number
  /** Живой тап уже неудачно отправлен (ответ не получен / сервер 5xx) —
   *  учитываем как попытку, чтобы не бить повтором сразу */
  attemptedAt?: number | null
  initialError?: string | null
  /** Свой clientEventId — для досылки сигнала, который сервер мог, но не
   *  успел принять при живом нажатии (ответ потерялся в обрыве) */
  id?: string
}

export type SosSuccess = { ok: true; message?: string; duplicate?: boolean }
export type SosFailure = {
  ok: false
  error: string
  /** true — сервер осознанно отклонил (4xx); повторять бессмысленно */
  permanent?: boolean
}
export type SosResult = SosSuccess | SosFailure

export type SosStorage = {
  list(): Promise<QueuedSos[]>
  put(item: QueuedSos): Promise<void>
  remove(id: string): Promise<void>
}

export type SosQueueOptions = {
  storage: SosStorage
  send: (item: QueuedSos) => Promise<SosResult>
  now?: () => number
  createId?: () => string
  /** Пауза перед повторной попыткой: 15 сек × 2^n, потолок 2 минуты (SOS ждёт меньше) */
  retryDelayMs?: (attempts: number) => number
}

const MAX_BACKOFF_MS = 2 * 60 * 1000

function defaultRetryDelay(attempts: number): number {
  return Math.min(15_000 * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS)
}

function defaultCreateId(): string {
  const random = Math.random().toString(36).slice(2, 8)
  return `sos-${Date.now().toString(36)}-${random}`
}

export type SosQueue = {
  /** Положить сигнал в очередь (возвращает запись с id) */
  enqueue(sos: NewQueuedSos): Promise<QueuedSos>
  /** Отправить всё, что ждёт (учитывая задержку между попытками) */
  process(): Promise<{ sent: number; pending: number; rejected: number }>
  /** Что лежит в очереди (сначала старые) */
  list(): Promise<QueuedSos[]>
  pendingCount(): Promise<number>
  /** Удалить запись вручную */
  remove(id: string): Promise<void>
  /** Очистить всё: выход из аккаунта или смена водителя */
  clear(): Promise<void>
  /** Подписка на изменения: возвращает функцию отписки */
  subscribe(listener: (items: QueuedSos[]) => void): () => void
  /** Ушедшие успешно — чтобы экран показал подтверждение */
  onSent(listener: (item: QueuedSos, result: SosSuccess) => void): () => void
  /** Безвозвратно отклонённые сервером */
  onRejected(listener: (item: QueuedSos, result: SosFailure) => void): () => void
}

export function createSosQueue(options: SosQueueOptions): SosQueue {
  const {
    storage,
    send,
    now = () => Date.now(),
    createId = defaultCreateId,
    retryDelayMs = defaultRetryDelay,
  } = options

  const listeners = new Set<(items: QueuedSos[]) => void>()
  const sentListeners = new Set<(item: QueuedSos, result: SosSuccess) => void>()
  const rejectedListeners = new Set<(item: QueuedSos, result: SosFailure) => void>()

  let inFlight: Promise<{ sent: number; pending: number; rejected: number }> | null = null

  async function snapshot(): Promise<QueuedSos[]> {
    const items = await storage.list()
    return items.sort((a, b) => a.capturedAt - b.capturedAt)
  }

  async function notify(): Promise<void> {
    const items = await snapshot()
    for (const listener of listeners) listener(items)
  }

  async function enqueue(sos: NewQueuedSos): Promise<QueuedSos> {
    const item: QueuedSos = {
      id: sos.id ?? createId(),
      orderId: sos.orderId ?? null,
      type: sos.type,
      message: sos.message ?? null,
      latitude: sos.latitude ?? null,
      longitude: sos.longitude ?? null,
      locationUnavailable: Boolean(sos.locationUnavailable),
      capturedAt: sos.capturedAt ?? now(),
      attempts: sos.initialError ? 1 : 0,
      lastAttemptAt: sos.attemptedAt ?? null,
      status: "pending",
      lastError: sos.initialError ?? null,
    }

    await storage.put(item)
    await notify()
    return item
  }

  function isReady(item: QueuedSos, time: number): boolean {
    if (!item.lastAttemptAt) return true
    return time - item.lastAttemptAt >= retryDelayMs(item.attempts)
  }

  async function sendItem(item: QueuedSos, time: number): Promise<"sent" | "retry" | "rejected"> {
    await storage.put({ ...item, status: "sending", lastAttemptAt: time })

    let result: SosResult
    try {
      result = await send(item)
    } catch (error) {
      result = {
        ok: false,
        error: error instanceof Error ? error.message : "не удалось отправить сигнал",
      }
    }

    if (result.ok) {
      await storage.remove(item.id)
      for (const listener of sentListeners) listener(item, result)
      await notify()
      return "sent"
    }

    // Даже отклонённый SOS нельзя молча уничтожать: сохраняем его на устройстве
    // и показываем ошибку. Повтор идёт с ограниченной частотой.
    if (result.permanent) {
      for (const listener of rejectedListeners) listener(item, result)
    }
    await storage.put({
      ...item,
      status: "pending",
      attempts: item.attempts + 1,
      lastAttemptAt: time,
      lastError: result.error,
    })
    await notify()
    return result.permanent ? "rejected" : "retry"
  }

  async function process(): Promise<{ sent: number; pending: number; rejected: number }> {
    if (inFlight) return inFlight

    inFlight = (async () => {
      const time = now()
      // После перезапуска вкладки незавершённая отправка освобождается по таймауту.
      // Повтор сохраняет clientEventId; сервер должен дедуплицировать его.
      const items = (await snapshot()).filter(
        (item) =>
          item.status === "pending" ||
          (item.status === "sending" && (!item.lastAttemptAt || time - item.lastAttemptAt >= 120_000))
      )

      let sent = 0
      let rejected = 0

      for (const item of items) {
        if (!isReady(item, time)) continue
        const outcome = await sendItem(item, time)
        if (outcome === "sent") sent += 1
        else if (outcome === "rejected") rejected += 1
      }

      const rest = await snapshot()
      return { sent, pending: rest.length, rejected }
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

/** Хранилище в памяти — для тестов. */
export function createMemoryStorage(initial: QueuedSos[] = []): SosStorage {
  const items = new Map<string, QueuedSos>()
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

const DB_NAME = "loginex-sos"
const DB_STORE = "sos-queue"
const DB_VERSION = 1

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE, { keyPath: "id" })
      }
    }

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("IndexedDB недоступна"))
  })
}

/** Хранилище в IndexedDB: переживает перезагрузку страницы и закрытие приложения. */
export function createIndexedDbStorage(): SosStorage {
  async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await openDatabase()
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(DB_STORE, mode)
      const request = run(transaction.objectStore(DB_STORE))

      let result: T
      request.onsuccess = () => {
        result = request.result
      }
      request.onerror = () => {
        /* ошибка приведёт к abort транзакции */
      }
      transaction.oncomplete = () => {
        db.close()
        resolve(result)
      }
      transaction.onabort = () => {
        db.close()
        reject(transaction.error ?? new Error("Транзакция IndexedDB отменена"))
      }
    })
  }

  return {
    async list() {
      const rows = await withStore<QueuedSos[]>("readonly", (store) => store.getAll())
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

/** Отправка одного сигнала: тот же эндпоинт, что и в живом нажатии. */
export async function sendQueuedSos(item: QueuedSos): Promise<SosResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12_000)
  try {
    const response = await fetch("/api/m/sos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      signal: controller.signal,
      body: JSON.stringify({
        // driverId не передаём: сигнал привязывается к водителю из сессии
        orderId: item.orderId ?? undefined,
        type: item.type,
        message: item.message ?? undefined,
        // Схема БД требует float — при отсутствии GPS уходит 0,0 с флагом,
        // чтобы логисты не поехали к «нулевому градусу» в Гвинейском заливе
        latitude: item.latitude ?? 0,
        longitude: item.longitude ?? 0,
        locationUnavailable: item.locationUnavailable === true || item.latitude === null,
        // Метка для мягкой дедупликации на сервере + момент нажатия
        sosClientId: item.id,
        sentAt: new Date(item.capturedAt).toISOString(),
      }),
    })
    const payload = await response.json().catch(() => ({}))

    if (response.ok && payload?.success === true) {
      return {
        ok: true,
        message: typeof payload?.message === "string" ? payload.message : undefined,
        duplicate: Boolean(payload?.duplicate),
      }
    }

    const permanent =
      response.status >= 400 && response.status < 500 && ![401, 403, 408, 425, 429].includes(response.status)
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
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Очередь приложения: одна на браузер. Повторы запускают возвращение связи,
 * появление вкладки и собственный таймер (чаще, чем у команд: сигнал ждёт не больше 2 минут).
 */
let browserQueue: SosQueue | null = null

export function getSosQueue(): SosQueue | null {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") return null

  if (!browserQueue) {
    browserQueue = createSosQueue({
      storage: createIndexedDbStorage(),
      send: sendQueuedSos,
    })

    const process = () => {
      void browserQueue?.process()
    }

    window.addEventListener("online", process)
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) process()
    })
    window.setInterval(process, 30_000)
    process()
  }

  return browserQueue
}

/** Очистить очередь при выходе из аккаунта или смене водителя. */
export async function clearSosQueue(): Promise<void> {
  const queue = getSosQueue()
  if (!queue) return
  await queue.clear()
}

/** Сохраняет SOS до сетевого запроса. Успех — только подтверждение сервера. */
export async function sendSosOrQueue(
  input: NewQueuedSos,
  acquireLocation?: () => Promise<{ latitude: number; longitude: number } | null>
): Promise<{ sent: true; duplicate: boolean } | { sent: false; queued: boolean; error: string }> {
  const id = input.id ?? defaultCreateId()
  const time = input.capturedAt ?? Date.now()
  const queue = getSosQueue()
  let saved = false
  let item: QueuedSos
  try {
    if (!queue) throw new Error("Очередь недоступна")
    // Отодвигаем автоматический повтор, пока идёт первая попытка.
    item = await queue.enqueue({
      ...input,
      id,
      capturedAt: time,
      attemptedAt: time,
      initialError: "Ожидается ответ сервера",
    })
    saved = true
  } catch {
    // Даже без IndexedDB надо попробовать отправить экстренный сигнал.
    item = {
      id,
      type: input.type,
      orderId: input.orderId ?? null,
      message: input.message ?? null,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      locationUnavailable: Boolean(input.locationUnavailable),
      capturedAt: time,
      attempts: 0,
      lastAttemptAt: null,
      status: "pending",
      lastError: null,
    }
  }
  if (acquireLocation) {
    let timeout: ReturnType<typeof setTimeout> | undefined
    const location = await Promise.race([
      acquireLocation().catch(() => null),
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => resolve(null), 6000)
      }),
    ])
    if (timeout) clearTimeout(timeout)
    if (location && Number.isFinite(location.latitude) && Number.isFinite(location.longitude)) {
      item = { ...item, latitude: location.latitude, longitude: location.longitude, locationUnavailable: false }
      if (saved) {
        // Если обновление не удалось, SOS уже лежит в очереди без координат.
        await queue
          ?.enqueue({
            ...input,
            ...location,
            locationUnavailable: false,
            id,
            capturedAt: time,
            attemptedAt: time,
            initialError: "Ожидается ответ сервера",
          })
          .catch(() => {})
      }
    }
  }
  const result = await sendQueuedSos(item)
  if (result.ok) {
    if (saved) await queue?.remove(id).catch((error) => console.error("[SOS] Не удалось очистить очередь:", error))
    return { sent: true, duplicate: Boolean(result.duplicate) }
  }
  // Запись уже была надёжно сохранена до отправки. Обновить причину ошибки
  // полезно, но её сбой не должен превращать сохранённый сигнал в потерянный.
  if (saved) {
    await queue
      ?.enqueue({
        ...input,
        id,
        latitude: item.latitude,
        longitude: item.longitude,
        locationUnavailable: item.locationUnavailable,
        capturedAt: time,
        attemptedAt: time,
        initialError: result.error,
      })
      .catch(() => {})
  }
  return { sent: false, queued: saved, error: result.error }
}
