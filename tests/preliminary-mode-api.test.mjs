import "./helpers/ts-resolver.mjs"
// Actual plan handler, synthetic auth/NextResponse and planner stub; not real HTTP or SQL.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const stubs = {
  "next/server": `export class NextRequest {} export class NextResponse {static json(body,o={}) {return {body,status:o.status??200}}}`,
  "@/lib/api-auth": `export async function requireStaffAuth(){return {user:{id:'u',role:'logist',organizationId:'tenant-a'}}}`,
  "@/lib/routing/service": `export async function planForOrganisation(input){globalThis.__preliminaryApiInput=input;return {readiness:{blockers:[]},summary:{},plan:null}}`,
  "@/lib/sentry": `export function captureRouteError(){}`,
}
registerHooks({
  resolve(spec, ctx, next) {
    if (stubs[spec]) return next("data:text/javascript," + encodeURIComponent(stubs[spec]), ctx)
    if (spec.startsWith("@/")) spec = pathToFileURL(path.join(process.cwd(), spec.slice(2))).href
    return next(spec, ctx)
  },
})
const { POST } = await import("../app/api/logist/routing/plan/route.ts")
const request = (body) => ({ json: async () => body })
test("server mode defaults off, blocks opt-in and retains legacy request", async () => {
  const previous = process.env.ROUTE_PRELIMINARY_MODE
  delete process.env.ROUTE_PRELIMINARY_MODE
  try {
    globalThis.__preliminaryApiInput = undefined
    const blocked = await POST(request({ preliminaryMode: true, selectedIds: ["x"] }))
    assert.equal(blocked.status, 409)
    assert.equal(globalThis.__preliminaryApiInput, undefined)
    const legacy = await POST(request({ selectedIds: [] }))
    assert.equal(legacy.status, 200)
    assert.equal(legacy.body.preliminaryMode, undefined)
    assert.deepEqual(globalThis.__preliminaryApiInput.selectedIds, [])
  } finally {
    if (previous === undefined) delete process.env.ROUTE_PRELIMINARY_MODE
    else process.env.ROUTE_PRELIMINARY_MODE = previous
  }
})
test("server opt-in explicitly acknowledges mode without trusting tenant in request", async () => {
  const previous = process.env.ROUTE_PRELIMINARY_MODE
  process.env.ROUTE_PRELIMINARY_MODE = "1"
  try {
    const response = await POST(request({ preliminaryMode: true, organizationId: "foreign", selectedIds: ["x"] }))
    assert.equal(response.status, 200)
    assert.equal(response.body.preliminaryMode, true)
    assert.equal(response.body.preliminaryOrganizationId, "tenant-a")
    assert.equal(response.body.preliminaryUserId, "u")
    assert.equal(globalThis.__preliminaryApiInput.organisationId, "tenant-a")
  } finally {
    if (previous === undefined) delete process.env.ROUTE_PRELIMINARY_MODE
    else process.env.ROUTE_PRELIMINARY_MODE = previous
  }
})
