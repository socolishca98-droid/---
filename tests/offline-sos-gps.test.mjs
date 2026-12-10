/**
 * Тесты буфера геолокации водителя (lib/offline/gps-queue.ts) и очереди SOS
 * (lib/offline/sos-queue.ts).
 *
 * Зачем они: сценарии владельца — «нажал поломка и ушёл чинить без связи,
 * потом сеть вернулась и логист всё увидел», и «слетел с дороги, потерял
 * сознание, а координаты обязаны дойти, как только появится сеть». Проверяем
 * ровно это обещание: точки и сигналы не теряются, честно лежат до успеха,
 * досылаются с моментом нажатия и не размножаются по серверу.
 *
 * Хранилище и отправка подменяются: ни браузера, ни IndexedDB, ни сервера.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const {
  createGpsQueue,
  createMemoryStorage: createMemoryPositionStorage,
} = require("../.test-build/lib/offline/gps-queue.js")
const {
  createSosQueue,
  createMemoryStorage: createMemorySosStorage,
} = require("../.test-build/lib/offline/sos-queue.js")
const { parseClientIssuedAt } = require("../.test-build/lib/http/client-time.js")

/** Часы под контролем: задержки повторов проверяются без ожидания */
function fakeClock(start = 1_000_000) {
  let current = start
  return {
    now: () => current,
    advance(ms) {
      current += ms
    },
  }
}

// ──────────────────────────────────────────────────────────────
// parseClientIssuedAt — честное время клиента на сервере
// ──────────────────────────────────────────────────────────────

test("время с клиента принимается, если оно в разумных пределах", () => {
  const before = Date.now()
  const parsed = parseClientIssuedAt(new Date().toISOString())
  assert.ok(parsed instanceof Date)
  assert.ok(Math.abs(parsed.getTime() - before) < 5000)
})

test("время дальше чем на 5 минут в будущем не принимается", () => {
  const future = new Date(Date.now() + 10 * 60 * 1000).toISOString()
  assert.equal(parseClientIssuedAt(future), null)
})

test("время старше 7 дней не принимается", () => {
  const ancient = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString()
  assert.equal(parseClientIssuedAt(ancient), null)
})

test("мусор и пустота не принимаются", () => {
  assert.equal(parseClientIssuedAt("не дата"), null)
  assert.equal(parseClientIssuedAt(undefined), null)
  assert.equal(parseClientIssuedAt(""), null)
})

// ──────────────────────────────────────────────────────────────
// GPS-буфер
// ──────────────────────────────────────────────────────────────

test("буфер GPS: точки копятся без связи и досылаются одной пачкой", async () => {
  const clock = fakeClock()
  const positionStorage = createMemoryPositionStorage()
  let sentBatch = null
  const queue = createGpsQueue({
    storage: positionStorage,
    now: clock.now,
    send: async (items) => {
      sentBatch = items
      return { ok: true, accepted: items.length }
    },
  })

  await queue.enqueue({ latitude: 55.75, longitude: 37.61, capturedAt: clock.now() })
  clock.advance(30_000)
  await queue.enqueue({ latitude: 55.76, longitude: 37.62, capturedAt: clock.now() })
  clock.advance(30_000)
  await queue.enqueue({ latitude: 55.77, longitude: 37.63, capturedAt: clock.now() })

  assert.equal(await queue.pendingCount(), 3)
  const result = await queue.process()

  assert.equal(result.sent, 3)
  assert.equal(await queue.pendingCount(), 0, "после досылки буфер пуст")
  assert.equal(sentBatch.length, 3)
  assert.deepEqual(
    sentBatch.map((p) => p.latitude),
    [55.75, 55.76, 55.77],
    "точки уехали по времени съёмки, а не по времени доставки"
  )
})

test("буфер GPS: точка при живом обрыве не теряется и переживает ошибку сети", async () => {
  const clock = fakeClock()
  const queue = createGpsQueue({
    storage: createMemoryPositionStorage(),
    now: clock.now,
    send: async () => ({ ok: false, error: "нет связи" }),
  })

  await queue.enqueue({ latitude: 55.75, longitude: 37.61 })
  const result = await queue.process()

  assert.equal(result.sent, 0)
  assert.equal(result.failed, true)
  assert.equal(await queue.pendingCount(), 1, "точка осталась в буфере")
})

test("буфер GPS: перезагрузка страницы не теряет точки (IndexedDB-контракт)", async () => {
  const clock = fakeClock()
  const backing = createMemoryPositionStorage()

  const first = createGpsQueue({
    storage: backing,
    now: clock.now,
    send: async () => ({ ok: false, error: "нет связи" }),
  })
  await first.enqueue({ latitude: 55.75, longitude: 37.61, capturedAt: clock.now() })

  // «Перезапуск»: новый экземпляр очереди поверх того же хранилища
  const second = createGpsQueue({ storage: backing, now: clock.now, send: async () => ({ ok: true, accepted: 1 }) })
  assert.equal(await second.pendingCount(), 1, "точка пережила пересоздание очереди")
  const result = await second.process()
  assert.equal(result.sent, 1)
})

test("буфер GPS: период ограничения не даёт IndexedDB расти бесконечно", async () => {
  const clock = fakeClock()
  const queue = createGpsQueue({
    storage: createMemoryPositionStorage(),
    now: clock.now,
    maxPoints: 5,
    send: async () => ({ ok: true, accepted: 1 }),
  })

  for (let i = 0; i < 12; i += 1) {
    clock.advance(1000)
    // Все точки с возрастающим capturedAt
    await queue.enqueue({ latitude: 55 + i * 0.01, longitude: 37.61, capturedAt: clock.now() })
  }

  const items = await queue.list()
  assert.equal(items.length, 5, "буфер держит только свежие точки")
  assert.deepEqual(
    items.map((p) => p.latitude),
    [7, 8, 9, 10, 11].map((i) => 55 + i * 0.01),
    "вытеснены самые старые точки, свежие остались"
  )
})

test("буфер GPS: после безвозвратного отказа пачка удаляется, а не копится вечно", async () => {
  const clock = fakeClock()
  const queue = createGpsQueue({
    storage: createMemoryPositionStorage(),
    now: clock.now,
    send: async () => ({ ok: false, error: "Запрос некорректен", permanent: true }),
  })

  await queue.enqueue({ latitude: 55.75, longitude: 37.61 })
  const result = await queue.process()

  assert.equal(result.sent, 0)
  assert.equal(await queue.pendingCount(), 0, "бессмысленную пачку не держим")
})

test("буфер GPS: обычная ошибка сети — пауза перед повтором, без долбежки каждые 45 секунд", async () => {
  const clock = fakeClock()
  let calls = 0
  const queue = createGpsQueue({
    storage: createMemoryPositionStorage(),
    now: clock.now,
    retryDelayMs: 30_000,
    send: async () => {
      calls += 1
      return { ok: false, error: "нет связи" }
    },
  })

  await queue.enqueue({ latitude: 55.75, longitude: 37.61 })
  await queue.process()
  await queue.process()
  assert.equal(calls, 1, "повторное process() в паузу в сеть не ходит")

  clock.advance(31_000)
  await queue.process()
  assert.equal(calls, 2, "после паузы досылка возобновляется")
})

test("буфер GPS: очищается при выходе из аккаунта (личный телефон)", async () => {
  const queue = createGpsQueue({
    storage: createMemoryPositionStorage(),
    send: async () => ({ ok: true, accepted: 1 }),
  })

  await queue.enqueue({ latitude: 55.75, longitude: 37.61 })
  await queue.enqueue({ latitude: 55.76, longitude: 37.62 })
  await queue.clear()
  assert.equal(await queue.pendingCount(), 0)
})

// ──────────────────────────────────────────────────────────────
// SOS-очередь
// ──────────────────────────────────────────────────────────────

test("SOS ждёт в очереди, пока нет сети, и уходит при её появлении", async () => {
  const clock = fakeClock()
  const sosStorage = createMemorySosStorage()
  const queue = createSosQueue({
    storage: sosStorage,
    now: clock.now,
    send: async () => ({ ok: false, error: "нет связи" }),
  })

  // Водитель нажал «Поломка» без связи
  await queue.enqueue({ type: "breakdown", message: "встала коробка", latitude: 56.1, longitude: 38.2 })
  assert.equal(await queue.pendingCount(), 1)

  const failed = await queue.process()
  assert.equal(failed.sent, 0, "доставки нет — сеть не пришла")
  assert.equal(await queue.pendingCount(), 1, "сигнал лежит на телефоне, а не пропал")

  // Связь вернулась (45 минут спустя): следующий process() обязан доставить
  clock.advance(45 * 60 * 1000)
  let received = null
  const onlineQueue = createSosQueue({
    storage: sosStorage,
    now: clock.now,
    retryDelayMs: () => 0, // уже выждали больше минимальной паузы
    send: async (item) => {
      received = item
      return { ok: true, message: "Диспетчер получил" }
    },
  })
  const delivered = await onlineQueue.process()
  assert.equal(delivered.sent, 1, "сигнал доставлен, как только сеть появилась")
  assert.equal(await onlineQueue.pendingCount(), 0)
  assert.equal(received?.latitude, 56.1)
  assert.equal(received?.message, "встала коробка")
})

test("SOS уходит с моментом нажатия, а не с моментом досылки", async () => {
  const clock = fakeClock(new Date("2026-12-02T09:00:00Z").getTime())
  let receivedAt
  const queue = createSosQueue({
    storage: createMemorySosStorage(),
    now: clock.now,
    send: async (item) => {
      receivedAt = new Date(item.capturedAt).toISOString()
      return { ok: true }
    },
  })

  await queue.enqueue({ type: "breakdown", latitude: 56.1, longitude: 38.2 })
  clock.advance(50 * 60 * 1000) // чинился в поле без связи
  await queue.process()

  assert.equal(receivedAt, "2026-12-02T09:00:00.000Z", "сигнал несёт время нажатия водителя")
})

test("SOS без GPS всё равно уходит: логисту видно, что координат нет", async () => {
  const queue = createSosQueue({
    storage: createMemorySosStorage(),
    send: async (item) => {
      assert.equal(item.latitude, null)
      assert.equal(item.locationUnavailable, true)
      return { ok: true }
    },
  })

  await queue.enqueue({
    type: "medical",
    message: "плохо с сердцем",
    latitude: null,
    longitude: null,
    locationUnavailable: true,
  })
  const result = await queue.process()
  assert.equal(result.sent, 1)
})

test("SOS: отказ сервера сохраняет сигнал в очереди и показывает ошибку", async () => {
  const rejected = []
  const queue = createSosQueue({
    storage: createMemorySosStorage(),
    send: async () => ({ ok: false, error: "Неизвестный тип сигнала", permanent: true }),
  })
  queue.onRejected((item, result) => rejected.push({ type: item.type, error: result.error }))

  await queue.enqueue({ type: "unknown", latitude: 1, longitude: 2 })
  const result = await queue.process()

  assert.equal(result.rejected, 1)
  assert.equal(await queue.pendingCount(), 1, "отклонённый SOS не теряется")
  assert.deepEqual(rejected, [{ type: "unknown", error: "Неизвестный тип сигнала" }])
})

test("SOS: временная ошибка сервера (5xx) оставляет сигнал в очереди", async () => {
  const queue = createSosQueue({
    storage: createMemorySosStorage(),
    send: async () => ({ ok: false, error: "внутренняя ошибка сервера" }),
  })

  await queue.enqueue({ type: "breakdown", latitude: 56, longitude: 38 })
  const result = await queue.process()

  assert.equal(result.sent, 0)
  assert.equal(await queue.pendingCount(), 1, "сигнал ждёт восстановления сервера")
  const [item] = await queue.list()
  assert.equal(item.attempts, 1)
  assert.equal(item.lastError, "внутренняя ошибка сервера")
})

test("SOS: один и тот же sosClientId между попытками — сервер дедуплицирует", async () => {
  const ids = []
  const queue = createSosQueue({
    storage: createMemorySosStorage(),
    retryDelayMs: () => 0,
    send: async (item) => {
      ids.push(item.id)
      return { ok: false, error: "нет связи" }
    },
  })

  await queue.enqueue({ id: "sos-fixed-id-1", type: "breakdown", latitude: 56, longitude: 38 })
  await queue.process()
  await queue.process()

  assert.deepEqual(ids, ["sos-fixed-id-1", "sos-fixed-id-1"])
})

test("SOS-очередь: недоставленные сигналы очищаются при выходе (личный телефон)", async () => {
  const queue = createSosQueue({
    storage: createMemorySosStorage(),
    send: async () => ({ ok: true }),
  })

  await queue.enqueue({ type: "breakdown", latitude: 56, longitude: 38 })
  await queue.enqueue({ type: "medical", latitude: null, longitude: null })
  await queue.clear()
  assert.equal(await queue.pendingCount(), 0)
})

test("два одновременных process() не отправляют один SOS дважды", async () => {
  const queue = createSosQueue({
    storage: createMemorySosStorage(),
    send: async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return { ok: true }
    },
  })

  await queue.enqueue({ type: "breakdown", latitude: 56, longitude: 38 })
  const [first, second] = await Promise.all([queue.process(), queue.process()])

  assert.equal(first.sent, 1)
  assert.equal(second.sent, 1)
  assert.equal(await queue.pendingCount(), 0)
})

test("SOS: после прерванной отправки сигнал повторяется с тем же ID по истечении аренды", async () => {
  const clock = fakeClock()
  const storage = createMemorySosStorage()
  const seed = createSosQueue({ storage, now: clock.now, send: async () => ({ ok: true }) })
  const item = await seed.enqueue({ id: "sos-recovery-123", type: "breakdown" })
  await storage.put({ ...item, status: "sending", lastAttemptAt: clock.now() })
  const sent = []
  const queue = createSosQueue({
    storage,
    now: clock.now,
    send: async (value) => {
      sent.push(value.id)
      return { ok: true }
    },
  })
  await queue.process()
  assert.deepEqual(sent, [])
  clock.advance(120_000)
  await queue.process()
  assert.deepEqual(sent, [item.id])
  assert.equal(await queue.pendingCount(), 0)
})

test("SOS: HTTP 401/403/408/425/429 не удаляют сигнал", async () => {
  const { sendQueuedSos } = require("../.test-build/lib/offline/sos-queue.js")
  const original = globalThis.fetch
  try {
    for (const status of [401, 403, 408, 425, 429]) {
      globalThis.fetch = async () => ({ ok: false, status, json: async () => ({ error: "временно" }) })
      const queue = createSosQueue({ storage: createMemorySosStorage(), send: sendQueuedSos })
      await queue.enqueue({ type: "breakdown" })
      await queue.process()
      assert.equal(await queue.pendingCount(), 1, `HTTP ${status}`)
    }
  } finally {
    globalThis.fetch = original
  }
})

test("SOS: HTTP 200 без подтверждения success не удаляет сигнал", async () => {
  const { sendQueuedSos } = require("../.test-build/lib/offline/sos-queue.js")
  const original = globalThis.fetch
  try {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: false, error: "не принято" }),
    })
    const queue = createSosQueue({ storage: createMemorySosStorage(), send: sendQueuedSos })
    await queue.enqueue({ type: "breakdown" })
    await queue.process()
    assert.equal(await queue.pendingCount(), 1)
  } finally {
    globalThis.fetch = original
  }
})
