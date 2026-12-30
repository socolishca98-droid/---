import { planVehicle, DEFAULT_SETTINGS, validatePlan } from "../lib/routing/index.ts"
import { isFresh } from "../lib/logist-mobile/route-builder.ts"
import { fromBuilderLoad, fromAtiCache } from "../lib/routing/availability-adapters.ts"
import { assessLoadAvailability } from "../lib/routing/load-availability.ts"
import { classifyCandidate, classifyAttachment } from "../lib/routing/candidate-classifier.ts"
const now = new Date("2026-10-22T12:55:00.000Z"),
  t = now.getTime(),
  at = (n) => new Date(t + n).toISOString(),
  H = 3600000
const place = (city, lat, lng) => ({
  id: city,
  city,
  region: "fixture",
  point: { lat, lng },
  timeZone: "Europe/Moscow",
})
const m = place("Москва", 55.7558, 37.6173),
  r = place("Рязань", 54.6269, 39.6916),
  n = place("Нижний Новгород", 56.2965, 43.9361)
const order = (id, pickup, delivery, exchangeKm) => ({
  id,
  organisationId: "synthetic",
  pickup,
  delivery,
  weightKg: 8000,
  volumeM3: 20,
  bodyRequired: ["tent"],
  window: { pickup: {}, delivery: {} },
  rate: { amount: 100000, status: "CONFIRMED", basis: "perTrip" },
  exchangeKm,
})
const orders = [order("A", m, r, 200), order("B", r, n, 400), order("C", n, m, 430)]
orders[1].window.pickup.from = at(-13 * H)
const v = {
  id: "test-vehicle",
  organisationId: "synthetic",
  plate: "TEST",
  homeBase: m,
  capacityKg: 20000,
  capacityM3: 86,
  body: ["tent"],
  consumptionLPer100: 30,
  consumptionEstimated: false,
  status: "available",
  cost: {
    fuelPricePerL: 70,
    driverPay: { kind: "perKm", perKm: 5 },
    maintenancePerKm: 8,
    tiresPerKm: 1,
    tollsPerKm: 0,
    otherPerKm: 1,
    fixedPerDay: 0,
  },
}
const settings = {
  ...DEFAULT_SETTINGS,
  returnMode: "required",
  maxRouteHours: 168,
  consolidationEnabled: false,
  minContributionPerKm: 0,
}
async function solve(pool) {
  const result = await planVehicle(
    {
      orders: pool,
      vehicles: [v],
      settings,
      regions: [],
      now,
      osrmUrl: null,
      fallbackEndpoints: [],
      requestBudget: 0,
      fetchImpl: async () => {
        throw Error("network forbidden")
      },
    },
    v
  )
  const p = result.recommended
  return {
    orders: p?.orderIds,
    segments: p?.segments.map((s) => ({ kind: s.kind, km: s.km, source: s.source })),
    economics: p?.economics,
    schedule: p?.schedule,
    stats: result.stats,
    validation: p ? validatePlan(p, pool, v, settings) : null,
  }
}
const b = { id: "cache-b", loadId: "ext-b", status: "new", loadingDate: at(-13 * H), scannedAt: now.toISOString() },
  row = {
    id: b.id,
    atiLoadId: b.loadId,
    status: b.status,
    loadingDate: b.loadingDate,
    scannedAt: b.scannedAt,
    expiresAt: at(24 * H),
  },
  g = { access: "allowed", demo: "no", excludedLocally: false, logistRejected: false }
const explain = (input, ctx = {}) => {
  const a = assessLoadAvailability(input, { now, ...ctx }),
    c = classifyCandidate(a, g)
  return {
    origin: input.origin,
    sourceStatus: input.sourceStatus,
    retention: a.retention,
    category: a.category,
    class: c.kind,
    attachment: a.attachment,
    attachmentClass: classifyAttachment(a, c).kind,
    automatic: a.automaticTemporalCandidate,
    reasons: a.reasons,
  }
}
const cache = (extra) => fromAtiCache(row, { source: "ati_exchange", ...extra })
const p = { start: { kind: "instant", value: at(-13 * H) }, end: { kind: "instant", value: at(3 * H) } }
const phases = {
  isFresh: isFresh(b, now),
  builder: explain(fromBuilderLoad(b)),
  expandedBuilder: explain(
    fromBuilderLoad(b, { origin: "external", sidecar: { retention: { kind: "deadline", expiresAt: row.expiresAt } } })
  ),
  server: explain(cache({})),
  limitedPolicy: explain(cache({}), { maxObservationAgeMs: H }),
  verified: explain(cache({ observationReliability: "verified" }), { maxObservationAgeMs: H }),
  verifiedEnd: explain(cache({ observationReliability: "verified", pickup: p }), { maxObservationAgeMs: H }),
  rejected: explain(fromAtiCache({ ...row, status: "rejected" }), { maxObservationAgeMs: H }),
  expired: explain(fromAtiCache({ ...row, expiresAt: at(-1) }), { maxObservationAgeMs: H }),
  late: explain(cache({ observationReliability: "verified", pickup: p }), {
    maxObservationAgeMs: H,
    arrivalAt: at(4 * H),
  }),
  otherETA: explain(cache({ observationReliability: "verified", pickup: p }), {
    maxObservationAgeMs: H,
    arrivalAt: at(2 * H),
  }),
}
console.log(
  JSON.stringify(
    {
      now,
      inputs: { orders, vehicle: v, settings },
      phases,
      abc: await solve(orders),
      ac: await solve([orders[0], orders[2]]),
    },
    null,
    2
  )
)
