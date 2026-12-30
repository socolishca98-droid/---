// Synthetic research only: deterministic formulas, no network, no production data.
import { isFresh } from "../lib/logist-mobile/route-builder.ts"
import { fromBuilderLoad, fromOwnOrder } from "../lib/routing/availability-adapters.ts"
import { assessLoadAvailability as assess } from "../lib/routing/load-availability.ts"
import { classifyCandidate } from "../lib/routing/candidate-classifier.ts"
const NOW = "2026-10-22T12:55:00.000Z",
  t = Date.parse(NOW),
  H = 3600000,
  at = (n) => new Date(t + n).toISOString(),
  instant = (value) => ({ kind: "instant", value })
const dates = [
  at(-13 * H),
  at(-12 * H),
  at(-12 * H + 1),
  at(-12 * H - 1),
  at(-H),
  at(H),
  at(24 * H),
  at(-72 * H),
  null,
  "broken",
  "2026-10-22",
  "2026-10-22T08:00:00",
]
const summaries = {}
const policies = [null, H, 12 * H, 48 * H],
  views = ["P1", "P2", "P3", "P4", "P5", "P6", "P7"]
const fresh = () => ({
  count: 0,
  isFresh: 0,
  oldPreFilter: 0,
  automatic: 0,
  standard: 0,
  conditional: 0,
  recheck: 0,
  excluded: 0,
  invalid: 0,
  oldAndConsidered: 0,
  oldLost: 0,
  restored: 0,
  allowedConsideration: 0,
  manualReviewList: 0,
  zeroBatches: 0,
  batches: 0,
  reasons: {},
  onlyGroup: {},
  multiGroups: 0,
})
const all = []
for (const origin of ["external", "own"])
  for (let i = 0; i < (origin === "external" ? 1000 : 100); i++) {
    const clean = i < (origin === "external" ? 200 : 20)
    const own = origin === "own"
    const d = clean ? dates[i % 8] : dates[i % dates.length]
    const start = at(((((i * 37) % 120) - 60) * H) / 2)
    const end = clean ? at(96 * H) : at(((((i * 29) % 80) + 1) * H) / 2)
    const status = clean ? "new" : ["new", "new", "new", "rejected", "taken", "imported", "expired", "mystery"][i % 8]
    const orderStatus = clean
      ? "agreed"
      : ["agreed", "search", "negotiation", "cancelled", "rejected", "expired", "delivered", "agreed"][i % 8]
    const observed = clean
      ? at(-((i * 13) % 72) * H)
      : i % 17 === 0
        ? null
        : i % 19 === 0
          ? at(H)
          : at(-((i * 13) % 72) * H)
    const expiry = clean
      ? at(96 * H)
      : i % 23 === 0
        ? null
        : i % 29 === 0
          ? at(-1)
          : i % 31 === 0
            ? NOW
            : at((((i * 7) % 72) + 1) * H)
    const row = {
      id: `cache-${i}`,
      atiLoadId: `exchange-${i}`,
      status,
      loadingDate: d,
      scannedAt: observed,
      expiresAt: expiry,
    }
    const order = {
      id: `order-${i}`,
      status: orderStatus,
      archivedAt: !clean && i % 71 === 0 ? NOW : null,
      routeId: !clean && i % 73 === 0 ? "route" : null,
      atiCacheId: i % 3 === 0 ? `cache-${i}` : null,
    }
    const b = {
      id: own ? order.id : row.id,
      loadId: own ? order.id : row.atiLoadId,
      fromCity: `Город ${i % 23}`,
      toCity: `Город ${(i * 7 + 1) % 31}`,
      weightKg: 1000 + ((i * 173) % 19000),
      volumeM3: 5 + (i % 80),
      priceRub: i % 11 === 0 ? null : 10000 + i * 71,
      priceWithNds: null,
      loadingDate: own ? null : d,
      scannedAt: own ? null : observed,
      status: own ? "new" : status,
      isOwnOrder: own,
      contactPhone: i % 7 === 0 ? null : "synthetic",
    }
    const source = clean
      ? ["ati_boards", "ati_exchange"][i % 2]
      : ["ati_boards", "ati_exchange", "cargomart", "unknown"][i % 4]
    const linked = !own && !clean && i % 83 === 0 ? "present" : "unknown"
    const guard = {
      access: !clean && i % 89 === 0 ? "denied" : !clean && i % 97 === 0 ? "unknown" : "allowed",
      demo: !clean && i % 79 === 0 ? "yes" : "no",
      excludedLocally: !clean && i % 67 === 0,
      logistRejected: !clean && i % 61 === 0,
    }
    const exp = expiry === null ? { kind: "unknown" } : { kind: "deadline", expiresAt: expiry }
    const evBase = { origin, sidecar: { retention: exp } }
    const observedReliability = i % 3 === 0 ? "verified" : "limited"
    const full = {
      source: source === "unknown" ? "ati_exchange" : source,
      provenSource: !clean && i % 101 === 0 ? (source === "ati_boards" ? "ati_exchange" : "ati_boards") : source,
      sourceStatus: !clean && i % 53 === 0 ? "withdrawn" : "active",
      localStatus: "allowed",
      observationReliability: "verified",
      pickup: { start: instant(start), end: instant(!clean && i % 59 === 0 ? at(-100 * H) : end) },
      linkedOrder: linked,
    }
    const inputs = {
      P1: fromBuilderLoad(b),
      P2: fromBuilderLoad(b, { origin }),
      P3: fromBuilderLoad(b, evBase),
      P4: own ? fromOwnOrder(order) : fromBuilderLoad(b, { ...evBase, provenSource: source, linkedOrder: linked }),
      P5: own
        ? fromOwnOrder(order)
        : fromBuilderLoad(b, {
            ...evBase,
            provenSource: source,
            linkedOrder: linked,
            observationReliability: observedReliability,
          }),
      P6: own ? fromOwnOrder(order, full) : fromBuilderLoad(b, { ...evBase, ...full }),
      P7: own ? fromOwnOrder(order, full) : null,
    }
    all.push({ id: `${origin}-${String(i).padStart(4, "0")}`, origin, clean, b, guard, inputs })
  }
if (process.env.MARKET_REVERSE === "1") all.reverse()
all.sort((a, b) => a.id.localeCompare(b.id, "en"))
const reasonGroups = {
  end: ["PICKUP_END_UNKNOWN"],
  precision: ["DATE_PRECISION_UNKNOWN", "CALENDAR_DATE_UNRESOLVED", "LOCAL_TIME_UNRESOLVED"],
  policy: ["OBSERVATION_POLICY_UNKNOWN"],
  reliability: ["OBSERVATION_RELIABILITY_UNKNOWN"],
  retention: ["RETENTION_UNKNOWN"],
  originSource: ["ORIGIN_UNKNOWN", "SOURCE_UNKNOWN", "ORIGIN_CONFLICT", "SOURCE_CONFLICT"],
  publication: ["SOURCE_STATUS_UNKNOWN"],
}
for (const scope of ["all", "clean"])
  for (const p of policies)
    for (const view of views)
      for (const origin of ["external", "own"]) {
        const rows = all.filter((x) => x.origin === origin && (scope === "all" || x.clean) && x.inputs[view])
        const out = fresh()
        const baskets = []
        for (let ix = 0; ix < rows.length; ix++) {
          const x = rows[ix],
            old = isFresh(x.b, new Date(NOW)),
            pre = old && x.b.status === "new",
            r = assess(x.inputs[view], { now: NOW, maxObservationAgeMs: p }),
            c = classifyCandidate(r, x.guard),
            allowed = c.kind === "STANDARD_CANDIDATE" || c.kind === "CONDITIONAL_CANDIDATE"
          out.count++
          out.isFresh += +old
          out.oldPreFilter += +pre
          out.automatic += +r.automaticTemporalCandidate
          out[
            {
              STANDARD_CANDIDATE: "standard",
              CONDITIONAL_CANDIDATE: "conditional",
              RECHECK_REQUIRED: "recheck",
              EXCLUDED: "excluded",
              INVALID: "invalid",
            }[c.kind]
          ]++
          out.allowedConsideration += +allowed
          out.manualReviewList += +(
            c.kind === "RECHECK_REQUIRED" &&
            x.guard.access === "allowed" &&
            x.guard.demo === "no" &&
            x.guard.excludedLocally === false &&
            x.guard.logistRejected === false
          )
          out.oldAndConsidered += +(old && allowed)
          out.oldLost += +(old && !allowed)
          out.restored += +(!old && allowed)
          for (const q of new Set(r.reasons)) out.reasons[q] = (out.reasons[q] ?? 0) + 1
          const present = Object.entries(reasonGroups)
            .filter(([, list]) => list.some((v) => r.reasons.includes(v)))
            .map(([k]) => k)
          if (present.length === 1) out.onlyGroup[present[0]] = (out.onlyGroup[present[0]] ?? 0) + 1
          else if (present.length > 1) out.multiGroups++
          const basket = Math.floor(ix / 20)
          baskets[basket] = (baskets[basket] ?? 0) + Number(allowed)
        }
        out.batches = baskets.length
        out.zeroBatches = baskets.filter((v) => v === 0).length
        summaries[`${scope}|${p ?? "none"}|${view}|${origin}`] = out
      }
console.log(
  JSON.stringify(
    {
      now: NOW,
      counts: { external: 1000, own: 100, cleanExternal: 200, cleanOwn: 20 },
      generation: "index modular formulas; clean prefixes 200/20; no external data",
      policyMs: policies,
      groups: reasonGroups,
      summaries,
    },
    null,
    2
  )
)
