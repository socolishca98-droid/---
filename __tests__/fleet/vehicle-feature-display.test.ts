import { describe, expect, it } from "vitest"
import { customVehicleFeatures, featuresForSave, vehicleFeatureLabels } from "@/lib/fleet/vehicle-features"

describe("отображение особенностей тестовой машины", () => {
  it("скрывает технический идентификатор, не меняя сохранённые данные", () => {
    const marker = "Тестовая машина: volvo-fh"
    const raw = JSON.stringify([marker, "Гидроборт", "коники"])
    expect(vehicleFeatureLabels(raw)).toEqual(["Гидроборт", "Тестовая машина", "коники"])
    const extras = customVehicleFeatures(raw)
    expect(extras).toContain(marker)
    expect(featuresForSave(["tail_lift"], extras)).toEqual(["Гидроборт", marker, "коники"])
  })
  it("не скрывает пользовательские описания и не дублирует тестовую подпись", () => {
    expect(
      vehicleFeatureLabels('["Тестовая машина: model-a","Тестовая машина: model-b","особая комплектация"]')
    ).toEqual(["Тестовая машина", "особая комплектация"])
  })
})
