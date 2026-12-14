import { describe, expect, it } from "vitest"
import { atiOrderPlaces, parseAtiPoints } from "@/lib/routing/geo/ati-points"
import { keepCachePoint } from "@/lib/ati/cache-points"

describe("координаты ATI привязаны к конкретному грузу и адресу", () => {
  it("не использует битые или выходящие за пределы координаты", () => {
    expect(parseAtiPoints("broken")).toEqual({ from: null, to: null })
    expect(parseAtiPoints(JSON.stringify({ fromPoint: { lat: 200, lng: 39 }, toPoint: { lat: 0, lng: 0 } }))).toEqual({
      from: null,
      to: null,
    })
  })
  it("сбрасывает прежнюю точку при изменении пункта в новом объявлении", () => {
    const old = { lat: 57.6, lng: 39.8 },
      fresh = { lat: 55.7, lng: 37.6 }
    expect(keepCachePoint(null, old, null, "Ярославль")).toEqual(old)
    expect(keepCachePoint(null, old, "Москва", "Ярославль")).toBeNull()
    expect(keepCachePoint(fresh, old, "Москва", "Ярославль")).toEqual(fresh)
  })
  it("после редактирования адреса заказа не подставляет прежнюю точку ATI", () => {
    const cached = {
      routeFrom: "Ярославль",
      routeTo: "Москва",
      rawJson: JSON.stringify({ fromPoint: { lat: 57.6, lng: 39.8 }, toPoint: { lat: 55.7, lng: 37.6 } }),
    }
    const places = atiOrderPlaces({ routeFrom: "Иваново", routeTo: "Москва" }, cached, new Map())
    expect(places.pickup).toBeUndefined()
    expect(places.delivery?.point).toEqual({ lat: 55.7, lng: 37.6 })
  })
})
