import "./helpers/ts-resolver.mjs"
// Real operational pool, requestServerPlan, route planner and fallback; synthetic fixtures and transport.
// Not React, actual HTTP, Prisma/SQL or live ATI.
import test from "node:test"
import assert from "node:assert/strict"
const { preliminaryPool, preliminaryEligible } = await import("../lib/routing/preliminary-pool.ts")
const { preliminaryBuilderLoad } = await import("../lib/routing/preliminary-availability.ts")
const { requestServerPlan } = await import("../lib/routing/client.ts")
const { buildDutyFeed } = await import("../lib/logist-mobile/duty.ts")
import { readFileSync } from "node:fs"
const { orderFromAtiRow } = await import("../lib/routing/adapter.ts")
const { planVehicle, validatePlan, DEFAULT_SETTINGS } = await import("../lib/routing/index.ts")
const now = new Date("2026-10-22T12:55:00.000Z"),
  future = "2026-10-23T12:55:00.000Z"
const m = {
  id: "Москва",
  city: "Москва",
  region: "fixture",
  point: { lat: 55.7558, lng: 37.6173 },
  timeZone: "Europe/Moscow",
}
const r = {
  id: "Рязань",
  city: "Рязань",
  region: "fixture",
  point: { lat: 54.6269, lng: 39.6916 },
  timeZone: "Europe/Moscow",
}
const n = {
  id: "Нижний Новгород",
  city: "Нижний Новгород",
  region: "fixture",
  point: { lat: 56.2965, lng: 43.9361 },
  timeZone: "Europe/Moscow",
}
const vehicle = {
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
const uiVehicle = {
  id: vehicle.id,
  plate: vehicle.plate,
  type: "Тент",
  capacity: 20000,
  volume: 86,
  status: "available",
  fuelConsumptionPer100: 30,
  operatingCostPerKm: 15,
}
const settings = {
  ...DEFAULT_SETTINGS,
  returnMode: "required",
  maxRouteHours: 168,
  consolidationEnabled: false,
  minContributionPerKm: 0,
  startRadiusKm: 300,
  pickupDetourKm: 400,
}
const specs = [
  ["A", m, r, 200, null],
  ["B", r, n, 400, "2026-10-21T23:55:00.000Z"],
  ["C", n, m, 430, null],
]
const loads = specs.map(([id, from, to, distance, loadingDate]) => ({
  id: "cache-" + id,
  organizationId: "synthetic",
  loadId: id,
  availabilityOrigin: "external",
  fromCity: from.city,
  toCity: to.city,
  fromPoint: from.point,
  toPoint: to.point,
  weightKg: 8000,
  volumeM3: 20,
  cargoType: "синтетический груз",
  truckType: "Тент",
  priceRub: 100000,
  priceStatus: "CONFIRMED",
  priceWithNds: null,
  distanceKm: distance,
  firmName: null,
  firmUrl: null,
  contactPhone: null,
  loadingDate,
  scannedAt: "2026-10-22T12:54:00.000Z",
  expiresAt: future,
  status: "new",
}))
const [A, B, C] = loads
const session = {}
const options = (pool) => ({
  preliminaryMode: true,
  preliminarySession: session,
  preliminaryUserId: "u",
  preliminaryOrganizationId: "synthetic",
  startCity: m.city,
  startPoint: m.point,
  returnCity: m.city,
  returnPoint: m.point,
  loads: pool,
  vehicles: [uiVehicle],
  vehicleId: uiVehicle.id,
  fuelPriceRubPerL: 70,
  operatingCostPerKmRub: 15,
  now,
  maxHours: 168,
  startRadiusKm: 300,
  detourKm: 400,
  minProfitPerKm: 0,
  allowOneWay: false,
  keepIds: [],
  excludeIds: [],
  agreedPrices: {},
})
const ids = (xs) => xs.map((x) => x.loadId)
const toOrder = (l) => {
  const s = specs.find((x) => x[0] === l.loadId)
  return orderFromAtiRow(
    {
      atiLoadId: l.loadId,
      organisationId: "synthetic",
      routeFrom: l.fromCity,
      routeTo: l.toCity,
      distance: l.distanceKm,
      weight: l.weightKg,
      volume: l.volumeM3,
      truckType: l.truckType,
      price: l.priceRub,
      priceStatus: "CONFIRMED",
      loadingDate: l.loadingDate,
      unloadingDate: null,
    },
    new Map(),
    undefined,
    { pickup: s[1], delivery: s[2] }
  ).order
}

test("actual client request removes forbidden high priority candidates before the 200 limit", async () => {
  const rows = Array.from({ length: 201 }, (_, i) => ({
    ...A,
    id: `c${i}`,
    loadId: `e${i}`,
    status: i < 10 ? "rejected" : "new",
  }))
  const keepIds = rows.slice(0, 10).map((x) => x.id)
  let body
  await requestServerPlan({ ...options(rows), keepIds }, async (_url, init) => {
    body = JSON.parse(init.body)
    return { ok: false, status: 400, json: async () => ({ message: "synthetic stop" }) }
  })
  assert.equal(body.selectedIds.length, 191)
  assert.ok(body.selectedIds.includes("e200"))
  assert.ok(rows.slice(0, 10).every((x) => !body.selectedIds.includes(x.loadId)))
  let legacy
  await requestServerPlan({ ...options(rows), preliminaryMode: false, keepIds }, async (_url, init) => {
    legacy = JSON.parse(init.body)
    return { ok: false, status: 400, json: async () => ({ message: "synthetic stop" }) }
  })
  assert.equal(legacy.selectedIds.length, 200)
  assert.equal(legacy.selectedIds.includes("e200"), false)
})

test("hard limits, expiry boundary, unknown TTL, rejected and linked identities", () => {
  for (const patch of [
    { status: "rejected" },
    { status: "taken" },
    { status: "imported" },
    { status: "archived" },
    { status: "withdrawn" },
    { expiresAt: "2026-10-22T12:54:59.999Z" },
    { expiresAt: now.toISOString() },
    { expiresAt: null },
    { expiresAt: "invalid" },
    { pickupWindow: { to: "2026-10-22T12:54:59.999Z" } },
    { pickupWindow: { from: "2026-10-24T00:00:00Z", to: "2026-10-23T00:00:00Z" } },
  ])
    assert.equal(preliminaryEligible({ ...B, ...patch }, now), false, JSON.stringify(patch))
  assert.equal(preliminaryEligible({ ...B, loadingDate: null }, now), true)
  assert.equal(preliminaryBuilderLoad(B, now).requiresConfirmation, true)
  assert.equal(preliminaryPool([B, { ...B, status: "rejected", scannedAt: "2026-10-22T12:55:00.000Z" }], now).length, 0)
  assert.equal(preliminaryPool([B], now, new Set([B.id])).length, 0)
  const own = {
    ...A,
    id: "own",
    loadId: "own",
    isOwnOrder: true,
    availabilityOrigin: "own",
    ownOrderStatus: "agreed",
    ownRouteId: null,
    ownArchivedAt: null,
    ownAtiCacheId: B.id,
    ownAssignedDriverId: null,
    ownAssignedVehicleId: null,
    expiresAt: "2020-01-01T00:00:00Z",
  }
  assert.deepEqual(ids(preliminaryPool([B, own], now)), ["own"])
  assert.equal(preliminaryPool([B, { ...own, id: "B", loadId: "B", ownAtiCacheId: null }], now).length, 0)
  assert.equal(preliminaryPool([{ ...own, ownAssignedDriverId: "d" }], now).length, 0)
})
test("offline before a server handshake fails closed", async () => {
  const out = await requestServerPlan(options([A]), async () => {
    throw Error("offline")
  })
  assert.equal(out.variants.length, 0)
  assert.match(out.note, /проверить предварительный режим/)
})

for (const [name, initial, found, extra] of [
  ["initial", [A, B, C], [], []],
  ["found", [A, C], [B], []],
  ["extra", [A, C], [], [B]],
  ["rediscovered", [A, B, C], [{ ...B, scannedAt: now.toISOString() }], [B]],
])
  test(`operational ABC ${name}`, async () => {
    const pool = preliminaryPool([...initial, ...found, ...extra], now)
    assert.deepEqual([...ids(pool)].sort(), ["A", "B", "C"])
    assert.equal(ids(pool).filter((x) => x === "B").length, 1)
    let body, recommended
    const server = await requestServerPlan(options(pool), async (_url, init) => {
      body = JSON.parse(init.body)
      const orders = body.selectedIds.map((id) => toOrder(pool.find((x) => x.loadId === id)))
      const plan = await planVehicle(
        {
          orders,
          vehicles: [vehicle],
          settings,
          regions: [],
          now,
          osrmUrl: null,
          fallbackEndpoints: [],
          requestBudget: 0,
          fetchImpl: async () => {
            throw Error("network prohibited")
          },
        },
        vehicle
      )
      recommended = plan.recommended
      assert.ok(recommended)
      assert.equal(validatePlan(recommended, orders, vehicle, settings).ok, true)
      return {
        ok: true,
        status: 200,
        json: async () =>
          JSON.parse(
            JSON.stringify({
              ok: true,
              preliminaryMode: true,
              preliminaryOrganizationId: "synthetic",
              preliminaryUserId: "u",
              perVehicle: [
                {
                  vehicleId: vehicle.id,
                  organisationId: "synthetic",
                  recommended,
                  variants: [recommended],
                  rejected: plan.rejected ?? [],
                },
              ],
            })
          ),
      }
    })
    const fallback = await requestServerPlan(options(pool), async () => {
      throw Error("synthetic offline")
    })
    assert.deepEqual([...body.selectedIds].sort(), ["A", "B", "C"])
    assert.deepEqual(recommended.orderIds, ["A", "B", "C"])
    assert.ok(server.variants[0]?.route.preliminary)
    assert.deepEqual(
      server.variants[0].route.legs.map((x) => x.load.loadId),
      ["A", "B", "C"]
    )
    assert.ok(fallback.variants[0]?.route.preliminary)
    assert.deepEqual(
      fallback.variants[0].route.legs.map((x) => x.load.loadId),
      ["A", "B", "C"]
    )
    console.log(
      "ABC-RESULT",
      JSON.stringify({
        name,
        pool: ids(pool),
        selected: body.selectedIds,
        server: recommended.orderIds,
        fallback: fallback.variants[0].route.legs.map((x) => x.load.loadId),
        economics: recommended.economics,
      })
    )
  })

test("a server without the mode handshake cannot silently accept a preliminary request", async () => {
  const out = await requestServerPlan(options([A]), async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, perVehicle: [] }),
  }))
  assert.equal(out.variants.length, 0)
  assert.match(out.note, /не подтверждён/)
})

test("foreign organisation and unknown organisation cannot enter a local pool", () => {
  assert.deepEqual(preliminaryPool([A, { ...B, organizationId: "foreign" }], now), [])
  assert.deepEqual(preliminaryPool([{ ...A, organizationId: null }], now), [])
})
test("contactableOnly fallback refuses even a supplied phone after a preliminary handshake", async () => {
  const scoped = {
    ...options([{ ...A, contactPhone: "+7 000 000 00 00" }]),
    preliminarySession: {},
    contactableOnly: true,
  }
  await requestServerPlan(scoped, async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: false,
      preliminaryMode: true,
      preliminaryOrganizationId: "synthetic",
      preliminaryUserId: "u",
    }),
  }))
  const result = await requestServerPlan(scoped, async () => {
    throw Error("synthetic offline")
  })
  assert.equal(result.origin, "local")
  assert.deepEqual(result.variants, [])
  assert.match(result.note, /Нельзя подтвердить доступность контактов локально/)
})
test("after handshake, fallback refuses uncertain TTL and an unvalidated pickup end", async () => {
  for (const patch of [
    { expiresAt: null },
    { expiresAt: "2026-10-22T12:54:59.999Z" },
    { expiresAt: now.toISOString() },
    { pickupWindow: { to: "2026-10-23T00:00:00Z" } },
  ]) {
    const out = await requestServerPlan(options([A, { ...B, ...patch }, C]), async () => {
      throw Error("offline")
    })
    assert.ok(
      out.variants.every((v) => v.route.legs.every((x) => x.load.loadId !== "B")),
      JSON.stringify(patch)
    )
  }
})
test("new-mode offline fallback rejects pickup at or after cache expiry", async () => {
  const scoped = { ...options([A]), preliminarySession: {}, allowOneWay: true }
  await requestServerPlan(scoped, async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: false,
      preliminaryMode: true,
      preliminaryOrganizationId: "synthetic",
      preliminaryUserId: "u",
      message: "handshake",
    }),
  }))
  const pickup = "2026-10-23T10:00:00.000Z",
    offline = async () => {
      throw Error("offline")
    }
  for (const expiresAt of ["2026-10-23T09:59:59.999Z", pickup]) {
    const out = await requestServerPlan({ ...scoped, loads: [{ ...A, loadingDate: pickup, expiresAt }] }, offline)
    assert.equal(out.variants.length, 0)
  }
  const valid = await requestServerPlan(
    { ...scoped, loads: [{ ...A, loadingDate: pickup, expiresAt: "2026-10-24T10:00:00.000Z" }] },
    offline
  )
  assert.ok(valid.variants.length)
  assert.ok(
    valid.variants.every((v) =>
      v.route.legs.every(
        (l) => Math.max(l.etaAt.getTime(), l.loadsAt?.getTime() ?? 0) < new Date(l.load.expiresAt).getTime()
      )
    )
  )
})
test("enabled server or public mode suppresses unattended duty recommendations", () => {
  const old = process.env.ROUTE_PRELIMINARY_MODE,
    pub = process.env.NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE
  try {
    const input = {
      loads: [A],
      seen: [],
      vehicles: [uiVehicle],
      basePoint: m.point,
      baseCity: m.city,
      fuelPriceRubPerL: 70,
      operatingCostPerKm: 15,
      now,
      minNetPerKm: 0,
    }
    delete process.env.ROUTE_PRELIMINARY_MODE
    delete process.env.NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE
    assert.ok(buildDutyFeed(input).length > 0)
    process.env.ROUTE_PRELIMINARY_MODE = "1"
    assert.deepEqual(buildDutyFeed(input), [])
    delete process.env.ROUTE_PRELIMINARY_MODE
    process.env.NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE = "1"
    assert.deepEqual(buildDutyFeed(input), [])
  } finally {
    if (old === undefined) delete process.env.ROUTE_PRELIMINARY_MODE
    else process.env.ROUTE_PRELIMINARY_MODE = old
    if (pub === undefined) delete process.env.NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE
    else process.env.NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE = pub
  }
})
test("STATIC route page blocks preparation and dispatch of any preliminary route", () => {
  const source = readFileSync("app/lm/routes/assistant/page.tsx", "utf8")
  const start = source.indexOf("  async function sendRoute()"),
    end = source.indexOf("apiSend<", start)
  assert.ok(start >= 0 && end > start)
  assert.match(source.slice(start, end), /route\.preliminary \|\| PRELIMINARY_MODE/)
  assert.match(source, /Предварительный маршрут/)
  assert.match(source, /Необходимо подтвердить возможность погрузки/)
  assert.match(source, /требуется обновление данных/)
})

test("CONTROL+A–O: operational pool, actual request and fallback across synthetic paths", async () => {
  const control = {
    status: "new",
    loadingDate: "2026-10-22T11:55:00.000Z",
    expiresAt: future,
    scannedAt: "2026-10-22T12:54:00.000Z",
    price: 100000,
    contact: "+7 000 000 00 00",
    excluded: false,
    declined: false,
    contactableOnly: false,
  }
  const changes = {
    CONTROL: {},
    A: { loadingDate: "2026-10-21T23:55:00.000Z" },
    B: { status: "rejected" },
    C: { status: "taken" },
    D: { status: "imported" },
    E: { status: "expired" },
    F: { expiresAt: "2026-10-22T12:54:59.999Z" },
    G: { expiresAt: now.toISOString() },
    H: { expiresAt: null },
    I: { loadingDate: null },
    J: { excluded: true },
    K: { declined: true },
    L: { price: null },
    M: { contact: null },
    N: { contact: null, contactableOnly: true },
    O: { contactableOnly: true },
  }
  const forbidden = new Set(["B", "C", "D", "E", "F", "G", "H", "J", "K"])
  for (const [name, patch] of Object.entries(changes))
    for (const path of ["initial", "found", "extra"]) {
      const x = { ...control, ...patch }
      const load = {
        ...A,
        status: x.status,
        loadingDate: x.loadingDate,
        expiresAt: x.expiresAt,
        scannedAt: x.scannedAt,
        priceRub: x.price,
        priceStatus: x.price == null ? "UNKNOWN" : "CONFIRMED",
        contactPhone: x.contact,
      }
      const excluded = x.excluded || x.declined ? [load.id] : []
      const pool = preliminaryPool([load], now, new Set(excluded))
      assert.equal(pool.length, forbidden.has(name) ? 0 : 1, `${name}/${path}/pool`)
      let body
      const opts = { ...options([load]), allowOneWay: true, excludeIds: excluded, contactableOnly: x.contactableOnly }
      await requestServerPlan(opts, async (_url, init) => {
        body = JSON.parse(init.body)
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: false,
            preliminaryMode: true,
            preliminaryOrganizationId: "synthetic",
            preliminaryUserId: "u",
            message: "synthetic refusal",
          }),
        }
      })
      assert.deepEqual(body.selectedIds, forbidden.has(name) ? [] : ["A"], `${name}/${path}/selected`)
      const result = await requestServerPlan(opts, async () => {
        throw Error("synthetic offline")
      })
      const used = result.variants.flatMap((v) => v.route.legs.map((l) => l.load.loadId))
      if (forbidden.has(name) || name === "L" || name === "N" || name === "O")
        assert.equal(used.length, 0, `${name}/${path}/fallback`)
      else assert.ok(used.includes("A"), `${name}/${path}/fallback`)
    }
})

test("actual client filters a foreign tenant and does not reuse another tenant handshake", async () => {
  let sent
  await requestServerPlan(options([A, { ...B, organizationId: "other" }]), async (_u, init) => {
    sent = JSON.parse(init.body)
    return { ok: false, status: 400, json: async () => ({ message: "stop" }) }
  })
  assert.deepEqual(sent.selectedIds, ["A"])
  const out = await requestServerPlan(
    { ...options([{ ...B, organizationId: "other" }]), preliminaryOrganizationId: "other" },
    async () => {
      throw Error("offline")
    }
  )
  assert.equal(out.variants.length, 0)
  assert.match(out.note, /проверить предварительный режим/)
})

test("unknown pickup start is not synthesized as 1970 in a fallback leg", async () => {
  await requestServerPlan(options([A]), async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: false,
      preliminaryMode: true,
      preliminaryOrganizationId: "synthetic",
      preliminaryUserId: "u",
      message: "stop",
    }),
  }))
  const result = await requestServerPlan({ ...options([A]), allowOneWay: true }, async () => {
    throw Error("offline")
  })
  assert.ok(result.variants.length)
  assert.equal(result.variants[0].route.legs[0].loadsAt, null)
})
test("rediscovery cannot erase a local decline or fresher negative snapshot", () => {
  const newer = { ...B, status: "rejected", scannedAt: now.toISOString() }
  assert.deepEqual(preliminaryPool([newer, B, { ...B }], now), [])
  assert.deepEqual(preliminaryPool([B, { ...B, scannedAt: now.toISOString() }], now, new Set([B.id])), [])
})

test("new working path retains 12-hour and 23h59 starts with no confirmed end", async () => {
  for (const age of [12 * 3600000, (23 * 60 + 59) * 60000]) {
    const old = { ...A, loadingDate: new Date(now.getTime() - age).toISOString() }
    assert.equal(preliminaryEligible(old, now), true)
    assert.equal(preliminaryBuilderLoad(old, now).requiresConfirmation, true)
    let body
    await requestServerPlan(options([old]), async (_u, init) => {
      body = JSON.parse(init.body)
      return { ok: false, status: 400, json: async () => ({ message: "stop" }) }
    })
    assert.deepEqual(body.selectedIds, ["A"])
    await requestServerPlan(options([old]), async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: false,
        preliminaryMode: true,
        preliminaryOrganizationId: "synthetic",
        preliminaryUserId: "u",
        message: "stop",
      }),
    }))
    const fallback = await requestServerPlan({ ...options([old]), allowOneWay: true }, async () => {
      throw Error("offline")
    })
    assert.ok(fallback.variants.some((v) => v.route.legs.some((l) => l.load.id === old.id)))
  }
})

test("fallback waits for a confirmed future start instead of discarding it", async () => {
  const start = "2026-10-23T00:00:00Z",
    bounded = { ...A, pickupWindow: { from: start } }
  await requestServerPlan(options([bounded]), async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: false,
      preliminaryMode: true,
      preliminaryOrganizationId: "synthetic",
      preliminaryUserId: "u",
      message: "stop",
    }),
  }))
  const result = await requestServerPlan({ ...options([bounded]), allowOneWay: true }, async () => {
    throw Error("offline")
  })
  assert.ok(result.variants.length)
  const leg = result.variants[0].route.legs[0]
  assert.equal(leg.loadsAt.toISOString(), new Date(start).toISOString())
  assert.ok(leg.waitHours > 0)
})

test("session-scoped handshake is invalidated on refusal and not reused by user or login", async () => {
  const scope = {}
  const input = { ...options([A]), preliminarySession: scope, allowOneWay: true }
  const offline = async () => {
    throw Error("offline")
  }
  const handshake = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: false,
      preliminaryMode: true,
      preliminaryOrganizationId: "synthetic",
      preliminaryUserId: "u",
      message: "stop",
    }),
  })
  assert.equal((await requestServerPlan(input, offline)).variants.length, 0)
  await requestServerPlan(input, handshake)
  assert.ok((await requestServerPlan(input, offline)).variants.length)
  assert.equal((await requestServerPlan({ ...input, preliminaryUserId: "another" }, offline)).variants.length, 0)
  assert.equal((await requestServerPlan({ ...input, preliminarySession: {} }, offline)).variants.length, 0)
  await requestServerPlan(input, async () => ({
    ok: false,
    status: 409,
    json: async () => ({ message: "mode disabled" }),
  }))
  assert.equal((await requestServerPlan(input, offline)).variants.length, 0)
})
