import "./helpers/ts-resolver.mjs"
// Synthetic offline tests: real materialize/validator/economics, no React,
// network HTTP, SQL, Prisma or live exchange.
import test from "node:test"
import assert from "node:assert/strict"
const { m, r, n, spec, vehicle: row, fleet, nowIso } = await import("./support/economics-abc-fixture.mjs")
const { orderFromAtiRow, vehicleFromRow, settingsFromOrg, regionsFromRows } = await import("../lib/routing/adapter.ts")
const { planVehicle, materialize, DistanceEngine } = await import("../lib/routing/index.ts")
const { commercialOpportunities, minimumRate } = await import("../lib/routing/commercial.ts")
const { simulateCommercialRate } = await import("../lib/routing/commercial-scenario.ts")
const now = new Date(nowIso),
  point = { ...m, id: `point:${m.point.lat.toFixed(6)},${m.point.lng.toFixed(6)}` }
const vehicle = vehicleFromRow({ ...row, organisationId: "synthetic" }, point, fleet, "Москва")
vehicle.returnBase = point
vehicle.cost.fuelPricePerL = 70
const settings = {
  ...settingsFromOrg(fleet),
  maxRouteHours: 168,
  startRadiusKm: 300,
  pickupDetourKm: 400,
  minContributionPerKm: 12,
}
const regions = regionsFromRows(["Москва", "Рязанская", "Нижегородская"])
const orders = spec.map(
  ([id, from, to, distance, loadingDate]) =>
    orderFromAtiRow(
      {
        id: "cache-" + id,
        atiLoadId: id,
        organisationId: "synthetic",
        routeFrom: from.city,
        routeTo: to.city,
        distance,
        weight: 8000,
        volume: 20,
        truckType: "Тент",
        price: id === "B" ? null : 100000,
        priceStatus: id === "B" ? null : "CONFIRMED",
        loadingDate,
        unloadingDate: null,
      },
      new Map(),
      undefined,
      { pickup: from, delivery: to }
    ).order
)
const [A, B, C] = orders
const candidate = (order = B, patch = {}) => ({
  order,
  identity: { kind: "cache", internalId: "cache-" + order.id },
  expiresAt: new Date("2026-10-23T12:55:00Z"),
  ...patch,
})
const input = { orders, vehicle, settings, regions, now, availabilityNow: () => now.getTime() }
const baseline = async (list = [A, C]) =>
  (
    await planVehicle(
      {
        orders: list,
        vehicles: [vehicle],
        settings,
        regions,
        now,
        osrmUrl: null,
        fallbackEndpoints: [],
        requestBudget: 0,
        fetchImpl: async () => {
          throw Error("network forbidden")
        },
      },
      vehicle
    )
  ).recommended
const run = (base, candidates, patch = {}) =>
  commercialOpportunities({ ...input, base, candidates, maxMs: 500, ...patch })
const stats = () => ({
  consideredStates: 0,
  prunedStates: 0,
  distanceCalls: 0,
  distanceCacheHits: 0,
  elapsedMs: 0,
  exact: false,
  exactSequential: false,
  exactConsolidated: false,
  exactLimit: 0,
  truncations: [],
})

test("ABC opportunity, exact ruble thresholds, five local simulations and fixed physical materialization", async () => {
  const base = await baseline()
  const report = run(base, [candidate()])
  const o = report.opportunities[0]
  assert.ok(o, JSON.stringify(report))
  assert.deepEqual(o.thresholds, { trip: 828, perKm: 2260, perHour: 99324 })
  assert.deepEqual([o.base.netCommitted, o.base.distanceKm, o.base.durationHours], [162450, 1021, 39 + 35 / 60])
  assert.deepEqual(
    [o.potential.netCommitted, o.potential.distanceKm, o.potential.durationHours],
    [161622, 1030, 63 + 35 / 60]
  )
  const lines = []
  for (const rate of [30000, 50000, 80000, 100000, 120000]) {
    const simulated = simulateCommercialRate(o, rate)
    assert.equal(simulated.revenue, 200000 + rate)
    assert.equal(simulated.knownCost, 38378)
    assert.equal(simulated.net, 161622 + rate)
    const pricedB = { ...B, rate: { amount: rate, basis: "perTrip", status: "CONFIRMED" } }
    const ctx = {
      orders: [A, pricedB, C],
      vehicle,
      settings,
      regions,
      now,
      distance: new DistanceEngine({ regions, requestBudget: 0 }),
      stats: stats(),
    }
    const moves = [
      { kind: "load", order: A },
      { kind: "unload", order: A },
      { kind: "load", order: pricedB },
      { kind: "unload", order: pricedB },
      { kind: "load", order: C },
      { kind: "unload", order: C },
    ]
    const p = materialize(ctx, moves, { model: "sequential", includeReturn: true, exact: false }).plan
    assert.ok(p)
    assert.equal(p.economics.netCommittedRub, simulated.net)
    lines.push({
      rate,
      ...simulated,
      trip: simulated.net >= o.base.netCommitted,
      km: simulated.perKm >= simulated.baselinePerKm,
      hour: simulated.perHour >= simulated.baselinePerHour,
    })
  }
  assert.equal(simulateCommercialRate(o, 0), null)
  assert.equal(simulateCommercialRate(o, NaN), null)
  console.log("COMMERCIAL-PRICES", JSON.stringify(lines))
})

test("threshold integer edge cases and unsafe denominators fail closed", () => {
  assert.equal(minimumRate(162450, 161622, 1021, 1030), 2260)
  assert.equal(minimumRate(100, 130), -30)
  assert.equal(minimumRate(10, 5, 0, 1), null)
  assert.equal(minimumRate(NaN, 5), null)
  assert.equal(minimumRate(1e308, 1, 1, 1e308), null)
  for (const v of [0.1, 1, 9.000000000001, 20.25, 100000.00001]) {
    const threshold = minimumRate(v, 0)
    assert.ok(threshold >= v)
    assert.ok(threshold - 1 < v)
  }
})

test("tenant, used id, TTL, missing base and incompatible candidates do not become opportunities", async () => {
  const base = await baseline()
  assert.equal(run(null, [candidate()]).opportunities.length, 0)
  assert.match(run(null, [candidate()]).reason, /базового/)
  assert.equal(run(base, [candidate(B, { expiresAt: new Date(now) })]).opportunities.length, 0)
  assert.equal(run(base, [candidate({ ...B, organisationId: "foreign" })]).opportunities.length, 0)
  assert.equal(run(base, [candidate({ ...B, id: "A" })]).opportunities.length, 0)
  assert.equal(run(base, [candidate({ ...B, weightKg: 30000 })]).opportunities.length, 0)
  const unknownTime = { ...B, window: { pickup: {}, delivery: {} } }
  const report = run(base, [candidate(unknownTime)])
  assert.ok(report.opportunities[0].requirements.some((x) => x.includes("Время погрузки")))
})

test("a confirmed next pickup window rejects an insertion which would make it late", async () => {
  const base = await baseline()
  const deadline = base.stops.find((s) => s.orderId === "C" && s.kind === "load").startAt
  const c = { ...C, window: { ...C.window, pickup: { to: deadline.toISOString() } } }
  const lockedBase = await baseline([A, c])
  assert.ok(lockedBase)
  // B must start before the locked C pickup; after C is therefore unavailable.
  const constrainedB = { ...B, window: { ...B.window, pickup: { ...B.window.pickup, to: deadline.toISOString() } } }
  const result = run(lockedBase, [candidate(constrainedB)], {
    orders: [A, constrainedB, c],
    settings: { ...settings, pickupDetourKm: 0 },
  })
  assert.equal(result.opportunities.length, 0, JSON.stringify(result))
})

test("large pools are bounded and report incomplete without claiming unexamined loads are unprofitable", async () => {
  const base = await baseline()
  for (const size of [50, 100, 200]) {
    const rows = Array.from({ length: size }, (_, i) =>
      candidate({ ...B, id: `U${i}` }, { identity: { kind: "cache", internalId: `cache-${i}` } })
    )
    const result = run(base, rows, { candidateLimit: 12, attemptLimit: 30, maxMs: 500 })
    assert.equal(result.candidates, size)
    assert.equal(result.shortlisted, 12)
    assert.ok(result.checked <= 12)
    assert.ok(result.attempts <= 30)
    assert.equal(result.incomplete, true)
    console.log(
      "COMMERCIAL-LOAD",
      JSON.stringify({
        size,
        candidates: result.candidates,
        shortlisted: result.shortlisted,
        checked: result.checked,
        attempts: result.attempts,
        offers: result.opportunities.length,
        elapsedMs: result.elapsedMs,
        incomplete: result.incomplete,
      })
    )
  }
})

test("detour comparison includes approach, following movements and total return", async () => {
  const base = await baseline()
  const t = {
    id: "Тула",
    city: "Тула",
    region: "Тульская",
    point: { lat: 54.2, lng: 37.62 },
    timeZone: "Europe/Moscow",
  }
  const detour = { ...B, id: "detour", delivery: t, exchangeKm: 250, window: { pickup: {}, delivery: {} } }
  const result = run(base, [candidate(detour)], {
    orders: [A, detour, C],
    settings: { ...settings, pickupDetourKm: 1000 },
  })
  const offer = result.opportunities[0]
  assert.ok(offer, JSON.stringify(result))
  assert.ok(offer.potential.distanceKm > offer.base.distanceKm)
  assert.ok(offer.potential.knownCost > offer.base.knownCost)
  assert.notEqual(offer.potential.distanceKm - offer.base.distanceKm, detour.exchangeKm)
  assert.ok(offer.potential.durationHours > offer.base.durationHours)
  console.log("COMMERCIAL-DETOUR", JSON.stringify(offer))
})

test("return cargo replaces empty return without double charge; open ratios are unavailable", async () => {
  const required = { ...settings, returnMode: "required" }
  const base = (
    await planVehicle(
      {
        orders: [A],
        vehicles: [vehicle],
        settings: required,
        regions,
        now,
        osrmUrl: null,
        fallbackEndpoints: [],
        requestBudget: 0,
        fetchImpl: async () => {
          throw Error("network forbidden")
        },
      },
      vehicle
    )
  ).recommended
  assert.ok(base)
  assert.equal(base.returned.kind, "empty")
  const back = { ...B, id: "back", pickup: r, delivery: m, exchangeKm: 250, window: { pickup: {}, delivery: {} } }
  const result = run(base, [candidate(back)], { orders: [A, back], settings: required })
  const offer = result.opportunities[0]
  assert.ok(offer, JSON.stringify(result))
  assert.ok(offer.potential.emptyKm < offer.base.emptyKm)
  assert.equal(offer.base.commitment, 0)
  assert.equal(offer.potential.commitment, 0)
  assert.equal(offer.thresholds.trip, offer.potential.knownCost - offer.base.knownCost)
  const ctx = {
    orders: [A],
    vehicle,
    settings,
    regions,
    now,
    distance: new DistanceEngine({ regions, requestBudget: 0 }),
    stats: stats(),
  }
  const open = materialize(
    ctx,
    [
      { kind: "load", order: A },
      { kind: "unload", order: A },
    ],
    { model: "sequential", includeReturn: false, exact: false }
  ).plan
  assert.ok(open)
  assert.equal(open.returned.kind, "none")
  const openResult = run(open, [candidate(back)], { orders: [A, back] })
  const openOffer = openResult.opportunities[0]
  assert.ok(openOffer, JSON.stringify(openResult))
  assert.equal(openOffer.thresholds.perKm, null)
  assert.equal(openOffer.thresholds.perHour, null)
  assert.ok(openOffer.base.commitment > 0)
  console.log("COMMERCIAL-RETURN", JSON.stringify({ closed: offer, open: openOffer }))
})

test("synthetic mixed 50/100/200 pools report baseline and bounded additional time", async () => {
  for (const [size, unpricedCount] of [
    [50, 10],
    [100, 50],
    [200, 160],
  ]) {
    const unknowns = Array.from({ length: unpricedCount }, (_, i) => ({ ...B, id: `unpriced-${i}` }))
    const unusablePriced = Array.from({ length: size - 2 - unpricedCount }, (_, i) => ({
      ...A,
      id: `priced-${i}`,
      weightKg: 30000,
    }))
    const pool = [A, C, ...unknowns, ...unusablePriced]
    const start = performance.now()
    const planned = await planVehicle(
      {
        orders: pool,
        vehicles: [vehicle],
        settings,
        regions,
        now,
        osrmUrl: null,
        fallbackEndpoints: [],
        requestBudget: 0,
        fetchImpl: async () => {
          throw Error("network forbidden")
        },
      },
      vehicle
    )
    const baselineMs = performance.now() - start
    assert.ok(planned.recommended)
    const candidates = unknowns.map((order) => candidate(order))
    const report = run(planned.recommended, candidates, { orders: pool, maxMs: 500 })
    assert.equal(report.candidates, unpricedCount)
    assert.ok(report.shortlisted <= 24)
    assert.ok(report.attempts <= 160)
    if (unpricedCount > 24) assert.equal(report.incomplete, true)
    console.log(
      "COMMERCIAL-MIXED-LOAD",
      JSON.stringify({
        pool: size,
        unpriced: unpricedCount,
        shortlisted: report.shortlisted,
        checked: report.checked,
        attempts: report.attempts,
        offers: report.opportunities.length,
        baselineMs: Math.round(baselineMs * 10) / 10,
        extraMs: report.elapsedMs,
        incomplete: report.incomplete,
      })
    )
  }
})

test("estimated rate is conditional, never committed; inconsistent positive unknown is excluded", async () => {
  const base = await baseline()
  const estimated = { ...B, rate: { amount: 80000, basis: "perTrip", status: "ESTIMATED", source: "estimate" } }
  const report = run(base, [candidate(estimated)])
  const offer = report.opportunities[0]
  assert.ok(offer, JSON.stringify(report))
  assert.match(offer.reason, /оценочная/)
  assert.equal(offer.potential.revenue, 200000)
  assert.deepEqual(offer.thresholds, { trip: 828, perKm: 2260, perHour: 99324 })
  const inconsistent = { ...B, rate: { amount: 80000, basis: "perTrip", status: "NEGOTIATION_REQUIRED" } }
  assert.equal(run(base, [candidate(inconsistent)]).opportunities.length, 0)
})

test("planner distance context preserves directed OSRM/store measurements without per-candidate requests", async () => {
  for (const mode of ["osrm", "cache", "mixed"]) {
    let engine,
      requests = 0,
      loads = 0
    const store = {
      load: async (keys) => {
        loads++
        return keys
          .filter((k) => mode === "cache" || (mode === "mixed" && k.from === r.id && k.to === n.id))
          .map((k) => ({
            from: k.from,
            to: k.to,
            mode: k.mode,
            km: k.from === r.id && k.to === n.id ? 333 : k.from === n.id && k.to === r.id ? 555 : 275,
            source: "osrm",
            provider: "synthetic-cache",
            measuredAt: "2026-01-01T00:00:00Z",
          }))
      },
      save: async () => {},
    }
    const mock = async (url) => {
      requests++
      const query = String(url)
      assert.match(query, /\/route\//)
      const km = query.includes(`${r.point.lng},${r.point.lat};${n.point.lng},${n.point.lat}`)
        ? 333
        : query.includes(`${n.point.lng},${n.point.lat};${r.point.lng},${r.point.lat}`)
          ? 555
          : 275
      return { ok: true, json: async () => ({ routes: [{ distance: km * 1000, duration: km * 60 }] }) }
    }
    const p = await planVehicle(
      {
        orders: [A, C],
        vehicles: [vehicle],
        settings,
        regions,
        now,
        osrmUrl: mode === "cache" ? null : "https://offline.invalid",
        requestBudget: 100,
        store: mode === "osrm" ? null : store,
        fetchImpl: mock,
        onDistanceReady: (_, d) => {
          engine = d
        },
      },
      vehicle
    )
    assert.ok(p.recommended)
    assert.ok(engine)
    assert.ok(p.recommended.segments.some((s) => s.source === "osrm"))
    const without = run(p.recommended, [candidate()], { orders, maxMs: 500 })
    assert.equal(without.opportunities.length, 0)
    assert.ok(without.incomplete)
    await engine.prefetch([{ a: n, b: r, mode: "deadhead" }]) // controlled shared budget, before comparisons
    const before = [requests, loads]
    const result = run(p.recommended, [candidate()], { orders, distance: engine, maxMs: 500 })
    assert.ok(result.opportunities.length, JSON.stringify(result))
    assert.deepEqual([requests, loads], before)
    const forward = engine.segment(r, n, "deadhead"),
      reverse = engine.segment(n, r, "deadhead")
    assert.equal(forward.km, 333)
    assert.notEqual(reverse.km, forward.km)
    assert.equal(forward.source, "osrm")
    if (mode !== "cache") assert.equal(reverse.km, 555)
    else {
      const fresh = new DistanceEngine({ regions, store, requestBudget: 0 })
      await fresh.prefetch([
        { a: r, b: n, mode: "deadhead" },
        { a: n, b: r, mode: "deadhead" },
      ])
      assert.equal(fresh.segment(r, n, "deadhead").km, 333)
      assert.equal(fresh.segment(n, r, "deadhead").km, 555)
    }
    assert.equal(
      result.opportunities[0].base.distanceKm,
      p.recommended.segments.reduce((s, x) => s + x.km, 0)
    )
    console.log(
      "WORKPLACE-DISTANCE",
      JSON.stringify({
        mode,
        before,
        base: p.recommended.segments.map((x) => ({
          from: x.from.city,
          to: x.to.city,
          kind: x.kind,
          km: x.km,
          hours: x.hours,
          source: x.source,
        })),
        potential: result.opportunities[0].potential,
        requirements: result.opportunities[0].requirements,
        thresholds: result.opportunities[0].thresholds,
        offers: result.opportunities.length,
        attempts: result.attempts,
        incomplete: result.incomplete,
      })
    )
  }
})

test("commercial shortlist is deterministic, examines useful backhauls beyond old 24, and reports synthetic market counts", async () => {
  const { rankCommercialCandidates } = await import("../lib/routing/commercial-shortlist.ts")
  const { straightKm } = await import("../lib/routing/distance.ts")
  const required = { ...settings, returnMode: "required" },
    base = (
      await planVehicle(
        { orders: [A], vehicles: [vehicle], settings: required, regions, now, requestBudget: 0 },
        vehicle
      )
    ).recommended
  assert.ok(base)
  assert.equal(base.returned.kind, "empty")
  const pickup = { ...r, id: "near-ryazan", point: { lat: r.point.lat + 0.05, lng: r.point.lng + 0.05 } }
  const local = { ...m, id: "local", point: { lat: m.point.lat + 0.001, lng: m.point.lng + 0.001 } }
  const localEnd = { ...m, id: "local-end", point: { lat: m.point.lat + 0.02, lng: m.point.lng + 0.02 } }
  const legacy = (all) =>
    [...all].sort((a, b) => {
      const proximity = (c) =>
        Math.min(
          ...[vehicle.homeBase, ...base.stops.map((s) => s.place)].map((p) => straightKm(p.point, c.order.pickup.point))
        )
      return proximity(a) - proximity(b) || a.order.id.localeCompare(b.order.id)
    })
  const counts = []
  for (const [market, useful] of [
    [200, 50],
    [300, 90],
    [600, 180],
  ]) {
    const rows = Array.from({ length: market }, (_, i) => {
      const isUseful = Math.floor(((i + 1) * useful) / market) > Math.floor((i * useful) / market)
      const id = `${isUseful ? "useful" : "local"}-${String(i).padStart(4, "0")}`
      return candidate(
        {
          ...B,
          id,
          pickup: isUseful ? pickup : local,
          delivery: isUseful ? m : localEnd,
          exchangeKm: isUseful ? 220 : 5,
          window: { pickup: {}, delivery: {} },
        },
        { identity: { kind: "cache", internalId: "cache-" + id } }
      )
    })
    // Simulate the established 200-item client boundary, without increasing it.
    const pool = Array.from(
      { length: Math.min(200, market) },
      (_, i) => rows[Math.floor((i * market) / Math.min(200, market))]
    )
    const engine = new DistanceEngine({ regions, requestBudget: 0 })
    const a = rankCommercialCandidates(pool, base, vehicle, required, engine)
      .slice(0, 24)
      .map((x) => x.order.id)
    const b = rankCommercialCandidates(
      [...pool].reverse(),
      base,
      vehicle,
      required,
      new DistanceEngine({ regions, requestBudget: 0 })
    )
      .slice(0, 24)
      .map((x) => x.order.id)
    assert.deepEqual(a, b)
    assert.ok(
      legacy(pool)
        .slice(0, 24)
        .every((x) => x.order.id.startsWith("local-"))
    )
    assert.ok(a.some((id) => id.startsWith("useful-")))
    const check = (list) =>
      commercialOpportunities({
        ...input,
        orders: [A, ...pool.map((x) => x.order)],
        settings: required,
        base,
        candidates: list,
        maxMs: 500,
        attemptLimit: 160,
      })
    const before = check(legacy(pool).slice(0, 24)),
      after = check(pool)
    const usefulFound = (report) =>
      report.opportunities.filter((o) => o.loadId.startsWith("useful-") && o.potential.emptyKm < o.base.emptyKm).length
    counts.push({
      market,
      useful,
      pool: pool.length,
      before: usefulFound(before),
      after: usefulFound(after),
      checkedBefore: before.checked,
      checkedAfter: after.checked,
    })
    assert.ok(usefulFound(after) >= usefulFound(before))
  }
  console.log("SHORTLIST-SYNTHETIC", JSON.stringify(counts))
})

test("existing insertion can place unpriced cargo first without making it a generator seed", async () => {
  const wide = { ...settings, startRadiusKm: 1000, pickupDetourKm: 1000 }
  const base = (
    await planVehicle({ orders: [C], vehicles: [vehicle], settings: wide, regions, now, requestBudget: 0 }, vehicle)
  ).recommended
  assert.ok(base)
  const result = run(base, [candidate()], { orders: [B, C], settings: wide })
  const offer = result.opportunities.find((x) => x.loadId === "B")
  assert.ok(offer, JSON.stringify(result))
  assert.equal(offer.insertionAfter, "до первого груза")
  assert.equal(offer.thresholds.trip, minimumRate(offer.base.netCommitted, offer.potential.netCommitted))
  assert.equal(
    offer.thresholds.perKm,
    minimumRate(
      offer.base.netCommitted,
      offer.potential.netCommitted,
      offer.base.distanceKm,
      offer.potential.distanceKm
    )
  )
  assert.equal(
    offer.thresholds.perHour,
    minimumRate(
      offer.base.netCommitted,
      offer.potential.netCommitted,
      offer.base.durationHours,
      offer.potential.durationHours
    )
  )
  assert.equal(offer.potential.revenue, offer.base.revenue)
  console.log(
    "UNPRICED-FIRST-INSERTION",
    JSON.stringify({
      before: offer.base.netCommitted,
      afterWithoutRate: offer.potential.netCommitted,
      thresholds: offer.thresholds,
      placement: offer.insertionAfter,
    })
  )
})

test("experimental isolated seed uses the normal physical gates and no revenue; not integrated in search", async () => {
  const { materializeCommercialSeedPrefix } = await import("../lib/routing/commercial-seed-prefix.ts")
  const ctx = {
    orders: [A, C],
    vehicle,
    settings,
    now,
    distance: new DistanceEngine({ regions, requestBudget: 0 }),
    stats: stats(),
  }
  const seed = materializeCommercialSeedPrefix(ctx, B)
  assert.ok(seed)
  assert.deepEqual(seed.orderIds, [B.id])
  assert.deepEqual(
    seed.stops.map((x) => x.kind),
    ["load", "unload"]
  )
  assert.equal(seed.economics.revenue, 0)
  assert.equal(materializeCommercialSeedPrefix(ctx, { ...B, weightKg: vehicle.capacityKg + 1 }), null)
  assert.equal(materializeCommercialSeedPrefix(ctx, { ...B, organisationId: "foreign" }), null)
  assert.equal(materializeCommercialSeedPrefix(ctx, { ...B, availabilityExpiresAt: new Date(0) }), null)
  assert.equal(materializeCommercialSeedPrefix(ctx, A), null)
})

test("sequential seed finds a reordered opportunity when a full base cannot accept insertion", async () => {
  const seedSettings = { ...settings, maxLegs: 2, returnMode: "required" }
  const candidateB = candidate(),
    planInput = {
      orders: [A, B, C],
      vehicles: [vehicle],
      settings: seedSettings,
      regions,
      now,
      requestBudget: 0,
      fetchImpl: async () => {
        throw Error("network forbidden")
      },
    }
  const plain = await planVehicle(planInput, vehicle)
  assert.ok(plain.recommended)
  let seeds
  const enabled = await planVehicle(
    {
      ...planInput,
      commercialSeedCandidates: [candidateB],
      commercialAvailabilityNow: () => now.getTime(),
      onCommercialSeedResults: (_id, value) => {
        seeds = value
      },
    },
    vehicle
  )
  assert.equal(enabled.recommended.id, plain.recommended.id)
  assert.deepEqual(
    enabled.variants.map((x) => x.id),
    plain.variants.map((x) => x.id)
  )
  assert.equal(enabled.recommended.orderIds.length, 2)
  const noSeeds = commercialOpportunities({
    ...input,
    orders: [A, B, C],
    settings: seedSettings,
    base: enabled.recommended,
    candidates: [candidateB],
    maxMs: 500,
  })
  assert.equal(noSeeds.opportunities.length, 0)
  assert.ok(seeds?.plans.get(B.id), JSON.stringify(seeds && { selected: seeds.selected, checked: seeds.checked }))
  const withSeed = commercialOpportunities({
    ...input,
    orders: [A, B, C],
    settings: seedSettings,
    base: enabled.recommended,
    candidates: [candidateB],
    seedPlans: seeds.plans,
    maxMs: 500,
  })
  const opportunity = withSeed.opportunities[0]
  assert.ok(opportunity, JSON.stringify(withSeed))
  assert.equal(opportunity.insertionAfter, "первым грузом в новой цепочке")
  assert.deepEqual(opportunity.thresholds, { trip: 101224, perKm: 105520, perHour: 130531 })
  assert.ok(enabled.variants.every((plan) => !plan.orderIds.includes(B.id)))
  assert.equal(
    opportunity.thresholds.trip,
    minimumRate(opportunity.base.netCommitted, opportunity.potential.netCommitted)
  )
  assert.equal(
    opportunity.thresholds.perKm,
    minimumRate(
      opportunity.base.netCommitted,
      opportunity.potential.netCommitted,
      opportunity.base.distanceKm,
      opportunity.potential.distanceKm
    )
  )
  assert.equal(
    opportunity.thresholds.perHour,
    minimumRate(
      opportunity.base.netCommitted,
      opportunity.potential.netCommitted,
      opportunity.base.durationHours,
      opportunity.potential.durationHours
    )
  )
  assert.ok(seeds.ordinaryByPass.every((x) => x + seeds.seedUsed <= seeds.totalPerPass))
  assert.equal(seeds.totalPerPass, 400000)
  for (const used of seeds.consolidatedOrdinaryByPass) {
    assert.ok(used.required + seeds.consolidatedSeedUsed.required <= 250000)
    assert.ok(used.free + seeds.consolidatedSeedUsed.free <= 250000)
  }
  let repeat
  await planVehicle(
    {
      ...planInput,
      commercialSeedCandidates: [candidateB],
      commercialAvailabilityNow: () => now.getTime(),
      onCommercialSeedResults: (_id, value) => {
        repeat = value
      },
    },
    vehicle
  )
  assert.equal(JSON.stringify([...repeat.plans]), JSON.stringify([...seeds.plans]))
  console.log(
    "SEED-BUDGET",
    JSON.stringify({
      ordinaryByPass: seeds.ordinaryByPass,
      seedUsed: seeds.seedUsed,
      totalPerPass: seeds.totalPerPass,
      selected: seeds.selected,
      checked: seeds.checked,
      consolidatedOrdinaryByPass: seeds.consolidatedOrdinaryByPass,
      consolidatedSeedUsed: seeds.consolidatedSeedUsed,
      trip: opportunity.thresholds.trip,
      km: opportunity.thresholds.perKm,
      hour: opportunity.thresholds.perHour,
      base: opportunity.base.netCommitted,
      potential: opportunity.potential.netCommitted,
    })
  )
})

test("required agreed loads remain required in both types of seed", async () => {
  const { sequentialCommercialSeeds, consolidatedCommercialSeeds } =
    await import("../lib/routing/commercial-sequential-seeds.ts")
  const base = await baseline()
  const ctx = {
    orders: [A, C],
    vehicle,
    settings,
    now,
    distance: new DistanceEngine({ regions, requestBudget: 0 }),
    stats: stats(),
  }
  const seq = sequentialCommercialSeeds(ctx, base, [candidate()], { left: 1000 }, () => now.getTime(), ["C"])
  const con = consolidatedCommercialSeeds(
    ctx,
    base,
    [candidate()],
    { required: { left: 1000 }, free: { left: 1000 } },
    () => now.getTime(),
    ["C"]
  )
  for (const plan of [...seq.plans.values(), ...con.plans.values()]) {
    assert.equal(plan.orderIds[0], B.id)
    assert.ok(plan.orderIds.includes("C"))
  }
  assert.ok(seq.plans.size > 0)
})

test("optional seed failure preserves ordinary route and reports incomplete", async () => {
  const planInput = {
    orders: [A, B, C],
    vehicles: [vehicle],
    settings,
    regions,
    now,
    requestBudget: 0,
    fetchImpl: async () => {
      throw Error("network forbidden")
    },
  }
  const plain = await planVehicle(planInput, vehicle)
  let report
  const oldWarn = console.warn,
    logged = []
  try {
    console.warn = (...args) => logged.push(args)
    const result = await planVehicle(
      {
        ...planInput,
        commercialSeedCandidates: [candidate()],
        commercialAvailabilityNow: () => {
          throw Error("PRIVATE_VALUE")
        },
        onCommercialSeedResults: (_id, value) => {
          report = value
        },
      },
      vehicle
    )
    assert.equal(result.recommended.id, plain.recommended.id)
    assert.deepEqual(
      result.variants.map((x) => x.id),
      plain.variants.map((x) => x.id)
    )
    assert.equal(report.seedFailed, true)
    assert.match(JSON.stringify(logged), /commercial_seed_failed/)
    assert.doesNotMatch(JSON.stringify(logged), /PRIVATE_VALUE/)
  } finally {
    console.warn = oldWarn
  }
})

test("consolidated generator receives unpriced first-load seed without adding revenue", async () => {
  const { consolidatedCommercialSeeds } = await import("../lib/routing/commercial-sequential-seeds.ts")
  const base = await baseline(),
    ctx = {
      orders: [A, C],
      vehicle,
      settings,
      now,
      distance: new DistanceEngine({ regions, requestBudget: 0 }),
      stats: stats(),
    }
  const budget = { required: { left: 62500 }, free: { left: 62500 } }
  const result = consolidatedCommercialSeeds(ctx, base, [candidate()], budget, () => now.getTime())
  assert.equal(result.checked, 1)
  const plan = result.plans.get(B.id)
  assert.ok(plan, JSON.stringify({ selected: result.selected, checked: result.checked, budget }))
  assert.equal(plan.stops[0].kind, "load")
  assert.equal(plan.stops[0].orderId, B.id)
  assert.equal(plan.orderIds[0], B.id)
  assert.equal(plan.economics.revenueConfirmed, plan.orderIds.filter((id) => id !== "B").length * 100000)
  const second = consolidatedCommercialSeeds(
    { ...ctx, distance: new DistanceEngine({ regions, requestBudget: 0 }) },
    base,
    [candidate()],
    { required: { left: 62500 }, free: { left: 62500 } },
    () => now.getTime()
  )
  assert.equal(JSON.stringify([...result.plans]), JSON.stringify([...second.plans]))
  console.log(
    "CONSOLIDATED-FIRST-SEED",
    JSON.stringify({
      ids: plan.orderIds,
      net: plan.economics.netCommittedRub,
      revenue: plan.economics.revenueConfirmed,
      requiredUsed: 62500 - budget.required.left,
      freeUsed: 62500 - budget.free.left,
    })
  )
})

test("ordinary full list is byte-identical with seeds under saturated and overshot caps", async () => {
  for (const caps of [
    { sequential: 1, consolidated: 1 },
    { sequential: 3, consolidated: 5 },
    { sequential: 1000, consolidated: 1000 },
  ]) {
    const planInput = {
      orders: [A, B, C],
      vehicles: [vehicle],
      settings: { ...settings, maxLegs: 2, returnMode: "preferred" },
      regions,
      now,
      requestBudget: 0,
      fetchImpl: async () => {
        throw Error("network forbidden")
      },
      testStateCaps: caps,
    }
    const plain = await planVehicle(planInput, vehicle)
    let report
    const enabled = await planVehicle(
      {
        ...planInput,
        commercialSeedCandidates: [candidate()],
        commercialAvailabilityNow: () => now.getTime(),
        onCommercialSeedResults: (_id, value) => {
          report = value
        },
      },
      vehicle
    )
    assert.equal(JSON.stringify(enabled.variants), JSON.stringify(plain.variants))
    assert.equal(JSON.stringify(enabled.recommended), JSON.stringify(plain.recommended))
    const seq = report.ordinaryByPass.at(-1),
      con = report.consolidatedOrdinaryByPass.at(-1)
    assert.equal(report.seedCap, Math.max(0, caps.sequential - seq))
    assert.ok(seq + report.seedUsed <= Math.max(caps.sequential, seq))
    for (const mode of ["required", "free"]) {
      assert.equal(report.consolidatedSeedCap[mode], Math.max(0, caps.consolidated - con[mode]))
      assert.ok(con[mode] + report.consolidatedSeedUsed[mode] <= Math.max(caps.consolidated, con[mode]))
    }
    if (seq >= caps.sequential)
      assert.ok(
        report.commercialSeedsSkipped.some(
          (x) =>
            x.generator === "sequential" &&
            x.used === seq &&
            x.budget === caps.sequential &&
            x.reason === "бюджет исчерпан обычным поиском"
        )
      )
    console.log(
      "V5-SATURATION",
      JSON.stringify({
        caps,
        ordinary: seq,
        seedCap: report.seedCap,
        seedUsed: report.seedUsed,
        con,
        conCap: report.consolidatedSeedCap,
        conSeed: report.consolidatedSeedUsed,
        skipped: report.commercialSeedsSkipped,
      })
    )
  }
})

test("strict consolidated seed quota cannot overshoot inside one node", async () => {
  const { consolidatedCommercialSeeds } = await import("../lib/routing/commercial-sequential-seeds.ts")
  const base = await baseline(),
    ctx = {
      orders: [A, C],
      vehicle,
      settings: { ...settings, returnMode: "preferred" },
      now,
      distance: new DistanceEngine({ regions, requestBudget: 0 }),
      stats: stats(),
    }
  for (const cap of [0, 1, 2, 3, 4, 5]) {
    const budgets = { required: { left: cap }, free: { left: cap } }
    consolidatedCommercialSeeds(ctx, base, [candidate()], budgets, () => now.getTime())
    assert.ok(budgets.required.left >= 0 && budgets.free.left >= 0, JSON.stringify({ cap, budgets }))
  }
})

test("v6 reports one extra ordinary label and skips zero-budget seeds", async () => {
  const D = { ...C, id: "D" },
    planInput = {
      orders: [A, B, C, D],
      vehicles: [vehicle],
      settings: { ...settings, maxLegs: 3, returnMode: "required" },
      regions,
      now,
      requestBudget: 0,
      fetchImpl: async () => {
        throw Error("network forbidden")
      },
      testStateCaps: { sequential: 3, consolidated: 3 },
    }
  let report
  const result = await planVehicle(
    {
      ...planInput,
      commercialSeedCandidates: [candidate()],
      commercialAvailabilityNow: () => now.getTime(),
      onCommercialSeedResults: (_id, value) => {
        report = value
      },
    },
    vehicle
  )
  assert.ok(result.recommended)
  assert.equal(report.ordinaryByPass.at(-1), 4)
  assert.equal(report.seedCap, 0)
  assert.equal(report.seedUsed, 0)
  assert.ok(report.commercialSeedsSkipped.some((x) => x.generator === "sequential" && x.used === 4 && x.budget === 3))
  console.log("V6-SKIPPED", JSON.stringify(report.commercialSeedsSkipped))
})

test("v6 unsaturated omits skipped field and zero-revenue commercial seed stays outside normal plans", async () => {
  const seedSettings = { ...settings, maxLegs: 1, returnMode: "required" }
  const planInput = {
    orders: [A, B, C],
    vehicles: [vehicle],
    settings: seedSettings,
    regions,
    now,
    requestBudget: 0,
    fetchImpl: async () => {
      throw Error("network forbidden")
    },
  }
  let report
  const result = await planVehicle(
    {
      ...planInput,
      commercialSeedCandidates: [candidate()],
      commercialAvailabilityNow: () => now.getTime(),
      onCommercialSeedResults: (_id, value) => {
        report = value
      },
    },
    vehicle
  )
  assert.ok(report.seedCap > 0)
  assert.equal("commercialSeedsSkipped" in report, false)
  assert.ok(result.recommended)
  assert.ok(result.variants.every((plan) => plan.economics.revenue > 0 && !plan.orderIds.includes(B.id)))
  const seed = report.plans.get(B.id)
  assert.ok(seed)
  assert.equal(seed.economics.revenue, 0)
  const offers = commercialOpportunities({
    ...input,
    settings: seedSettings,
    base: result.recommended,
    candidates: [candidate()],
    seedPlans: report.plans,
    maxMs: 500,
  })
  const offer = offers.opportunities.find((x) => x.loadId === B.id)
  assert.ok(offer, JSON.stringify(offers))
  assert.equal(offer.potential.revenue, 0)
  console.log(
    "V6-ZERO-REVENUE",
    JSON.stringify({ seed: seed.orderIds, revenue: seed.economics.revenue, thresholds: offer.thresholds })
  )
})

test("v6 synthetic repeated pass shares final-pass remainder, not sum of all remainders", async () => {
  const original = DistanceEngine.prototype.prefetch
  let calls = 0
  try {
    DistanceEngine.prototype.prefetch = async function () {
      calls++
      return calls === 2 ? 1 : 0
    }
    const planInput = {
      orders: [A, B, C],
      vehicles: [vehicle],
      settings: { ...settings, maxLegs: 2, returnMode: "required" },
      regions,
      now,
      requestBudget: 0,
      fetchImpl: async () => {
        throw Error("network forbidden")
      },
    }
    let report
    const result = await planVehicle(
      {
        ...planInput,
        commercialSeedCandidates: [candidate()],
        commercialAvailabilityNow: () => now.getTime(),
        onCommercialSeedResults: (_id, value) => {
          report = value
        },
      },
      vehicle
    )
    assert.ok(result.recommended)
    assert.ok(report.ordinaryByPass.length >= 2, JSON.stringify({ calls, ordinary: report.ordinaryByPass }))
    assert.equal(report.seedCap, report.totalPerPass - report.ordinaryByPass.at(-1))
    assert.ok(report.seedUsed <= report.ordinaryByPass.reduce((s, n) => s + Math.max(0, report.totalPerPass - n), 0))
    const onOrdinary = report.ordinaryByPass.reduce((a, b) => a + b, 0)
    const onVariants = JSON.stringify(result.variants)
    calls = 0
    let offCalls = 0
    const off = await planVehicle(
      {
        ...planInput,
        onSearchDiagnostics: () => {
          offCalls++
        },
      },
      vehicle
    )
    assert.equal(offCalls, report.ordinaryByPass.length)
    assert.equal(JSON.stringify(off.variants), onVariants)
    assert.ok(onOrdinary + report.seedUsed > onOrdinary, "seed work adds to measured off-mode ordinary work")
    console.log(
      "V6-PASSES",
      JSON.stringify({
        ordinary: report.ordinaryByPass,
        budget: report.totalPerPass,
        seedCap: report.seedCap,
        seedUsed: report.seedUsed,
        consolidated: report.consolidatedOrdinaryByPass,
        conCap: report.consolidatedSeedCap,
        conSeed: report.consolidatedSeedUsed,
      })
    )
  } finally {
    DistanceEngine.prototype.prefetch = original
  }
})

test("both first-load generators use the same zero-revenue threshold calculation", async () => {
  const { sequentialCommercialSeeds, consolidatedCommercialSeeds } =
    await import("../lib/routing/commercial-sequential-seeds.ts")
  const settings2 = { ...settings, maxLegs: 2, returnMode: "required" }
  const engine = () => new DistanceEngine({ regions, requestBudget: 0 })
  const context = () => ({ orders: [A, C], vehicle, settings: settings2, now, distance: engine(), stats: stats() })
  const base = (
    await planVehicle(
      {
        orders: [A, C],
        vehicles: [vehicle],
        settings: settings2,
        regions,
        now,
        requestBudget: 0,
        fetchImpl: async () => {
          throw Error("network forbidden")
        },
      },
      vehicle
    )
  ).recommended
  assert.ok(base)
  const seq = () => sequentialCommercialSeeds(context(), base, [candidate()], { left: 62500 }, () => now.getTime())
  const con = () =>
    consolidatedCommercialSeeds(
      context(),
      base,
      [candidate()],
      { required: { left: 62500 }, free: { left: 62500 } },
      () => now.getTime()
    )
  for (const generate of [seq, con]) {
    const first = generate(),
      second = generate(),
      plan = first.plans.get(B.id)
    assert.ok(plan)
    assert.equal(plan.stops[0].kind, "load")
    assert.equal(plan.stops[0].orderId, B.id)
    assert.equal(plan.orderRevenues.find((x) => x.orderId === B.id).amount, 0)
    assert.equal(JSON.stringify([...first.plans]), JSON.stringify([...second.plans]))
    const report = commercialOpportunities({
      ...input,
      orders: [A, B, C],
      settings: settings2,
      base,
      candidates: [candidate()],
      seedPlans: first.plans,
      maxMs: 500,
    })
    const opportunity = report.opportunities.find((o) => o.loadId === B.id)
    assert.ok(opportunity, JSON.stringify(report))
    assert.equal(opportunity.insertionAfter, "первым грузом в новой цепочке")
    assert.deepEqual(opportunity.thresholds, {
      trip: minimumRate(opportunity.base.netCommitted, opportunity.potential.netCommitted),
      perKm: minimumRate(
        opportunity.base.netCommitted,
        opportunity.potential.netCommitted,
        opportunity.base.distanceKm,
        opportunity.potential.distanceKm
      ),
      perHour: minimumRate(
        opportunity.base.netCommitted,
        opportunity.potential.netCommitted,
        opportunity.base.durationHours,
        opportunity.potential.durationHours
      ),
    })
    console.log(
      "FIRST-LOAD-THRESHOLDS",
      JSON.stringify({
        generator: generate === seq ? "sequential" : "consolidated",
        ids: plan.orderIds,
        thresholds: opportunity.thresholds,
        base: opportunity.base.netCommitted,
        potential: opportunity.potential.netCommitted,
      })
    )
  }
})
