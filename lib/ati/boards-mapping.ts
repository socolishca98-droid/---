// lib/ati/boards-mapping.ts
// Грузы с площадок ATI (GET /v1.0/loads/search/byboards) → внутренний формат
// сканера. Чистый модуль без Prisma — покрывается unit-тестами.
//
// Зачем: в ответе byboards приходит только CityId (без имени города) и
// другая структура полей, чем в прежнем loads/search. Имена городов
// подставляет resolveAtiCities (lib/ati/ati-city-resolver.ts) — сюда
// приходит готовый Map.

/** Типы кузова ATI (Transport.CarType) → подпись. */
const CAR_TYPES: Record<number, string> = {
  1: "Тент",
  2: "Фургон",
  3: "Цельнометаллический",
  4: "Рефрижератор",
  5: "Изотермический",
  6: "Бортовой",
  7: "Самосвал",
  8: "Контейнеровоз",
  9: "Автовоз",
  10: "Негабарит",
  11: "Тент-крышка",
  12: "Микроавтобус",
}

/** Типы погрузки/выгрузки ATI (Transport.LoadingType) → подпись. */
const LOADING_TYPES: Record<number, string> = {
  1: "Верхняя",
  2: "Боковая",
  3: "Задняя",
  4: "Любая",
  5: "Верхняя/боковая",
  6: "Задняя/боковая",
}

export type AtiCityMap = Map<number, { name: string; region: string }>

/**
 * «Город, регион» без повторения региона.
 *
 * ATI в части грузов отдаёт город уже с регионом внутри названия
 * («Новороссийск, Краснодарский край»), а регион приходит отдельным полем.
 * Склейка «как есть» давала «Новороссийск, Краснодарский край, Краснодарский
 * край»: геокодер такой адрес не находит, и груз выпадал из маршрута с
 * причиной «нет координат». В боевой базе так было записано 918 грузов.
 */
export function cityWithRegion(city: string, region: string): string {
  const name = (city ?? "").trim()
  const area = (region ?? "").trim()
  if (!name) return name
  if (!area || name === "N/A") return name
  // Регион уже внутри названия города — второй раз не дописываем.
  if (name.toLowerCase().includes(area.toLowerCase())) return name
  // Регион может дублироваться и внутри себя («Татарстан, Республика
  // Татарстан») — вторую половину не берём.
  const halves = area
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
  const tail = halves[halves.length - 1] ?? area
  if (halves.length > 1 && name.toLowerCase().includes(tail.toLowerCase())) return name
  return `${name}, ${area}`
}

/**
 * Груз byboards → внутренний формат сканера (loading/unloading.location,
 * route.distance, load.weight, rate.*, truck.*) — дальше идут общие
 * фильтры профиля, saveToCache и биржа.
 */
export function mapBoardsLoad(load: any, cities: AtiCityMap): any {
  const cityInfo = (loc: any): { city: string | null; region: string } => {
    const cityId = Number(loc?.CityId) || 0
    const hit = cityId ? cities.get(cityId) : undefined
    return {
      city: hit?.name ?? (cityId ? `Город #${cityId}` : null),
      region: hit?.region ?? "",
    }
  }

  const from = cityInfo(load?.Loading)
  const to = cityInfo(load?.Unloading)

  // Точные координаты точки погрузки/выгрузки — в грузе byboards они есть.
  // Нужны, чтобы брать грузы «по пути»: геокодер мелкие сёla не знает,
  // а груз с координатами встроится в цепочку без точного совпадения городов.
  const point = (loc: any): { lat: number; lng: number } | null => {
    const lat = Number(loc?.Latitude)
    const lng = Number(loc?.Longitude)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
    if (lat === 0 && lng === 0) return null
    return { lat, lng }
  }

  const cargo = load?.Cargo || {}
  const payment = load?.Payment || {}
  const transport = load?.Transport || {}
  const carTypeId = Number(transport.CarType) || 0
  const loadingTypeId = Number(transport.LoadingType) || 0

  const firstDate = load?.FirstDate || load?.LastDate || null
  const price = Number(payment.SumWithNDS) || Number(payment.SumWithoutNDS) || Number(payment.RateSum) || 0

  return {
    id: String(load?.Id ?? ""),
    // Only an actual field in this response; never infer a board from the query.
    boardId: typeof load?.BoardId === "string" || typeof load?.BoardId === "number" ? load.BoardId : null,
    // Фрахтователь: в грузе приходит только FirmId — имя и телефон фрахтователя
    // дотягиваем отдельным запросом карточки фирмы (POST /api/ati/loads/contacts)
    firm: {
      id: load?.FirmId ? String(load.FirmId) : null,
      name: null,
    },
    // ATI documents ContactId1 as the first contact selected for this load.
    contactId: Number.isInteger(load?.ContactId1) && load.ContactId1 >= 0 ? load.ContactId1 : null,
    loading: {
      location: { city: from.city, region: from.region },
      firstDate,
      point: point(load?.Loading),
    },
    unloading: {
      location: { city: to.city, region: to.region },
      point: point(load?.Unloading),
    },
    route: { distance: Number(load?.Distance) || 0 },
    load: {
      weight: Number(cargo.Weight) || 0,
      volume: Number(cargo.Volume) || null,
      cargoType: cargo.CargoType || "Груз",
    },
    rate: {
      priceNds: Number(payment.SumWithNDS) || undefined,
      priceNoNds: Number(payment.SumWithoutNDS) || undefined,
      price: price || undefined,
    },
    truck: {
      carTypes: carTypeId ? [CAR_TYPES[carTypeId] || `Кузов #${carTypeId}`] : [],
      loadingTypes: loadingTypeId ? [LOADING_TYPES[loadingTypeId] || `Погрузка #${loadingTypeId}`] : [],
    },
  }
}

/** Все CityId погрузки/выгрузки из грузов byboards (для resolveAtiCities). */
export function collectCityIds(loads: any[]): number[] {
  const ids = new Set<number>()
  for (const load of loads) {
    for (const side of ["Loading", "Unloading"] as const) {
      const cityId = Number(load?.[side]?.CityId)
      if (Number.isFinite(cityId) && cityId > 0) ids.add(cityId)
    }
  }
  return [...ids]
}
