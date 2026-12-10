// lib/offline/gps-queue.ts
//
// Буфер геолокации водителя на случай отсутствия сети (офлайн-режим).
//
// Зачем: в дороге связь бывает короткими обрывами. watchPosition GPS при
// этом продолжает срабатывать (спутникам сеть не нужна), и вместо того,
// чтобы терять точки, телефон копит их здесь — и досылает пачкой, как
// только появится хоть одна «палка». Последняя известная позиция особенно
// важна в двух сценариях: водитель слетел с дороги в районе «белого пятна», либо телефон снова оказался в зоне покрытия, когда
// водителю нужна помощь (см. SOS — сигналы и координаты досылаются одной досылой при появлении сети).
//
// Честность и приватность (телефон личный!):
//   • буфер живёт только пока на смене и с активным рейсом — ровно тот же
//     период, когда приложение и так шлёт геолокацию в штатном режиме;
//   • точки лежат в IndexedDB и удаляются сразу после успешной досылки;
//   • буфер ограничен 150 точками (около полутора часов при опросе раз в
//     30 секунд) — старые точки вытесняются;
//   • выход из аккаунта чистит буфер: чужие координаты не должны уйти
//     от имени следующего человека на этом телефоне.
//
// Сервер (POST /api/m/location) принимает пачку { points: [...] } и
// применяет правило «последняя точка побеждает» — для карты и поиска
// водителя важен не маршрутный поезд, а текущее положение.
//
// Логика отделена от браузера: хранилище и отправка подменяются в тестах
// (tests/gps-queue.test.mjs).

export type BufferedPosition = {
  id: string
  latitude: number
  longitude: number
  /** Точность из navigator.geolocation, метры; null если браузер не дал */
  accuracy: number | null
  /** Момент съёмки (мс). Уходит на сервер как capturedAt: позиция 14:05,
   *  доставленная в 14:40, обязана считаться позицией 14:05 */
  capturedAt: number
  attempts: number
  lastAttemptAt: number | null
}

export type NewBufferedPosition = {
  latitude: number
  longitude: number
  accuracy?: number | null
  capturedAt?: number
}

export type GpsFlushSuccess = { ok: true; accepted: number }
export type GpsFlushFailure = {
  ok: false
  error: string
  /** true — сервер осознанно отклонил пачку (4xx); повторять бессмысленно */
  permanent?: boolean
}
export type GpsFlushResult = GpsFlushSuccess | GpsFlushFailure

export type PositionStorage = {
  list(): Promise<BufferedPosition[]>
  put(item: BufferedPosition): Promise<void>
  remove(id: string): Promise<void>
}

export type GpsQueueOptions = {
  storage: PositionStorage
  send: (items: BufferedPosition[]) => Promise<GpsFlushResult>
  now?: () => number
  createId?: () => string
  /** Сколько точек копим максимум; старше — вытесняются */
  maxPoints?: number
  /** Пауза перед повторной досылкой после ошибки, мс (по умолчанию 30 с) */
  retryDelayMs?: number
}

const DEFAULT_MAX_POINTS = 150
const DEFAULT_RETRY_DELAY_MS = 30_000

function defaultCreateId(): string {
  const random = Math.random().toString(36).slice(2, 8)
  return `pos-${Date.now().toString(36)}-${random}`
}

export type GpsQueue = {
  /** Сохранить точку (вытеснив старейшую, если буфер полон) */
  enqueue(point: NewBufferedPosition): Promise<BufferedPosition>
  /** Дослать всё, что накопилось (не чаще, чем раз в retryDelayMs после ошибки) */
  process(): Promise<{ sent: number; pending: number; failed: boolean }>
  /** Что лежит в буфере (по времени съёмки) */
  list(): Promise<BufferedPosition[]>
  pendingCount(): Promise<number>
  /** Очистить всё: выход из аккаунта или смена водителя */
  clear(): Promise<void>
  /** Подписка на изменения: возвращает функцию отписки */
  subscribe(listener: (count: number) => void): () => void
}

export function createGpsQueue(options: GpsQueueOptions): GpsQueue {
  const {
    storage,
    send,
    now = () => Date.now(),
    createId = defaultCreateId,
    maxPoints = DEFAULT_MAX_POINTS,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  } = options

  const listeners = new Set<(count: number) => void>()
  let inFlight: Promise<{ sent: number; pending: number; failed: boolean }> | null = null
  let lastFailureAt = 0

  async function snapshot(): Promise<BufferedPosition[]> {
    const items = await storage.list()
    return items.sort((a, b) => a.capturedAt - b.capturedAt)
  }

  async function notify(): Promise<void> {
    const count = (await snapshot()).length
    for (const listener of listeners) listener(count)
  }

  async function enqueue(point: NewBufferedPosition): Promise<BufferedPosition> {
    const stamp = point.capturedAt ?? now()
    const item: BufferedPosition = {
      id: createId(),
      latitude: point.latitude,
      longitude: point.longitude,
      accuracy: point.accuracy ?? null,
      capturedAt: stamp,
      attempts: 0,
      lastAttemptAt: null,
    }

    await storage.put(item)

    // Буфер ограничен: вытесняем старейшие, иначе IndexedDB растёт бесконечно
    const items = await snapshot()
    const overflow = items.length - maxPoints
    if (overflow > 0) {
      for (const old of items.slice(0, overflow)) {
        await storage.remove(old.id)
      }
    }

    await notify()
    return item
  }

  async function process(): Promise<{ sent: number; pending: number; failed: boolean }> {
    if (inFlight) return inFlight

    inFlight = (async () => {
      const time = now()
      if (time - lastFailureAt < retryDelayMs) {
        const rest = await snapshot()
        return { sent: 0, pending: rest.length, failed: false }
      }

      const items = await snapshot()
      if (items.length === 0) return { sent: 0, pending: 0, failed: false }

      let result: GpsFlushResult
      try {
        result = await send(items)
      } catch (error) {
        result = {
          ok: false,
          error: error instanceof Error ? error.message : "не удалось отправить координаты",
        }
      }

      if (result.ok) {
        // Удаляем только те точки, которые успели попасть в эту пачку —
        // точки, снятые во время досылки, остаются на следующий заход
        const sentIds = new Set(items.map((item) => item.id))
        const current = await snapshot()
        for (const item of current) {
          if (sentIds.has(item.id)) await storage.remove(item.id)
        }
        await notify()
        const rest = await snapshot()
        return { sent: items.length, pending: rest.length, failed: false }
      }

      if (result.permanent) {
        // Пачку сервер отверг целиком (4xx): держать её дальше бессмысленно
        const sentIds = new Set(items.map((item) => item.id))
        const current = await snapshot()
        for (const item of current) {
          if (sentIds.has(item.id)) await storage.remove(item.id)
        }
        await notify()
      } else {
        lastFailureAt = time
      }
      const rest = await snapshot()
      return { sent: 0, pending: rest.length, failed: !result.ok }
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
    clear,
    subscribe(listener) {
      listeners.add(listener)
      void pendingCount().then(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** Хранилище в памяти — для тестов. */
export function createMemoryStorage(initial: BufferedPosition[] = []): PositionStorage {
  const items = new Map<string, BufferedPosition>()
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

const DB_NAME = "loginex-position"
const DB_STORE = "position-queue"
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
export function createIndexedDbStorage(): PositionStorage {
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
      const rows = await withStore<BufferedPosition[]>("readonly", (store) => store.getAll())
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

/** Досылка пачки координат: один запрос с массивом точек, последняя побеждает. */
export async function sendBufferedPositions(items: BufferedPosition[]): Promise<GpsFlushResult> {
  try {
    const response = await fetch("/api/m/location", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        points: items.map((item) => ({
          latitude: item.latitude,
          longitude: item.longitude,
          accuracy: item.accuracy ?? undefined,
          capturedAt: new Date(item.capturedAt).toISOString(),
        })),
      }),
    })
    const payload = await response.json().catch(() => ({}))

    if (response.ok) {
      return {
        ok: true,
        accepted: typeof payload?.accepted === "number" ? payload.accepted : items.length,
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
  }
}

/**
 * Очередь приложения: одна на браузер. Повторы запускают возвращение связи,
 * появление вкладки и собственный таймер.
 */
let browserQueue: GpsQueue | null = null

export function getGpsQueue(): GpsQueue | null {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") return null

  if (!browserQueue) {
    browserQueue = createGpsQueue({
      storage: createIndexedDbStorage(),
      send: sendBufferedPositions,
    })

    const process = () => {
      void browserQueue?.process()
    }

    window.addEventListener("online", process)
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) process()
    })
    window.setInterval(process, 45_000)
    process()
  }

  return browserQueue
}

/** Очистить буфер при выходе из аккаунта или смене водителя. */
export async function clearGpsQueue(): Promise<void> {
  const queue = getGpsQueue()
  if (!queue) return
  await queue.clear()
}
