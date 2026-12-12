/** Иллюстрации условны: они не меняют тип кузова или характеристики машины. */
export const VEHICLE_ART_MODELS = [
  { id: "man-tgs", brand: "MAN", model: "TGS", image: "man-tgs" },
  { id: "mercedes-axor", brand: "Mercedes-Benz", model: "Axor", image: "mercedes-axor" },
  { id: "scania-p", brand: "Scania", model: "P", image: "scania-p" },
  { id: "volvo-fm", brand: "Volvo", model: "FM", image: "volvo-fm" },
  { id: "daf-cf", brand: "DAF", model: "CF", image: "daf-cf" },
  { id: "renault-premium", brand: "Renault", model: "Premium", image: "renault-premium" },
  { id: "renault-midlum", brand: "Renault", model: "Midlum", image: "renault-midlum" },
  { id: "isuzu-npr", brand: "Isuzu", model: "NPR", image: "isuzu-npr" },
  { id: "fuso-canter", brand: "Fuso", model: "Canter", image: "fuso-canter" },
  { id: "maz-4371", brand: "МАЗ", model: "4371", image: "maz-4371" },
  { id: "man-tgx", brand: "MAN", model: "TGX", image: "man-tgx" },
  { id: "mercedes-atego", brand: "Mercedes-Benz", model: "Atego", image: "mercedes-atego" },
  { id: "scania-r", brand: "Scania", model: "R", image: "scania-r" },
  { id: "volvo-fh", brand: "Volvo", model: "FH", image: "volvo-fh" },
  { id: "daf-xf", brand: "DAF", model: "XF", image: "daf-xf" },
  { id: "mercedes-actros", brand: "Mercedes-Benz", model: "Actros", image: "mercedes-actros" },
  { id: "man-tgl", brand: "MAN", model: "TGL", image: "man-tgl" },
  { id: "man-tgm", brand: "MAN", model: "TGM", image: "man-tgm" },
  { id: "daf-lf", brand: "DAF", model: "LF", image: "daf-lf" },
  { id: "volvo-fl", brand: "Volvo", model: "FL", image: "volvo-fl" },
  { id: "iveco-eurocargo", brand: "Iveco", model: "Eurocargo", image: "iveco-eurocargo" },
  { id: "isuzu-nqr", brand: "Isuzu", model: "NQR", image: "isuzu-nqr" },
  { id: "isuzu-fvr", brand: "Isuzu", model: "FVR", image: "isuzu-fvr" },
  { id: "hyundai-hd120", brand: "Hyundai", model: "HD 120", image: "hyundai-hd120" },
  { id: "kamaz-4308", brand: "КамАЗ", model: "4308", image: "kamaz-4308" },
  { id: "hyundai-hd78", brand: "Hyundai", model: "HD 78", image: "hyundai-hd78" },
  { id: "gazelle-next", brand: "ГАЗ", model: "Газель Next", image: "light-truck" },
  { id: "gazelle-business", brand: "ГАЗ", model: "Газель Бизнес", image: "gazelle-business" },
  { id: "sobol", brand: "ГАЗ", model: "Соболь", image: "sobol" },
  { id: "valdai-next", brand: "ГАЗ", model: "Валдай Next", image: "valdai-next" },
  { id: "gazon-next", brand: "ГАЗ", model: "ГАЗон Next", image: "gazon-next" },
  { id: "gaz-3309", brand: "ГАЗ", model: "3309", image: "gaz-3309" },
  { id: "zil-130", brand: "ЗИЛ", model: "130", image: "zil-130" },
  { id: "kamaz-5490", brand: "КамАЗ", model: "5490", image: "kamaz-5490" },
  { id: "kamaz-65115", brand: "КамАЗ", model: "65115", image: "kamaz-65115" },
  { id: "kamaz-6520", brand: "КамАЗ", model: "6520", image: "kamaz-6520" },
  { id: "maz-5440", brand: "МАЗ", model: "5440", image: "maz-5440" },
] as const

export type VehicleArtModel = (typeof VEHICLE_ART_MODELS)[number]
function normalized(value: string | null | undefined) {
  return (value || "").normalize("NFKC").toLowerCase().replace(/ё/g, "е")
}
function numberIs(text: string, model: string) {
  return new RegExp(`(?:^|[^0-9])${model}(?![0-9])`).test(text)
}

/** Распознаём только известные модели; неизвестные остаются на общей иллюстрации. */
export function matchVehicleArt(brand?: string | null, model?: string | null): VehicleArtModel | null {
  const text = `${normalized(brand)} ${normalized(model)}`
  const hasGaz =
    /(?:^|[^a-zа-я])(?:газ|gaz)(?:$|[^a-zа-я])|газель|gazelle|gazel|газон|gazon|соболь|sobol|валдай|valdai|valday/.test(
      text
    )
  const hasKamaz = /камаз|kamaz/.test(text)
  const hasMaz = /(?:^|[^a-zа-я])(?:маз|maz)(?:$|[^a-zа-я])/.test(text)
  const hasZil = /(?:^|[^a-zа-я])(?:зил|zil)(?:$|[^a-zа-я])/.test(text)
  const hasMan = /(?:^|[^a-zа-я])(?:man|ман)(?=$|[^a-zа-я])/.test(text)
  const hasMercedes = /mercedes|мерседес|(?:^|[^a-zа-я])мерс(?=$|[^a-zа-я])/.test(text)
  const hasScania = /scania|сканиа|скания/.test(text)
  const hasVolvo = /volvo|вольво/.test(text)
  const hasDaf = /(?:^|[^a-zа-я])(?:daf|даф)(?=$|[^a-zа-я])/.test(text)
  const hasIveco = /iveco|ивеко/.test(text)
  const hasHyundai = /hyundai|хендай|хенде|хендэ|хюндай|хундай/.test(text)
  const hasIsuzu = /isuzu|исузу|исудзу/.test(text)
  const hasRenault = /renault|рено/.test(text)
  // Fuso Canter может указываться как Mitsubishi Fuso или Mitsubishi Canter.
  const hasFuso = /fuso|фусо|mitsubishi|митсубиси|мицубиси/.test(text)
  // Противоречивые марки в одном названии не угадываем.
  if (
    [
      hasGaz,
      hasKamaz,
      hasMaz,
      hasZil,
      hasMan,
      hasMercedes,
      hasScania,
      hasVolvo,
      hasDaf,
      hasIveco,
      hasHyundai,
      hasIsuzu,
      hasRenault,
      hasFuso,
    ].filter(Boolean).length > 1
  )
    return null
  let id: VehicleArtModel["id"] | null = null
  if (hasMan && /(?:^|[^a-zа-я])(?:tgx|тгх)(?=$|[^a-zа-я])/.test(text)) id = "man-tgx"
  else if (hasMan && /(?:^|[^a-zа-я])(?:tgl|тгл)(?=$|[^a-zа-я])/.test(text)) id = "man-tgl"
  else if (hasMan && /(?:^|[^a-zа-я])(?:tgm|тгм)(?=$|[^a-zа-я])/.test(text)) id = "man-tgm"
  else if (hasMan && /(?:^|[^a-zа-я])(?:tgs|тгс)(?=$|[^a-zа-я])/.test(text)) id = "man-tgs"
  else if (hasMercedes && /(?:^|[^a-zа-я])(?:axor|аксoр|аксор)(?=$|[^a-zа-я])/.test(text)) id = "mercedes-axor"
  else if (hasMercedes && /atego|атего/.test(text)) id = "mercedes-atego"
  else if (hasMercedes && /actros|актрос/.test(text)) id = "mercedes-actros"
  else if (hasScania && /(?:^|[^a-zа-я])(?:r|р)(?=$|[^a-zа-я])/.test(text)) id = "scania-r"
  else if (hasScania && /(?:^|[^a-zа-я])(?:p|п)(?=$|[^a-zа-я])/.test(text)) id = "scania-p"
  else if (hasVolvo && /(?:^|[^a-zа-я])(?:fm|фм)(?=$|[^a-zа-я])/.test(text)) id = "volvo-fm"
  else if (hasVolvo && /(?:^|[^a-zа-я])(?:fh|фх|фн)(?=$|[^a-zа-я])/.test(text)) id = "volvo-fh"
  else if (hasVolvo && /(?:^|[^a-zа-я])(?:fl|фл)(?=$|[^a-zа-я])/.test(text)) id = "volvo-fl"
  else if (hasDaf && /(?:^|[^a-zа-я])(?:xf|хф)(?=$|[^a-zа-я])/.test(text)) id = "daf-xf"
  else if (hasDaf && /(?:^|[^a-zа-я])(?:lf|лф)(?=$|[^a-zа-я])/.test(text)) id = "daf-lf"
  else if (hasDaf && /(?:^|[^a-zа-я])(?:cf|сф)(?=$|[^a-zа-я])/.test(text)) id = "daf-cf"
  else if (hasRenault && /(?:^|[^a-zа-я])(?:premium|премиум)(?=$|[^a-zа-я])/.test(text)) id = "renault-premium"
  else if (hasRenault && /(?:^|[^a-zа-я])(?:midlum|мидлум)(?=$|[^a-zа-я])/.test(text)) id = "renault-midlum"
  else if (hasFuso && /(?:^|[^a-zа-я])(?:canter|кантер)(?=$|[^a-zа-я])/.test(text)) id = "fuso-canter"
  else if (hasIveco && /euro[- ]?cargo|евро[- ]?карго/.test(text)) id = "iveco-eurocargo"
  else if (hasIsuzu && /(?:^|[^a-zа-я])(?:nqr|нкр)(?=$|[^a-zа-я])/.test(text)) id = "isuzu-nqr"
  else if (hasIsuzu && /(?:^|[^a-zа-я])(?:npr|нпр)(?=$|[^a-zа-я])/.test(text)) id = "isuzu-npr"
  else if (hasIsuzu && /(?:^|[^a-zа-я])(?:fvr|фвр)(?=$|[^a-zа-я])/.test(text)) id = "isuzu-fvr"
  else if (hasHyundai && /(?:^|[^a-zа-я])[hн][dд][ -]*78(?![0-9])/.test(text)) id = "hyundai-hd78"
  else if (hasHyundai && /(?:^|[^a-zа-я])[hн][dд][ -]*120(?![0-9])/.test(text)) id = "hyundai-hd120"
  else if (/соболь|sobol/.test(text)) id = "sobol"
  else if (/валдай|valdai|valday/.test(text) && /next|некст/.test(text)) id = "valdai-next"
  else if (/газон|gazon/.test(text) && /next|некст/.test(text)) id = "gazon-next"
  else if (hasGaz && numberIs(text, "3309")) id = "gaz-3309"
  else if (hasZil && numberIs(text, "130")) id = "zil-130"
  else if (hasKamaz && numberIs(text, "4308")) id = "kamaz-4308"
  else if (hasKamaz && numberIs(text, "5490")) id = "kamaz-5490"
  else if (hasKamaz && numberIs(text, "65115")) id = "kamaz-65115"
  else if (hasKamaz && numberIs(text, "6520")) id = "kamaz-6520"
  else if (hasMaz && numberIs(text, "4371")) id = "maz-4371"
  else if (hasMaz && numberIs(text, "5440")) id = "maz-5440"
  else if ((/газель|gazelle|gazel/.test(text) || hasGaz) && /бизнес|business|3302/.test(text)) id = "gazelle-business"
  else if (/газель|gazelle|gazel/.test(text) && /next|некст/.test(text)) id = "gazelle-next"
  return VEHICLE_ART_MODELS.find((item) => item.id === id) || null
}
