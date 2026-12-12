import Image from "next/image"
import { matchVehicleArt } from "@/lib/fleet/vehicle-art"

/** Тип иллюстрации не задаёт технические данные и не доказывает наличие прицепа. */
export function vehicleSilhouette(
  brand: string | null | undefined,
  model: string | null | undefined,
  type: string | null | undefined
) {
  const text = [brand, model, type].filter(Boolean).join(" ").toLowerCase().replace(/ё/g, "е")
  if (/газель|gazelle|gazel|соболь|sobol/.test(text)) return "light"
  if (
    /тягач|седельн|tractor|фура|trailer|полуприцеп/.test(text) ||
    (/камаз|kamaz/.test(text) && /\b5490\d?\b/.test(text))
  )
    return "tractor"
  return "truck"
}

export function VehicleIllustration({
  brand,
  model,
  type,
  thumbnail = false,
}: {
  brand?: string | null
  model?: string | null
  type?: string | null
  /** В списке изображения небольшие и загружаются по мере прокрутки. */
  thumbnail?: boolean
}) {
  const family = vehicleSilhouette(brand, model, type)
  const image = matchVehicleArt(brand, model)?.image ?? (family === "light" ? "light-truck" : family)
  return (
    <Image
      src={`/fleet-art/${image}.jpg`}
      width={1000}
      height={558}
      sizes={thumbnail ? "120px" : "(max-width: 500px) 100vw, 440px"}
      alt={thumbnail ? "" : "Условная иллюстрация типа машины"}
      className="h-auto w-full"
      priority={!thumbnail}
    />
  )
}
