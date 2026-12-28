import "./helpers/ts-resolver.mjs"
// Synthetic data; no real database, HTTP or ATI requests.
import test from "node:test"
import assert from "node:assert/strict"
const { independentOrderContact, historicalAtiContact } = await import("../lib/ati/contact-policy.ts")
import { registerHooks } from "node:module"
// This test exercises the default-OFF path; accidental DB access is an error.
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "@/lib/prisma")
      return next(
        "data:text/javascript," +
          encodeURIComponent('export const prisma=new Proxy({}, {get(){throw Error("unexpected database access")}})'),
        ctx
      )
    return next(spec, ctx)
  },
})
const { resolveRoutePhones } = await import("../lib/routing/contactable.ts")
const synthetic = "+70000000001"
test("legacy ATI cache and editable order source have unknown provenance", async () => {
  assert.equal(historicalAtiContact(), null)
  assert.equal(independentOrderContact({ source: "ATI", atiCacheId: "cache-A", clientContact: synthetic }), null)
  assert.equal(independentOrderContact({ source: "ATI", atiCacheId: null, clientContact: synthetic }), null)
  assert.equal(independentOrderContact({ source: "manual", atiCacheId: "cache-A", clientContact: synthetic }), null)
  assert.equal(independentOrderContact({ source: "manual", atiCacheId: null, clientContact: synthetic }), null)
  assert.equal(independentOrderContact({ clientContact: synthetic }), null)
  const result = await resolveRoutePhones(
    "A",
    [{ atiLoadId: "external", firmId: "firm", firmName: null, contactPhone: synthetic }],
    [
      { id: "manual", source: "manual", clientId: null, clientName: null, clientContact: synthetic, atiCacheId: null },
      {
        id: "imported",
        source: "ATI",
        clientId: null,
        clientName: null,
        clientContact: synthetic,
        atiCacheId: "cache-A",
      },
    ],
    [{ id: "cache-A", firmId: "firm", contactPhone: synthetic }]
  )
  assert.equal(result.has("manual"), false)
  assert.equal(result.has("external"), false)
  assert.equal(result.has("imported"), false)
})
