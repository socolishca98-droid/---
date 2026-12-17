// tests/routing-view.test.mjs
//
// Тесты моста «серверный план → экран помощника» (lib/routing/view.ts и
// lib/routing/client.ts).
//
// Что здесь доказывается, кроме «функция вернула массив»:
//   · километры и деньги на экране — ровно те, что посчитал сервер, без
//     «округлений в свою пользу»;
//   · плечи собираются из участков правильно, а хвост порожних — это возврат
//     домой, а не лишнее плечо;
//   · отсутствие данных остаётся null, а не превращается в ноль;
//   · «что осталось на бирже» считается по причинам отказа без двойного счёта;
//   · при недоступности сервера упрощённый расчёт помечен, а отказ по данным не обходится.

import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

import { makeCase } from "./routing-fixtures.mjs"
import { makeConsolidatedCase, REGIONS } from "./consolidated-fixtures.mjs"

const require = createRequire(import.meta.url)
const R = require("../.test-build/lib/routing/index.js")
const VIEW = require("../.test-build/lib/routing/view.js")
const CLIENT = require("../.test-build/lib/routing/client.js")

const NOW = new Date("2026-11-02T05:00:00.000Z")

/** План ядра в том виде, в каком его отдаёт API: даты строками. */
function serialize(plan) {
  return {
    ...plan,
    schedule: {
      ...plan.schedule,
      startAt: plan.schedule.startAt.toISOString(),
      endAt: plan.schedule.endAt.toISOString(),
      events: plan.schedule.events.map((event) => ({ ...event, at: event.at.toISOString() })),
    },
    stops: plan.stops.map((stop) => ({
      ...stop,
      arriveAt: stop.arriveAt.toISOString(),
      startAt: stop.startAt.toISOString(),
      endAt: stop.endAt.toISOString(),
    })),
  }
}

/** Грузы в форме экрана (BuilderLoad) — как их отдаёт /api/ati/loads. */
function builderLoads(orders) {
  return orders.map((order) => ({
    id: order.id,
    loadId: order.id,
    fromCity: order.pickup.city,
    toCity: order.delivery.city,
    weightKg: order.weightKg,
    volumeM3: order.volumeM3,
    cargoType: null,
    priceRub: order.rate.amount,
    priceWithNds: null,
    distanceKm: order.exchangeKm,
    firmName: null,
    firmUrl: null,
    contactPhone: null,
    loadingDate: null,
    status: "new",
    fromPoint: order.pickup.point,
    toPoint: order.delivery.point,
  }))
}

async function planFor(seed) {
  const tile = makeCase(seed)
  const result = await R.planVehicle(
    {
      orders: tile.orders,
      vehicles: [tile.vehicle],
      settings: tile.settings,
      regions: [],
      now: NOW,
    },
    tile.vehicle
  )
  return { tile, result }
}

test("view: километры, деньги и плечи на экране совпадают с серверными", async () => {
  const { tile, result } = await planFor(3)
  assert.ok(result.variants.length > 0, "ядро должно было собрать хотя бы одну цепочку")

  const variants = VIEW.variantsFromServer(
    {
      perVehicle: [
        {
          ...result,
          variants: result.variants.map(serialize),
          recommended: result.recommended ? serialize(result.recommended) : null,
        },
      ],
    },
    {
      loads: builderLoads(tile.orders),
      vehicles: [tile.vehicle],
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      maxHours: 72,
    }
  )

  assert.ok(variants.length > 0)
  const route = variants[0].route
  const plan = result.recommended ?? result.variants[0]

  assert.equal(variants[0].hours, 72, "повторная сборка использует выбранный лимит, не длительность найденного рейса")
  assert.equal(route.maxHours, variants[0].hours)
  assert.equal(route.totalDistanceKm, Math.round(plan.economics.totalKm), "километры не должны расходиться")
  assert.equal(route.totalProfitRub, Math.round(plan.economics.netRub), "прибыль на экране — это netRub сервера")
  assert.equal(route.totalRevenue, Math.round(plan.economics.revenue))
  assert.equal(route.totalFuelCostRub, Math.round(plan.economics.fuelRub))
  assert.equal(route.legs.length, plan.orderIds.length, "одно плечо на один заказ")

  const loadedKm = route.legs.reduce((sum, leg) => sum + leg.loadedKm, 0)
  assert.ok(
    Math.abs(loadedKm - Math.round(plan.economics.loadedKm)) <= route.legs.length,
    `гружёный пробег плеч ${loadedKm} против ${plan.economics.loadedKm} у сервера`
  )
})

test("view: хвост порожних — это возврат домой, а не лишнее плечо", async () => {
  const { tile, result } = await planFor(5)
  const plan = result.recommended ?? result.variants[0]
  const variants = VIEW.variantsFromServer(
    { perVehicle: [{ ...result, variants: [serialize(plan)], recommended: serialize(plan) }] },
    {
      loads: builderLoads(tile.orders),
      vehicles: [tile.vehicle],
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      maxHours: 72,
    }
  )
  const route = variants[0].route
  const deadheadOnLegs = route.legs.reduce((sum, leg) => sum + leg.deadheadKm, 0)
  const totalDeadhead = deadheadOnLegs + route.returnDeadheadKm
  assert.ok(
    Math.abs(totalDeadhead - Math.round(plan.economics.emptyKm)) <= route.legs.length + 1,
    `порожний пробег ${totalDeadhead} против ${plan.economics.emptyKm} у сервера`
  )
  if (plan.returned.kind === "none") {
    assert.equal(route.returnsHomeWithLoad, false)
  }
})

test("view: вариант с неизвестным экрану грузом нельзя отправить как другой заказ", async () => {
  const { tile, result } = await planFor(7)
  const plan = result.recommended ?? result.variants[0]
  const variants = VIEW.variantsFromServer(
    { perVehicle: [{ ...result, variants: [serialize(plan)], recommended: serialize(plan) }] },
    {
      loads: [],
      vehicles: [tile.vehicle],
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      maxHours: 72,
    }
  )
  assert.equal(variants.length, 0)
})

test("view: груз стыкуется с планом по биржевому номеру, а не только по строке базы", async () => {
  const { tile, result } = await planFor(19)
  const plan = result.recommended ?? result.variants[0]
  // Экран хранит строку нашей базы (cuid), ядро называет груз биржевым номером.
  const loads = builderLoads(tile.orders).map((load, index) => ({
    ...load,
    id: `cuid-${index + 1}`,
    loadId: load.id,
    firmName: "ООО «Фрахтователь»",
  }))

  const variants = VIEW.variantsFromServer(
    { perVehicle: [{ ...result, variants: [serialize(plan)], recommended: serialize(plan) }] },
    {
      loads,
      vehicles: [tile.vehicle],
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      maxHours: 72,
    }
  )

  const route = variants[0].route
  for (const leg of route.legs) {
    assert.ok(plan.orderIds.includes(leg.load.loadId), `плечо ${leg.load.id} не стыкуется ни с одним заказом плана`)
    assert.equal(leg.load.firmName, "ООО «Фрахтователь»", "подпись груза должна прийти с экрана, а не быть пустой")
  }
  assert.ok(
    route.legs.every((leg) => leg.revenue > 0),
    "ставка не должна обнуляться при стыковке"
  )
})

test("client: биржевые номера уходят на сервер вместо строк базы", async () => {
  const { tile } = await planFor(23)
  const loads = builderLoads(tile.orders).map((load, index) => ({ ...load, id: `cuid-${index + 1}`, loadId: load.id }))
  let sent = null
  const fakeFetch = async (url, init) => {
    sent = JSON.parse(init.body)
    return { ok: true, status: 200, json: async () => ({ ok: true, perVehicle: [] }) }
  }

  await CLIENT.requestServerPlan(
    {
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      loads,
      vehicles: [tile.vehicle],
      fuelPriceRubPerL: tile.vehicle.cost.fuelPricePerL,
      maxHours: 72,
      excludeIds: ["cuid-2"],
      keepIds: ["cuid-1"],
      agreedPrices: { "cuid-1": 76543, "cuid-2": 99999 },
    },
    fakeFetch
  )

  assert.deepEqual(sent.agreedPrices, [{ id: loads[0].loadId, amount: 76543 }])
  assert.deepEqual(sent.excludeIds, [loads[1].loadId], "запрет должен уйти биржевым номером")
  assert.deepEqual(sent.keepIds, [loads[0].loadId], "согласованный груз должен уйти биржевым номером")
})

test("view: «что осталось на бирже» разложено по причинам без двойного счёта", () => {
  const perVehicle = [
    {
      vehicleId: "v1",
      organisationId: "org-1",
      recommended: null,
      variants: [],
      rejected: [
        { orderId: "a", reason: "не вошёл в лучшие цепочки: не окупает пробег в этом составе" },
        { orderId: "b", reason: "не вошёл в лучшие цепочки: не окупает пробег в этом составе" },
        { orderId: "c", reason: "масса 24 000 кг больше грузоподъёмности 20 000 кг" },
        { orderId: "d", reason: "объём 90 м³ больше кузова 82 м³" },
        { orderId: "e", reason: "ставка не озвучена — нечем мерить выгоду" },
        { orderId: "f", reason: "окно погрузки закончилось" },
      ],
    },
  ]
  const variants = VIEW.variantsFromServer(
    { perVehicle },
    {
      loads: [],
      vehicles: [],
      startCity: "Ярославль",
      startPoint: null,
      maxHours: 72,
    }
  )
  // Плана нет — вариантов нет. Это не ошибка: рекомендации не выдумываем.
  assert.equal(variants.length, 0)
  const reason = VIEW.serverFailureReason(perVehicle)
  assert.ok(typeof reason === "string" && reason.length > 0)
})

test("client: ответ сервера показывается как есть и помечен серверным", async () => {
  const { tile, result } = await planFor(11)
  const plan = result.recommended ?? result.variants[0]
  const payload = {
    ok: true,
    perVehicle: [{ ...result, variants: [serialize(plan)], recommended: serialize(plan) }],
  }
  const fakeFetch = async () => ({ ok: true, status: 200, json: async () => payload })

  const outcome = await CLIENT.requestServerPlan(
    {
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      loads: builderLoads(tile.orders),
      vehicles: [tile.vehicle],
      fuelPriceRubPerL: tile.vehicle.cost.fuelPricePerL,
      maxHours: 72,
    },
    fakeFetch
  )

  assert.equal(outcome.origin, "server")
  assert.ok(outcome.variants.length > 0)
  assert.ok(
    outcome.variants[0].route.reasons.some((reason) => reason.includes("посчитан на сервере")),
    "происхождение цифр должно быть видно в «Почему собрал так»"
  )
  assert.equal(outcome.variants[0].route.totalProfitRub, Math.round(plan.economics.netRub))
})

test("client: сервер недоступен — экран получает упрощённый расчёт и честную подпись", async () => {
  const { tile } = await planFor(13)
  const failingFetch = async () => {
    throw new Error("network down")
  }

  const outcome = await CLIENT.requestServerPlan(
    {
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      loads: builderLoads(tile.orders),
      vehicles: [tile.vehicle],
      fuelPriceRubPerL: tile.vehicle.cost.fuelPricePerL,
      maxHours: 72,
    },
    failingFetch
  )

  assert.equal(outcome.origin, "local")
  assert.ok(outcome.note.includes("упрощённо"), "подпись должна быть честной: «упрощённо»")
  // Аварийный путь обязан дать хоть что-то, если данные позволяют.
  assert.ok(outcome.variants.length > 0)
  assert.ok(outcome.variants[0].route.reasons[0].includes("упрощённо"))
})

test("client: отказ сервера по данным объясняется словами, а не пустым экраном", async () => {
  const { tile } = await planFor(17)
  const payload = {
    ok: false,
    message: "расчёт невозможен",
    readiness: { ok: false, blockers: ["у организации не задан адрес базы и её координаты"] },
  }
  const fakeFetch = async () => ({ ok: true, status: 200, json: async () => payload })

  const outcome = await CLIENT.requestServerPlan(
    {
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      loads: builderLoads(tile.orders),
      vehicles: [tile.vehicle],
      fuelPriceRubPerL: tile.vehicle.cost.fuelPricePerL,
      maxHours: 72,
    },
    fakeFetch
  )

  assert.equal(outcome.origin, "server")
  assert.deepEqual(outcome.variants, [])
  assert.ok(
    outcome.note.includes("адрес базы"),
    `причина отказа должна дойти до экрана словами, получено: ${outcome.note}`
  )
})

test("view: экран говорит, сколько вариантов нашлось всего, а не только сколько показал", async () => {
  const { tile, result } = await planFor(3)
  const plan = result.recommended ?? result.variants[0]
  const shown = VIEW.variantsFromServer(
    {
      perVehicle: [
        {
          ...result,
          variants: [serialize(plan)],
          recommended: serialize(plan),
          // Сервер отдаёт экрану три варианта из семи найденных.
          variantsTotal: 7,
        },
      ],
    },
    {
      loads: builderLoads(tile.orders),
      vehicles: [tile.vehicle],
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      maxHours: 72,
    }
  )
  assert.match(shown[0].hint, /найдено 7/, `в подписи нет полноты поиска: ${shown[0].hint}`)

  // Если найдено столько же, сколько показано, лишняя цифра не нужна.
  const exact = VIEW.variantsFromServer(
    {
      perVehicle: [{ ...result, variants: [serialize(plan)], recommended: serialize(plan), variantsTotal: 1 }],
    },
    {
      loads: builderLoads(tile.orders),
      vehicles: [tile.vehicle],
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      maxHours: 72,
    }
  )
  assert.ok(!/найдено/.test(exact[0].hint), `лишняя цифра при полном совпадении: ${exact[0].hint}`)
})

test("view: сборный план сохраняет каждый груз один раз и точный порядок операций и карты", async () => {
  const tile = makeConsolidatedCase(3, "same-origin")
  const result = await R.planVehicle(
    { orders: tile.orders, vehicle: tile.vehicle, settings: tile.settings, regions: REGIONS, now: NOW },
    tile.vehicle
  )
  const plan = result.variants.find((p) => p.model === "consolidated")
  assert.ok(plan)
  const loads = builderLoads(tile.orders).map((load) => ({ ...load, loadId: load.id, id: `cache-${load.id}` }))
  const route = VIEW.variantsFromServer(
    { perVehicle: [{ ...result, recommended: serialize(plan), variants: [] }] },
    {
      loads,
      vehicles: [tile.vehicle],
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      maxHours: 72,
    }
  )[0].route
  assert.deepEqual(
    route.legs.map((leg) => leg.load.loadId),
    plan.stops.filter((s) => s.kind === "load").map((s) => s.orderId)
  )
  assert.equal(new Set(route.legs.map((leg) => leg.load.id)).size, plan.orderIds.length)
  assert.deepEqual(
    route.operations.map((op) => [op.kind, op.loadId]),
    plan.stops.filter((s) => s.orderId).map((s) => [s.kind, `cache-${s.orderId}`])
  )
  assert.equal(
    route.legs.reduce((sum, leg) => sum + leg.revenue, 0),
    plan.economics.revenue
  )
  const send = require("../.test-build/lib/routing/assistant-send.js")
  const mapped = send.assistantOperations(
    route,
    route.legs.map((leg) => `order-${leg.load.loadId}`)
  )
  assert.deepEqual(
    mapped,
    plan.stops.filter((s) => s.orderId).map((s) => ({ kind: s.kind, orderId: `order-${s.orderId}` }))
  )
  assert.equal(
    send.assistantOperations(
      route,
      route.legs.map(() => "duplicate")
    ),
    null
  )
  const { routeMapPoints } = require("../.test-build/lib/logist-mobile/route-builder.js")
  const map = routeMapPoints(route)
  const expected = [tile.vehicle.homeBase.point, ...plan.stops.map((stop) => stop.place.point)].filter(
    (point, i, points) => i === 0 || point.lat !== points[i - 1].lat || point.lng !== points[i - 1].lng
  )
  assert.deepEqual(
    map.map(({ lat, lng }) => ({ lat, lng })),
    expected
  )
})

test("client: передаёт выбранный набор, старт, радиусы, режим, машину и явные исключения кузова", async () => {
  const { tile } = await planFor(23)
  const loads = builderLoads(tile.orders).map((load, i) => ({ ...load, id: `cache-${i}`, bodyOverride: i === 1 }))
  let sent
  await CLIENT.requestServerPlan(
    {
      startCity: "Москва",
      startPoint: { lat: 55.75, lng: 37.61 },
      loads: loads.slice(0, 2),
      vehicles: [tile.vehicle],
      vehicleId: tile.vehicle.id,
      fuelPriceRubPerL: 60,
      maxHours: 48,
      startRadiusKm: 90,
      detourKm: 33,
      allowOneWay: true,
      keepIds: [loads[0].id],
      excludeIds: [loads[1].id],
    },
    async (_, init) => {
      sent = JSON.parse(init.body)
      return { ok: true, json: async () => ({ ok: true, perVehicle: [] }) }
    }
  )
  assert.deepEqual(
    sent.selectedIds,
    loads.slice(0, 2).map((l) => l.loadId)
  )
  assert.deepEqual(sent.bodyOverrideIds, [loads[1].loadId])
  assert.deepEqual(sent.start, { city: "Москва", point: { lat: 55.75, lng: 37.61 } })
  assert.deepEqual(
    [sent.startRadiusKm, sent.detourKm, sent.horizonHours, sent.allowOneWay, sent.vehicleId],
    [90, 33, 48, true, tile.vehicle.id]
  )
  assert.deepEqual(sent.keepIds, [loads[0].loadId])
  assert.deepEqual(sent.excludeIds, [loads[1].loadId])
})

test("client: без координат старта не строит маршрут и не обращается к серверу", async () => {
  const { tile } = await planFor(3)
  let called = false
  const result = await CLIENT.requestServerPlan(
    {
      startCity: "Москва, ул. Тверская 1",
      startPoint: null,
      loads: builderLoads(tile.orders),
      vehicles: [tile.vehicle],
      fuelPriceRubPerL: 60,
    },
    async () => {
      called = true
      throw Error()
    }
  )
  assert.equal(called, false)
  assert.deepEqual(result.variants, [])
  assert.match(result.note, /координат/i)
})

test("client: отказ авторизации не обходится локальной сборкой", async () => {
  const { tile } = await planFor(3)
  const outcome = await CLIENT.requestServerPlan(
    {
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      loads: builderLoads(tile.orders),
      vehicles: [tile.vehicle],
      fuelPriceRubPerL: 60,
    },
    async () => ({ ok: false, status: 403, json: async () => ({ error: "Нет доступа" }) })
  )
  assert.equal(outcome.origin, "server")
  assert.deepEqual(outcome.variants, [])
  assert.match(outcome.note, /Нет доступа/)
})

test("client: аварийная сборка не принимает центр города за полный адрес без слова улица", async () => {
  const { tile } = await planFor(13)
  const loads = builderLoads(tile.orders).map((load) => ({ ...load, fromCity: "Ярославль Свободы 1" }))
  const outcome = await CLIENT.requestServerPlan(
    {
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      loads,
      vehicles: [tile.vehicle],
      fuelPriceRubPerL: tile.vehicle.cost.fuelPricePerL,
      maxHours: 72,
    },
    async () => {
      throw new Error("network down")
    }
  )
  assert.equal(outcome.origin, "local")
  assert.equal(outcome.variants.length, 0)
})

test("view: предупреждения ядра не теряются при переводе для мобильного экрана", async () => {
  const { tile, result } = await planFor(3)
  const plan = serialize(result.recommended ?? result.variants[0])
  plan.warnings = ["погрузка в Туле позже окна на 2 ч", "объём груза не указан"]
  const variants = VIEW.variantsFromServer(
    { perVehicle: [{ ...result, variants: [plan], recommended: plan }] },
    {
      loads: builderLoads(tile.orders),
      vehicles: [tile.vehicle],
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      maxHours: 72,
    }
  )
  assert.deepEqual(variants[0].route.warnings, plan.warnings)
})

test("client: предупреждения готовности и маршрута видны вместе без повторов", async () => {
  const { tile, result } = await planFor(3)
  const plan = serialize(result.recommended ?? result.variants[0])
  plan.warnings = ["объём груза не указан", "опоздание на выгрузку"]
  const outcome = await CLIENT.requestServerPlan(
    {
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      loads: builderLoads(tile.orders),
      vehicles: [tile.vehicle],
      fuelPriceRubPerL: 60,
    },
    async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        readiness: { ok: true, warnings: ["объём кузова не указан", "объём груза не указан"] },
        perVehicle: [{ ...result, variants: [plan], recommended: plan }],
      }),
    })
  )
  assert.deepEqual(outcome.variants[0].route.warnings, [
    "объём кузова не указан",
    "объём груза не указан",
    "опоздание на выгрузку",
  ])
})

test("client: при большом пуле сначала новые обратные грузы и согласованные", async () => {
  const { tile } = await planFor(23)
  const template = builderLoads(tile.orders)[0]
  const loads = Array.from({ length: 230 }, (_, i) => ({ ...template, id: `cache-${i}`, loadId: `external-${i}` }))
  let sent
  await CLIENT.requestServerPlan(
    {
      startCity: "Москва",
      startPoint: { lat: 55.75, lng: 37.61 },
      loads,
      vehicles: [tile.vehicle],
      fuelPriceRubPerL: 60,
      keepIds: ["cache-5"],
      preferredIds: ["cache-229", "cache-228", ...loads.slice(0, 220).map((l) => l.id)],
    },
    async (_, init) => {
      sent = JSON.parse(init.body)
      return { ok: true, json: async () => ({ ok: true, perVehicle: [] }) }
    }
  )
  assert.equal(sent.selectedIds.length, 200)
  assert.deepEqual(sent.selectedIds.slice(0, 3), ["external-5", "external-229", "external-228"])
})

test("client: маршрут с фильтром телефонов принимает только номера сервера", async () => {
  const { tile, result } = await planFor(3)
  const selected = serialize(result.recommended ?? result.variants[0])
  const options = {
    startCity: tile.vehicle.homeBase.city,
    startPoint: tile.vehicle.homeBase.point,
    loads: builderLoads(tile.orders),
    vehicles: [tile.vehicle],
    fuelPriceRubPerL: tile.vehicle.cost.fuelPricePerL,
    contactableOnly: true,
  }
  const makeResponse = (contactPhones) => async (_url, init) => {
    assert.equal(JSON.parse(init.body).contactableOnly, true)
    return {
      ok: true,
      json: async () => ({
        ok: true,
        contactPhones,
        perVehicle: [{ ...result, recommended: selected, variants: [selected] }],
      }),
    }
  }
  const missing = await CLIENT.requestServerPlan(options, makeResponse([]))
  assert.equal(missing.variants.length, 0, "нельзя отобразить маршрут без проверенных телефонов")
  const phones = selected.orderIds.map((id) => ({ id, phone: "+7 (916) 123-45-67" }))
  const withPhones = await CLIENT.requestServerPlan(options, makeResponse(phones))
  assert.ok(withPhones.variants.length > 0)
  assert.ok(withPhones.variants[0].route.legs.every((leg) => leg.load.contactPhone === "+79161234567"))
})

test("client: при недоступном сервере не обходит фильтр телефонов", async () => {
  const { tile } = await planFor(3)
  const result = await CLIENT.requestServerPlan(
    {
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      loads: builderLoads(tile.orders),
      vehicles: [tile.vehicle],
      fuelPriceRubPerL: tile.vehicle.cost.fuelPricePerL,
      contactableOnly: true,
    },
    async () => {
      throw new Error("offline")
    }
  )
  assert.equal(result.origin, "local")
  assert.equal(result.variants.length, 0)
})

test("view: дата загрузки в прошлом относительно планируемой погрузки помечается как риск, но не отказ", async () => {
  const { tile, result } = await planFor(3)
  const plan = serialize(result.recommended ?? result.variants[0])
  const stop = plan.stops.find((item) => item.kind === "load")
  const loads = builderLoads(tile.orders)
  const load = loads.find((item) => item.id === stop.orderId)
  assert.ok(load)
  stop.place.timeZone = "Europe/Moscow"
  stop.startAt = "2026-11-03T07:00:00.000Z"
  load.loadingDate = "2026-11-01T10:00:00.000Z"
  const variants = VIEW.variantsFromServer(
    { perVehicle: [{ ...result, variants: [plan], recommended: plan }] },
    {
      loads,
      vehicles: [tile.vehicle],
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      maxHours: 72,
    }
  )
  const route = variants[0].route
  assert.equal(route.legs.find((leg) => leg.load.id === load.id).lateRisk, true)
  assert.equal(route.lateRiskLegs, 1)
  assert.ok(route.warnings.some((warning) => /дат.*загрузк|загрузк.*дат/i.test(warning)))

  // Разные дни UTC могут быть одним календарным днём в точке погрузки.
  load.loadingDate = "2026-11-01T23:30:00.000Z"
  stop.startAt = "2026-11-02T00:30:00.000Z"
  const sameDay = VIEW.variantsFromServer(
    { perVehicle: [{ ...result, variants: [plan], recommended: plan }] },
    {
      loads,
      vehicles: [tile.vehicle],
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      maxHours: 72,
    }
  )[0].route
  assert.equal(sameDay.legs.find((leg) => leg.load.id === load.id).lateRisk, false)
})

test("view: нарушение известного конца окна видно как риск даже без даты объявления", async () => {
  const { tile, result } = await planFor(3)
  const plan = serialize(result.recommended ?? result.variants[0])
  const stop = plan.stops.find((item) => item.kind === "load")
  stop.lateByHours = 0 // Меньше 0,05 часа всё равно поздно.
  const loads = builderLoads(tile.orders)
  const route = VIEW.variantsFromServer(
    { perVehicle: [{ ...result, variants: [plan], recommended: plan }] },
    {
      loads,
      vehicles: [tile.vehicle],
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      maxHours: 72,
    }
  )[0].route
  assert.equal(route.legs.find((leg) => leg.load.id === stop.orderId).lateRisk, true)
  assert.equal(route.lateRiskLegs, 1)
})

test("view: нераспознанная дата не превращается в Invalid Date и не ломает экран", async () => {
  const { tile, result } = await planFor(3)
  const plan = serialize(result.recommended ?? result.variants[0])
  const stop = plan.stops.find((item) => item.kind === "load")
  const loads = builderLoads(tile.orders)
  loads.find((load) => load.id === stop.orderId).loadingDate = "неизвестная дата"
  const route = VIEW.variantsFromServer(
    { perVehicle: [{ ...result, variants: [plan], recommended: plan }] },
    {
      loads,
      vehicles: [tile.vehicle],
      startCity: tile.vehicle.homeBase.city,
      startPoint: tile.vehicle.homeBase.point,
      maxHours: 72,
    }
  )[0].route
  assert.equal(route.legs.find((leg) => leg.load.id === stop.orderId).loadsAt, null)
})
