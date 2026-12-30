// Execute actual script entry points against in-memory dependencies only.
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
import assert from "node:assert/strict"
const ati = Array.from({ length: 260 }, (_, i) => ({
  id: `cache-${i}`,
  atiLoadId: `ati-${i}`,
  price: i < 30 ? null : 100,
  priceStatus: null,
  contactPhone: null,
}))
const orders = Array.from({ length: 20 }, (_, i) => ({
  id: `own-${i}`,
  price: null,
  agreedPrice: null,
  priceStatus: null,
  clientContact: "",
}))
globalThis.__scriptRows = { ati, orders }
globalThis.__scriptCalls = []
globalThis.__scriptDb = {
  organization: { findFirst: async () => ({ id: "tenant" }), findMany: async () => [{ id: "tenant", name: "Tenant" }] },
  atiCache: { findMany: async () => ati },
  order: { findMany: async () => orders },
  fleetSettings: { findFirst: async () => null },
  $disconnect: async () => {},
}
const mock = {
  "@/lib/prisma": `export const prisma=globalThis.__scriptDb`,
  "@/lib/routing/adapter": `export function settingsFromOrg(){return {}}`,
  "@/lib/routing/service": `export async function planForOrganisation(input){globalThis.__scriptCalls.push(input);return {summary:{ordersUsable:0,ordersInPool:0,ordersExcluded:0,vehicles:0,horizonHours:72,elapsedMs:1,geocoded:[],skipped:[]},readiness:{ok:false,blockers:['no plan'],warnings:[]},plan:null}}`,
}
registerHooks({
  resolve(spec, ctx, next) {
    if (mock[spec]) return next("data:text/javascript," + encodeURIComponent(mock[spec]), ctx)
    if (spec.startsWith("@/")) spec = pathToFileURL(path.resolve(spec.slice(2))).href
    try {
      return next(spec, ctx)
    } catch (e) {
      if ((spec.startsWith(".") || spec.startsWith("file:")) && !path.extname(spec)) return next(spec + ".ts", ctx)
      throw e
    }
  },
})
const name = process.argv[2]
process.argv = [process.execPath, name, ...(name === "mass-check" ? ["--quick"] : [])]
await import(pathToFileURL(path.resolve("scripts", name + ".ts")).href)
process.on("beforeExit", () => {
  assert.ok(globalThis.__scriptCalls.length, `${name} did not call planner`)
  for (const call of globalThis.__scriptCalls) {
    assert.equal(call.organisationId, "tenant")
    assert.equal(call.selectedIds.length, 200)
    assert.deepEqual(
      call.selectedIds.slice(0, 20),
      orders.map((x) => x.id)
    )
    assert.deepEqual(
      call.selectedIds.slice(20),
      ati.slice(30, 210).map((x) => x.atiLoadId)
    )
    assert.ok(call.selectedIds.every((id) => ati.some((x) => x.atiLoadId === id) || orders.some((x) => x.id === id)))
  }
  console.log("SCRIPT_SELECTION_OK", name, globalThis.__scriptCalls.length)
})
