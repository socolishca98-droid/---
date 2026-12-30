/** Informational quartiles from already available tenant-scoped observations. */
import { bodyClass } from "./compatibility"
import { rateStatus } from "../pricing/status"
import { straightKm } from "./distance"
import type { LoadOrder } from "./types"

export const RATE_SAMPLE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
export const RATE_SAMPLE_DISTANCE_TOLERANCE = 0.25
export const RATE_SAMPLE_WEIGHT_TOLERANCE = 0.25
export const RATE_SAMPLE_MIN_COUNT = 5
export type RateEstimate =
  | { status: "estimated"; lowPerKm: number; highPerKm: number; count: number; message: string }
  | { status: "insufficient"; count: number; message: string }
export interface RateSample {
  order: LoadOrder
  observedAt: Date
  source: "cache" | "manual_import"
}
const body = (order: LoadOrder) => {
  const classes = (order.bodyRequired ?? []).map(bodyClass)
  return classes.length === 1 && classes[0] !== "any" ? classes[0] : null
}
const finitePositive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0
const distanceOf = (order: LoadOrder): { km: number; estimated: boolean } | null => {
  if (finitePositive(order.exchangeKm)) return { km: order.exchangeKm, estimated: false }
  const a = order.pickup?.point,
    b = order.delivery?.point
  if (
    !a ||
    !b ||
    ![a.lat, a.lng, b.lat, b.lng].every(Number.isFinite) ||
    Math.abs(a.lat) > 90 ||
    Math.abs(b.lat) > 90 ||
    Math.abs(a.lng) > 180 ||
    Math.abs(b.lng) > 180
  )
    return null
  const km = straightKm(a, b) * 1.2
  return finitePositive(km) ? { km, estimated: true } : null
}
const quantile = (sorted: number[], p: number) => {
  const i = (sorted.length - 1) * p,
    lo = Math.floor(i),
    hi = Math.ceil(i)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo)
}
export function estimateRate(target: LoadOrder, samples: readonly RateSample[], now: Date): RateEstimate {
  const time = now.getTime(),
    targetClass = body(target),
    distance = distanceOf(target),
    weight = target.weightKg
  const message = (n: number) =>
    `оценка по ${n} похожим грузам вашей организации, не рыночная ставка, не гарантия; при отсутствии пробега используется оценка по координатам`
  if (!Number.isFinite(time) || !targetClass || !distance || !finitePositive(weight))
    return {
      status: "insufficient",
      count: 0,
      message: "Недостаточно данных для сопоставления кузова, веса или расстояния.",
    }
  const seen = new Set<string>(),
    values: number[] = []
  for (const sample of samples) {
    const o = sample.order,
      sampleDistance = distanceOf(o),
      observed = sample.observedAt instanceof Date ? sample.observedAt.getTime() : NaN
    if (
      (sample.source !== "cache" && sample.source !== "manual_import") ||
      o.organisationId !== target.organisationId ||
      o.id === target.id ||
      seen.has(o.id) ||
      !Number.isFinite(observed) ||
      observed > time ||
      time - observed > RATE_SAMPLE_MAX_AGE_MS ||
      body(o) !== targetClass ||
      !sampleDistance ||
      Math.abs(sampleDistance.km - distance.km) > distance.km * RATE_SAMPLE_DISTANCE_TOLERANCE ||
      !finitePositive(o.weightKg) ||
      Math.abs(o.weightKg - weight) > weight * RATE_SAMPLE_WEIGHT_TOLERANCE ||
      rateStatus(o.rate) !== "CONFIRMED" ||
      !finitePositive(o.rate.amount)
    )
      continue
    const price =
      o.rate.basis === "perKm" ? o.rate.amount : o.rate.basis === "perTrip" ? o.rate.amount / sampleDistance.km : NaN
    if (!finitePositive(price)) continue
    seen.add(o.id)
    values.push(price)
  }
  values.sort((a, b) => a - b)
  if (values.length < RATE_SAMPLE_MIN_COUNT)
    return {
      status: "insufficient",
      count: values.length,
      message: `Недостаточно данных: ${values.length} похожих грузов, требуется ${RATE_SAMPLE_MIN_COUNT}.`,
    }
  return {
    status: "estimated",
    lowPerKm: Math.round(quantile(values, 0.25) * 100) / 100,
    highPerKm: Math.round(quantile(values, 0.75) * 100) / 100,
    count: values.length,
    message: message(values.length),
  }
}
