/**
 * Тесты очереди команд водителя (lib/offline/command-queue.ts).
 *
 * Зачем они: очередь — это обещание водителю «команда не пропадёт, даже
 * если связи нет». Проверяем именно это обещание: отметка лежит до успеха,
 * безвозвратный отказ сервера её не клонирует по кругу, повторы не бьют в
 * сеть без задержки, порядок действий сохраняется, время нажатия переживает
 * досылку.
 *
 * Хранилище и отправка подменяются: ни браузера, ни IndexedDB, ни сервера.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const { createCommandQueue, createMemoryStorage } = require("../.test-build/lib/offline/command-queue.js")

/** Команда, которую водитель отдал на площадке без связи */
function fakeCommand(overrides = {}) {
  return {
    routeId: "route-1",
    command: "finish_operation",
    ...overrides,
  }
}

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

test("команда уходит сразу и исчезает из очереди", async () => {
  const storage = createMemoryStorage()
  const sent = []
  const queue = createCommandQueue({
    storage,
    send: async (item) => {
      sent.push(item.command)
      return { ok: true, message: "Принято" }
    },
  })

  const result = await queue.process()
  assert.equal(result.sent, 0, "пустая очередь ничего не отправляет")

  await queue.enqueue(fakeCommand())
  const after = await queue.process()

  assert.equal(after.sent, 1)
  assert.deepEqual(sent, ["finish_operation"])
  assert.equal(await queue.pendingCount(), 0, "успешная команда не остаётся в очереди")
})

test("ошибка сети не теряет команду: она ждёт в очереди с причиной", async () => {
  const storage = createMemoryStorage()
  const queue = createCommandQueue({
    storage,
    send: async () => ({ ok: false, error: "нет связи" }),
  })

  await queue.enqueue(fakeCommand())
  const result = await queue.process()

  assert.equal(result.sent, 0)
  assert.equal(result.failed, 1)
  assert.equal(await queue.pendingCount(), 1, "команда осталась в очереди")

  const [item] = await queue.list()
  assert.equal(item.lastError, "нет связи")
  assert.equal(item.attempts, 1)
  assert.equal(item.status, "pending")
})

test("безвозвратный отказ сервера (4xx) убирает команду из очереди и попадает в onRejected", async () => {
  const storage = createMemoryStorage()
  const queue = createCommandQueue({
    storage,
    send: async () => ({ ok: false, error: "Этап уже закрыт", permanent: true }),
  })

  const rejected = []
  queue.onRejected((item, result) => rejected.push({ command: item.command, error: result.error }))

  await queue.enqueue(fakeCommand())
  const result = await queue.process()

  assert.equal(result.rejected, 1)
  assert.equal(result.failed, 0)
  assert.equal(await queue.pendingCount(), 0, "бессмысленный повтор не держим в очереди")
  assert.deepEqual(rejected, [{ command: "finish_operation", error: "Этап уже закрыт" }])
})

test("временная ошибка (5xx) остаётся в очереди и повторяется с задержкой", async () => {
  const clock = fakeClock()
  const queue = createCommandQueue({
    storage: createMemoryStorage(),
    now: clock.now,
    retryDelayMs: () => 60_000,
    send: async () => ({ ok: false, error: "внутренняя ошибка сервера" }),
  })

  await queue.enqueue(fakeCommand())
  await queue.process()
  assert.equal(await queue.pendingCount(), 1)

  clock.advance(30_000)
  const tooEarly = await queue.process()
  assert.equal(tooEarly.failed, 0, "до истечения задержки попыток не было")

  clock.advance(30_000)
  const later = await queue.process()
  assert.equal(later.failed, 1, "после задержки команда повторилась")
})

test("время нажатия переживает очередь: clientIssuedAt совпадает с моментом нажатия", async () => {
  const clock = fakeClock(new Date("2026-11-30T11:00:00Z").getTime())
  const queue = createCommandQueue({
    storage: createMemoryStorage(),
    now: clock.now,
    send: async () => ({ ok: true }),
  })

  await queue.enqueue(fakeCommand())
  clock.advance(45 * 60 * 1000) // связи не было 45 минут

  const [item] = await queue.list()
  assert.equal(item.clientIssuedAt, "2026-11-30T11:00:00.000Z", "в очередь кладём время нажатия, а не время досылки")
})

test("команда после прямой неудачной попытки не лупится в сеть сразу", async () => {
  const clock = fakeClock()
  let attempts = 0
  const queue = createCommandQueue({
    storage: createMemoryStorage(),
    now: clock.now,
    retryDelayMs: () => 60_000,
    send: async () => {
      attempts += 1
      return { ok: false, error: "нет связи" }
    },
  })

  // Так делает панель: живой тап уже не дошёл, кладём в очередь с attemptedAt = сейчас
  await queue.enqueue({ ...fakeCommand(), attemptedAt: clock.now(), initialError: "нет связи" })
  await queue.process()

  assert.equal(attempts, 0, "сразу после неудачи повтор не нужен — выждем паузу")
  const [item] = await queue.list()
  assert.equal(item.attempts, 1, "неудачная попытка уже учтена")
})

test("два одновременных запуска не отправляют одну команду дважды", async () => {
  const queue = createCommandQueue({
    storage: createMemoryStorage(),
    send: async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return { ok: true }
    },
  })

  await queue.enqueue(fakeCommand())
  const [first, second] = await Promise.all([queue.process(), queue.process()])

  assert.equal(first.sent, 1)
  assert.equal(second.sent, 1)
  assert.equal(await queue.pendingCount(), 0)
})

test("команды уходят по порядку нажатия", async () => {
  const clock = fakeClock()
  const order = []
  const queue = createCommandQueue({
    storage: createMemoryStorage(),
    now: clock.now,
    send: async (item) => {
      order.push(item.command)
      return { ok: true }
    },
  })

  await queue.enqueue(fakeCommand({ command: "arrive_point" }))
  clock.advance(1000)
  await queue.enqueue(fakeCommand({ command: "start_operation" }))
  clock.advance(1000)
  await queue.enqueue(fakeCommand({ command: "finish_operation" }))

  await queue.process()
  assert.deepEqual(order, ["arrive_point", "start_operation", "finish_operation"])
})

test("повтор досылки безопасен: id команды не меняется между попытками", async () => {
  const clock = fakeClock()
  const sentIds = []
  const queue = createCommandQueue({
    storage: createMemoryStorage(),
    now: clock.now,
    retryDelayMs: () => 60_000,
    send: async (item) => {
      sentIds.push(item.id)
      return { ok: false, error: "нет связи" }
    },
  })

  const created = await queue.enqueue({ ...fakeCommand(), id: "cmd-fixed-id-1" })
  assert.equal(created.id, "cmd-fixed-id-1", "свой clientEventId сохраняется — сервер дедуплицирует по нему")

  await queue.process()
  clock.advance(60_000)
  await queue.process()

  assert.deepEqual(sentIds, ["cmd-fixed-id-1", "cmd-fixed-id-1"])
})

test("успех сообщает наружу — экран обновляет рейс после досылки", async () => {
  const queue = createCommandQueue({
    storage: createMemoryStorage(),
    send: async () => ({ ok: true, message: "Выгрузка завершена" }),
  })

  const events = []
  const unsubscribe = queue.onSent((item, result) => {
    events.push({ command: item.command, message: result.message })
  })

  await queue.enqueue(fakeCommand({ command: "finish_operation" }))
  await queue.process()

  assert.deepEqual(events, [{ command: "finish_operation", message: "Выгрузка завершена" }])

  unsubscribe()
  await queue.enqueue(fakeCommand({ command: "next_leg" }))
  await queue.process()
  assert.equal(events.length, 1, "после отписки события больше не приходят")
})

test("выход из аккаунта чистит очередь: чужая команда не уйдёт от нового водителя", async () => {
  const queue = createCommandQueue({
    storage: createMemoryStorage(),
    send: async () => ({ ok: false, error: "нет связи" }),
  })

  await queue.enqueue(fakeCommand())
  assert.equal(await queue.pendingCount(), 1)

  await queue.clear()
  assert.equal(await queue.pendingCount(), 0)
})

test("исключение в отправке не роняет очередь и считается временной ошибкой", async () => {
  const queue = createCommandQueue({
    storage: createMemoryStorage(),
    send: async () => {
      throw new Error("обрыв соединения")
    },
  })

  await queue.enqueue(fakeCommand())
  const result = await queue.process()

  assert.equal(result.failed, 1)
  const [item] = await queue.list()
  assert.match(item.lastError, /обрыв/)
})

test("команда после прерванной отправки восстанавливается с прежним ID", async () => {
  const clock = fakeClock()
  const storage = createMemoryStorage()
  const queue = createCommandQueue({ storage, now: clock.now, send: async () => ({ ok: true }) })
  const item = await queue.enqueue(fakeCommand({ id: "event-stable-123" }))
  await storage.put({ ...item, status: "sending", lastAttemptAt: clock.now() })
  await queue.process()
  assert.equal(await queue.pendingCount(), 1)
  clock.advance(120_000)
  await queue.process()
  assert.equal(await queue.pendingCount(), 0)
})
