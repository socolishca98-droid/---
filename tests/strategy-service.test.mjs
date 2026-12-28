import "./helpers/ts-resolver.mjs"
// The response projection must be per vehicle; no calculations are modified.
import test from "node:test"
import assert from "node:assert/strict"
const { serializeVehiclePlan } = await import("../lib/routing/api.ts")
test("strategy response is additive and omitted if not supplied", () => {
  const vehicle = {
    vehicleId: "v",
    organisationId: "o",
    recommended: null,
    variants: [],
    rejected: [],
    unpriced: [],
    stats: {},
  }
  const old = serializeVehiclePlan(vehicle)
  assert.equal(Object.hasOwn(old, "economicStrategy"), false)
  const strategy = { name: "server", fuel: { rubPerL: 70, source: "region" } }
  assert.deepEqual(serializeVehiclePlan(vehicle, strategy).economicStrategy, strategy)
})
test("HTTP projection suppresses strategy unless a new flag or parameter is present", async () => {
  const { planResponse, wantsModernStrategy } = await import("../lib/routing/api.ts")
  const keys = [
      "ATI_BOARDS_OBSERVATIONS",
      "ROUTE_MANUAL_ORDER_CONTACTS",
      "ROUTE_MANUAL_IMPORT",
      "ROUTE_MANUAL_IMPORT_STORE",
      "ROUTE_ORG_CACHE_DISCOVERY",
      "ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY",
      "ROUTE_PRELIMINARY_MODE",
      "ROUTE_COMMERCIAL_MODE",
      "ROUTE_RATE_ESTIMATE",
      "ROUTE_LABOUR_ADVISORY",
      "ROUTE_LABOUR_ENFORCE",
      "ROUTE_LEG_RECALC",
      "ROUTE_LOGIST_ACTIONS",
    ],
    saved = keys.map((k) => process.env[k])
  try {
    for (const key of keys) delete process.env[key]
    assert.equal(wantsModernStrategy({ source: "orders" }), false)
    assert.equal(wantsModernStrategy({ preliminaryMode: true }), true)
    assert.equal(wantsModernStrategy({ candidateScope: "ORG_CACHE_DISCOVERY" }), true)
    for (const key of keys) {
      process.env[key] = "1"
      assert.equal(wantsModernStrategy({}), true)
      delete process.env[key]
    }
    const strategy = { name: "server" },
      vehicle = {
        vehicleId: "truck",
        organisationId: "a",
        recommended: null,
        variants: [],
        rejected: [],
        unpriced: [],
        stats: {},
      }
    const result = {
      readiness: { ok: true, blockers: [], warnings: [] },
      summary: {},
      plan: { organisationId: "a", stats: {}, perVehicle: [vehicle], validations: [] },
      economicStrategies: { truck: strategy },
    }
    assert.equal(
      Object.hasOwn(planResponse(result, { includeEconomicStrategy: false }).perVehicle[0], "economicStrategy"),
      false
    )
    assert.deepEqual(planResponse(result, { includeEconomicStrategy: true }).perVehicle[0].economicStrategy, strategy)
  } finally {
    for (const [i, key] of keys.entries())
      saved[i] === undefined ? delete process.env[key] : (process.env[key] = saved[i])
  }
})

test("legacy output preserves truncation order and exposes beam diagnostic separately without changing source", () => {
  const stats = { truncations: ["старое первое", "вставки beam: основ 1/8", "старое последнее"] }
  const vehicle = {
    vehicleId: "v",
    organisationId: "o",
    recommended: null,
    variants: [],
    rejected: [],
    unpriced: [],
    stats,
  }
  const legacy = serializeVehiclePlan(vehicle, undefined, true),
    modern = serializeVehiclePlan(vehicle)
  assert.deepEqual(legacy.stats.truncations, ["старое первое", "старое последнее"])
  assert.equal(legacy.stats.insertionBeamDiagnostic, "вставки beam: основ 1/8")
  assert.deepEqual(modern.stats.truncations, stats.truncations)
  assert.deepEqual(stats.truncations, ["старое первое", "вставки beam: основ 1/8", "старое последнее"])
})
