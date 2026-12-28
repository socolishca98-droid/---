import "./helpers/ts-resolver.mjs"
// Synthetic tenant isolation; no database or external network.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
let query
const records = [
  { id: "own", organizationId: "org-a", phone: "+7 (916) 123-45-67" },
  { id: "foreign", organizationId: "org-b", phone: "+7 (999) 123-45-67" },
]
globalThis.__v13ClientDb = {
  client: {
    findMany: async (args) => {
      query = args
      return records
    },
  },
}
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "@/lib/prisma")
      return next("data:text/javascript," + encodeURIComponent("export const prisma=globalThis.__v13ClientDb"), ctx)
    return next(spec, ctx)
  },
})
const { resolveRoutePhones } = await import("../lib/routing/contactable.ts")
test("linked own client is visible, foreign client and historical ATI phones are not", async () => {
  const row = (id, clientId) => ({
    id,
    clientId,
    clientContact: "+70000000001",
    source: "ATI",
    clientName: null,
    atiCacheId: null,
  })
  const result = await resolveRoutePhones(
    "org-a",
    [{ atiLoadId: "ati", firmId: "firm", firmName: null, contactPhone: "+70000000001" }],
    [row("own-order", "own"), row("foreign-order", "foreign"), row("unlinked", null)],
    []
  )
  assert.deepEqual(query.where, { organizationId: "org-a", id: { in: ["own", "foreign"] } })
  assert.deepEqual([...result], [["own-order", "+79161234567"]])
})
