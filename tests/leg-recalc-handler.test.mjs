import "./helpers/ts-resolver.mjs"
// Synthetic handler and guards only; no HTTP or real database.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const stubs = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200,headers:o.headers}}}`,
  "@/lib/api-auth": `export async function requireStaffAuth(){return globalThis.__recalcAuth}`,
  "@/lib/routing/service": `export async function loadRecalculationSnapshot(params){globalThis.__snapshotCalls=(globalThis.__snapshotCalls??0)+1;globalThis.__snapshotParams=params;return globalThis.__snapshot??null}`,
  "@/lib/org": `export function requireStaffOrganization(u){return u.organizationId?{ok:true,organizationId:u.organizationId,userId:u.id,isManager:u.role==='logist'||u.role==='admin'}:{ok:false,response:{status:403}}}`,
}
registerHooks({
  resolve(s, c, next) {
    if (stubs[s]) return next("data:text/javascript," + encodeURIComponent(stubs[s]), c)
    if (s.startsWith("@/")) s = pathToFileURL(path.join(process.cwd(), s.slice(2))).href
    return next(s, c)
  },
})
const { POST } = await import("../app/api/logist/routing/recalculate/route.ts")
test("auth and role apply before flag; disabled and malformed requests fail closed", async () => {
  const flag = process.env.ROUTE_LEG_RECALC
  let touched = 0
  const request = {
    json: async () => {
      touched++
      throw Error("must not read body")
    },
  }
  try {
    delete process.env.ROUTE_LEG_RECALC
    globalThis.__recalcAuth = { error: { status: 401 }, user: null }
    assert.equal((await POST(request)).status, 401)
    globalThis.__recalcAuth = { error: null, user: { id: "u", role: "dispatcher", organizationId: "a" } }
    assert.equal((await POST(request)).status, 403)
    globalThis.__recalcAuth.user.role = "logist"
    const disabled = await POST(request)
    assert.equal(disabled.status, 409)
    assert.equal(disabled.body.code, "leg_recalc_disabled")
    process.env.ROUTE_LEG_RECALC = "1"
    const enabled = await POST(request)
    assert.equal(enabled.status, 409)
    assert.equal(enabled.body.code, "confirmed_legs_not_prefix")
    assert.equal(touched, 1)
    globalThis.__recalcAuth.user.organizationId = null
    assert.equal((await POST(request)).status, 403)
  } finally {
    if (flag === undefined) delete process.env.ROUTE_LEG_RECALC
    else process.env.ROUTE_LEG_RECALC = flag
  }
})

test("synthetic route executes real pure recalculation with injected server pool and clock", async () => {
  const { input, orders, vehicle, settings, regions } = await import("./support/v3-start-fixtures.mjs")
  const { DistanceEngine } = await import("../lib/routing/distance.ts")
  const { materialize } = await import("../lib/routing/builder.ts")
  const ctx = {
    orders,
    vehicle,
    settings,
    now: input.now,
    distance: new DistanceEngine({ regions, requestBudget: 0 }),
    stats: { truncations: [] },
  }
  const operations = [orders[0], orders[2]].flatMap((o) => [
    { kind: "load", orderId: o.id },
    { kind: "unload", orderId: o.id },
  ])
  const base = materialize(
    ctx,
    operations.map((op) => ({ kind: op.kind, order: orders.find((o) => o.id === op.orderId) })),
    { model: "consolidated", includeReturn: true, exact: false }
  ).plan
  assert.ok(base)
  const confirmed = base.stops
    .slice(0, 2)
    .map((s) => ({ kind: s.kind, orderId: s.orderId, startAt: s.startAt.toISOString(), endAt: s.endAt.toISOString() }))
  const body = {
    planStartAt: input.now.toISOString(),
    vehicleId: vehicle.id,
    selectedIds: orders.map((o) => o.id),
    operations,
    confirmed,
    rejectedIds: ["C"],
    includeReturn: true,
    organisationId: "forged",
    now: "2099-01-01",
  }
  const OriginalDate = globalThis.Date,
    flag = process.env.ROUTE_LEG_RECALC
  class FrozenDate extends OriginalDate {
    constructor(...args) {
      super(...(args.length ? args : [input.now.getTime()]))
    }
    static now() {
      return input.now.getTime()
    }
  }
  try {
    globalThis.Date = FrozenDate
    process.env.ROUTE_LEG_RECALC = "1"
    globalThis.__recalcAuth = { error: null, user: { id: "u", role: "logist", organizationId: "synthetic" } }
    globalThis.__snapshot = {
      input,
      distances: new Map([[vehicle.id, new DistanceEngine({ regions, requestBudget: 0 })]]),
    }
    globalThis.__snapshotCalls = 0
    const ok = await POST({ json: async () => body })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.equal(ok.body.after.net, 160508)
    assert.equal(globalThis.__snapshotParams.organisationId, "synthetic")
    const changed = body.confirmed.map((x) => ({ ...x }))
    changed[0].startAt = new OriginalDate(OriginalDate.parse(changed[0].startAt) + 60000).toISOString()
    const shifted = await POST({ json: async () => ({ ...body, confirmed: changed }) })
    assert.equal(shifted.body.code, "confirmed_leg_time_shifted")
    assert.equal(shifted.body.shifts[0].deltaMs, -60000)
    globalThis.__recalcAuth.user.organizationId = "foreign"
    const forbidden = await POST({ json: async () => body })
    assert.equal(forbidden.body.code, "prefix_infeasible")
    globalThis.__recalcAuth.user.role = "dispatcher"
    const calls = globalThis.__snapshotCalls
    assert.equal((await POST({ json: async () => body })).status, 403)
    assert.equal(globalThis.__snapshotCalls, calls)
  } finally {
    globalThis.Date = OriginalDate
    if (flag === undefined) delete process.env.ROUTE_LEG_RECALC
    else process.env.ROUTE_LEG_RECALC = flag
    delete globalThis.__snapshot
  }
})
