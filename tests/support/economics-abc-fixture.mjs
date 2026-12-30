// Shared synthetic data for the production direct planner and API/service test.
// Monetary source policy and output are deliberately NOT precomputed here.
export const nowIso = "2026-10-22T12:55:00.000Z"
export const m = {
  id: "Москва",
  city: "Москва",
  region: "Москва",
  point: { lat: 55.7558, lng: 37.6173 },
  timeZone: "Europe/Moscow",
}
export const r = {
  id: "Рязань",
  city: "Рязань",
  region: "Рязанская",
  point: { lat: 54.6269, lng: 39.6916 },
  timeZone: "Europe/Moscow",
}
export const n = {
  id: "Нижний Новгород",
  city: "Нижний Новгород",
  region: "Нижегородская",
  point: { lat: 56.2965, lng: 43.9361 },
  timeZone: "Europe/Moscow",
}
export const spec = [
  ["A", m, r, 200, null],
  ["B", r, n, 400, "2026-10-21T23:55:00.000Z"],
  ["C", n, m, 430, null],
]
export const vehicle = {
  id: "truck",
  plate: "TEST",
  type: "Тент",
  capacity: 20000,
  volume: 86,
  status: "available",
  fuelConsumptionPer100: 30,
  operatingCostPerKm: 15,
}
export const fleet = {
  baseAddress: "Москва",
  baseLat: m.point.lat,
  baseLng: m.point.lng,
  baseRegion: "Москва",
  operatingCostPerKm: 15,
}
