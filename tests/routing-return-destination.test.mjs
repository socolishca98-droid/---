import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { makeCase, placeOf, REGIONS } from "./routing-fixtures.mjs"
const require = createRequire(import.meta.url)
const R = require("../.test-build/lib/routing/index.js")
const { requestServerPlan } = require("../.test-build/lib/routing/client.js")
const { routeMapPoints } = require("../.test-build/lib/logist-mobile/route-builder.js")

function input(destination) {
  const fixture = makeCase(1)
  const start = placeOf("Ярославль")
  const vehicle = { ...fixture.vehicle, homeBase: start, returnBase: destination }
  const order = {
    ...fixture.orders[0],
    pickup: start,
    delivery: placeOf("Москва"),
    weightKg: 1000,
    volumeM3: 3,
    rate: { amount: 100000, status: "CONFIRMED" },
    exchangeKm: null,
  }
  return {
    vehicle,
    order,
    settings: {
      ...fixture.settings,
      maxRouteHours: 120,
      returnMode: "required",
      startRadiusKm: 1000,
      maxLegs: 2,
      minContributionPerKm: 0,
    },
  }
}
test("разные старт и возврат входят в расчёт времени, расходов и независимую проверку", async () => {
  const destination = placeOf("Воронеж")
  const f = input(destination)
  const base = {
    orders: [f.order],
    vehicles: [f.vehicle],
    settings: f.settings,
    regions: REGIONS,
    now: new Date("2026-11-02T05:00:00Z"),
  }
  const result = await R.planVehicle(base, f.vehicle)
  assert.ok(result.recommended)
  const plan = result.recommended
  assert.equal(plan.stops.at(-1).place.city, destination.city)
  assert.equal(plan.returned.kind, "empty")
  assert.ok(plan.returned.deadheadKm > 100)
  assert.equal(R.validatePlan(plan, base.orders, f.vehicle, f.settings).ok, true)
  const same = { ...f.vehicle, returnBase: f.vehicle.homeBase }
  const other = await R.planVehicle({ ...base, vehicles: [same] }, same)
  assert.ok(other.recommended)
  assert.notEqual(plan.economics.totalKm, other.recommended.economics.totalKm)
  assert.notEqual(plan.schedule.endAt.getTime(), other.recommended.schedule.endAt.getTime())
})
test("возврат в конечный город с грузом не добавляет ложный порожний участок", async () => {
  const f = input(placeOf("Москва"))
  // Different IDs can represent precisely the same coordinates.
  f.vehicle.returnBase = { ...f.vehicle.returnBase, id: "point:55.755800,37.617300" }
  const result = await R.planVehicle(
    {
      orders: [f.order],
      vehicles: [f.vehicle],
      settings: f.settings,
      regions: REGIONS,
      now: new Date("2026-11-02T05:00:00Z"),
    },
    f.vehicle
  )
  assert.ok(result.recommended)
  assert.equal(result.recommended.returned.kind, "loaded")
  assert.equal(result.recommended.returned.deadheadKm, 0)
})
test("аварийный браузерный расчёт не подменяет отдельную точку возврата", async () => {
  const f = input(placeOf("Воронеж"))
  const outcome = await requestServerPlan(
    {
      startCity: "Ярославль",
      startPoint: f.vehicle.homeBase.point,
      returnCity: "Воронеж",
      returnPoint: f.vehicle.returnBase.point,
      vehicles: [],
      loads: [],
      fuelPriceRubPerL: 60,
    },
    async () => {
      throw new Error("offline")
    }
  )
  assert.equal(outcome.variants.length, 0)
  assert.match(outcome.note, /другой точкой возврата не построен/)
})
test("карта заканчивается в выбранной точке, а не в старте", () => {
  const points = routeMapPoints({
    startPoint: { lat: 57, lng: 39 },
    startCity: "Старт",
    returnCity: "Финиш",
    returnPoint: { lat: 51, lng: 39 },
    returnToStart: true,
    path: ["Старт", "Груз"],
    legs: [{ load: { id: "a", fromPoint: { lat: 56, lng: 38 }, toPoint: { lat: 55, lng: 37 } } }],
    operations: [
      { kind: "load", loadId: "a" },
      { kind: "unload", loadId: "a" },
    ],
  })
  assert.deepEqual(points.at(-1), { lat: 51, lng: 39, label: "Возврат: Финиш", home: true })
})

test("карта не выдумывает сокращённый путь через неизвестную точку", () => {
  const route = {
    startPoint: { lat: 57, lng: 39 },
    startCity: "Старт",
    path: ["Старт"],
    legs: [{ load: { id: "a", fromPoint: null, toPoint: { lat: 55, lng: 37 } } }],
    operations: [
      { kind: "load", loadId: "a" },
      { kind: "unload", loadId: "a" },
    ],
  }
  assert.deepEqual(routeMapPoints(route), [])
  assert.deepEqual(routeMapPoints({ ...route, startPoint: null }), [])
  assert.deepEqual(routeMapPoints({ ...route, operations: undefined }), [])
})

test("близкие, но различные координаты не исчезают с карты", () => {
  const points = routeMapPoints({
    startPoint: { lat: 57, lng: 39 },
    startCity: "Старт",
    path: ["Старт"],
    returnDeadheadKm: 0,
    legs: [
      {
        load: {
          id: "a",
          fromCity: "Погрузка",
          toCity: "Выгрузка",
          fromPoint: { lat: 57.01, lng: 39 },
          toPoint: { lat: 57.02, lng: 39 },
        },
      },
    ],
  })
  assert.deepEqual(
    points.map((point) => point.lat),
    [57, 57.01, 57.02]
  )
})

test("старая схема карты не подменяет отдельный пункт возврата стартом", () => {
  const route = {
    startPoint: { lat: 57, lng: 39 },
    startCity: "Старт",
    path: ["Старт"],
    returnCity: "Финиш",
    returnPoint: { lat: 51, lng: 39 },
    returnDeadheadKm: 100,
    legs: [
      { load: { id: "a", fromCity: "А", toCity: "Б", fromPoint: { lat: 56, lng: 38 }, toPoint: { lat: 55, lng: 37 } } },
    ],
  }
  assert.deepEqual(routeMapPoints(route).at(-1), {
    lat: 51,
    lng: 39,
    label: "Возврат: Финиш",
    home: true,
    index: undefined,
    kind: undefined,
  })
  assert.deepEqual(routeMapPoints({ ...route, returnPoint: null }), [])
  assert.deepEqual(
    routeMapPoints({
      ...route,
      returnPoint: null,
      returnToStart: true,
      operations: [
        { kind: "load", loadId: "a" },
        { kind: "unload", loadId: "a" },
      ],
    }),
    []
  )
})
