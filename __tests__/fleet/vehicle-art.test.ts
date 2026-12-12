import { existsSync } from "node:fs"
import { describe, expect, it } from "vitest"
import sharp from "sharp"
import { matchVehicleArt, VEHICLE_ART_MODELS } from "@/lib/fleet/vehicle-art"
import { vehicleSilhouette } from "@/components/logist-mobile/vehicle-illustration"

describe("подбор иллюстрации по марке и модели", () => {
  it("каждая модель каталога распознаётся и имеет собственный существующий файл", () => {
    expect(VEHICLE_ART_MODELS.length).toBeGreaterThanOrEqual(37)
    const images = new Set<string>()
    for (const item of VEHICLE_ART_MODELS) {
      expect(matchVehicleArt(item.brand, item.model)?.id).toBe(item.id)
      expect(existsSync(`public/fleet-art/${item.image}.jpg`)).toBe(true)
      expect(images.has(item.image)).toBe(false)
      images.add(item.image)
    }
  })
  it("для всех моделей и общих вариантов есть прозрачные миниатюры", async () => {
    const images = new Set([...VEHICLE_ART_MODELS.map((vehicle) => vehicle.image), "light-truck", "tractor", "truck"])
    for (const image of images) {
      const file = `public/fleet-thumbs/${image}.webp`
      const metadata = await sharp(file).metadata()
      expect(metadata.hasAlpha, image).toBe(true)
      expect(metadata.width, image).toBe(720)
      expect(metadata.height, image).toBe(396)
      const pixel = await sharp(file).extract({ left: 0, top: 0, width: 1, height: 1 }).ensureAlpha().raw().toBuffer()
      expect(pixel[3], image).toBe(0)
    }
  })
  it.each([
    ["MAN", "TGS 18.400", "man-tgs"],
    ["МАН", "ТГС 18.400", "man-tgs"],
    ["Mercedes-Benz", "Axor 1824", "mercedes-axor"],
    ["Мерседес", "Аксор 1824", "mercedes-axor"],
    ["Scania", "P380", "scania-p"],
    ["Скания", "П 380", "scania-p"],
    ["Volvo", "FM 460", "volvo-fm"],
    ["Вольво", "ФМ 460", "volvo-fm"],
    ["DAF", "CF85", "daf-cf"],
    ["ДАФ", "СФ 85", "daf-cf"],
    ["Renault", "Premium 440", "renault-premium"],
    ["Рено", "Премиум 440", "renault-premium"],
    ["Renault", "Midlum 220", "renault-midlum"],
    ["Рено", "Мидлум 220", "renault-midlum"],
    ["Isuzu", "NPR 75", "isuzu-npr"],
    ["Исузу", "НПР 75", "isuzu-npr"],
    ["Mitsubishi Fuso", "Canter", "fuso-canter"],
    ["Мицубиси Фусо", "Кантер", "fuso-canter"],
    ["МАЗ", "4371-30", "maz-4371"],
    ["MAN", "TGM 18.290", "man-tgm"],
    ["МАН", "ТГМ 18.250", "man-tgm"],
    ["DAF", "LF 55", "daf-lf"],
    ["ДАФ", "ЛФ45", "daf-lf"],
    ["Volvo", "FL 280", "volvo-fl"],
    ["Вольво", "ФЛ240", "volvo-fl"],
    ["Isuzu", "FVR 34", "isuzu-fvr"],
    ["Исузу", "ФВР 34", "isuzu-fvr"],
    ["Hyundai", "HD120", "hyundai-hd120"],
    ["Хендай", "HD-120", "hyundai-hd120"],
    ["КамАЗ", "4308-69", "kamaz-4308"],
    ["MAN", "TGX 18.440", "man-tgx"],
    ["МАН", "ТГЛ 12.250", "man-tgl"],
    ["Мерседес-Бенц", "Атего 1224", "mercedes-atego"],
    ["Mercedes-Benz", "Actros 1845", "mercedes-actros"],
    ["Скания", "Р 440", "scania-r"],
    ["Scania", "R450", "scania-r"],
    ["Вольво", "ФХ 500", "volvo-fh"],
    ["Volvo", "FH16 750", "volvo-fh"],
    ["ДАФ", "ХФ 105", "daf-xf"],
    ["DAF", "XF105", "daf-xf"],
    ["Ивеко", "Еврокарго", "iveco-eurocargo"],
    ["Исузу", "NQR 75", "isuzu-nqr"],
    ["Хёндэ", "HD-78", "hyundai-hd78"],
    ["ГАЗ", "ГАЗель NEXT", "gazelle-next"],
    ["GAZ", "Gazelle Business", "gazelle-business"],
    ["ГАЗ", "3302", "gazelle-business"],
    ["ГАЗ", "Соболь", "sobol"],
    ["GAZ", "Valdai NEXT", "valdai-next"],
    ["ГАЗ", "Газон Next", "gazon-next"],
    ["ГАЗ", "3309-123", "gaz-3309"],
    [null, "ЗИЛ-130", "zil-130"],
    ["KAMAZ", "5490-001", "kamaz-5490"],
    ["КамАЗ", "65115-50", "kamaz-65115"],
    ["КамАЗ", "6520", "kamaz-6520"],
    ["MAZ", "5440 A5", "maz-5440"],
  ])("распознаёт %s %s", (brand, model, id) => {
    expect(matchVehicleArt(brand, model)?.id).toBe(id)
  })
  it("не назначает чужую известную модель по совпадению части номера", () => {
    expect(matchVehicleArt("МАЗ", "15440")).toBeNull()
    expect(matchVehicleArt("Hyundai", "3309")).toBeNull()
    expect(matchVehicleArt("КамАЗ", "15490")).toBeNull()
    expect(matchVehicleArt("МАЗ", "Камаз 5440")).toBeNull()
    expect(matchVehicleArt("MAN", "Газель Next")).toBeNull()
    expect(matchVehicleArt("MAN", "Volvo FH")).toBeNull()
    expect(matchVehicleArt("Mercedes", "Scania R 440")).toBeNull()
    expect(matchVehicleArt("Scania", "G 380")).toBeNull()
    expect(matchVehicleArt("MAN", "Volvo FL")).toBeNull()
    expect(matchVehicleArt("Renault", "Fuso Canter")).toBeNull()
    expect(matchVehicleArt("Renault", "PremiumPlus")).toBeNull()
    expect(matchVehicleArt("МАЗ", "14371")).toBeNull()
    expect(matchVehicleArt("Isuzu", "NPRX")).toBeNull()
    expect(matchVehicleArt("DAF", "LFV")).toBeNull()
    expect(matchVehicleArt("Hyundai", "HD1200")).toBeNull()
    expect(matchVehicleArt("КамАЗ", "14308")).toBeNull()
  })
  it("оставляет прежние общие картинки, если точной модели нет", () => {
    expect(matchVehicleArt(null, null)).toBeNull()
    expect(vehicleSilhouette(null, null, "Газель")).toBe("light")
    expect(vehicleSilhouette("Неизвестно", "Модель", "Фура")).toBe("tractor")
    expect(vehicleSilhouette(null, null, "Тент")).toBe("truck")
  })
})
