import { VEHICLE_ART_MODELS, type VehicleArtModel } from "@/lib/fleet/vehicle-art"

/** Экспорт сохраняется для сервера массового добавления и проверок. */
import { DEMO_FEATURE_PREFIX } from "@/lib/fleet/vehicle-features"
export { DEMO_FEATURE_PREFIX }

const LIGHT_MODELS = new Set<VehicleArtModel["id"]>([
  "gazelle-next",
  "gazelle-business",
  "sobol",
  "fuso-canter",
  "isuzu-npr",
])
const FIVE_TON_MODELS = new Set<VehicleArtModel["id"]>([
  "maz-4371",
  "man-tgl",
  "daf-lf",
  "renault-midlum",
  "isuzu-nqr",
  "hyundai-hd78",
  "hyundai-hd120",
  "kamaz-4308",
  "valdai-next",
  "gazon-next",
  "gaz-3309",
  "zil-130",
  "iveco-eurocargo",
])
const TEN_TON_MODELS = new Set<VehicleArtModel["id"]>(["mercedes-atego", "man-tgm", "volvo-fl", "isuzu-fvr"])
const TRACTOR_MODELS = new Set<VehicleArtModel["id"]>([
  "renault-premium",
  "man-tgx",
  "mercedes-actros",
  "scania-r",
  "volvo-fh",
  "daf-xf",
  "kamaz-5490",
  "maz-5440",
])

/** Условные номера и характеристики только для тестирования; не паспортные данные. */
export const DEMO_VEHICLES = VEHICLE_ART_MODELS.map((item) => ({
  id: item.id,
  plate: `ТЕСТ-${item.id.toUpperCase().slice(0, 15)}`,
  brand: item.brand,
  model: item.model,
  type: LIGHT_MODELS.has(item.id) ? "Газель" : TRACTOR_MODELS.has(item.id) ? "Фура" : "Тент",
  capacity: LIGHT_MODELS.has(item.id)
    ? 1500
    : FIVE_TON_MODELS.has(item.id)
      ? 5000
      : TEN_TON_MODELS.has(item.id)
        ? 10000
        : 20000,
  features: JSON.stringify([`${DEMO_FEATURE_PREFIX}${item.id}`]),
}))
