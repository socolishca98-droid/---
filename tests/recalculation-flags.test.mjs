import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const { planResponse } = await import("../lib/routing/api.ts")
test("recalculation handshake requires the recalc flag, independent of actions", () => {
  const before = [process.env.ROUTE_LEG_RECALC, process.env.ROUTE_LOGIST_ACTIONS]
  const data = { readiness: { ok: false, blockers: ["none"], warnings: [] }, plan: null, summary: {} }
  try {
    for (const [leg, action, enabled] of [
      [undefined, undefined, false],
      ["1", undefined, true],
      [undefined, "1", false],
      ["1", "1", true],
    ]) {
      if (leg) process.env.ROUTE_LEG_RECALC = leg
      else delete process.env.ROUTE_LEG_RECALC
      if (action) process.env.ROUTE_LOGIST_ACTIONS = action
      else delete process.env.ROUTE_LOGIST_ACTIONS
      const response = planResponse(data)
      assert.equal(response.legRecalcEnabled === true, enabled)
    }
  } finally {
    for (const [i, key] of ["ROUTE_LEG_RECALC", "ROUTE_LOGIST_ACTIONS"].entries())
      before[i] === undefined ? delete process.env[key] : (process.env[key] = before[i])
  }
})
test("planStartAt is additive and off projection is byte-identical", () => {
  const saved = process.env.ROUTE_LEG_RECALC
  const data = {
    readiness: { ok: false, blockers: ["none"], warnings: [] },
    plan: null,
    summary: { now: "2026-01-01T00:00:00.000Z" },
  }
  try {
    delete process.env.ROUTE_LEG_RECALC
    const off = JSON.stringify(planResponse(data))
    process.env.ROUTE_LEG_RECALC = "1"
    const on = planResponse(data)
    assert.equal(on.planStartAt, data.summary.now)
    assert.equal(on.legRecalcEnabled, true)
    delete on.planStartAt
    delete on.legRecalcEnabled
    assert.equal(JSON.stringify(on), off)
  } finally {
    saved === undefined ? delete process.env.ROUTE_LEG_RECALC : (process.env.ROUTE_LEG_RECALC = saved)
  }
})
