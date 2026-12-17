import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { makeConsolidatedCase } from "./consolidated-fixtures.mjs"
const require = createRequire(import.meta.url)
const T = require("../.test-build/lib/routing/time.js")
const R = require("../.test-build/lib/routing/index.js")
const d = (value) => new Date(value)
const berlin = {
  id: "berlin",
  city: "Берлин",
  region: null,
  point: { lat: 52.52, lng: 13.405 },
  timeZone: "Europe/Berlin",
}

for (const [label, dates] of [
  ["обычный порядок", ["2026-10-25T00:30:00Z", "2026-10-25T01:30:00Z"]],
  ["обратный порядок", ["2026-10-25T01:45:00Z", "2026-10-25T00:45:00Z"]],
]) {
  test(`часовой пояс Berlin при переводе часов: ${label}`, () => {
    for (const stamp of dates) {
      const expected = stamp.includes("T00:") ? 120 : 60
      assert.equal(T.zoneOffsetMinutes(d(stamp), "Europe/Berlin"), expected)
    }
  })
}

test("открытие после весеннего перехода происходит в 08:00 местного времени", () => {
  const arrival = d("2026-03-29T00:30:00Z")
  const expected = "2026-03-29T06:00:00.000Z"
  const ready = T.readyFrom(arrival, berlin, null, 8)
  const fast = T.readyFromMs(+arrival, berlin.timeZone, null, 8)
  assert.equal(ready.startAt.toISOString(), expected)
  assert.equal(new Date(fast.startMs).toISOString(), expected)
  assert.equal(ready.waitingHours, 5.5)
  assert.equal(fast.waitingHours, ready.waitingHours)
})

test("осеннее повторение часа: учитывается ближайшее ещё не прошедшее открытие", () => {
  assert.equal(T.atLocalHour(d("2026-10-25T00:30:00Z"), "Europe/Berlin", 2).toISOString(), "2026-10-25T01:00:00.000Z")
  const arrival = d("2026-10-24T23:30:00Z")
  assert.equal(T.readyFrom(arrival, berlin, null, 2).startAt.toISOString(), "2026-10-25T00:00:00.000Z")
})

test("несуществующее время открытия: первый реальный момент после скачка", () => {
  const arrival = d("2026-03-29T00:30:00Z")
  assert.equal(T.readyFrom(arrival, berlin, null, 2).startAt.toISOString(), "2026-03-29T01:00:00.000Z")
  assert.equal(
    new Date(T.readyFromMs(+arrival, berlin.timeZone, null, 2).startMs).toISOString(),
    "2026-03-29T01:00:00.000Z"
  )
})

test("переход на 30 минут и несуществующее открытие на Lord Howe", () => {
  const zone = "Australia/Lord_Howe"
  assert.equal(T.zoneOffsetMinutes(d("2026-10-03T15:15:00Z"), zone), 630)
  assert.equal(T.zoneOffsetMinutes(d("2026-10-03T15:45:00Z"), zone), 660)
  const arrival = d("2026-10-03T15:00:00Z")
  assert.equal(
    T.readyFrom(arrival, { ...berlin, timeZone: zone }, null, 2).startAt.toISOString(),
    "2026-10-03T15:30:00.000Z"
  )
  assert.equal(
    T.readyFrom(arrival, { ...berlin, timeZone: zone }, null, 8).startAt.toISOString(),
    "2026-10-03T21:00:00.000Z"
  )
})

test("быстрый календарь не считает вечер до 1970 года утренним временем", () => {
  const arrival = d("1969-12-31T23:30:00Z")
  assert.equal(T.readyFromMs(+arrival, "UTC", null, 8).startMs, +arrival)
})

test("переход часов не отбрасывает маршрут, успевающий к ограничению срока", () => {
  const tile = makeConsolidatedCase(1, "same-origin")
  const vehicle = { ...tile.vehicle, homeBase: berlin, returnBase: berlin }
  const order = {
    ...tile.orders[0],
    id: "dst",
    pickup: berlin,
    delivery: berlin,
    weightKg: 1000,
    volumeM3: 5,
    exchangeKm: null,
    window: { pickup: {}, delivery: {} },
    rate: { amount: 100000, status: "CONFIRMED" },
  }
  const settings = {
    ...tile.settings,
    returnMode: "required",
    maxRouteHours: 7,
    maxLegs: 1,
    preparationHours: 0,
    minHandlingHours: 0.5,
    handlingHoursPerTon: 0,
    openingHour: 8,
    drivingLimitHours: 24,
    restHours: 0,
  }
  const context = {
    vehicle,
    orders: [order],
    settings,
    now: d("2026-03-29T00:30:00Z"),
    distance: new R.DistanceEngine({ regions: [] }),
    stats: {
      consideredStates: 0,
      prunedStates: 0,
      distanceCalls: 0,
      distanceCacheHits: 0,
      elapsedMs: 0,
      exact: true,
      exactSequential: true,
      exactConsolidated: true,
      exactLimit: 12,
      truncations: [],
    },
  }
  const moves = [
    { kind: "load", order },
    { kind: "unload", order },
  ]
  const materialized = R.materialize(context, moves, { model: "sequential", includeReturn: true, exact: false })
  assert.ok(materialized.plan, materialized.infeasible)
  assert.equal(materialized.plan.schedule.endAt.toISOString(), "2026-03-29T07:00:00.000Z")
  assert.ok(R.searchSequential(context).some((plan) => plan.orderIds.includes("dst")))
})

test("пропущенный календарный день: открытие наступает в первый реальный момент", () => {
  // На Самоа 30 декабря 2011 года было пропущено при смене часового пояса.
  assert.equal(T.atLocalHour(d("2011-12-29T21:00:00Z"), "Pacific/Apia", 8).toISOString(), "2011-12-30T10:00:00.000Z")
})

test("местные смещения совпадают с независимым форматированием ICU на разных датах", () => {
  const zones = [
    "Europe/Berlin",
    "Europe/London",
    "Europe/Moscow",
    "America/New_York",
    "America/Santiago",
    "Australia/Lord_Howe",
    "Pacific/Chatham",
    "Asia/Kathmandu",
    "Pacific/Apia",
  ]
  const dates = [
    "2026-03-08T06:59:00Z",
    "2026-03-08T07:01:00Z",
    "2026-03-29T00:59:00Z",
    "2026-03-29T01:01:00Z",
    "2026-10-03T15:29:00Z",
    "2026-10-03T15:31:00Z",
    "2026-10-25T00:59:00Z",
    "2026-10-25T01:01:00Z",
    "2026-11-01T05:59:00Z",
    "2026-11-01T06:01:00Z",
  ]
  for (const zone of zones) {
    const formatter = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
    for (const stamp of dates) {
      const instant = d(stamp)
      const name = formatter.formatToParts(instant).find((part) => part.type === "timeZoneName").value
      const match = /^GMT([+-])(\d\d):(\d\d)$/.exec(name)
      const expected = name === "GMT" ? 0 : (match[1] === "+" ? 1 : -1) * (+match[2] * 60 + +match[3])
      assert.equal(T.zoneOffsetMinutes(instant, zone), expected, `${zone}: ${stamp}`)
    }
  }
})

test("календарь сборной модели и материализация согласованы при переходе часов", () => {
  const tile = makeConsolidatedCase(1, "same-origin")
  const orders = [0, 1].map((i) => ({
    ...tile.orders[i],
    id: `dst-${i}`,
    pickup: berlin,
    delivery: berlin,
    weightKg: 1000,
    volumeM3: 5,
    exchangeKm: null,
    window: { pickup: {}, delivery: {} },
    rate: { amount: 100000, status: "CONFIRMED" },
  }))
  const settings = {
    ...tile.settings,
    returnMode: "required",
    maxRouteHours: 8,
    maxLegs: 2,
    maxConcurrentOrders: 2,
    preparationHours: 0,
    minHandlingHours: 0.5,
    handlingHoursPerTon: 0,
    openingHour: 8,
    drivingLimitHours: 24,
    restHours: 0,
  }
  const context = {
    vehicle: { ...tile.vehicle, homeBase: berlin, returnBase: berlin },
    orders,
    settings,
    now: d("2026-03-29T00:30:00Z"),
    distance: new R.DistanceEngine({ regions: [] }),
    stats: {
      consideredStates: 0,
      prunedStates: 0,
      distanceCalls: 0,
      distanceCacheHits: 0,
      elapsedMs: 0,
      exact: true,
      exactSequential: true,
      exactConsolidated: true,
      exactLimit: 12,
      truncations: [],
    },
  }
  const plans = R.searchConsolidated(context, { requiredIds: orders.map((order) => order.id) })
  assert.ok(plans.length > 0)
  assert.equal(plans[0].schedule.endAt.toISOString(), "2026-03-29T08:00:00.000Z")
})

test("время открытия сверяется с независимым поминутным перебором в разных поясах", () => {
  const zones = [
    "Europe/Berlin",
    "Europe/London",
    "Europe/Moscow",
    "America/New_York",
    "America/Santiago",
    "Australia/Lord_Howe",
    "Pacific/Chatham",
    "Asia/Kathmandu",
    "Pacific/Apia",
  ]
  const transitions = [
    "2026-03-08T04:30:00Z",
    "2026-03-29T00:30:00Z",
    "2026-04-04T14:30:00Z",
    "2026-10-03T14:30:00Z",
    "2026-10-25T00:30:00Z",
    "2026-11-01T04:30:00Z",
  ]
  let checked = 0
  for (const zone of zones) {
    const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" })
    const localHour = (ms) => Number(fmt.format(new Date(ms)))
    for (const stamp of transitions)
      for (const delta of [-3, -1, 0, 1, 3])
        for (const opening of [2, 3, 8, 14]) {
          const arrival = +d(stamp) + delta * 3_600_000
          let expected = arrival
          let count = 0
          while (localHour(expected) < opening && count++ < 1800) expected += 60_000
          assert.ok(count < 1800)
          assert.equal(
            T.readyFromMs(arrival, zone, null, opening).startMs,
            expected,
            `${zone} ${stamp}, сдвиг ${delta} ч, открытие ${opening}:00`
          )
          checked++
        }
  }
  assert.equal(checked, 1080)
})
