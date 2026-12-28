import "./helpers/ts-resolver.mjs"
// Actual handler and parser, synthetic auth/planner/NextResponse doubles.
// No real session, HTTP, database, ATI or OSRM.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const stubs = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,options={}){return {body,status:options.status??200}}}`,
  "@/lib/api-auth": `export async function requireStaffAuth(){return globalThis.__scopeAuth}`,
  "@/lib/routing/service": `export async function planForOrganisation(input){globalThis.__scopeCalls.push(input);return {readiness:{blockers:[]},summary:{},plan:null}}`,
  "@/lib/sentry": `export function captureRouteError(){}`,
}
registerHooks({
  resolve(spec, ctx, next) {
    if (stubs[spec]) return next("data:text/javascript," + encodeURIComponent(stubs[spec]), ctx)
    if (spec.startsWith("@/")) spec = pathToFileURL(path.join(process.cwd(), spec.slice(2))).href
    return next(spec, ctx)
  },
})
globalThis.fetch = async () => {
  throw Error("network forbidden")
}
globalThis.__scopeAuth = { user: { id: "u", role: "logist", organizationId: "A" } }
globalThis.__scopeCalls = []
const { POST } = await import("../app/api/logist/routing/plan/route.ts")
const request = (body) => ({ json: async () => body })
test("expanded candidate scope fails closed before planner even if an environment flag is enabled", async () => {
  const previous = process.env.ROUTE_ORG_CACHE_DISCOVERY
  delete process.env.ROUTE_ORG_CACHE_DISCOVERY
  globalThis.__scopeCalls = []
  try {
    const disabled = await POST(request({ candidateScope: "ORG_CACHE_DISCOVERY" }))
    assert.equal(disabled.status, 409)
    assert.equal(disabled.body.code, "candidate_scope_disabled")
    assert.equal(globalThis.__scopeCalls.length, 0)
    process.env.ROUTE_ORG_CACHE_DISCOVERY = "1"
    for (const selectedIds of [undefined, [], ["x"]]) {
      const result = await POST(request({ candidateScope: "ORG_CACHE_DISCOVERY", selectedIds, organizationId: "B" }))
      assert.equal(result.status, 409)
      assert.equal(result.body.code, "candidate_scope_unverified")
      assert.equal(globalThis.__scopeCalls.length, 0)
    }
  } finally {
    if (previous === undefined) delete process.env.ROUTE_ORG_CACHE_DISCOVERY
    else process.env.ROUTE_ORG_CACHE_DISCOVERY = previous
  }
})
test("explicit selected-only requires a valid list; [] stays empty, IDs cannot widen tenant", async () => {
  globalThis.__scopeCalls = []
  for (const body of [
    {},
    { candidateScope: "SELECTED_ONLY" },
    { candidateScope: "SELECTED_ONLY", selectedIds: null },
    { candidateScope: "SELECTED_ONLY", selectedIds: ["ok", null] },
    { candidateScope: null, selectedIds: [] },
    { candidateScope: "not-a-scope", selectedIds: [] },
    { candidateScope: "SELECTED_ONLY", selectedIds: Array(301).fill("x") },
  ]) {
    const response = await POST(request(body))
    assert.equal(response.status, 400)
    assert.equal(globalThis.__scopeCalls.length, 0)
  }
  for (const ids of [[], ["x"]]) {
    const response = await POST(request({ candidateScope: "SELECTED_ONLY", selectedIds: ids, organizationId: "B" }))
    assert.equal(response.status, 200)
    assert.deepEqual(globalThis.__scopeCalls.at(-1).selectedIds, ids)
    assert.equal(globalThis.__scopeCalls.at(-1).organisationId, "A")
    assert.equal(globalThis.__scopeCalls.at(-1).candidateScope, "SELECTED_ONLY")
  }
})
test("legacy omitted scope keeps its existing parser behavior; auth precedes scope inspection", async () => {
  globalThis.__scopeCalls = []
  const response = await POST(request({ selectedIds: [] }))
  assert.equal(response.status, 200)
  assert.deepEqual(globalThis.__scopeCalls[0].selectedIds, [])
  assert.equal(globalThis.__scopeCalls[0].candidateScope, undefined)
  globalThis.__scopeAuth = { error: { status: 401, body: { ok: false } } }
  const denied = await POST(request({ candidateScope: "ORG_CACHE_DISCOVERY" }))
  assert.equal(denied.status, 401)
  assert.equal(globalThis.__scopeCalls.length, 1)
  globalThis.__scopeAuth = { user: { id: "u", role: "logist", organizationId: "A" } }
})
test("public plan request without selectedIds returns a specific 400 without invoking planner", async () => {
  globalThis.__scopeCalls = []
  const response = await POST(request({}))
  assert.equal(response.status, 400)
  assert.equal(response.body.code, "selection_required")
  assert.match(response.body.message, /список грузов/)
  assert.equal(globalThis.__scopeCalls.length, 0)
})
