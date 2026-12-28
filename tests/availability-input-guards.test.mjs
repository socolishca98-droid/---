import "./helpers/ts-resolver.mjs"
// Real parser and service; mocked Prisma and geo, with network disabled by hook.
// This is not a database, HTTP, React or full availability integration test.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"

const stubs = {
  "@/lib/prisma": `export const prisma=globalThis.__guardPrisma`,
  "@/lib/org": `export function scopedWhere(id,extra={}){return id == null ? extra : {...extra,organizationId:id}}`,
  "./geo/places": `export async function loadPlaces(){return {places:new Map(),unresolved:[],statuses:new Map(),geocoded:[],stats:{}}}; export async function regionOfCity(){return null}`,
  "./geo/route-geocoder": `export async function geocodeRoutePlaces(){throw Error('network forbidden')}`,
}
registerHooks({
  resolve(spec, context, next) {
    if (stubs[spec] && (!spec.startsWith("./") || context.parentURL?.endsWith("/lib/routing/service.ts")))
      return next("data:text/javascript," + encodeURIComponent(stubs[spec]), context)
    if (spec.startsWith("@/")) spec = pathToFileURL(path.join(process.cwd(), spec.slice(2))).href
    return next(spec, context)
  },
})
const calls = []
globalThis.__guardPrisma = {
  fleetSettings: {
    findFirst: async (args) => {
      calls.push(["settings", args])
      return null
    },
  },
  atiCache: {
    findMany: async (args) => {
      calls.push(["ati", args])
      return []
    },
  },
  order: {
    findMany: async (args) => {
      calls.push(["order", args])
      return []
    },
  },
}
const { planForOrganisation } = await import("../lib/routing/service.ts")
const { parsePlanRequest, IDS_MAX } = await import("../lib/routing/api.ts")

test("missing or blank organization rejects before any query", async () => {
  for (const id of [undefined, null, "", "  "]) {
    calls.length = 0
    await assert.rejects(planForOrganisation({ organisationId: id }), /организац/)
    assert.equal(calls.length, 0)
  }
})
test("invalid service selection rejects before any query", async () => {
  for (const ids of [null, "bad", ["good", null], ["  "]]) {
    calls.length = 0
    await assert.rejects(planForOrganisation({ organisationId: "org-a", selectedIds: ids }), /список грузов/)
    assert.equal(calls.length, 0)
  }
})
test("empty selection remains a tenant-scoped empty in-clause for both entity types", async () => {
  calls.length = 0
  await planForOrganisation({ organisationId: "org-a", selectedIds: [], source: "both" })
  const ati = calls.find((x) => x[0] === "ati")[1].where
  const order = calls.find((x) => x[0] === "order")[1].where
  assert.equal(ati.organizationId, "org-a")
  assert.deepEqual(ati.atiLoadId.in, [])
  assert.equal(order.organizationId, "org-a")
  assert.deepEqual(order.id.in, [])
})
test("parser distinguishes absent, empty and malformed selections without broadening", () => {
  assert.equal(parsePlanRequest({}).selectedIds, undefined)
  assert.deepEqual(parsePlanRequest({ selectedIds: [] }).selectedIds, [])
  assert.deepEqual(parsePlanRequest({ selectedIds: ["a"] }).selectedIds, ["a"])
  for (const value of [null, "bad", ["a", null], [""], ["  "]])
    assert.deepEqual(parsePlanRequest({ selectedIds: value }).selectedIds, [])
  assert.equal(parsePlanRequest({ selectedIds: Array(IDS_MAX + 1).fill("x") }).selectedIds.length, IDS_MAX)
})
