import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
const require = createRequire(import.meta.url)
const { chooseRouteGeocode, geocodeRoutePlaces } = require("../.test-build/lib/routing/geo/route-geocoder.js")
const { resolvePlace, buildPlaceIndex } = require("../.test-build/lib/routing/geo/resolve.js")
const { parseAddress } = require("../.test-build/lib/routing/geo/address.js")
const { loadPlaces } = require("../.test-build/lib/routing/geo/places.js")

const candidate = (name, region, lat, lng, kind = "village") => ({ name, region, lat, lng, kind })

test("геокодер сверяет имя и явно указанный регион и не принимает чужую деревню", () => {
  const rows = [candidate("Шарапово", "Тверская область", 56, 33), candidate("Шарапово", "Московская область", 55, 37)]
  assert.deepEqual(chooseRouteGeocode("Шарапово, Московская область", rows), { lat: 55, lng: 37 })
  assert.equal(chooseRouteGeocode("Шарапово, Ярославская область", rows), null)
  assert.equal(chooseRouteGeocode("Шарапово", rows), null)
  assert.equal(chooseRouteGeocode("Шарапово", [candidate("Шараповская улица", "Тверская область", 56, 33)]), null)
  assert.deepEqual(
    chooseRouteGeocode("Ярославль", [
      candidate("Ярославль", "Кировская область", 58, 50),
      candidate("Ярославль", "Ярославская область", 57.6, 39.8, "city"),
    ]),
    { lat: 57.6, lng: 39.8 }
  )
})

test("единственная точка справочника не подменяет явно указанный другой регион", () => {
  const index = buildPlaceIndex([{ name: "Шарапово", region: "Тверская область", lat: 56, lon: 33 }])
  const raw = "Шарапово, Московская область"
  assert.equal(resolvePlace(raw, parseAddress(raw), index).point, null)
})

test("непроверенная карта не становится доверенным кэшем: fallback сверяет ответ геокодера", async () => {
  const raw = "Проверочный, Республика Татарстан"
  let calls = 0
  const fetcher = async (url) => {
    calls++
    assert.equal(url.hostname, "photon.komoot.io")
    return {
      ok: true,
      json: async () => ({
        features: [
          {
            properties: { name: "Проверочный", state: "Республика Татарстан", osm_value: "town" },
            geometry: { coordinates: [52.1, 55.8] },
          },
        ],
      }),
    }
  }
  const source = {
    cities: async () => [],
    cache: async () => [{ address: raw.toLowerCase(), lat: 44, lng: 33, region: null, status: "unverified" }],
  }
  const found = await loadPlaces([raw], source, {
    geocode: (batch) => geocodeRoutePlaces(batch, fetcher),
    geocodeLimit: 100,
  })
  assert.equal(calls, 1)
  assert.deepEqual(found.places.get(raw.toLowerCase()).point, { lat: 55.8, lng: 52.1 })
  assert.equal(found.statuses.get(raw).status, "geocoder-unverified")
  assert.deepEqual(found.unresolved, [])
})

test("fallback обрабатывает более 12 точек и повторяет без сетевого запроса", async () => {
  const inputs = Array.from({ length: 16 }, (_, n) => `Пункттест${n}, Ярославская область`)
  let count = 0
  const fetcher = async (url) => {
    count++
    const name = url.searchParams.get("q").split(",")[0]
    return {
      ok: true,
      json: async () => ({
        features: [
          {
            properties: { name, state: "Ярославская область", osm_value: "town" },
            geometry: { coordinates: [39.8, 57.6] },
          },
        ],
      }),
    }
  }
  assert.equal((await geocodeRoutePlaces(inputs, fetcher)).size, 16)
  assert.equal((await geocodeRoutePlaces(inputs, fetcher)).size, 16)
  assert.equal(count, 16)
})

test("сокращённый регион и перестановка слова «республика» считаются одним регионом", () => {
  const index = buildPlaceIndex([
    { name: "Проверочный", region: "Республика Татарстан", lat: 55.8, lon: 52.1 },
    { name: "Проверочный", region: "Тверская область", lat: 56, lon: 33 },
  ])
  const raw = "Проверочный, Татарстан Республика"
  assert.equal(resolvePlace(raw, parseAddress(raw), index).point?.region, "Республика Татарстан")
  assert.deepEqual(chooseRouteGeocode(raw, [candidate("Проверочный", "Республика Татарстан", 55.8, 52.1)]), {
    lat: 55.8,
    lng: 52.1,
  })
})

test("полные адреса внутри одного города не сводятся к центру города", async () => {
  const pickup = "Ярославль улица свободы 1"
  const delivery = "Ярославль улица громова 45"
  assert.equal(parseAddress(pickup).city, "Ярославль")
  assert.equal(parseAddress(pickup).street, "улица свободы 1")
  assert.equal(parseAddress("Ярославль, ул. Свободы, д. 1").street, "ул. Свободы, д. 1")
  const source = {
    cities: async () => [{ name: "Ярославль", region: "Ярославская область", lat: 57.63, lon: 39.87 }],
    cache: async () => [],
  }
  const found = await loadPlaces([pickup, delivery], source, {
    preciseAddresses: true,
    geocode: async (raws) =>
      new Map(
        raws.map((raw) => [raw, raw === pickup ? { lat: 57.6281, lng: 39.8921 } : { lat: 57.6001, lng: 39.8401 }])
      ),
  })
  const a = found.places.get(pickup.toLowerCase()),
    b = found.places.get(delivery.toLowerCase())
  assert.notEqual(a.id, b.id)
  assert.notDeepEqual(a.point, b.point)
  assert.equal(found.stats.fromReference, 0)
})

test("полный адрес требует совпадения города, улицы и номера дома", () => {
  const raw = "Ярославль улица свободы 1"
  const address = (city, street, house) => ({
    ...candidate(house, "Ярославская область", 57.62, 39.88, "house"),
    city,
    street,
    house,
  })
  assert.ok(chooseRouteGeocode(raw, [address("Ярославль", "улица Свободы", "1")]))
  assert.equal(chooseRouteGeocode(raw, [address("Ярославль", "улица Свободы", "45")]), null)
  assert.equal(chooseRouteGeocode(raw, [address("Кострома", "улица Свободы", "1")]), null)
  assert.equal(chooseRouteGeocode(raw, [candidate("Ярославль", "Ярославская область", 57.62, 39.88, "city")]), null)
})
