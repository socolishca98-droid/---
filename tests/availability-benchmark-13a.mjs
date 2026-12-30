// Offline synthetic comparative fixture. No production threshold or real data.
import { isFresh } from "../lib/logist-mobile/route-builder.ts"
import { fromBuilderLoad, fromAtiCache, fromOwnOrder } from "../lib/routing/availability-adapters.ts"
import { assessLoadAvailability } from "../lib/routing/load-availability.ts"
import { classifyCandidate } from "../lib/routing/candidate-classifier.ts"
const NOW = "2026-10-22T12:55:00.000Z",
  t = Date.parse(NOW),
  H = 3600000
const at = (n) => new Date(t + n).toISOString(),
  instant = (value) => ({ kind: "instant", value })
const names = [
  "обычное окно",
  "начало 13ч назад",
  "дата отсутствует",
  "дата повреждена",
  "начало впереди",
  "конец неизвестен",
  "конец истёк",
  "конец сейчас",
  "перевёрнутое окно",
  "скан отсутствует",
  "скан недавно",
  "скан 2ч назад",
  "скан 24ч назад",
  "скан в будущем",
  "TTL в прошлом",
  "TTL сейчас",
  "TTL в будущем",
  "TTL неизвестен",
  "статус new",
  "отказ локально",
  "уже взят",
  "локально истёк",
  "публикация активна",
  "публикация снята",
  "публикация неизвестна",
  "локальное исключение",
  "отказ логиста",
  "доступ запрещён",
  "доступ неизвестен",
  "demo",
  "demo неизвестен",
  "календарная дата",
  "местная дата",
  "сохранённая дата",
  "начало за горизонтом",
  "ETA после окна",
]
const summarize = () => ({
  count: 0,
  old: 0,
  naive: 0,
  lost: 0,
  STANDARD_CANDIDATE: 0,
  CONDITIONAL_CANDIDATE: 0,
  RECHECK_REQUIRED: 0,
  EXCLUDED: 0,
  INVALID: 0,
})
const groups = {
  builder: { own: summarize(), external: summarize() },
  projection: { own: summarize(), external: summarize() },
  evidence: { own: summarize(), external: summarize() },
}
const thresholds = [null, 3600000, 12 * H, 48 * H]
const policy = {}
for (const n of thresholds) policy[String(n)] = { builder: summarize(), projection: summarize(), evidence: summarize() }
const byScenario = names.map((name) => ({
  name,
  old: 0,
  naive: 0,
  STANDARD_CANDIDATE: 0,
  CONDITIONAL_CANDIDATE: 0,
  RECHECK_REQUIRED: 0,
  EXCLUDED: 0,
  INVALID: 0,
}))
function add(out, old, naive, kind) {
  out.count++
  out.old += +old
  out.naive += +naive
  out.lost += +(old && !naive)
  out[kind]++
}
for (let j = 0; j < 36; j++)
  for (let i = 0; i < 15; i++) {
    const own = (j * 15 + i) % 2 === 0,
      origin = own ? "own" : "external",
      row = {
        id: `cache-${j}-${i}`,
        atiLoadId: `external-${j}-${i}`,
        status: "new",
        loadingDate: at(-6 * H),
        scannedAt: at(-2 * H),
        expiresAt: at(24 * H),
      }
    const ev = {
      source: "ati_exchange",
      sourceStatus: "active",
      localStatus: "allowed",
      observationReliability: "verified",
      pickup: { start: instant(at(-6 * H)), end: instant(at(6 * H)) },
    }
    const guard = { access: "allowed", demo: "no", excludedLocally: false, logistRejected: false }
    const ctx = { now: NOW }
    const order = { id: `own-${j}-${i}`, status: "agreed" }
    switch (j) {
      case 1:
        row.loadingDate = at(-13 * H)
        ev.pickup.start = instant(row.loadingDate)
        break
      case 2:
        row.loadingDate = null
        ev.pickup.start = { kind: "unknown" }
        break
      case 3:
        row.loadingDate = "broken"
        ev.pickup.start = { kind: "invalid" }
        break
      case 4:
        row.loadingDate = at(H)
        ev.pickup.start = instant(row.loadingDate)
        break
      case 5:
        ev.pickup.end = { kind: "unknown" }
        break
      case 6:
        ev.pickup.end = instant(at(-H))
        break
      case 7:
        ev.pickup.end = instant(NOW)
        break
      case 8:
        ev.pickup.start = instant(at(2 * H))
        ev.pickup.end = instant(at(H))
        break
      case 9:
        row.scannedAt = null
        break
      case 10:
        row.scannedAt = at(-15 * 60000)
        break
      case 11:
        row.scannedAt = at(-2 * H)
        break
      case 12:
        row.scannedAt = at(-24 * H)
        break
      case 13:
        row.scannedAt = at(H)
        break
      case 14:
        row.expiresAt = at(-1)
        break
      case 15:
        row.expiresAt = NOW
        break
      case 16:
        row.expiresAt = at(H)
        break
      case 17:
        row.expiresAt = null
        break
      case 19:
        row.status = "rejected"
        order.status = "rejected"
        break
      case 20:
        row.status = "taken"
        order.routeId = "route"
        break
      case 21:
        row.status = "expired"
        order.status = "expired"
        break
      case 23:
        ev.sourceStatus = "withdrawn"
        break
      case 24:
        ev.sourceStatus = "unknown"
        break
      case 25:
        guard.excludedLocally = true
        break
      case 26:
        guard.logistRejected = true
        break
      case 27:
        guard.access = "denied"
        break
      case 28:
        guard.access = "unknown"
        break
      case 29:
        guard.demo = "yes"
        break
      case 30:
        guard.demo = "unknown"
        break
      case 31:
        ev.pickup.start = { kind: "calendar", value: "2026-10-22" }
        break
      case 32:
        ev.pickup.start = { kind: "local", value: "2026-10-22T12:55:00" }
        break
      case 33:
        ev.pickup.start = { kind: "stored", value: row.loadingDate }
        break
      case 34:
        ev.pickup.start = instant(at(10 * H))
        ev.pickup.end = instant(at(12 * H))
        ctx.horizonAt = at(8 * H)
        break
      case 35:
        ctx.arrivalAt = at(7 * H)
        break
    }
    const b = {
      id: own ? order.id : row.id,
      loadId: own ? order.id : row.atiLoadId,
      status: row.status,
      loadingDate: own ? null : row.loadingDate,
      scannedAt: own ? null : row.scannedAt,
      isOwnOrder: own,
    }
    const inputs = {
      builder: fromBuilderLoad(b),
      projection: own ? fromOwnOrder(order) : fromAtiCache(row),
      evidence: own ? fromOwnOrder(order, ev) : fromAtiCache(row, ev),
    }
    const old = isFresh(b, new Date(NOW))
    for (const threshold of thresholds) {
      for (const [view, input] of Object.entries(inputs)) {
        const r = assessLoadAvailability(input, { ...ctx, maxObservationAgeMs: threshold }),
          k = classifyCandidate(r, guard).kind
        add(policy[String(threshold)][view], old, r.automaticTemporalCandidate, k)
        if (threshold === null) {
          add(groups[view][origin], old, r.automaticTemporalCandidate, k)
          if (view === "projection") {
            const z = byScenario[j]
            z.old += +old
            z.naive += +r.automaticTemporalCandidate
            z[k]++
          }
        }
      }
    }
  }
console.log(
  JSON.stringify({ now: NOW, total: 540, perScenario: 15, policiesMs: thresholds, groups, policy, byScenario }, null, 2)
)
