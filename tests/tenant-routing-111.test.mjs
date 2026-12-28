// Tests real API handlers with a synthetic session, NextResponse and a small
// Prisma double; this is not a signed-session, Next.js or real-database test.
import test, { beforeEach } from "node:test"
import assert from "node:assert/strict"
import { registerHooks, stripTypeScriptTypes } from "node:module"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { pathToFileURL } from "node:url"
import path from "node:path"
const root = process.cwd()
const stubs = {
  "next/server": `export class NextRequest {} export class NextResponse { static json(body, options={}) { return {body, status:options.status ?? 200, async json(){return body}} } }`,
  "@/lib/api-auth": `export async function requireStaffAuth(){return {user:globalThis.__routingTenantAuth.value.user}}`,
  "@/lib/routing/service": `export async function planForOrganisation(input){globalThis.__planInput=input; return {readiness:{blockers:[]},summary:{},plan:null}}`,
  "@/lib/prisma": `export const prisma=globalThis.__routingTenantPrisma`,
  "@/lib/auth/session": `export async function requireStaff(){return globalThis.__routingTenantAuth}`,
  "@/lib/routes/optimizer": `export function normalizeCity(s){return String(s??'').toLowerCase().trim()}`,
  "@/lib/eta/osrm-client": `export function haversineDistance(){return 100}`,
  "@/lib/routing/expected-quote": `export const matchesExpectedQuote=()=>true`,
  "@/lib/routes/crew-conflict": `export const routeCrewConflict=()=>null; export const routeCrewConflictMessage=()=>''`,
  "@/lib/routing/geo/address": `export const cityKey=(v)=>v`,
  "@/lib/routing/manual": `export const estimateManualRoute=()=>{throw Error('not used')}`,
  "@/lib/routing/expected-points": `export const matchesExpectedPoints=()=>true`,
  "@/lib/fleet/fuel-audit": `export const factFuelLiters=()=>null; export const fuelAuditDiffPct=()=>null; export const fuelAuditFlag=()=>null`,
  "@/lib/fleet/fuel": `export const estimateFuelL=()=>null`,
  "@/lib/routes/economics": `export const fuelPriceRubPerL=()=>null; export const legEconomics=()=>null; export const routeEconomics=()=>null`,
  "@/lib/fleet/assignment": `export const findVehicleOccupant=async()=>null; export const linkDriverToVehicle=async()=>{}`,
  "@/lib/routes/notify-driver": `export const notifyDriverRouteAssigned=async()=>{}`,
  "@/lib/notifications/create": `export const deliverNotificationPush=async()=>{}`,
  "@/lib/routes/model": `export const ROUTE_STATUSES=['planned','active','completed','cancelled']; export const buildRouteName=()=>''; export const deriveRouteStatus=()=>''; export const isRouteStatus=()=>true; export const summarizeRoute=()=>({revenue:0})`,
  "@/lib/routes/service": `export const routeOrdersOrderBy={}; export const serializeRoute=(v)=>({id:v.id})`,
  "@/lib/routes/date-range": `export const parseDateParam=()=>({ok:true,value:null}); export const routePeriodWhere=()=>null`,
  "@/lib/sentry": `export const captureRouteError=()=>{}`,
  "@/lib/orders/stages": `export const CLOSED_ORDER_STATUSES=['completed']; export const canChangeOrderStatus=()=>true; export const isOrderRouteable=()=>true; export const normalizeOrderStatus=(s)=>s; export const orderStatusLabel=(s)=>s; export const orderStageOf=(s)=>s; export const NEGOTIATION_KIND_LABELS={}; export const isNegotiationKind=()=>true`,
  "@/lib/clients/service": `export const ensureOrderClient=async()=>null`,
  "@/lib/audit": `export const logAudit=async()=>{}`,
  "@/lib/rate-limiter": `export const getClientIp=()=>null`,
  "@/lib/documents/dispatch": `export const DISPATCH_KIND='dispatch'; export const DISPATCH_CANCEL_KIND='cancel'`,
  "@/lib/ati/contacts": `export class AtiContactError extends Error{}; export const fetchFirmContacts=()=>{throw Error('network forbidden')}`,
  "@/lib/ati/connection": `export const getActiveAtiToken=()=>{throw Error('network forbidden')}`,
}
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (stubs[specifier]) return nextResolve(`data:text/javascript,${encodeURIComponent(stubs[specifier])}`, context)
    if (specifier.startsWith("@/")) specifier = pathToFileURL(path.join(root, specifier.slice(2))).href
    try {
      return nextResolve(specifier, context)
    } catch (error) {
      if ((specifier.startsWith(".") || specifier.startsWith("file:")) && !path.extname(specifier)) {
        try {
          return nextResolve(`${specifier}.ts`, context)
        } catch {}
      }
      throw error
    }
  },
  load(url, context, nextLoad) {
    if (url.endsWith("/lib/routing/prepare-orders.ts"))
      return {
        format: "module",
        shortCircuit: true,
        source: stripTypeScriptTypes(readFileSync(fileURLToPath(url), "utf8"), { mode: "transform", sourceUrl: url }),
      }
    return nextLoad(url, context)
  },
})
globalThis.fetch = async () => {
  throw Error("network forbidden")
}
const state = { cache: [], routes: [], orders: [], vehicles: [], drivers: [], queries: [] }
function match(row, where = {}) {
  return Object.entries(where).every(([key, v]) => {
    if (key === "orders") return true
    if (v && typeof v === "object" && !Array.isArray(v)) {
      if ("in" in v) return v.in.includes(row[key])
      if ("notIn" in v) return !v.notIn.includes(row[key])
      if ("not" in v) return row[key] !== v.not
      return true
    }
    return row[key] === v
  })
}
function select(row, fields) {
  if (!fields) return { ...row }
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([, v]) => v === true)
      .map(([k]) => [k, row[k]])
  )
}
function model(name, key) {
  return {
    async findMany(args = {}) {
      state.queries.push({ name, args })
      return state[key].filter((r) => match(r, args.where)).map((r) => select(r, args.select))
    },
    async findUnique(args = {}) {
      return this.findFirst(args)
    },
    async findFirst(args = {}) {
      state.queries.push({ name, args })
      const r = state[key].find((r) => match(r, args.where))
      return r ? select(r, args.select) : null
    },
    async count(args = {}) {
      return state[key].filter((r) => match(r, args.where)).length
    },
    async updateMany() {
      return { count: 1 }
    },
    async create({ data }) {
      const row = { ...data, id: `created-${key}-${state[key].length}` }
      state[key].push(row)
      return row
    },
    async update({ where, data }) {
      const row = state[key].find((r) => r.id === where.id)
      Object.assign(row, data)
      return row
    },
  }
}
globalThis.__routingTenantPrisma = {
  atiCache: model("atiCache", "cache"),
  route: model("route", "routes"),
  order: model("order", "orders"),
  vehicle: model("vehicle", "vehicles"),
  driver: model("driver", "drivers"),
  fleetSettings: {
    async findFirst({ where }) {
      return where.organizationId ? { baseAddress: "москва", baseLat: null, baseLng: null } : null
    },
  },
}
globalThis.__routingTenantPrisma.orderNegotiation = { create: async () => ({}) }
globalThis.__routingTenantPrisma.$transaction = async (fn) => fn(globalThis.__routingTenantPrisma)
const { GET: list, POST: create } = await import("../app/api/routes/route.ts")
const { GET: backhaul } = await import("../app/api/routes/[routeId]/backhaul/route.ts")
const { POST: contacts } = await import("../app/api/ati/loads/contacts/route.ts")
const { POST: fromCache } = await import("../app/api/orders/from-cache/route.ts")
const { GET: negotiations } = await import("../app/api/orders/[id]/negotiation/route.ts")
const { POST: plan } = await import("../app/api/logist/routing/plan/route.ts")
const { prepareOrders, PreparationError } = await import("../lib/routing/prepare-orders.ts")
const request = (body = {}) => ({ url: "https://invalid.test/api/routes", json: async () => body })
const setOrg = (organizationId) =>
  (globalThis.__routingTenantAuth = {
    ok: true,
    value: { kind: "staff", user: { id: "user", role: "logist", organizationId } },
  })
const route = (organizationId) => ({
  id: `route-${organizationId}`,
  organizationId,
  status: "planned",
  orders: [
    {
      id: `order-${organizationId}`,
      routeTo: "тула",
      routeSequence: 1,
      distance: 100,
      weight: 1,
      price: 1,
      status: "agreed",
    },
  ],
  events: [],
  driver: null,
  vehicle: null,
  expenses: [],
})
const load = (id, organizationId, price) => ({
  id,
  organizationId,
  atiLoadId: "same",
  status: "new",
  loadingDate: new Date("2026-10-23T00:00:00Z"),
  routeFrom: "тула",
  routeTo: "москва",
  distance: 100,
  weight: 1,
  price,
  cargoType: "x",
  contactPhone: "79000000000",
  rawJson: "{}",
})
beforeEach(() => {
  state.cache = [load("load-a", "a", 111), load("load-b", "b", 222), load("load-null", null, 333)]
  state.routes = [route("a"), route("b")]
  state.orders = []
  state.vehicles = []
  state.drivers = []
  state.queries = []
  setOrg("a")
})
const byRoute = (id) => backhaul(request(), { params: Promise.resolve({ routeId: id }) })
test("A backhaul returns only A even with same routes, dates and external ID", async () => {
  const res = await byRoute("route-a")
  assert.equal(res.status, 200)
  assert.deepEqual(
    res.body.candidates.map((v) => v.id),
    ["load-a"]
  )
})
test("B backhaul returns only B", async () => {
  setOrg("b")
  const res = await byRoute("route-b")
  assert.deepEqual(
    res.body.candidates.map((v) => v.id),
    ["load-b"]
  )
})
test("list counts only same-organisation backhaul candidates", async () => {
  const res = await list(request())
  assert.equal(res.status, 200)
  assert.equal(res.body.routes[0].backhaul.candidatesCount, 1)
})
test("backhaul rejects foreign route ID", async () => {
  const res = await byRoute("route-b")
  assert.equal(res.status, 404)
})
test("missing organisation rejects list and backhaul before queries", async () => {
  setOrg(null)
  assert.equal((await list(request())).status, 403)
  assert.equal((await byRoute("route-a")).status, 403)
  assert.equal(state.queries.length, 0)
})
test("contacts cannot read or edit foreign record", async () => {
  assert.equal((await contacts(request({ cacheId: "load-b" }))).status, 404)
  assert.equal((await contacts(request({ cacheId: "load-b", manualPhone: "+79001234567" }))).status, 404)
})
test("historical cached contact is not returned without current ATI verification", async () => {
  const res = await contacts(request({ cacheId: "load-a" }))
  assert.equal(res.status, 422)
  assert.equal(res.body.phone, undefined)
})
test("route creation rejects foreign order ID", async () => {
  state.orders = [{ id: "foreign-order", organizationId: "b" }]
  const res = await create(request({ orderIds: ["foreign-order"] }))
  assert.equal(res.status, 404)
})
test("route creation rejects foreign vehicle ID", async () => {
  state.vehicles = [{ id: "foreign-vehicle", organizationId: "b" }]
  const res = await create(request({ orderIds: ["x"], vehicleId: "foreign-vehicle" }))
  assert.equal(res.status, 404)
})
test("route creation rejects foreign driver ID", async () => {
  state.drivers = [{ id: "foreign-driver", organizationId: "b" }]
  const res = await create(request({ orderIds: ["x"], driverId: "foreign-driver" }))
  assert.equal(res.status, 404)
})
test("route creation rejects a foreign cache ID in new payload", async () => {
  const res = await create(
    request({
      orders: [
        {
          atiCacheId: "load-b",
          routeFrom: "тула",
          routeTo: "москва",
          distance: 100,
          weight: 1,
          price: 1,
          cargo: "test",
        },
      ],
    })
  )
  assert.equal(res.status, 404)
})
test("route creation rejects a legacy null-organisation cache ID", async () => {
  const res = await create(
    request({
      orders: [
        {
          atiCacheId: "load-null",
          routeFrom: "тула",
          routeTo: "москва",
          distance: 100,
          weight: 1,
          price: 1,
          cargo: "test",
        },
      ],
    })
  )
  assert.equal(res.status, 404)
})

test("backhaul does not return foreign cache price or null-tenant record", async () => {
  const res = await byRoute("route-a")
  assert.deepEqual(
    res.body.candidates.map((v) => v.price),
    [111]
  )
  assert.ok(!JSON.stringify(res.body).includes("load-b"))
})

test("route creation refuses direct cache conversion even for its own tenant", async () => {
  const res = await create(
    request({
      orders: [
        {
          atiCacheId: "load-a",
          routeFrom: "тула",
          routeTo: "москва",
          distance: 100,
          weight: 1,
          price: 1,
          cargo: "test",
        },
      ],
    })
  )
  assert.equal(res.status, 409)
  assert.equal(res.body.code, "confirmation_required")
  assert.equal(state.orders.length, 0)
})

test("existing own order can outlive its deleted cache row", async () => {
  state.orders.push({
    id: "historic-a",
    organizationId: "a",
    atiCacheId: "deleted-cache",
    status: "agreed",
    routeId: null,
  })
  const res = await create(
    request({
      orders: [
        {
          atiCacheId: "deleted-cache",
          routeFrom: "тула",
          routeTo: "москва",
          distance: 100,
          weight: 1,
          price: 1,
          cargo: "test",
        },
      ],
    })
  )
  assert.equal(res.status, 200)
  assert.equal(state.orders.length, 1)
})

test("plan uses session organisation rather than client input", async () => {
  const response = await plan(
    request({
      organizationId: "b",
      organisationId: "b",
      selectedIds: ["same"],
      keepIds: ["same"],
      excludeIds: ["other"],
      bodyOverrideIds: ["same"],
      agreedPrices: [{ id: "same", amount: 123 }],
    })
  )
  assert.equal(response.status, 200)
  assert.equal(globalThis.__planInput.organisationId, "a")
  assert.deepEqual(globalThis.__planInput.selectedIds, ["same"])
  assert.deepEqual(globalThis.__planInput.agreedPrices, [{ id: "same", amount: 123 }])
})

test("prepareOrders rejects foreign and null-organisation cache rows", async () => {
  const input = (id) => ({
    organizationId: "a",
    userId: "u",
    userName: null,
    userEmail: null,
    ip: null,
    items: [{ source: "cache", id, agreedPrice: 100 }],
  })
  for (const id of ["load-b", "load-null"])
    await assert.rejects(
      () => prepareOrders(globalThis.__routingTenantPrisma, input(id)),
      (e) => e instanceof PreparationError && e.code === "load_unavailable"
    )
})

test("conversion to own order rejects foreign and legacy-null cache ids", async () => {
  for (const cacheId of ["load-b", "load-null"]) assert.equal((await fromCache(request({ cacheId }))).status, 404)
  assert.equal(state.orders.length, 0)
})

test("negotiation history rejects a foreign order ID", async () => {
  state.orders.push({ id: "foreign-order", organizationId: "b" })
  const res = await negotiations(request(), { params: Promise.resolve({ id: "foreign-order" }) })
  assert.equal(res.status, 404)
})

test("plan rejects malformed selectedIds and keeps an explicit empty selection", async () => {
  for (const selectedIds of [null, "bad", ["good", null], [""], ["  "], Array(301).fill("x")]) {
    globalThis.__planInput = undefined
    const response = await plan(request({ selectedIds }))
    assert.equal(response.status, 400)
    assert.equal(globalThis.__planInput, undefined)
  }
  const response = await plan(request({ selectedIds: [] }))
  assert.equal(response.status, 200)
  assert.deepEqual(globalThis.__planInput.selectedIds, [])
})

test("direct route does not attach a cached order already assigned elsewhere", async () => {
  state.orders = [
    {
      id: "own-a",
      organizationId: "a",
      atiCacheId: "load-a",
      status: "agreed",
      routeId: null,
      archivedAt: null,
      assignedDriverId: null,
      assignedVehicleId: "busy",
      routeFrom: "тула",
      routeTo: "москва",
      distance: 100,
      weight: 1,
      price: 100,
    },
  ]
  const res = await create(
    request({
      orders: [
        {
          atiCacheId: "load-a",
          routeFrom: "тула",
          routeTo: "москва",
          distance: 100,
          weight: 1,
          price: 100,
          cargo: "test",
        },
      ],
    })
  )
  assert.equal(res.status, 409)
  assert.equal(state.routes.length, 2)
})
test("direct route rejects archived standalone order", async () => {
  state.orders = [
    {
      id: "own-a",
      organizationId: "a",
      status: "agreed",
      routeId: null,
      archivedAt: new Date(),
      assignedDriverId: null,
      assignedVehicleId: null,
      routeFrom: "тула",
      routeTo: "москва",
      distance: 100,
      weight: 1,
      price: 100,
    },
  ]
  const res = await create(request({ orderIds: ["own-a"] }))
  assert.equal(res.status, 409)
  assert.equal(state.routes.length, 2)
})
