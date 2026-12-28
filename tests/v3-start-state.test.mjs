import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
const { fixtureResults } = await import("./support/v3-start-fixtures.mjs")
test("full JSON without startState remains identical to pre-v3 fixtures", async () => {
  const expected = readFileSync(new URL("./fixtures/v3-no-start-before.json", import.meta.url), "utf8").trimEnd()
  assert.equal(JSON.stringify(await fixtureResults()), JSON.stringify(JSON.parse(expected)))
})

test("seeded search, shared and beam materialize from the same nonzero chronology", async () => {
  const { orders, vehicle, settings, regions, input } = await import("./support/v3-start-fixtures.mjs")
  const { DistanceEngine } = await import("../lib/routing/distance.ts")
  const { materialize, searchSequential, searchConsolidated } = await import("../lib/routing/builder.ts")
  const { sharedContinuations } = await import("../lib/routing/shared-continuations.ts")
  const { insertionBeam } = await import("../lib/routing/insertion-beam.ts")
  const a = orders[0],
    d = { ...a, id: "D" },
    rest = { sinceRest: 8, restHours: 11, drivingHours: 17 }
  const ctx = {
    orders: [a, d],
    vehicle,
    settings: { ...settings, returnMode: "free" },
    distance: new DistanceEngine({ regions, requestBudget: 0 }),
    now: input.now,
    stats: {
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
    },
    startDriveState: rest,
  }
  const single = materialize(
    ctx,
    [
      { kind: "load", order: a },
      { kind: "unload", order: a },
    ],
    { model: "sequential", includeReturn: false, exact: false }
  ).plan
  assert.ok(single)
  assert.equal(single.schedule.restHours, 11)
  assert.ok(single.schedule.drivingHours < 5)
  const seq = searchSequential(ctx)
  assert.ok(seq.length)
  assert.ok(seq.every((p) => p.schedule.restHours >= 11))
  const consolidated = searchConsolidated(ctx)
  assert.ok(consolidated.length)
  assert.ok(consolidated.every((p) => p.schedule.restHours >= 11))
  const shared = sharedContinuations(ctx, seq)
  assert.ok(shared.length)
  assert.ok(shared.every((p) => p.schedule.restHours >= 11))
  const beam = insertionBeam(ctx, [[single]], [d])
  assert.ok(beam.length)
  assert.ok(beam.every((p) => p.schedule.restHours >= 11))
  assert.deepEqual(rest, { sinceRest: 8, restHours: 11, drivingHours: 17 })
})
