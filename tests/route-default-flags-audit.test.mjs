import "./helpers/ts-resolver.mjs"
// Offline audit with synthetic auth, NextResponse and Prisma double; no DB/HTTP.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { readFileSync, readdirSync } from "node:fs"
import { pathToFileURL } from "node:url"
import path from "node:path"
import ts from "typescript"

const flags = [
  "ROUTE_MANUAL_IMPORT",
  "ROUTE_PRELIMINARY_MODE",
  "ROUTE_COMMERCIAL_MODE",
  "ROUTE_ORG_CACHE_DISCOVERY",
  "ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY",
  "ROUTE_LABOUR_ADVISORY",
  "ROUTE_LABOUR_ENFORCE",
  "ROUTE_MANUAL_ORDER_CONTACTS",
  "ATI_BOARDS_OBSERVATIONS",
  "NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE",
  "NEXT_PUBLIC_ROUTE_COMMERCIAL_MODE",
  "NEXT_PUBLIC_ROUTE_ORG_CACHE_DISCOVERY",
]
const saved = Object.fromEntries(flags.map((k) => [k, process.env[k]]))
for (const k of flags) delete process.env[k]
test.after(() => {
  for (const k of flags)
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
})
let dbReads = 0
globalThis.__flagAuditDb = new Proxy(
  {},
  {
    get(_target, key) {
      dbReads++
      throw Error("unexpected DB: " + String(key))
    },
  }
)
const stubs = {
  "next/server": `export class NextRequest{};export class NextResponse{static json(body,o={}){return {body,status:o.status??200}}}`,
  "@/lib/api-auth": `export async function requireStaffAuth(){return {user:{id:'u',role:'logist',organizationId:'a'}}}`,
  "@/lib/prisma": `export const prisma=globalThis.__flagAuditDb`,
  "@/lib/routing/service": `export async function planForOrganisation(input){globalThis.__flagAuditInput=input;return {readiness:{blockers:[]},summary:{},plan:null}}`,
  "@/lib/sentry": `export function captureRouteError(){}`,
}
registerHooks({
  resolve(s, c, next) {
    if (stubs[s]) return next("data:text/javascript," + encodeURIComponent(stubs[s]), c)
    if (s.startsWith("@/")) s = pathToFileURL(path.join(process.cwd(), s.slice(2))).href
    return next(s, c)
  },
})
globalThis.fetch = async () => {
  throw Error("network forbidden")
}
const { POST } = await import("../app/api/logist/routing/plan/route.ts")
const { GET, PUT } = await import("../app/api/orders/[id]/manual-contact/route.ts")
const { resolveRoutePhones } = await import("../lib/routing/contactable.ts")
const { requireDiscoveryScope, discoverCandidates } = await import("../lib/routing/candidate-discovery.ts")
const { saveBoardObservations } = await import("../lib/ati/boards-observation.ts")
const req = (body) => ({ json: async () => body }),
  ctx = { params: Promise.resolve({ id: "synthetic" }) }

test("without flags public feature gates reject opt-in and avoid new-table reads", async () => {
  assert.equal((await POST(req({ selectedIds: [], preliminaryMode: true }))).status, 409)
  assert.equal((await POST(req({ selectedIds: [], candidateScope: "ORG_CACHE_DISCOVERY" }))).status, 409)
  assert.equal((await POST(req({ selectedIds: [], commercialMode: true }))).status, 200)
  assert.equal(globalThis.__flagAuditInput.commercialMode, false)
  assert.equal((await GET(req(), ctx)).status, 409)
  assert.equal((await PUT(req({ phone: "synthetic" }), ctx)).status, 409)
  assert.equal(
    (
      await resolveRoutePhones(
        "a",
        [],
        [{ id: "own", source: "ATI", clientId: null, clientName: null, clientContact: "", atiCacheId: null }],
        []
      )
    ).size,
    0
  )
  await assert.rejects(requireDiscoveryScope("a", new Date()), /candidate_scope_disabled/)
  await assert.rejects(
    saveBoardObservations({ organizationId: "a", connectionGeneration: "x", startedAt: new Date(), loads: [{}] }),
    /boards_observations_disabled/
  )
  assert.equal(dbReads, 0)
})

test("source has explicit opt-in for labour and public UI flags", () => {
  const service = readFileSync("lib/routing/service.ts", "utf8"),
    ui = readFileSync("app/lm/routes/assistant/page.tsx", "utf8")
  for (const flag of ["ROUTE_LABOUR_ADVISORY", "ROUTE_LABOUR_ENFORCE"])
    assert.match(service, new RegExp(`process\\.env\\.${flag} === "1"`))
  for (const flag of [
    "NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE",
    "NEXT_PUBLIC_ROUTE_COMMERCIAL_MODE",
    "NEXT_PUBLIC_ROUTE_ORG_CACHE_DISCOVERY",
  ])
    assert.match(ui, new RegExp(`process\\.env\\.${flag} === "1"`))
})

test("direct discovery fails closed without flags or an authenticated scope", async () => {
  dbReads = 0
  const result = await discoverCandidates(
    { organizationId: "a", generation: "g", scopeId: "s", firmId: "f", contactId: "c" },
    ["x"],
    [],
    new Date(),
    10,
    new Date()
  )
  assert.equal(result.reason, "candidate_scope_disabled")
  assert.deepEqual(result.observations, [])
  assert.equal(dbReads, 0)
})
test("missing scope is rejected before DB even when flags are enabled", async () => {
  const keys = [
    "NODE_ENV",
    "ROUTE_PRELIMINARY_MODE",
    "ROUTE_ORG_CACHE_DISCOVERY",
    "ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY",
    "ATI_BOARDS_OBSERVATIONS",
  ]
  const previous = Object.fromEntries(keys.map((k) => [k, process.env[k]]))
  try {
    Object.assign(process.env, {
      NODE_ENV: "test",
      ROUTE_PRELIMINARY_MODE: "1",
      ROUTE_ORG_CACHE_DISCOVERY: "1",
      ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY: "1",
      ATI_BOARDS_OBSERVATIONS: "1",
    })
    dbReads = 0
    const result = await discoverCandidates(null, ["x"], [], new Date(), 10, new Date())
    assert.equal(result.reason, "candidate_scope_unverified")
    assert.deepEqual(result.observations, [])
    assert.equal(dbReads, 0)
  } finally {
    for (const k of keys)
      if (previous[k] === undefined) delete process.env[k]
      else process.env[k] = previous[k]
  }
})

test("all new-table callsites are enumerated with their feature gates", () => {
  const names = new Set(["externalLoadObservation", "atiBoardsAccessScope", "manualOrderContact"]),
    found = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(p)
      else if (/\.(?:tsx?|[cm]?js)$/.test(p)) {
        const source = ts.createSourceFile(
          p,
          readFileSync(p, "utf8"),
          ts.ScriptTarget.Latest,
          true,
          p.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
        )
        const visit = (node) => {
          let model = null
          if (ts.isPropertyAccessExpression(node) && names.has(node.name.text)) model = node.name.text
          if (
            ts.isElementAccessExpression(node) &&
            ts.isStringLiteralLike(node.argumentExpression) &&
            names.has(node.argumentExpression.text)
          )
            model = node.argumentExpression.text
          if (ts.isBindingElement(node) && names.has((node.propertyName ?? node.name).getText(source)))
            found.push(`${p}:destructured-model`)
          if (model) {
            const parent = node.parent
            const operation = ts.isPropertyAccessExpression(parent)
              ? parent.name.text
              : ts.isElementAccessExpression(parent) && ts.isStringLiteralLike(parent.argumentExpression)
                ? parent.argumentExpression.text
                : "unlisted-alias"
            found.push(`${p}:${model}.${operation}`)
          }
          ts.forEachChild(node, visit)
        }
        visit(source)
      }
    }
  }
  walk("app")
  walk("lib")
  walk("scripts")
  assert.deepEqual(
    found.sort(),
    [
      "app/api/orders/[id]/manual-contact/route.ts:manualOrderContact.findUnique",
      "app/api/orders/[id]/manual-contact/route.ts:manualOrderContact.upsert",
      "lib/ati/boards-observation.ts:atiBoardsAccessScope.findFirst",
      "lib/ati/boards-observation.ts:atiBoardsAccessScope.findFirst",
      "lib/ati/boards-observation.ts:atiBoardsAccessScope.updateMany",
      "lib/ati/boards-observation.ts:externalLoadObservation.createMany",
      "lib/ati/boards-observation.ts:externalLoadObservation.findMany",
      "lib/routing/candidate-discovery.ts:atiBoardsAccessScope.findFirst",
      "lib/routing/candidate-discovery.ts:externalLoadObservation.findMany",
      "lib/routing/candidate-discovery.ts:externalLoadObservation.findMany",
      "lib/routing/candidate-discovery.ts:externalLoadObservation.findMany",
      "lib/routing/candidate-discovery.ts:externalLoadObservation.groupBy",
      "lib/routing/contactable.ts:manualOrderContact.findMany",
      // v18: explicitly guarded disposable-DB-only integration probe.
      "scripts/real-env-observation-v18.mjs:atiBoardsAccessScope.create",
      "scripts/real-env-observation-v18.mjs:externalLoadObservation.count",
      "scripts/real-env-observation-v18.mjs:externalLoadObservation.count",
      "scripts/real-env-observation-v18.mjs:externalLoadObservation.count",
      "scripts/real-env-observation-v18.mjs:externalLoadObservation.count",
    ].sort()
  )
  const file = (p) => readFileSync(p, "utf8")
  assert.match(file("scripts/real-env-observation-v18.mjs"), /validateOldSchemaTarget/)
  assert.match(file("scripts/real-env-observation-v18.mjs"), /scratch_old_branch/)
  assert.match(file("scripts/real-env-observation-v18.mjs"), /scratch_new_tables/)
  assert.match(file("scripts/real-env-observation-v18.mjs"), /process\s*\.\s*env\s*\.\s*NODE_ENV\s*!==\s*['"]test['"]/)
  assert.match(file("lib/ati/boards-observation.ts"), /ATI_BOARDS_OBSERVATIONS !== "1"/)
  assert.match(file("lib/routing/candidate-discovery.ts"), /await requireDiscoveryScope\(scope\.organizationId/)
  assert.match(file("lib/routing/contactable.ts"), /ROUTE_MANUAL_ORDER_CONTACTS === "1"/)
  assert.match(file("app/api/orders/[id]/manual-contact/route.ts"), /ROUTE_MANUAL_ORDER_CONTACTS !== "1"/)
})
