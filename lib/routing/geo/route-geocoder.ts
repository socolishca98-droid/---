// Bounded, checked fallback for route estimates. Unlike the map cache this
// does not promote old, unverified points into trusted reference data.
import { cityLookupKey, normalizedRegionKey, parseAddress } from "./address"
import { hasExplicitHouse, HOUSE_AT_END, normalizeHouse } from "./house"

export type GeocodedPoint = { lat: number; lng: number }
type Candidate = {
  name: string
  region: string
  lat: number
  lng: number
  kind: string
  city?: string
  street?: string
  house?: string
}
type Fetcher = typeof fetch

function parseCandidate(value: unknown, provider: "photon" | "nominatim"): Candidate | null {
  const item = value as Record<string, any>
  if (!item || typeof item !== "object") return null
  const props = provider === "photon" ? (item.properties ?? {}) : (item.address ?? {})
  const location = provider === "photon" ? item.geometry?.coordinates : [item.lon, item.lat]
  if (!Array.isArray(location) || location.length < 2 || location[0] == null || location[1] == null) return null
  const lng = Number(location[0]),
    lat = Number(location[1])
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  const kind = String(provider === "photon" ? (props.osm_value ?? "") : (item.type ?? "")).toLowerCase()
  // A street or country with a matching name is not a transport destination.
  if (["country", "state", "region", "motorway", "primary", "secondary"].includes(kind)) return null
  const name = String(
    provider === "photon"
      ? (props.name ?? "")
      : (item.name ?? props.city ?? props.town ?? props.village ?? props.hamlet ?? "")
  )
  const region = String(provider === "photon" ? (props.state ?? "") : (props.state ?? props.region ?? ""))
  const city = String(props.city ?? props.town ?? props.village ?? props.hamlet ?? props.municipality ?? "")
  const street = String(props.street ?? props.road ?? "")
  const house = String(props.housenumber ?? props.house_number ?? "")
  return { name, region, lat, lng, kind, city, street, house }
}

function normalizeStreet(value: string): string {
  return value
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(
      /(^|\s)(улица|улицы|ул|проспект|пр-т|пр|переулок|пер|шоссе|набережная|наб|бульвар|проезд|дом|д)(?=\s|\.|$)\.?/g,
      " "
    )
    .replace(/[^a-zа-я0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function addressParts(street: string): { street: string; house: string | null } {
  const found = street.match(HOUSE_AT_END)
  return {
    street: normalizeStreet(found ? street.slice(0, found.index).trim() : street),
    house: found ? normalizeHouse(found[1]) : null,
  }
}

function normalizeUnlabeledPrefix(value: string): string {
  return normalizeStreet(value)
    .replace(/(^|\s)(город|г|деревня|д|поселок|пос|пгт|село|с)(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/** A provider may supply the components for an unpunctuated city+street+house.
 * Require the entire supplied prefix and exact house to match, not just a fuzzy result. */
function matchesUnlabeledAddress(raw: string, candidate: Candidate): boolean {
  const house = raw.match(HOUSE_AT_END)
  if (!house || !candidate.city || !candidate.street || !candidate.house) return false
  const wantedPrefix = normalizeUnlabeledPrefix(raw.slice(0, house.index))
  const candidatePrefix = normalizeUnlabeledPrefix(`${candidate.city} ${candidate.street}`)
  return (
    !!wantedPrefix && wantedPrefix === candidatePrefix && normalizeHouse(house[1]) === normalizeHouse(candidate.house)
  )
}

/** Accept explicit region only when it matches. A bare name is accepted if
 * candidates agree on a place, or identify one city among same-name villages. */
export function chooseRouteGeocode(raw: string, candidates: Candidate[]): GeocodedPoint | null {
  const parsed = parseAddress(raw)
  const wanted = cityLookupKey(parsed.city ?? raw)
  if (!wanted) return null
  const expectedRegion = parsed.region ? normalizedRegionKey(parsed.region) : ""
  const wantedAddress = parsed.street ? addressParts(parsed.street) : null
  const unlabeledHouse = !parsed.street && hasExplicitHouse(raw)
  const matches = candidates.filter((candidate) => {
    if (unlabeledHouse) {
      if (!matchesUnlabeledAddress(raw, candidate)) return false
    } else if (wantedAddress) {
      if (cityLookupKey(candidate.city) !== wanted) return false
      if (!wantedAddress.street || normalizeStreet(candidate.street ?? "") !== wantedAddress.street) return false
      if (wantedAddress.house && normalizeHouse(candidate.house ?? "") !== wantedAddress.house) return false
    } else {
      if (cityLookupKey(candidate.name) !== wanted) return false
      if (["road", "residential", "street"].includes(candidate.kind)) return false
    }
    if (!expectedRegion) return true
    const actualRegion = normalizedRegionKey(candidate.region)
    if (actualRegion === expectedRegion) return true
    // Federal cities are sometimes paired with their neighbouring oblast in
    // transport addresses; only the city itself gets this alias.
    return (
      (wanted === "москва" && actualRegion === "москва" && expectedRegion === "московская") ||
      (wanted === "санкт петербург" && actualRegion === "санкт петербург" && expectedRegion === "ленинградская")
    )
  })
  if (!matches.length) return null
  // Duplicate OSM records for the same object do not make it ambiguous.
  const distinct = matches.filter(
    (candidate, index) =>
      matches.findIndex(
        (other) =>
          Math.abs(other.lat - candidate.lat) < (wantedAddress || unlabeledHouse ? 0.0001 : 0.01) &&
          Math.abs(other.lng - candidate.lng) < (wantedAddress || unlabeledHouse ? 0.0001 : 0.01)
      ) === index
  )
  if (distinct.length === 1) return { lat: distinct[0].lat, lng: distinct[0].lng }
  if (!expectedRegion && !wantedAddress && !unlabeledHouse) {
    const cities = distinct.filter((candidate) => candidate.kind === "city")
    if (cities.length === 1) return { lat: cities[0].lat, lng: cities[0].lng }
  }
  return null
}

const cache = new Map<string, { point: GeocodedPoint; expires: number }>()
const TTL_MS = 30 * 60_000
const TIMEOUT_MS = 3500
let nextNominatim = 0

async function readCandidates(url: URL, provider: "photon" | "nominatim", fetcher: Fetcher): Promise<Candidate[]> {
  try {
    const res = await fetcher(url, {
      headers: { "User-Agent": "Loginex-TMS/1.0 (route planning)", "Accept-Language": "ru" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) return []
    const body: unknown = await res.json()
    const rows = provider === "photon" ? (body as { features?: unknown[] })?.features : body
    if (!Array.isArray(rows)) return []
    return rows.map((row) => parseCandidate(row, provider)).filter((row): row is Candidate => row !== null)
  } catch {
    return []
  }
}

/** Yandex returns multiple levels, including city/street centroids on partial
 * matches. Accept only an exact house whose structured components all match. */
async function readYandexAddress(raw: string, fetcher: Fetcher, query = raw): Promise<Candidate[]> {
  const apiKey = process.env.YANDEX_GEOCODER_API_KEY?.trim()
  if (!apiKey) return []
  const url = new URL("https://geocode-maps.yandex.ru/1.x/")
  url.searchParams.set("apikey", apiKey)
  url.searchParams.set("geocode", query)
  url.searchParams.set("format", "json")
  url.searchParams.set("results", "10")
  try {
    const response = await fetcher(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "Accept-Language": "ru" },
    })
    if (!response.ok) return []
    const data = await response.json()
    const members = data?.response?.GeoObjectCollection?.featureMember
    if (!Array.isArray(members)) return []
    return members.flatMap((member): Candidate[] => {
      const object = member?.GeoObject
      const meta = object?.metaDataProperty?.GeocoderMetaData
      if (meta?.kind !== "house" || meta?.precision !== "exact") return []
      const components = meta?.Address?.Components
      if (!Array.isArray(components)) return []
      const part = (kind: string) =>
        String(components.find((item: { kind?: string }) => item?.kind === kind)?.name ?? "")
      const position = typeof object?.Point?.pos === "string" ? object.Point.pos.trim().split(/\s+/).map(Number) : []
      const [lng, lat] = position
      if (
        position.length !== 2 ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        Math.abs(lat) > 90 ||
        Math.abs(lng) > 180
      )
        return []
      return [
        {
          name: part("house"),
          kind: "house",
          region: part("province"),
          city: part("locality"),
          street: part("street"),
          house: part("house"),
          lat,
          lng,
        },
      ]
    })
  } catch {
    return []
  }
}

/** Optional second national geocoder: enable only with an explicit key for
 * the 2GIS Geocoder API. A routing-only key may not have that permission. */
async function readTwoGisAddress(raw: string, fetcher: Fetcher): Promise<Candidate[]> {
  const apiKey = process.env.TWOGIS_GEOCODER_API_KEY?.trim()
  if (!apiKey) return []
  const url = new URL("https://catalog.api.2gis.com/3.0/items/geocode")
  url.searchParams.set("key", apiKey)
  url.searchParams.set("q", raw)
  url.searchParams.set("locale", "ru_RU")
  url.searchParams.set("type", "building")
  url.searchParams.set("page_size", "10")
  url.searchParams.set("fields", "items.point,items.address,items.adm_div,items.search_attributes.dgis_address_details")
  try {
    const response = await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) return []
    const body = await response.json()
    const items = body?.result?.items
    if (!Array.isArray(items)) return []
    return items.flatMap((item): Candidate[] => {
      if (item?.type !== "building") return []
      const precision = item?.search_attributes?.dgis_address_details?.precision
      if (precision != null && precision !== "exact") return []
      const point = item?.point
      if (point?.lat == null || point?.lon == null) return []
      const lat = Number(point.lat),
        lng = Number(point.lon)
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        Math.abs(lat) > 90 ||
        Math.abs(lng) > 180 ||
        (lat === 0 && lng === 0)
      )
        return []
      const components = item?.address?.components
      const divisions = item?.adm_div
      if (!Array.isArray(components) || !Array.isArray(divisions)) return []
      const region = String(divisions.find((part: { type?: string }) => part?.type === "region")?.name ?? "")
      const cities = divisions.filter((part: { type?: string }) =>
        ["city", "settlement", "place"].includes(part?.type ?? "")
      )
      return cities.flatMap((city: { name?: unknown }) =>
        components.flatMap((part: { street?: unknown; number?: unknown }): Candidate[] => {
          if (typeof city?.name !== "string" || typeof part?.street !== "string" || typeof part?.number !== "string")
            return []
          return [
            {
              name: part.number,
              kind: "house",
              city: city.name,
              street: part.street,
              house: part.number,
              region,
              lat,
              lng,
            },
          ]
        })
      )
    })
  } catch {
    return []
  }
}

async function readNominatim(url: URL, fetcher: Fetcher, deadline: number): Promise<Candidate[]> {
  // Respect Nominatim's one-request-per-second policy within this process.
  const slot = Math.max(Date.now(), nextNominatim)
  if (slot + TIMEOUT_MS > deadline) return []
  nextNominatim = slot + 1100
  const wait = slot - Date.now()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  return readCandidates(url, "nominatim", fetcher)
}

async function resolveOne(raw: string, fetcher: Fetcher, deadline: number): Promise<GeocodedPoint | null> {
  const parsed = parseAddress(raw)
  if (!parsed.city) return null
  // ATI often adds a locality type and district in parentheses, which
  // providers do not understand as part of the name.
  const unlabeledHouse = !parsed.street && hasExplicitHouse(raw)
  const query = unlabeledHouse
    ? raw
    : [cityLookupKey(parsed.city), parsed.street, parsed.region].filter(Boolean).join(", ")
  if ((parsed.street || unlabeledHouse) && Date.now() + TIMEOUT_MS < deadline) {
    const fromYandex = chooseRouteGeocode(raw, await readYandexAddress(raw, fetcher))
    if (fromYandex) return fromYandex
    if (Date.now() + TIMEOUT_MS < deadline) {
      const fromTwoGis = chooseRouteGeocode(raw, await readTwoGisAddress(raw, fetcher))
      if (fromTwoGis) return fromTwoGis
    }
    if (query !== raw && Date.now() + TIMEOUT_MS < deadline) {
      const normalizedYandex = chooseRouteGeocode(raw, await readYandexAddress(raw, fetcher, query))
      if (normalizedYandex) return normalizedYandex
    }
  }
  const photon = new URL("https://photon.komoot.io/api/")
  photon.searchParams.set("q", query)
  photon.searchParams.set("limit", "10")
  photon.searchParams.set("lang", "ru")
  const fromPhoton = chooseRouteGeocode(raw, await readCandidates(photon, "photon", fetcher))
  if (fromPhoton) return fromPhoton

  // Photon may rank a street above its house when city comes first. Try the
  // same components in the form used by OSM, but still verify the result.
  if (parsed.street && Date.now() + TIMEOUT_MS < deadline) {
    photon.searchParams.set("q", [parsed.street, cityLookupKey(parsed.city), parsed.region].filter(Boolean).join(", "))
    const alternative = chooseRouteGeocode(raw, await readCandidates(photon, "photon", fetcher))
    if (alternative) return alternative
  }

  const nominatim = new URL("https://nominatim.openstreetmap.org/search")
  nominatim.searchParams.set("q", query)
  nominatim.searchParams.set("format", "jsonv2")
  nominatim.searchParams.set("addressdetails", "1")
  nominatim.searchParams.set("limit", "10")
  const fromNominatim = chooseRouteGeocode(raw, await readNominatim(nominatim, fetcher, deadline))
  if (fromNominatim) return fromNominatim
  // Structured lookup avoids Nominatim interpreting the house number as a
  // postcode or combining the city and street into one token.
  if (parsed.street && Date.now() + TIMEOUT_MS < deadline) {
    nominatim.searchParams.delete("q")
    const house = parsed.street.match(HOUSE_AT_END)
    const street = house ? `${house[1]} ${parsed.street.slice(0, house.index).trim()}` : parsed.street
    nominatim.searchParams.set("street", street)
    nominatim.searchParams.set("city", cityLookupKey(parsed.city))
    if (parsed.region) nominatim.searchParams.set("state", parsed.region)
    return chooseRouteGeocode(raw, await readNominatim(nominatim, fetcher, deadline))
  }
  return null
}

/** No writes, bounded concurrency and time; successful results are
 * temporarily cached so repeated changes to a route do not hammer providers. */
export async function geocodeRoutePlaces(
  raws: string[],
  fetcher: Fetcher = fetch
): Promise<Map<string, GeocodedPoint>> {
  const result = new Map<string, GeocodedPoint>()
  const unique = [...new Set(raws.map((raw) => raw.trim()).filter(Boolean))]
  const pending: string[] = []
  for (const raw of unique) {
    const saved = cache.get(raw.toLowerCase())
    if (saved && saved.expires > Date.now()) result.set(raw, saved.point)
    else pending.push(raw)
  }
  // A single estimate can contain 50 orders. Process missing places with
  // bounded concurrency and a deadline, rather than silently stopping at 12.
  const deadline = Date.now() + 24_000
  let next = 0
  async function worker() {
    while (next < pending.length && Date.now() + TIMEOUT_MS < deadline) {
      const raw = pending[next++]
      const point = await resolveOne(raw, fetcher, deadline)
      if (!point) continue
      result.set(raw, point)
      if (cache.size >= 500) cache.clear()
      cache.set(raw.toLowerCase(), { point, expires: Date.now() + TTL_MS })
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, pending.length) }, () => worker()))
  return result
}
