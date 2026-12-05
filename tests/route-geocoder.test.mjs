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

test("адрес без запятой и с регионом разбирается на город, улицу и дом", () => {
  for (const raw of [
    "Ярославль улица Громова 45, Ярославская область",
    "Ярославль. ул. Громова 45, Ярославская область",
  ]) {
    const parsed = parseAddress(raw)
    assert.equal(parsed.city, "Ярославль")
    assert.match(parsed.street, /Громова 45/i)
    assert.equal(parsed.region, "Ярославская область")
  }
})

function yandexAnswer({
  city = "Ярославль",
  street = "улица Громова",
  house = "45",
  precision = "exact",
  kind = "house",
} = {}) {
  return {
    response: {
      GeoObjectCollection: {
        featureMember: [
          {
            GeoObject: {
              Point: { pos: "39.75 57.59" },
              metaDataProperty: {
                GeocoderMetaData: {
                  kind,
                  precision,
                  Address: {
                    Components: [
                      { kind: "province", name: "Ярославская область" },
                      { kind: "locality", name: city },
                      { kind: "street", name: street },
                      { kind: "house", name: house },
                    ],
                  },
                },
              },
            },
          },
        ],
      },
    },
  }
}

test("расчёт адреса использует Яндекс, когда ключ настроен, и сверяет дом", async () => {
  const previous = process.env.YANDEX_GEOCODER_API_KEY
  process.env.YANDEX_GEOCODER_API_KEY = "test-key"
  const raw = "Ярославль улица громова 45, Ярославская область"
  const hosts = []
  try {
    const found = await geocodeRoutePlaces([raw], async (url) => {
      hosts.push(url.hostname)
      assert.equal(url.hostname, "geocode-maps.yandex.ru")
      assert.equal(url.searchParams.get("geocode"), raw)
      return { ok: true, json: async () => yandexAnswer() }
    })
    assert.deepEqual(found.get(raw), { lat: 57.59, lng: 39.75 })
    assert.deepEqual(hosts, ["geocode-maps.yandex.ru"])
  } finally {
    if (previous === undefined) delete process.env.YANDEX_GEOCODER_API_KEY
    else process.env.YANDEX_GEOCODER_API_KEY = previous
  }
})

test("частичный или чужой ответ Яндекса не превращается в координаты дома", async () => {
  const previous = process.env.YANDEX_GEOCODER_API_KEY
  process.env.YANDEX_GEOCODER_API_KEY = "test-key"
  try {
    for (let idx = 0; idx < 4; idx++) {
      const house = String(145 + idx)
      const raw = `Ярославль улица громова ${house}`
      const answer = yandexAnswer({
        house,
        ...(idx === 0
          ? { precision: "near" }
          : idx === 1
            ? { house: "46" }
            : idx === 2
              ? { city: "Кострома" }
              : { kind: "street" }),
      })
      const found = await geocodeRoutePlaces([raw], async (url) => ({
        ok: true,
        json: async () =>
          url.hostname === "geocode-maps.yandex.ru"
            ? answer
            : url.hostname === "photon.komoot.io"
              ? { features: [] }
              : [],
      }))
      assert.equal(found.has(raw), false)
    }
  } finally {
    if (previous === undefined) delete process.env.YANDEX_GEOCODER_API_KEY
    else process.env.YANDEX_GEOCODER_API_KEY = previous
  }
})

test("второй запрос Photon ищет дом с улицы, но по-прежнему проверяет все части адреса", async () => {
  const previous = process.env.YANDEX_GEOCODER_API_KEY
  delete process.env.YANDEX_GEOCODER_API_KEY
  const raw = "Ярославль улица Громова 245"
  let calls = 0
  try {
    const found = await geocodeRoutePlaces([raw], async (url) => {
      assert.equal(url.hostname, "photon.komoot.io")
      calls++
      if (calls === 1) return { ok: true, json: async () => ({ features: [] }) }
      assert.match(url.searchParams.get("q"), /^улица Громова 245, ярославль/i)
      return {
        ok: true,
        json: async () => ({
          features: [
            {
              properties: {
                city: "Ярославль",
                street: "улица Громова",
                housenumber: "245",
                state: "Ярославская область",
              },
              geometry: { coordinates: [39.77, 57.58] },
            },
          ],
        }),
      }
    })
    assert.equal(calls, 2)
    assert.deepEqual(found.get(raw), { lat: 57.58, lng: 39.77 })
  } finally {
    if (previous !== undefined) process.env.YANDEX_GEOCODER_API_KEY = previous
  }
})

test("Nominatim получает структурированный запрос, когда обычный поиск ничего не нашёл", async () => {
  const previous = process.env.YANDEX_GEOCODER_API_KEY
  delete process.env.YANDEX_GEOCODER_API_KEY
  const raw = "Ярославль улица Громова 345"
  try {
    const found = await geocodeRoutePlaces([raw], async (url) => {
      if (url.hostname === "photon.komoot.io") return { ok: true, json: async () => ({ features: [] }) }
      if (url.searchParams.has("q")) return { ok: true, json: async () => [] }
      assert.equal(url.searchParams.get("city"), "ярославль")
      assert.equal(url.searchParams.get("street"), "345 улица Громова")
      return {
        ok: true,
        json: async () => [
          {
            lat: "57.58",
            lon: "39.77",
            type: "house",
            address: {
              city: "Ярославль",
              road: "улица Громова",
              house_number: "345",
              state: "Ярославская область",
            },
          },
        ],
      }
    })
    assert.deepEqual(found.get(raw), { lat: 57.58, lng: 39.77 })
  } finally {
    if (previous !== undefined) process.env.YANDEX_GEOCODER_API_KEY = previous
  }
})
