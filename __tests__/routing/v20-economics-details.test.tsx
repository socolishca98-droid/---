import { expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { renderToStaticMarkup } from "react-dom/server"
import { EconomicsDetails } from "@/app/lm/routes/assistant/economics-details"
import { variantsFromServer } from "@/lib/routing/view"

it("renders full baseline plan without the new breakdown fields", () => {
  const baseline = JSON.parse(readFileSync("tests/fixtures/route-plan-baseline-2f8e6ee-fixed.json", "utf8"))
  const loads = [
    {
      id: "v16-cache",
      loadId: "v16-cache",
      fromCity: "Ярославль",
      toCity: "Нижний Новгород",
      weightKg: 4000,
      volumeM3: 15,
      cargoType: null,
      priceRub: 75000,
      priceWithNds: null,
      distanceKm: 360,
      firmName: null,
      firmUrl: null,
      contactPhone: null,
      loadingDate: null,
      status: "new",
    },
  ]
  const views = variantsFromServer(baseline, {
    loads,
    vehicles: [{ id: "v16-vehicle", plate: "TEST", capacity: 10000, volume: 40 }],
    startCity: "Ярославль",
    startPoint: { lat: 57.626, lng: 39.884 },
    maxHours: 72,
  })
  expect(views.length).toBeGreaterThan(0)
  const html = renderToStaticMarkup(<EconomicsDetails route={views[0].route} />)
  expect(html).toContain("Экономика маршрута")
  expect(html).toContain("литры неизвестны")
  expect(html).toContain("Водитель: неизвестно")
  expect(html).toContain("Подробнее о ставках")
  expect(html).toContain("Ставки:")
  expect(html).toContain("Прочие известные расходы:")
  expect(html).toContain("Остаток, не прибыль:")
})
