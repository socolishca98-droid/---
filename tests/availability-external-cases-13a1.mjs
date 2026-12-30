import { isFresh } from "../lib/logist-mobile/route-builder.ts"
import { fromAtiCache } from "../lib/routing/availability-adapters.ts"
import { assessLoadAvailability as assess } from "../lib/routing/load-availability.ts"
import { classifyCandidate, classifyAttachment } from "../lib/routing/candidate-classifier.ts"
const now = "2026-10-22T12:55:00.000Z",
  t = Date.parse(now),
  H = 3600000,
  at = (n) => new Date(t + n).toISOString(),
  instant = (value) => ({ kind: "instant", value })
const cases = [
  ["today midnight", { d: "2026-10-22T00:00:00.000Z" }],
  ["today 08 UTC", { d: "2026-10-22T08:00:00.000Z" }],
  ["tomorrow", { d: at(24 * H) }],
  ["11h ago", { d: at(-11 * H) }],
  ["12h minus 1ms", { d: at(-12 * H + 1) }],
  ["12h exactly", { d: at(-12 * H) }],
  ["12h plus 1ms", { d: at(-12 * H - 1) }],
  ["13h ago", { d: at(-13 * H) }],
  ["23h59 ago", { d: at(-(23 * 60 + 59) * 60000) }],
  ["yesterday", { d: at(-24 * H) }],
  ["3 days ago", { d: at(-72 * H) }],
  ["7 days ago", { d: at(-168 * H) }],
  ["date missing", { d: null }],
  ["date corrupt", { d: "broken" }],
  ["calendar date", { d: "2026-10-22" }],
  ["local timestamp", { d: "2026-10-22T08:00:00" }],
  ["absolute Z", { d: "2026-10-22T08:00:00.000Z" }],
  ["absolute +03", { d: "2026-10-22T11:00:00+03:00" }],
  ["old start recent observation", { d: at(-72 * H), observed: now }],
  ["future start old observation", { d: at(H), observed: at(-48 * H) }],
  ["no observation", { observed: null }],
  ["future observation", { observed: at(H) }],
  ["TTL expired", { expires: at(-1) }],
  ["TTL boundary", { expires: now }],
  ["TTL missing", { expires: null }],
  ["TTL valid", { expires: at(H) }],
  ["rejected", { status: "rejected" }],
  ["taken", { status: "taken" }],
  ["imported", { status: "imported" }],
  ["expired", { status: "expired" }],
  ["withdrawn", { sourceStatus: "withdrawn" }],
  ["unknown local status", { status: "mystery" }],
  ["no price", { price: null }],
  ["no phone", { phone: null }],
  ["no price and phone", { price: null, phone: null }],
  ["boards", { source: "ati_boards" }],
  ["exchange", { source: "ati_exchange" }],
  ["cargomart", { source: "cargomart" }],
  ["unknown source", { source: "unknown" }],
  ["source conflict", { source: "ati_boards", provenSource: "ati_exchange" }],
  ["demo", { demo: "yes" }],
  ["expired window", { start: at(-72 * H), end: at(-H) }],
  ["active multiday", { start: at(-72 * H), end: at(72 * H) }],
  ["unknown end", { start: at(-H), end: null }],
  ["reversed window", { start: at(2 * H), end: at(H) }],
  ["ETA beyond horizon", { start: at(-H), end: at(5 * H), eta: at(3 * H), horizon: at(2 * H) }],
  ["ETA beyond horizon and end", { start: at(-H), end: at(H), eta: at(3 * H), horizon: at(2 * H) }],
]
const result = cases.map(([name, c], id) => {
  const d = Object.hasOwn(c, "d") ? c.d : at(-H),
    obs = Object.hasOwn(c, "observed") ? c.observed : now,
    exp = Object.hasOwn(c, "expires") ? c.expires : at(24 * H),
    status = c.status ?? "new",
    source = c.source ?? "ati_exchange",
    price = Object.hasOwn(c, "price") ? c.price : 50000,
    phone = Object.hasOwn(c, "phone") ? c.phone : "synthetic"
  const load = {
    id: `c${id}`,
    loadId: `e${id}`,
    fromCity: "Рязань",
    toCity: "Нижний Новгород",
    status,
    loadingDate: d,
    scannedAt: obs,
    priceRub: price,
    priceWithNds: null,
    contactPhone: phone,
  }
  const row = { id: load.id, atiLoadId: load.loadId, status, loadingDate: d, scannedAt: obs, expiresAt: exp }
  const evidence = { source, provenSource: c.provenSource, sourceStatus: c.sourceStatus ?? "unknown" }
  if (Object.hasOwn(c, "start"))
    evidence.pickup = { start: instant(c.start), end: c.end === null ? { kind: "unknown" } : instant(c.end) }
  if (name === "calendar date") evidence.pickup = { start: { kind: "calendar", value: d }, end: { kind: "unknown" } }
  if (name === "local timestamp") evidence.pickup = { start: { kind: "local", value: d }, end: { kind: "unknown" } }
  const input = fromAtiCache(row, evidence)
  const model = assess(input, { now, arrivalAt: c.eta, horizonAt: c.horizon, maxObservationAgeMs: H })
  const candidate = classifyCandidate(model, {
    access: "allowed",
    demo: c.demo ?? "no",
    excludedLocally: false,
    logistRejected: false,
  })
  return {
    name,
    isFresh: isFresh(load, new Date(now)),
    currentPreFilter: status === "new" && isFresh(load, new Date(now)),
    known: {
      status,
      source,
      loadingDate: d,
      scannedAt: obs,
      expiresAt: exp,
      pricePresent: price !== null,
      phonePresent: phone !== null,
    },
    syntheticEvidence: {
      sourceStatus: evidence.sourceStatus,
      window: evidence.pickup ?? null,
      provenSource: c.provenSource ?? null,
      eta: c.eta ?? null,
      horizon: c.horizon ?? null,
      demo: c.demo ?? "no",
    },
    adapter: input,
    model: { category: model.category, window: model.window, attachment: model.attachment, reasons: model.reasons },
    classification: candidate.kind,
    attachment: classifyAttachment(model, candidate).kind,
  }
})
console.log(JSON.stringify({ now, cases: result }, null, 2))
