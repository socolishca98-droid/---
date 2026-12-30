// Real PostgreSQL contact fixture. In regular CI it is skipped; only the
// explicitly guarded disposable scratch_test workflow is allowed to enable it.
import { randomBytes, randomUUID } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import { inspect } from "node:util"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { extractPhones } from "@/lib/clients/normalize"
import { STAFF_COOKIE, DRIVER_COOKIE } from "@/lib/auth/constants"
import { buildTokenPayload, signSessionToken } from "@/lib/auth/token"

const enabled = process.env.V28_CONTACT_DB === "1"
const markerA = "+79992287101"
const markerB = "+79992287202"
const allowedPhone = "+79992287303"
const markerC = "+79992287606"
const markerD = "+79992287707"
const markers = [markerA, markerB, markerC, markerD]
const prefix = `v28-${randomUUID()}`
const orgId = (side: string) => `${prefix}-org-${side}`
const recordId = (kind: string, side: string) => `${prefix}-${kind}-${side}`

// Fail closed for binary formats whose internal text cannot be inspected here.
// Extend with a real parser before claiming coverage for PDF/zip/other binaries.
async function inspectResponse(response: Response, expectedStatus = 200) {
  expect(response.status).toBe(expectedStatus)
  const contentType = response.headers.get("content-type") ?? ""
  expect(contentType, "unsupported or opaque response format").toMatch(
    /^(?:text\/|application\/(?:[\w.-]+\+)?(?:json|xml)(?:;|$)|application\/javascript(?:;|$))/i
  )
  const bytes = Buffer.from(await response.arrayBuffer())
  const text = bytes.toString("utf8")
  const variants = [text, bytes.toString("utf16le"), JSON.stringify([...response.headers])]
  const collectStrings = (value: unknown) => {
    if (typeof value === "string") variants.push(value)
    else if (Array.isArray(value)) value.forEach(collectStrings)
    else if (value && typeof value === "object") Object.values(value).forEach(collectStrings)
  }
  try {
    collectStrings(JSON.parse(text))
  } catch {
    /* text and HTML need not be JSON */
  }
  try {
    variants.push(decodeURIComponent(text))
  } catch {
    /* not URI encoded */
  }
  variants.push(
    text.replace(/&#(\d+);/g, (_, digits: string) => String.fromCodePoint(Number(digits))).replace(/&plus;/gi, "+")
  )
  for (const variant of variants) {
    const phones = extractPhones(variant)
    for (const marker of markers) expect(phones, `marker in response or headers (${contentType})`).not.toContain(marker)
  }
  return text
}

async function inspectForbidden(response: Response) {
  // Both denial statuses are explicitly permitted, but the response must not
  // contain fixture data, a contact marker, or an unexpected payload field.
  const status = response.status
  const text = await inspectResponse(response, status)
  expect([401, 403]).toContain(status)
  const body = JSON.parse(text)
  expect(body.success).toBe(false)
  expect(Object.keys(body).every((key) => ["success", "error", "code"].includes(key))).toBe(true)
  expect(text).not.toContain(prefix)
}

// Fail closed when a modified field contains a marker, even if the old field
// also contained it: a set-of-phones comparison cannot detect copied duplicates.
function markerWrites(after: unknown, before: unknown, path = "record"): string[] {
  if (typeof after === "string") {
    if (after === before) return []
    return markers.some((marker) => extractPhones(after).includes(marker)) ? [path] : []
  }
  if (!after || typeof after !== "object" || after instanceof Date) return []
  const oldObject = before && typeof before === "object" ? (before as Record<string, unknown>) : {}
  return Object.entries(after).flatMap(([key, child]) => markerWrites(child, oldObject[key], `${path}.${key}`))
}

function checkTarget() {
  const url = new URL(process.env.DATABASE_URL ?? "postgresql://invalid/invalid")
  if (
    process.env.CI !== "true" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !["postgresql:", "postgres:"].includes(url.protocol) ||
    url.pathname !== "/scratch_test" ||
    (process.env.DIRECT_URL && process.env.DIRECT_URL !== process.env.DATABASE_URL)
  )
    throw new Error("v28 fixture requires the isolated CI scratch_test PostgreSQL on loopback")
}

const databaseSuite = enabled ? describe : describe.skip
databaseSuite("v28: real PostgreSQL contact marker fixture", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let db: any
  let ordersGet: typeof import("@/app/api/orders/route").GET
  let orderPatch: typeof import("@/app/api/orders/[id]/route").PATCH
  let documentsGet: typeof import("@/app/api/routes/[routeId]/documents/route").GET
  let negotiationGet: typeof import("@/app/api/orders/[id]/negotiation/route").GET
  let eventsGet: typeof import("@/app/api/routes/[routeId]/events/route").GET
  let notificationsGet: typeof import("@/app/api/notifications/route").GET
  let clientsGet: typeof import("@/app/api/clients/route").GET
  const queries: string[] = []
  const passed = new Map<string, Set<string>>()
  const rejected = new Map<string, Set<string>>()
  const associationPassed = new Set<string>()
  const scalingPassed = new Set<string>()
  const cookies = new Map<string, string>()
  const deadline = new Date(Date.now() + 86400000)

  // Compare created rows rather than rejecting pre-existing historical fixture
  // markers. These are the contact/history/notification models exercised by
  // the currently registered GET handlers; other side effects remain open.
  async function snapshotRows(organizationId: string) {
    const delegates = [
      "order",
      "client",
      "atiCache",
      "route",
      "orderNegotiation",
      "notification",
      "routeEvent",
      "manualRoutePlan",
    ] as const
    const rows = await Promise.all(
      delegates.map(async (name) => [name, await db[name].findMany({ where: { organizationId } })] as const)
    )
    return new Map(
      rows.map(([name, values]) => [
        name,
        new Map(
          values.map((value: { id?: string; routeId?: string }) => {
            const id = name === "manualRoutePlan" ? value.routeId : value.id
            if (!id) throw new Error(`Missing ${name} record key`)
            return [id, value]
          })
        ),
      ])
    )
  }
  async function assertNoNewMarkerRows(organizationId: string, before: Awaited<ReturnType<typeof snapshotRows>>) {
    const after = await snapshotRows(organizationId)
    for (const [model, values] of after) {
      const old = before.get(model)
      for (const [id, value] of values) {
        const previous = old?.get(id)
        if (!previous) {
          for (const marker of markers)
            expect(extractPhones(JSON.stringify(value)), `marker in new ${model} record`).not.toContain(marker)
          continue
        }
        expect(markerWrites(value, previous, `${model}.${String(id)}`), "marker in modified record").toEqual([])
      }
    }
  }

  beforeAll(async () => {
    checkTarget()
    process.env.AUTH_SECRET = randomBytes(32).toString("hex")
    const { PrismaClient } = await import("@prisma/client")
    db = new PrismaClient({ log: [{ emit: "event", level: "query" }] })
    db.$on("query", (event: { query: string }) => {
      queries.push(event.query)
    })
    // Only the Prisma transport is redirected to the real client: handlers,
    // session verification, and document generation remain the actual code.
    vi.doMock("@/lib/prisma", () => ({ prisma: db }))
    vi.doMock("server-only", () => ({}))
    ;({ GET: ordersGet } = await import("@/app/api/orders/route"))
    ;({ PATCH: orderPatch } = await import("@/app/api/orders/[id]/route"))
    ;({ GET: documentsGet } = await import("@/app/api/routes/[routeId]/documents/route"))
    ;({ GET: negotiationGet } = await import("@/app/api/orders/[id]/negotiation/route"))
    ;({ GET: eventsGet } = await import("@/app/api/routes/[routeId]/events/route"))
    ;({ GET: notificationsGet } = await import("@/app/api/notifications/route"))
    ;({ GET: clientsGet } = await import("@/app/api/clients/route"))

    for (const side of ["a", "b"]) {
      const organizationId = orgId(side)
      const marker = side === "a" ? markerA : markerB
      await db.organization.create({ data: { id: organizationId, name: `Fixture ${side}` } })
      await db.vehicle.create({
        data: {
          id: recordId("vehicle", side),
          organizationId,
          plate: `${side}${prefix.slice(-8)}`,
          type: "тент",
          capacity: 10000,
        },
      })
      await db.driver.create({
        data: {
          id: recordId("driver", side),
          organizationId,
          name: `Driver ${side}`,
          phone: side === "a" ? "+79992287404" : "+79992287505",
          vehicleId: recordId("vehicle", side),
        },
      })
      for (const role of ["admin", "logist", "driver"] as const) {
        const userId = recordId(role, side),
          sessionId = recordId(`session-${role}`, side)
        const driverId = role === "driver" ? recordId("driver", side) : null
        await db.user.create({
          data: {
            id: userId,
            organizationId,
            name: `${role} ${side}`,
            email: `${userId}@example.invalid`,
            passwordHash: "x",
            passwordSalt: "x",
            role,
            status: "active",
            driverId,
          },
        })
        await db.session.create({ data: { id: sessionId, userId, role, expiresAt: deadline } })
        const kind = role === "driver" ? "driver" : "staff"
        const token = await signSessionToken(
          buildTokenPayload({ userId, role, kind, sessionId, ttlMs: 3600000, driverId })
        )
        cookies.set(`${side}-${role}`, `${kind === "driver" ? DRIVER_COOKIE : STAFF_COOKIE}=${token}`)
      }
      await db.client.create({
        data: {
          id: recordId("client", side),
          organizationId,
          name: `Client ${side}`,
          nameKey: `client-${side}-${prefix}`,
          phone: allowedPhone,
        },
      })
      await db.atiCache.create({
        data: {
          id: recordId("cache", side),
          organizationId,
          atiLoadId: recordId("load", side),
          routeFrom: "Ярославль",
          routeTo: "Москва",
          contactPhone: marker,
          expiresAt: deadline,
        },
      })
      await db.route.create({
        data: {
          id: recordId("route", side),
          organizationId,
          driverId: recordId("driver", side),
          vehicleId: recordId("vehicle", side),
          name: `Route ${side}`,
          notes: `Диспетчер: ${marker}`,
        },
      })
      await db.order.create({
        data: {
          id: recordId("order", side),
          organizationId,
          source: "ATI",
          atiCacheId: recordId("cache", side),
          routeId: recordId("route", side),
          assignedDriverId: recordId("driver", side),
          assignedVehicleId: recordId("vehicle", side),
          clientId: recordId("client", side),
          clientName: `Client ${side}`,
          clientContact: marker.replace("+7", "8 "),
          requirements: `Позвонить ${marker}`,
          routeFrom: "Ярославль",
          routeTo: "Москва",
          distance: 300,
          weight: 1000,
          cargoType: "Fixture cargo",
          status: "in_route",
          price: 25000,
          isPaid: true,
        },
      })
      await db.orderNegotiation.create({
        data: { organizationId, orderId: recordId("order", side), kind: "note", text: `Контакт ${marker}` },
      })
      await db.orderNegotiation.create({
        data: {
          organizationId,
          orderId: recordId("order", side),
          kind: "document_dispatch",
          text: JSON.stringify({
            version: 1,
            document: "invoice",
            source: "manual",
            channel: "messenger",
            recipient: marker,
          }),
        },
      })
      await db.notification.create({
        data: {
          organizationId,
          userId: "all_staff",
          userRole: "staff",
          type: "fixture",
          title: "Fixture",
          message: `Контакт ${marker}`,
          orderId: recordId("order", side),
          routeId: recordId("route", side),
        },
      })
      await db.routeEvent.create({
        data: {
          organizationId,
          routeId: recordId("route", side),
          orderId: recordId("order", side),
          driverId: recordId("driver", side),
          type: "note",
          data: JSON.stringify({ phone: marker }),
        },
      })
      await db.manualRoutePlan.create({
        data: {
          organizationId,
          routeId: recordId("route", side),
          payload: JSON.stringify({
            version: 1,
            vehicleId: recordId("vehicle", side),
            driverId: recordId("driver", side),
            start: { kind: "selected", lat: 57.6, lng: 39.8, label: `Контакт ${marker}` },
            orders: [],
            legs: [],
            operations: [],
            economics: { revenue: 0, knownCostRub: 0, netRub: 0, totalKm: 0 },
            phone: marker,
          }),
        },
      })
    }
  }, 30000)

  afterAll(async () => {
    if (db) {
      await db.organization.deleteMany({ where: { id: { in: [orgId("a"), orgId("b")] } } })
      await db.$disconnect()
    }
    vi.doUnmock("@/lib/prisma")
    vi.doUnmock("server-only")
  }, 30000)

  it("stores two tenant-linked worlds and all three roles in PostgreSQL", async () => {
    expect(await db.organization.count({ where: { id: { in: [orgId("a"), orgId("b")] } } })).toBe(2)
    expect(await db.user.count({ where: { organizationId: { in: [orgId("a"), orgId("b")] } } })).toBe(6)
    expect(await db.atiCache.count({ where: { id: { in: [recordId("cache", "a"), recordId("cache", "b")] } } })).toBe(2)
    expect(await db.orderNegotiation.count({ where: { organizationId: { in: [orgId("a"), orgId("b")] } } })).toBe(4)
    expect(await db.routeEvent.count({ where: { organizationId: { in: [orgId("a"), orgId("b")] } } })).toBe(2)
    expect(await db.notification.count({ where: { organizationId: { in: [orgId("a"), orgId("b")] } } })).toBe(2)
    expect(await db.manualRoutePlan.count({ where: { organizationId: { in: [orgId("a"), orgId("b")] } } })).toBe(2)
  })

  // A case is recorded only after a successful, nonempty response and all
  // marker/side-channel checks. No handler is mocked. Real coverage requires
  // every allowed role in both organizations.
  const cases = [
    { file: "app/api/orders/route.ts", roles: ["admin", "logist"], kind: "orders" },
    { file: "app/api/clients/route.ts", roles: ["admin", "logist"], kind: "clients" },
    { file: "app/api/routes/[routeId]/documents/route.ts", roles: ["admin", "logist"], kind: "documents" },
    { file: "app/api/orders/[id]/negotiation/route.ts", roles: ["admin", "logist"], kind: "negotiation" },
    { file: "app/api/orders/[id]/document-dispatch/route.ts", roles: ["admin", "logist"], kind: "dispatch-history" },
    { file: "app/api/notifications/route.ts", roles: ["admin", "logist"], kind: "notifications" },
    { file: "app/api/routes/[routeId]/events/route.ts", roles: ["admin", "logist", "driver"], kind: "events" },
  ] as const

  for (const entry of cases)
    for (const side of ["a", "b"])
      for (const role of entry.roles) {
        it(`GET ${entry.file} / ${side} ${role}: nonempty and no marker`, async () => {
          const captured: string[] = []
          const spies = (["log", "warn", "error", "info"] as const).map((name) =>
            vi.spyOn(console, name).mockImplementation((...args) => {
              captured.push(
                args.map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: null }))).join(" ")
              )
            })
          )
          const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
            captured.push(inspect({ input, init }, { depth: null }))
            throw new Error("External requests are forbidden in the contact fixture")
          })
          try {
            const headers = { cookie: cookies.get(`${side}-${role}`)! }
            const routeId = recordId("route", side),
              orderId = recordId("order", side)
            let response: Response
            const beforeRows = await snapshotRows(orgId(side))
            const queryStart = queries.length
            if (entry.kind === "orders")
              response = await ordersGet(new NextRequest(`http://localhost/api/orders?routeId=${routeId}`, { headers }))
            else if (entry.kind === "clients")
              response = await clientsGet(new NextRequest("http://localhost/api/clients", { headers }))
            else if (entry.kind === "documents")
              response = await documentsGet(
                new NextRequest(`http://localhost/api/routes/${routeId}/documents`, { headers }),
                { params: Promise.resolve({ routeId }) }
              )
            else if (entry.kind === "negotiation")
              response = await negotiationGet(
                new NextRequest(`http://localhost/api/orders/${orderId}/negotiation`, { headers }),
                { params: Promise.resolve({ id: orderId }) }
              )
            else if (entry.kind === "dispatch-history")
              response = await (
                await import("@/app/api/orders/[id]/document-dispatch/route")
              ).GET(new NextRequest(`http://localhost/api/orders/${orderId}/document-dispatch`, { headers }), {
                params: Promise.resolve({ id: orderId }),
              })
            else if (entry.kind === "notifications")
              response = await notificationsGet(new NextRequest("http://localhost/api/notifications", { headers }))
            else
              response = await eventsGet(
                new NextRequest(`http://localhost/api/routes/${routeId}/events`, { headers }),
                { params: Promise.resolve({ routeId }) }
              )
            expect(response.status).toBe(200)
            if (entry.kind !== "clients") {
              const cacheReads = queries.slice(queryStart).filter((query) => /\bSELECT\b[\s\S]*"AtiCache"/i.test(query))
              expect(cacheReads.length, "bounded tenant-scoped cache batches").toBeLessThanOrEqual(2)
            }
            const payload = await response.clone().json()
            if (entry.kind === "orders") {
              expect(payload.orders.some((item: { id: string }) => item.id === orderId)).toBe(true)
              expect(payload.orders.find((item: { id: string }) => item.id === orderId).clientPhone).toBe(allowedPhone)
            } else if (entry.kind === "clients") {
              const client = payload.clients.find((item: { id: string }) => item.id === recordId("client", side))
              expect(client?.phone).toBe(allowedPhone)
            } else if (entry.kind === "documents") {
              expect(payload.route.ordersCount).toBeGreaterThan(0)
              expect(payload.documents.length).toBeGreaterThan(0)
            } else if (entry.kind === "negotiation") {
              expect(payload.order.id).toBe(orderId)
              expect(payload.entries.length).toBeGreaterThan(0)
            } else if (entry.kind === "dispatch-history") {
              expect(payload.entries.length).toBeGreaterThan(0)
              expect(payload.entries[0].orderId).toBe(orderId)
            } else if (entry.kind === "notifications") expect(payload.notifications.length).toBeGreaterThan(0)
            else expect(payload.events.length).toBeGreaterThan(0)
            await inspectResponse(response)
            for (const marker of markers)
              expect(extractPhones(captured.join("\n")), "marker in console or fetch").not.toContain(marker)
            await assertNoNewMarkerRows(orgId(side), beforeRows)
            const key = `${entry.file} GET`
            if (!passed.has(key)) passed.set(key, new Set())
            passed.get(key)!.add(`${side}-${role}`)
          } finally {
            fetchSpy.mockRestore()
            for (const spy of spies) spy.mockRestore()
          }
        }, 30000)
      }

  for (const entry of cases.filter((candidate) => candidate.kind !== "events"))
    for (const side of ["a", "b"]) {
      it(`GET ${entry.file} / ${side} driver is denied without marker`, async () => {
        const headers = { cookie: cookies.get(`${side}-driver`)! }
        const routeId = recordId("route", side),
          orderId = recordId("order", side)
        let response: Response
        if (entry.kind === "orders")
          response = await ordersGet(new NextRequest(`http://localhost/api/orders?routeId=${routeId}`, { headers }))
        else if (entry.kind === "clients")
          response = await clientsGet(new NextRequest("http://localhost/api/clients", { headers }))
        else if (entry.kind === "documents")
          response = await documentsGet(
            new NextRequest(`http://localhost/api/routes/${routeId}/documents`, { headers }),
            { params: Promise.resolve({ routeId }) }
          )
        else if (entry.kind === "negotiation")
          response = await negotiationGet(
            new NextRequest(`http://localhost/api/orders/${orderId}/negotiation`, { headers }),
            { params: Promise.resolve({ id: orderId }) }
          )
        else if (entry.kind === "dispatch-history")
          response = await (
            await import("@/app/api/orders/[id]/document-dispatch/route")
          ).GET(new NextRequest(`http://localhost/api/orders/${orderId}/document-dispatch`, { headers }), {
            params: Promise.resolve({ id: orderId }),
          })
        else response = await notificationsGet(new NextRequest("http://localhost/api/notifications", { headers }))
        await inspectForbidden(response)
        const key = `${entry.file} GET`
        if (!rejected.has(key)) rejected.set(key, new Set())
        rejected.get(key)!.add(side)
      }, 30000)
    }

  for (const side of ["a", "b"]) {
    it(`GET route events / ${side} driver is denied the other organization's route`, async () => {
      const routeId = recordId("route", side === "a" ? "b" : "a")
      const headers = { cookie: cookies.get(`${side}-driver`)! }
      const response = await eventsGet(new NextRequest(`http://localhost/api/routes/${routeId}/events`, { headers }), {
        params: Promise.resolve({ routeId }),
      })
      await inspectForbidden(response)
      const key = "app/api/routes/[routeId]/events/route.ts GET"
      if (!rejected.has(key)) rejected.set(key, new Set())
      rejected.get(key)!.add(side)
    }, 30000)
  }

  for (const side of ["a", "b"])
    for (const role of ["admin", "logist"]) {
      it(`PATCH app/api/orders/[id]/route.ts / ${side} ${role}: response and new side effects`, async () => {
        const organizationId = orgId(side),
          id = recordId("order", side)
        const beforeEntries = await db.orderNegotiation.findMany({
          where: { organizationId, orderId: id },
          select: { id: true },
        })
        const beforeNotifications = await db.notification.findMany({ where: { organizationId }, select: { id: true } })
        const entryIds = new Set(beforeEntries.map((row: { id: string }) => row.id))
        const notificationIds = new Set(beforeNotifications.map((row: { id: string }) => row.id))
        const captured: string[] = []
        const spies = (["log", "warn", "error", "info"] as const).map((name) =>
          vi.spyOn(console, name).mockImplementation((...args) => {
            captured.push(args.map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: null }))).join(" "))
          })
        )
        const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
          captured.push(inspect({ input, init }, { depth: null }))
          throw new Error("External requests are forbidden in the contact fixture")
        })
        try {
          const response = await orderPatch(
            new NextRequest(`http://localhost/api/orders/${id}`, {
              method: "PATCH",
              headers: { cookie: cookies.get(`${side}-${role}`)!, "content-type": "application/json" },
              body: JSON.stringify({ requirements: `Контакт ${side === "a" ? markerA : markerB}` }),
            }),
            { params: Promise.resolve({ id }) }
          )
          expect(response.status).toBe(200)
          const payload = await response.clone().json()
          expect(payload.order.id).toBe(id)
          await inspectResponse(response)
          const newEntries = (await db.orderNegotiation.findMany({ where: { organizationId, orderId: id } })).filter(
            (row: { id: string }) => !entryIds.has(row.id)
          )
          const newNotifications = (await db.notification.findMany({ where: { organizationId } })).filter(
            (row: { id: string }) => !notificationIds.has(row.id)
          )
          const sideEffects = JSON.stringify({ newEntries, newNotifications, captured })
          for (const marker of markers)
            expect(extractPhones(sideEffects), "marker in new side effects").not.toContain(marker)
          const key = "app/api/orders/[id]/route.ts PATCH"
          if (!passed.has(key)) passed.set(key, new Set())
          passed.get(key)!.add(`${side}-${role}`)
        } finally {
          fetchSpy.mockRestore()
          for (const spy of spies) spy.mockRestore()
        }
      }, 30000)
    }
  for (const side of ["a", "b"]) {
    it(`PATCH app/api/orders/[id]/route.ts / ${side} driver is denied`, async () => {
      const id = recordId("order", side)
      const response = await orderPatch(
        new NextRequest(`http://localhost/api/orders/${id}`, {
          method: "PATCH",
          headers: { cookie: cookies.get(`${side}-driver`)!, "content-type": "application/json" },
          body: JSON.stringify({ requirements: "fixture" }),
        }),
        { params: Promise.resolve({ id }) }
      )
      await inspectForbidden(response)
      const key = "app/api/orders/[id]/route.ts PATCH"
      if (!rejected.has(key)) rejected.set(key, new Set())
      rejected.get(key)!.add(side)
    }, 30000)
  }

  for (const side of ["a", "b"]) {
    for (const role of ["admin", "logist"])
      it(`PATCH app/api/payments/route.ts / ${side} ${role}: response and side effects`, async () => {
        const { PATCH } = await import("@/app/api/payments/route")
        const organizationId = orgId(side),
          orderId = recordId("order", side)
        const beforeEntries = await db.orderNegotiation.findMany({
          where: { organizationId, orderId },
          select: { id: true },
        })
        const beforeNotifications = await db.notification.findMany({ where: { organizationId }, select: { id: true } })
        const entryIds = new Set(beforeEntries.map((row: { id: string }) => row.id))
        const notificationIds = new Set(beforeNotifications.map((row: { id: string }) => row.id))
        const captured: string[] = []
        const spies = (["log", "warn", "error", "info"] as const).map((name) =>
          vi.spyOn(console, name).mockImplementation((...args) => {
            captured.push(args.map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: null }))).join(" "))
          })
        )
        const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
          captured.push(inspect({ input, init }, { depth: null }))
          throw new Error("External requests are forbidden in the contact fixture")
        })
        try {
          const start = queries.length
          const response = await PATCH(
            new NextRequest("http://localhost/api/payments", {
              method: "PATCH",
              headers: { cookie: cookies.get(`${side}-${role}`)!, "content-type": "application/json" },
              body: JSON.stringify({ orderId, isPaid: true }),
            })
          )
          expect(response.status).toBe(200)
          const payload = await response.clone().json()
          expect(payload.order.id).toBe(orderId)
          await inspectResponse(response)
          const cacheReads = queries.slice(start).filter((query) => /\bSELECT\b[\s\S]*"AtiCache"/i.test(query))
          expect(cacheReads.length, "bounded AtiCache batches").toBeLessThanOrEqual(2)
          const newEntries = (await db.orderNegotiation.findMany({ where: { organizationId, orderId } })).filter(
            (row: { id: string }) => !entryIds.has(row.id)
          )
          const newNotifications = (await db.notification.findMany({ where: { organizationId } })).filter(
            (row: { id: string }) => !notificationIds.has(row.id)
          )
          for (const marker of markers)
            expect(
              extractPhones(JSON.stringify({ newEntries, newNotifications, captured })),
              "marker in side effects"
            ).not.toContain(marker)
          const key = "app/api/payments/route.ts PATCH"
          if (!passed.has(key)) passed.set(key, new Set())
          passed.get(key)!.add(`${side}-${role}`)
        } finally {
          fetchSpy.mockRestore()
          for (const spy of spies) spy.mockRestore()
        }
      }, 30000)
    it(`PATCH app/api/payments/route.ts / ${side} driver denied`, async () => {
      const { PATCH } = await import("@/app/api/payments/route")
      const response = await PATCH(
        new NextRequest("http://localhost/api/payments", {
          method: "PATCH",
          headers: { cookie: cookies.get(`${side}-driver`)!, "content-type": "application/json" },
          body: JSON.stringify({ orderId: recordId("order", side), isPaid: true }),
        })
      )
      await inspectForbidden(response)
      const key = "app/api/payments/route.ts PATCH"
      if (!rejected.has(key)) rejected.set(key, new Set())
      rejected.get(key)!.add(side)
    }, 30000)
  }

  // Each mutating scenario owns fresh orders and cache rows: running another
  // role or case cannot turn a previous mutation into evidence for this one.
  const mutationCases = [
    { file: "app/api/orders/[id]/negotiation/route.ts", method: "POST", kind: "negotiation" },
    { file: "app/api/orders/[id]/document-dispatch/route.ts", method: "POST", kind: "dispatch" },
  ] as const
  for (const entry of mutationCases)
    for (const side of ["a", "b"]) {
      for (const role of ["admin", "logist"])
        it(`${entry.method} ${entry.file} / ${side} ${role}: fresh records and side effects`, async () => {
          const organizationId = orgId(side),
            key = `${entry.file} ${entry.method}`
          const ids = [0, 1].map((i) => recordId(`v29-${entry.kind}-${role}-order-${i}`, side))
          const caches = [0, 1].map((i) => recordId(`v29-${entry.kind}-${role}-cache-${i}`, side))
          const markerOffset =
            (entry.kind === "dispatch" ? 40 : 0) + (side === "b" ? 20 : 0) + (role === "logist" ? 10 : 0)
          const phoneMarkers = [0, 1].map((i) => `+7999228${String(8000 + markerOffset + i)}`)
          markers.push(...phoneMarkers)
          const captured: string[] = []
          const spies = (["log", "warn", "error", "info"] as const).map((name) =>
            vi.spyOn(console, name).mockImplementation((...args) => {
              captured.push(
                args.map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: null }))).join(" ")
              )
            })
          )
          const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
            captured.push(inspect({ input, init }, { depth: null }))
            throw new Error("External requests are forbidden in the contact fixture")
          })
          async function seed(i: number) {
            await db.atiCache.create({
              data: {
                id: caches[i],
                organizationId,
                atiLoadId: `${caches[i]}-load`,
                routeFrom: "Тула",
                routeTo: "Москва",
                contactPhone: phoneMarkers[i],
                expiresAt: deadline,
              },
            })
            await db.order.create({
              data: {
                id: ids[i],
                organizationId,
                source: "ATI",
                atiCacheId: caches[i],
                clientName: "Fresh",
                clientContact: phoneMarkers[i],
                routeFrom: "Тула",
                routeTo: "Москва",
                distance: 200,
                weight: 1000,
                cargoType: "Fixture",
                status: "negotiation",
              },
            })
          }
          async function call(i: number) {
            const { POST } =
              entry.kind === "negotiation"
                ? await import("@/app/api/orders/[id]/negotiation/route")
                : await import("@/app/api/orders/[id]/document-dispatch/route")
            const body =
              entry.kind === "negotiation"
                ? { kind: "note", text: "Проверенная запись" }
                : { document: "invoice", channel: "messenger", recipient: allowedPhone }
            const beforeRows = await snapshotRows(organizationId)
            const before = queries.length
            const response = await POST(
              new NextRequest(
                `http://localhost/api/orders/${ids[i]}/${entry.kind === "negotiation" ? "negotiation" : "document-dispatch"}`,
                {
                  method: "POST",
                  headers: { cookie: cookies.get(`${side}-${role}`)!, "content-type": "application/json" },
                  body: JSON.stringify(body),
                }
              ),
              { params: Promise.resolve({ id: ids[i] }) }
            )
            const count = queries.slice(before).filter((query) => /\bSELECT\b[\s\S]*"AtiCache"/i.test(query)).length
            const payload = JSON.parse(await inspectResponse(response))
            expect(payload.entry.orderId).toBe(ids[i])
            expect(payload.entry.id).toBeTruthy()
            const created = await db.orderNegotiation.findMany({ where: { organizationId, orderId: ids[i] } })
            expect(created.length).toBeGreaterThan(0)
            const notices = await db.notification.findMany({ where: { organizationId, orderId: ids[i] } })
            for (const marker of markers)
              expect(
                extractPhones(JSON.stringify({ created, notices, captured })),
                "marker in side effects"
              ).not.toContain(marker)
            await assertNoNewMarkerRows(organizationId, beforeRows)
            expect(count).toBeLessThanOrEqual(2)
            return count
          }
          try {
            await seed(0)
            await call(0)
            await seed(1)
            await call(1)
            // Two independent single-record POSTs do not demonstrate batching
            // within one API call; leave scaling unverified for the guard.
            if (!passed.has(key)) passed.set(key, new Set())
            passed.get(key)!.add(`${side}-${role}`)
          } finally {
            try {
              await db.notification.deleteMany({ where: { organizationId, orderId: { in: ids } } })
              await db.orderNegotiation.deleteMany({ where: { organizationId, orderId: { in: ids } } })
              await db.order.deleteMany({ where: { organizationId, id: { in: ids } } })
              await db.atiCache.deleteMany({ where: { organizationId, id: { in: caches } } })
            } finally {
              markers.splice(markers.length - phoneMarkers.length, phoneMarkers.length)
              fetchSpy.mockRestore()
              for (const spy of spies) spy.mockRestore()
            }
          }
        }, 30000)
      it(`${entry.method} ${entry.file} / ${side} driver denied`, async () => {
        const { POST } =
          entry.kind === "negotiation"
            ? await import("@/app/api/orders/[id]/negotiation/route")
            : await import("@/app/api/orders/[id]/document-dispatch/route")
        const id = recordId("order", side)
        const body =
          entry.kind === "negotiation"
            ? { kind: "note", text: "Проверенная запись" }
            : { document: "invoice", channel: "messenger", recipient: allowedPhone }
        const response = await POST(
          new NextRequest(
            `http://localhost/api/orders/${id}/${entry.kind === "negotiation" ? "negotiation" : "document-dispatch"}`,
            {
              method: "POST",
              headers: { cookie: cookies.get(`${side}-driver`)!, "content-type": "application/json" },
              body: JSON.stringify(body),
            }
          ),
          { params: Promise.resolve({ id }) }
        )
        await inspectForbidden(response)
        const key = `${entry.file} ${entry.method}`
        if (!rejected.has(key)) rejected.set(key, new Set())
        rejected.get(key)!.add(side)
      }, 30000)
    }

  // Regression for the cross-order dispatch list; the full guard still needs
  // multi-record scaling and the remaining side-effect channels.
  for (const side of ["a", "b"])
    for (const role of ["admin", "logist"])
      it(`GET app/api/document-dispatch/route.ts / ${side} ${role}: historical recipient hidden`, async () => {
        const organizationId = orgId(side)
        const routeId = recordId("route", side)
        const captured: string[] = []
        const spies = (["log", "warn", "error", "info"] as const).map((name) =>
          vi.spyOn(console, name).mockImplementation((...args) => {
            captured.push(args.map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: null }))).join(" "))
          })
        )
        const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
          captured.push(inspect({ input, init }, { depth: null }))
          throw new Error("External requests are forbidden in the contact fixture")
        })
        try {
          await db.route.update({ where: { id: routeId }, data: { status: "completed" } })
          const beforeRows = await snapshotRows(organizationId)
          const { GET } = await import("@/app/api/document-dispatch/route")
          const response = await GET(
            new NextRequest("http://localhost/api/document-dispatch", {
              headers: { cookie: cookies.get(`${side}-${role}`)! },
            })
          )
          const payload = JSON.parse(await inspectResponse(response))
          expect(payload.routes.some((route: { id: string }) => route.id === routeId)).toBe(true)
          const item = payload.entries.find((entry: { orderId: string }) => entry.orderId === recordId("order", side))
          expect(item).toBeTruthy()
          expect(item.recipient).toBeNull()
          for (const marker of markers)
            expect(extractPhones(captured.join("\n")), "marker in console or outgoing request").not.toContain(marker)
          await assertNoNewMarkerRows(organizationId, beforeRows)
        } finally {
          await db.route.update({ where: { id: routeId }, data: { status: "planned" } })
          fetchSpy.mockRestore()
          for (const spy of spies) spy.mockRestore()
        }
      }, 30000)

  for (const side of ["a", "b"]) {
    it(`GET app/api/document-dispatch/route.ts / ${side} driver denied`, async () => {
      const { GET } = await import("@/app/api/document-dispatch/route")
      await inspectForbidden(
        await GET(
          new NextRequest("http://localhost/api/document-dispatch", {
            headers: { cookie: cookies.get(`${side}-driver`)! },
          })
        )
      )
    }, 30000)

    it(`GET app/api/document-dispatch/route.ts / ${side}: one vs two linked orders`, async () => {
      const organizationId = orgId(side)
      const routeId = recordId("route", side)
      const orderId = recordId("order", side)
      const extraOrder = recordId("dispatch-list-scale-order", side)
      const extraCache = recordId("dispatch-list-scale-cache", side)
      const extraEntry = recordId("dispatch-list-scale-entry", side)
      const marker = side === "a" ? markerC : markerD
      const captured: string[] = []
      const spies = (["log", "warn", "error", "info"] as const).map((name) =>
        vi.spyOn(console, name).mockImplementation((...args) => {
          captured.push(args.map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: null }))).join(" "))
        })
      )
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        captured.push(inspect({ input, init }, { depth: null }))
        throw new Error("External requests are forbidden in the contact fixture")
      })
      async function call(ids: string[]) {
        const { GET } = await import("@/app/api/document-dispatch/route")
        const start = queries.length
        const response = await GET(
          new NextRequest("http://localhost/api/document-dispatch", {
            headers: { cookie: cookies.get(`${side}-admin`)! },
          })
        )
        const count = queries.slice(start).filter((query) => /\bSELECT\b[\s\S]*"AtiCache"/i.test(query)).length
        const payload = JSON.parse(await inspectResponse(response))
        for (const id of ids) {
          const item = payload.entries.find((entry: { orderId: string }) => entry.orderId === id)
          expect(item).toBeTruthy()
          expect(item.recipient).toBeNull()
        }
        for (const phone of markers) expect(extractPhones(captured.join("\n"))).not.toContain(phone)
        expect(count).toBeLessThanOrEqual(2)
        return count
      }
      try {
        await db.route.update({ where: { id: routeId }, data: { status: "completed" } })
        const one = await call([orderId])
        await db.atiCache.create({
          data: {
            id: extraCache,
            organizationId,
            atiLoadId: `${extraCache}-load`,
            routeFrom: "Тула",
            routeTo: "Москва",
            contactPhone: marker,
            expiresAt: deadline,
          },
        })
        await db.order.create({
          data: {
            id: extraOrder,
            organizationId,
            source: "ATI",
            atiCacheId: extraCache,
            routeId,
            clientName: "Scale",
            clientContact: marker,
            routeFrom: "Тула",
            routeTo: "Москва",
            distance: 200,
            weight: 1000,
            cargoType: "Scale",
            status: "in_route",
          },
        })
        await db.orderNegotiation.create({
          data: {
            id: extraEntry,
            organizationId,
            orderId: extraOrder,
            kind: "document_dispatch",
            text: JSON.stringify({
              version: 1,
              document: "act",
              source: "manual",
              channel: "messenger",
              recipient: marker,
            }),
          },
        })
        const two = await call([orderId, extraOrder])
        expect(two).toBe(one)
      } finally {
        await db.orderNegotiation.deleteMany({ where: { id: extraEntry, organizationId } })
        await db.order.deleteMany({ where: { id: extraOrder, organizationId } })
        await db.atiCache.deleteMany({ where: { id: extraCache, organizationId } })
        await db.route.update({ where: { id: routeId }, data: { status: "planned" } })
        fetchSpy.mockRestore()
        for (const spy of spies) spy.mockRestore()
      }
    }, 30000)
  }

  const scaleCases = [
    { key: "app/api/orders/route.ts GET", kind: "orders", role: "admin" },
    { key: "app/api/routes/route.ts GET", kind: "routes", role: "admin" },
    { key: "app/api/routes/route.ts GET", kind: "routes", role: "logist" },
    { key: "app/api/routes/[routeId]/documents/route.ts GET", kind: "documents", role: "admin" },
    { key: "app/api/routes/[routeId]/events/route.ts GET", kind: "events", role: "admin" },
    { key: "app/api/notifications/route.ts GET", kind: "notifications", role: "admin" },
    { key: "app/api/payments/route.ts GET", kind: "payments", role: "admin" },
    { key: "app/api/m/orders/route.ts GET", kind: "mobile", role: "driver" },
  ] as const
  for (const entry of scaleCases)
    for (const side of ["a", "b"]) {
      it(`bounded cache query count at one and two records: ${entry.key} / ${side} ${entry.role}`, async () => {
        const organizationId = orgId(side),
          routeId = recordId("route", side)
        const orderId = recordId("order", side),
          extraOrderId = recordId(`scale-order-${entry.kind}`, side)
        const extraCacheId = recordId(`scale-cache-${entry.kind}`, side),
          marker = side === "a" ? markerC : markerD
        const headers = { cookie: cookies.get(`${side}-${entry.role}`)! }
        const captured: string[] = []
        const spies = (["log", "warn", "error", "info"] as const).map((name) =>
          vi.spyOn(console, name).mockImplementation((...args) => {
            captured.push(args.map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: null }))).join(" "))
          })
        )
        const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
          captured.push(inspect({ input, init }, { depth: null }))
          throw new Error("External requests are forbidden in the contact fixture")
        })
        const extraEventId = recordId(`scale-event-${entry.kind}`, side),
          extraNoteId = recordId(`scale-note-${entry.kind}`, side)
        async function request() {
          if (entry.kind === "orders")
            return ordersGet(new NextRequest(`http://localhost/api/orders?routeId=${routeId}`, { headers }))
          if (entry.kind === "routes")
            return (await import("@/app/api/routes/route")).GET(
              new NextRequest("http://localhost/api/routes", { headers })
            )
          if (entry.kind === "documents")
            return documentsGet(new NextRequest(`http://localhost/api/routes/${routeId}/documents`, { headers }), {
              params: Promise.resolve({ routeId }),
            })
          if (entry.kind === "events")
            return eventsGet(new NextRequest(`http://localhost/api/routes/${routeId}/events`, { headers }), {
              params: Promise.resolve({ routeId }),
            })
          if (entry.kind === "notifications")
            return notificationsGet(new NextRequest("http://localhost/api/notifications", { headers }))
          if (entry.kind === "payments")
            return (await import("@/app/api/payments/route")).GET(
              new NextRequest("http://localhost/api/payments", { headers })
            )
          return (await import("@/app/api/m/orders/route")).GET(
            new NextRequest("http://localhost/api/m/orders", { headers })
          )
        }
        const measuredCacheReads: number[] = []
        async function measure(expected: string[]) {
          // Drain Prisma query events from fixture setup before starting the
          // measured API request; include events delivered just after it ends.
          await new Promise<void>((resolve) => setImmediate(resolve))
          const start = queries.length,
            response = await request()
          await new Promise<void>((resolve) => setImmediate(resolve))
          const count = queries.slice(start).filter((query) => /\bSELECT\b[\s\S]*"AtiCache"/i.test(query)).length
          measuredCacheReads.push(count)
          const text = await inspectResponse(response)
          if (entry.kind === "documents") {
            const payload = JSON.parse(text)
            expect(payload.route.id).toBe(routeId)
            expect(payload.route.ordersCount).toBe(expected.length)
            expect(payload.documents.length).toBeGreaterThan(0)
          } else for (const id of expected) expect(text, `fixture data missing for ${entry.key}`).toContain(id)
          for (const phone of markers)
            expect(extractPhones(captured.join("\n")), "marker in console or outgoing request").not.toContain(phone)
          expect(count, "cache calls must remain batched").toBeLessThanOrEqual(2)
          return count
        }
        try {
          const first = await measure(
            entry.kind === "notifications" ? [recordId("order", side)] : entry.kind === "events" ? [routeId] : [orderId]
          )
          await db.atiCache.create({
            data: {
              id: extraCacheId,
              organizationId,
              atiLoadId: recordId(`scale-load-${entry.kind}`, side),
              routeFrom: "Тула",
              routeTo: "Москва",
              contactPhone: marker,
              expiresAt: deadline,
            },
          })
          await db.order.create({
            data: {
              id: extraOrderId,
              organizationId,
              source: "ATI",
              atiCacheId: extraCacheId,
              routeId,
              assignedDriverId: recordId("driver", side),
              assignedVehicleId: recordId("vehicle", side),
              clientName: "Scale",
              clientContact: marker,
              requirements: `Контакт ${marker}`,
              routeFrom: "Тула",
              routeTo: "Москва",
              distance: 200,
              weight: 1000,
              cargoType: "Scale",
              status: "in_route",
              price: 1000,
              isPaid: true,
            },
          })
          if (entry.kind === "events")
            await db.routeEvent.create({
              data: {
                id: extraEventId,
                organizationId,
                routeId,
                orderId: extraOrderId,
                driverId: recordId("driver", side),
                type: "note",
                data: `Контакт ${marker}`,
              },
            })
          if (entry.kind === "notifications")
            await db.notification.create({
              data: {
                id: extraNoteId,
                organizationId,
                orderId: extraOrderId,
                routeId,
                userId: "all_staff",
                userRole: "staff",
                type: "fixture",
                title: "Scale",
                message: `Контакт ${marker}`,
              },
            })
          const expected =
            entry.kind === "events"
              ? [routeId, extraEventId]
              : entry.kind === "notifications"
                ? [orderId, extraNoteId]
                : [orderId, extraOrderId]
          const second = await measure(expected)
          expect(second, "Aticache queries grew with fixture size").toBe(first)
          scalingPassed.add(`${entry.key} ${side}`)
        } finally {
          await db.notification.deleteMany({ where: { id: extraNoteId, organizationId } })
          await db.routeEvent.deleteMany({ where: { id: extraEventId, organizationId } })
          await db.order.deleteMany({ where: { id: extraOrderId, organizationId } })
          await db.atiCache.deleteMany({ where: { id: extraCacheId, organizationId } })
          fetchSpy.mockRestore()
          for (const spy of spies) spy.mockRestore()
          console.info(
            `Cache reads: ${entry.key} / ${side} ${entry.role}; 1 and 2 records: ${measuredCacheReads.join(", ")}`
          )
        }
      }, 30000)
    }

  for (const side of ["a", "b"])
    it(`bounded dispatch history cache reads for one and two entries / ${side}`, async () => {
      const organizationId = orgId(side),
        id = recordId("order", side),
        extraId = recordId("scale-dispatch-entry", side)
      const headers = { cookie: cookies.get(`${side}-admin`)! }
      const captured: string[] = []
      const spies = (["log", "warn", "error", "info"] as const).map((name) =>
        vi.spyOn(console, name).mockImplementation((...args) => {
          captured.push(args.map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: null }))).join(" "))
        })
      )
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        captured.push(inspect({ input, init }, { depth: null }))
        throw new Error("External requests are forbidden in the contact fixture")
      })
      async function call(expected: number) {
        const { GET } = await import("@/app/api/orders/[id]/document-dispatch/route")
        const start = queries.length
        const response = await GET(
          new NextRequest(`http://localhost/api/orders/${id}/document-dispatch`, { headers }),
          { params: Promise.resolve({ id }) }
        )
        const cacheReads = queries.slice(start).filter((query) => /\bSELECT\b[\s\S]*"AtiCache"/i.test(query)).length
        const body = JSON.parse(await inspectResponse(response))
        expect(body.entries.length).toBe(expected)
        expect(body.entries.every((entry: { orderId: string }) => entry.orderId === id)).toBe(true)
        for (const marker of markers) expect(extractPhones(captured.join("\n"))).not.toContain(marker)
        expect(cacheReads).toBeLessThanOrEqual(2)
        return cacheReads
      }
      try {
        const one = await call(1)
        await db.orderNegotiation.create({
          data: {
            id: extraId,
            organizationId,
            orderId: id,
            kind: "document_dispatch",
            text: JSON.stringify({
              version: 1,
              document: "act",
              source: "manual",
              channel: "messenger",
              recipient: side === "a" ? markerA : markerB,
            }),
          },
        })
        const two = await call(2)
        expect(two).toBe(one)
        scalingPassed.add(`app/api/orders/[id]/document-dispatch/route.ts GET ${side}`)
      } finally {
        try {
          await db.orderNegotiation.deleteMany({ where: { id: extraId, organizationId } })
        } finally {
          fetchSpy.mockRestore()
          for (const spy of spies) spy.mockRestore()
        }
      }
    }, 30000)

  it("deleted linked cache fails closed in orders and documents while an own Client stays visible", async () => {
    const side = "a",
      organizationId = orgId(side),
      routeId = recordId("safe-route", side)
    await db.route.create({ data: { id: routeId, organizationId, name: "Deleted cache fixture" } })
    await db.atiCache.create({
      data: {
        id: recordId("deleted-cache", side),
        organizationId,
        atiLoadId: recordId("deleted-load", side),
        routeFrom: "Ярославль",
        routeTo: "Москва",
        contactPhone: markerA,
        expiresAt: deadline,
      },
    })
    await db.order.create({
      data: {
        id: recordId("deleted-order", side),
        organizationId,
        source: "ATI",
        atiCacheId: recordId("deleted-cache", side),
        routeId,
        clientId: recordId("client", side),
        clientName: "Client a",
        clientContact: "8 (999) 228-71-01",
        routeFrom: "Ярославль",
        routeTo: "Москва",
        distance: 300,
        weight: 1000,
        cargoType: "Fixture cargo",
        status: "in_route",
      },
    })
    await db.atiCache.delete({ where: { id: recordId("deleted-cache", side) } })
    expect((await db.order.findUniqueOrThrow({ where: { id: recordId("deleted-order", side) } })).clientContact).toBe(
      "8 (999) 228-71-01"
    )
    for (const role of ["admin", "logist"]) {
      const headers = { cookie: cookies.get(`${side}-${role}`)! }
      const response = await ordersGet(new NextRequest(`http://localhost/api/orders?routeId=${routeId}`, { headers }))
      const text = await inspectResponse(response)
      const payload = JSON.parse(text)
      expect(payload.orders).toHaveLength(1)
      expect(payload.orders[0].id).toBe(recordId("deleted-order", side))
      expect(payload.orders[0].clientContact).toBe("")
      expect(payload.orders[0].clientPhone).toBe(allowedPhone)
      const docs = await documentsGet(
        new NextRequest(`http://localhost/api/routes/${routeId}/documents`, { headers }),
        { params: Promise.resolve({ routeId }) }
      )
      const documentText = await inspectResponse(docs)
      const documentBody = JSON.parse(documentText)
      expect(documentBody.route.ordersCount).toBe(1)
      expect(documentBody.documents.length).toBeGreaterThan(0)
      expect(extractPhones(documentText)).toContain(allowedPhone)
    }
  }, 30000)
  const extraGetCases = [
    { file: "app/api/routes/route.ts", kind: "route-list", roles: ["admin", "logist"], denied: ["driver"] },
    { file: "app/api/orders/[id]/route.ts", kind: "order-detail", roles: ["admin", "logist"], denied: ["driver"] },
    {
      file: "app/api/drivers/[id]/active-order/route.ts",
      kind: "active-order",
      roles: ["admin", "logist"],
      denied: ["driver"],
    },
    { file: "app/api/routes/[routeId]/route.ts", kind: "route-detail", roles: ["admin", "logist"], denied: ["driver"] },
    { file: "app/api/payments/route.ts", kind: "payments", roles: ["admin", "logist"], denied: ["driver"] },
    { file: "app/api/m/orders/route.ts", kind: "mobile-list", roles: ["driver"], denied: ["admin", "logist"] },
    { file: "app/api/m/orders/[id]/route.ts", kind: "mobile-detail", roles: ["driver"], denied: ["admin", "logist"] },
  ] as const
  for (const entry of extraGetCases)
    for (const side of ["a", "b"]) {
      for (const role of entry.roles)
        it(`GET ${entry.file} / ${side} ${role}: fixture and marker`, async () => {
          const { GET } =
            entry.kind === "route-list"
              ? await import("@/app/api/routes/route")
              : entry.kind === "order-detail"
                ? await import("@/app/api/orders/[id]/route")
                : entry.kind === "active-order"
                  ? await import("@/app/api/drivers/[id]/active-order/route")
                  : entry.kind === "route-detail"
                    ? await import("@/app/api/routes/[routeId]/route")
                    : entry.kind === "payments"
                      ? await import("@/app/api/payments/route")
                      : entry.kind === "mobile-list"
                        ? await import("@/app/api/m/orders/route")
                        : await import("@/app/api/m/orders/[id]/route")
          const id = recordId(entry.kind === "active-order" ? "driver" : "order", side),
            routeId = recordId("route", side)
          const request = new NextRequest(
            `http://localhost/api/${entry.kind === "route-list" ? "routes" : entry.kind === "route-detail" ? `routes/${routeId}` : entry.kind === "order-detail" ? `orders/${id}` : entry.kind === "active-order" ? `drivers/${id}/active-order` : entry.kind === "payments" ? "payments" : `m/orders/${entry.kind === "mobile-detail" ? id : ""}`}`,
            { headers: { cookie: cookies.get(`${side}-${role}`)! } }
          )
          const captured: string[] = []
          const spies = (["log", "warn", "error", "info"] as const).map((name) =>
            vi.spyOn(console, name).mockImplementation((...args) => {
              captured.push(
                args.map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: null }))).join(" ")
              )
            })
          )
          const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
            captured.push(inspect({ input, init }, { depth: null }))
            throw new Error("External requests are forbidden in the contact fixture")
          })
          try {
            const beforeRows = await snapshotRows(orgId(side))
            // Prisma emits query events asynchronously: do not attribute the
            // snapshot's AtiCache read to the handler under test.
            await new Promise<void>((resolve) => setImmediate(resolve))
            const start = queries.length
            const response = await (
              GET as (
                request: NextRequest,
                context: { params: Promise<{ id: string; routeId: string }> }
              ) => Promise<Response>
            )(request, { params: Promise.resolve({ id, routeId }) })
            expect(response.status).toBe(200)
            await new Promise<void>((resolve) => setImmediate(resolve))
            const cacheReads = queries.slice(start).filter((query) => /\bSELECT\b[\s\S]*"AtiCache"/i.test(query))
            const payload = await response.clone().json()
            if (entry.kind === "route-list")
              expect(payload.routes.some((route: { id: string }) => route.id === recordId("route", side))).toBe(true)
            else if (entry.kind === "route-detail") expect(payload.route.id).toBe(routeId)
            else if (entry.kind === "active-order") expect(payload.order.id).toBe(recordId("order", side))
            else if (entry.kind === "mobile-list" || entry.kind === "payments")
              expect(payload.orders.some((order: { id: string }) => order.id === id)).toBe(true)
            else expect(payload.order.id).toBe(id)
            await inspectResponse(response)
            for (const marker of markers) expect(extractPhones(captured.join("\n"))).not.toContain(marker)
            expect(cacheReads.length, "bounded AtiCache batches").toBeLessThanOrEqual(2)
            await assertNoNewMarkerRows(orgId(side), beforeRows)
            const key = `${entry.file} GET`
            if (!passed.has(key)) passed.set(key, new Set())
            passed.get(key)!.add(`${side}-${role}`)
          } finally {
            fetchSpy.mockRestore()
            for (const spy of spies) spy.mockRestore()
          }
        }, 30000)
      for (const role of entry.denied)
        it(`GET ${entry.file} / ${side} ${role} denied`, async () => {
          const { GET } =
            entry.kind === "route-list"
              ? await import("@/app/api/routes/route")
              : entry.kind === "order-detail"
                ? await import("@/app/api/orders/[id]/route")
                : entry.kind === "active-order"
                  ? await import("@/app/api/drivers/[id]/active-order/route")
                  : entry.kind === "route-detail"
                    ? await import("@/app/api/routes/[routeId]/route")
                    : entry.kind === "payments"
                      ? await import("@/app/api/payments/route")
                      : entry.kind === "mobile-list"
                        ? await import("@/app/api/m/orders/route")
                        : await import("@/app/api/m/orders/[id]/route")
          const id = recordId(entry.kind === "active-order" ? "driver" : "order", side),
            routeId = recordId("route", side)
          const request = new NextRequest(
            `http://localhost/api/${entry.kind === "route-list" ? "routes" : entry.kind === "route-detail" ? `routes/${routeId}` : entry.kind === "order-detail" ? `orders/${id}` : entry.kind === "active-order" ? `drivers/${id}/active-order` : entry.kind === "payments" ? "payments" : `m/orders/${entry.kind === "mobile-detail" ? id : ""}`}`,
            { headers: { cookie: cookies.get(`${side}-${role}`)! } }
          )
          const response = await (
            GET as (
              request: NextRequest,
              context: { params: Promise<{ id: string; routeId: string }> }
            ) => Promise<Response>
          )(request, { params: Promise.resolve({ id, routeId }) })
          await inspectForbidden(response)
          const key = `${entry.file} GET`
          if (!rejected.has(key)) rejected.set(key, new Set())
          rejected.get(key)!.add(`${side}-${role}`)
        }, 30000)
    }

  for (const side of ["a", "b"])
    it(`notification and event matching is scoped to the linked order / ${side}`, async () => {
      const organizationId = orgId(side),
        routeId = recordId("route", side),
        orderId = recordId("order", side)
      const otherId = recordId("unrelated-order", side),
        cacheId = recordId("unrelated-cache", side)
      await db.atiCache.create({
        data: {
          id: cacheId,
          organizationId,
          atiLoadId: recordId("unrelated-load", side),
          routeFrom: "Тула",
          routeTo: "Москва",
          contactPhone: allowedPhone,
          expiresAt: deadline,
        },
      })
      await db.order.create({
        data: {
          id: otherId,
          organizationId,
          source: "ATI",
          atiCacheId: cacheId,
          routeId,
          clientName: "Other",
          clientContact: "",
          routeFrom: "Тула",
          routeTo: "Москва",
          distance: 200,
          weight: 1000,
          cargoType: "Fixture",
          status: "in_route",
        },
      })
      const ownNote = await db.notification.create({
        data: {
          organizationId,
          userId: "all_staff",
          userRole: "staff",
          type: "fixture",
          title: "Own client",
          message: `Свой клиент ${allowedPhone}`,
          orderId,
        },
      })
      await db.notification.create({
        data: {
          organizationId,
          userId: "all_staff",
          userRole: "staff",
          type: "fixture",
          title: "Other",
          message: "Другое уведомление",
          orderId: otherId,
        },
      })
      const missingNote = await db.notification.create({
        data: {
          organizationId,
          userId: "all_staff",
          userRole: "staff",
          type: "fixture",
          title: "Missing",
          message: `Контакт ${side === "a" ? markerA : markerB}`,
          orderId: recordId("does-not-exist", side),
        },
      })
      const ownEvent = await db.routeEvent.create({
        data: {
          organizationId,
          routeId,
          driverId: recordId("driver", side),
          orderId,
          type: "note",
          data: `Свой клиент ${allowedPhone}`,
        },
      })
      const foreignEvent = await db.routeEvent.create({
        data: {
          organizationId,
          routeId,
          driverId: recordId("driver", side),
          orderId: recordId("order", side === "a" ? "b" : "a"),
          type: "note",
          data: `Контакт ${side === "a" ? markerA : markerB}`,
        },
      })
      const headers = { cookie: cookies.get(`${side}-admin`)! }
      const noteResponse = await notificationsGet(new NextRequest("http://localhost/api/notifications", { headers }))
      const notes = JSON.parse(await inspectResponse(noteResponse)).notifications
      expect(notes.find((note: { id: string }) => note.id === ownNote.id).message).toBe(`Свой клиент ${allowedPhone}`)
      expect(notes.find((note: { id: string }) => note.id === missingNote.id).message).toBe("")
      const eventResponse = await eventsGet(
        new NextRequest(`http://localhost/api/routes/${routeId}/events`, { headers }),
        { params: Promise.resolve({ routeId }) }
      )
      const events = JSON.parse(await inspectResponse(eventResponse)).events
      expect(events.find((event: { id: string }) => event.id === ownEvent.id).data).toBe(`Свой клиент ${allowedPhone}`)
      expect(events.find((event: { id: string }) => event.id === foreignEvent.id).data).toBeNull()
      associationPassed.add(side)
    }, 30000)

  const clientGetCases = [
    { file: "app/api/clients/[clientId]/route.ts", kind: "detail" },
    { file: "app/api/clients/export/route.ts", kind: "csv" },
  ] as const
  for (const entry of clientGetCases)
    for (const side of ["a", "b"]) {
      for (const role of ["admin", "logist"])
        it(`GET ${entry.file} / ${side} ${role}: own client and export`, async () => {
          const { GET } =
            entry.kind === "detail"
              ? await import("@/app/api/clients/[clientId]/route")
              : await import("@/app/api/clients/export/route")
          const clientId = recordId("client", side),
            captured: string[] = []
          const spies = (["log", "warn", "error", "info"] as const).map((name) =>
            vi.spyOn(console, name).mockImplementation((...args) => {
              captured.push(
                args.map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: null }))).join(" ")
              )
            })
          )
          const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
            captured.push(inspect({ input, init }, { depth: null }))
            throw new Error("External requests are forbidden in the contact fixture")
          })
          try {
            const beforeRows = await snapshotRows(orgId(side))
            const start = queries.length
            const response = await (
              GET as (request: NextRequest, context: { params: Promise<{ clientId: string }> }) => Promise<Response>
            )(
              new NextRequest(`http://localhost/api/clients/${entry.kind === "detail" ? clientId : "export"}`, {
                headers: { cookie: cookies.get(`${side}-${role}`)! },
              }),
              { params: Promise.resolve({ clientId }) }
            )
            const text = await inspectResponse(response)
            expect(extractPhones(text)).toContain(allowedPhone)
            if (entry.kind === "detail") {
              const payload = JSON.parse(text)
              expect(payload.client.id).toBe(clientId)
              expect(payload.orders.some((order: { id: string }) => order.id === recordId("order", side))).toBe(true)
            } else {
              expect(response.headers.get("content-type")).toMatch(/^text\/csv/i)
              expect(response.headers.get("x-clients-count")).not.toBe("0")
              expect(text).toContain(`Client ${side}`)
            }
            expect(
              queries.slice(start).filter((query) => /\bSELECT\b[\s\S]*"AtiCache"/i.test(query)).length
            ).toBeLessThanOrEqual(2)
            for (const marker of markers) expect(extractPhones(captured.join("\n"))).not.toContain(marker)
            await assertNoNewMarkerRows(orgId(side), beforeRows)
            const key = `${entry.file} GET`
            if (!passed.has(key)) passed.set(key, new Set())
            passed.get(key)!.add(`${side}-${role}`)
          } finally {
            fetchSpy.mockRestore()
            for (const spy of spies) spy.mockRestore()
          }
        }, 30000)
      it(`GET ${entry.file} / ${side} driver denied`, async () => {
        const { GET } =
          entry.kind === "detail"
            ? await import("@/app/api/clients/[clientId]/route")
            : await import("@/app/api/clients/export/route")
        const clientId = recordId("client", side)
        const response = await (
          GET as (request: NextRequest, context: { params: Promise<{ clientId: string }> }) => Promise<Response>
        )(
          new NextRequest(`http://localhost/api/clients/${entry.kind === "detail" ? clientId : "export"}`, {
            headers: { cookie: cookies.get(`${side}-driver`)! },
          }),
          { params: Promise.resolve({ clientId }) }
        )
        await inspectForbidden(response)
        const key = `${entry.file} GET`
        if (!rejected.has(key)) rejected.set(key, new Set())
        rejected.get(key)!.add(side)
      }, 30000)
    }

  it("guard: every inventoried page has real passing role-render coverage or a proven exclusion", () => {
    const classification = JSON.parse(readFileSync("docs/route-builder-contact-classification-v29.json", "utf8")) as {
      pageEntries: {
        file: string
        disposition: string
        models: string[]
        externalCalls: string[]
        unknownCount: number
      }[]
    }
    // There is currently no integrated role-render fixture. Never treat a
    // static classification or a client-only source file as a successful render.
    const missing = classification.pageEntries
      .filter((page) => {
        if (page.disposition === "exclude") {
          expect(page.models).toEqual([])
          expect(page.externalCalls).toEqual([])
          expect(page.unknownCount).toBe(0)
          return false
        }
        return true
      })
      .map((page) => `${page.file}: no role-render fixture or marker/side-effect inspection`)
    const inventory = readFileSync("docs/route-builder-contact-inventory-v27.md", "utf8")
    const documented = [...inventory.matchAll(/^- `(app\/(?:[^`]+\/)?page\.tsx)`/gm)].map((match) => match[1])
    const pageFiles = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const file = path.join(dir, entry.name)
        return entry.isDirectory() ? pageFiles(file) : /^page\.(tsx?|jsx?)$/.test(entry.name) ? [file] : []
      })
    expect([...new Set(documented)].sort(), "page inventory differs from filesystem").toEqual(pageFiles("app").sort())
    expect(
      classification.pageEntries.map((page) => page.file).sort(),
      "page classification differs from inventory"
    ).toEqual(documented.sort())
    console.info(`Unverified pages (${missing.length}):\n${missing.join("\n")}`)
  })

  it("guard: every inventoried method has real passing coverage or a model-specific exclusion", () => {
    const inventory = readFileSync("docs/route-builder-contact-inventory-v27.md", "utf8")
    const methods = [
      ...inventory.matchAll(
        /^\| `(app\/api\/[^`]+\/route\.(?:ts|tsx|js|jsx))`\s*\|\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\|/gm
      ),
    ].map((match) => `${match[1]} ${match[2]}`)
    expect(methods.length).toBeGreaterThan(0)
    const routeFiles = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const file = path.join(dir, entry.name)
        return entry.isDirectory() ? routeFiles(file) : /^route\.(?:ts|tsx|js|jsx)$/.test(entry.name) ? [file] : []
      })
    const actual = routeFiles("app/api").flatMap((file) => {
      const content = readFileSync(file, "utf8")
      const exported = [
        ...content.matchAll(
          /export\s+(?:async\s+function|const|function)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g
        ),
      ].map((match) => `${file} ${match[1]}`)
      expect(exported.length, `${file}: route exports require review`).toBeGreaterThan(0)
      return exported
    })
    expect([...new Set(methods)].sort(), "route inventory differs from filesystem").toEqual(actual.sort())
    const classification = JSON.parse(readFileSync("docs/route-builder-contact-classification-v29.json", "utf8")) as {
      entries: {
        file: string
        method: string
        disposition: string
        models: string[]
        externalCalls: string[]
        unknownCount: number
      }[]
    }
    expect(
      classification.entries.map((item) => `${item.file} ${item.method}`).sort(),
      "classification differs from inventory"
    ).toEqual([...methods].sort())
    // One row per inventoried method. Unknown parameters/roles are explicit,
    // not inferred from another endpoint or treated as a passing test.
    const methodTable = classification.entries.map((analysis) => {
      const key = `${analysis.file} ${analysis.method}`
      const initial = cases.find((item) => `${item.file} GET` === key)
      const extra = extraGetCases.find((item) => `${item.file} GET` === key)
      const client = clientGetCases.find((item) => `${item.file} GET` === key)
      const mutation =
        ["app/api/orders/[id]/route.ts PATCH", "app/api/payments/route.ts PATCH"].includes(key) ||
        mutationCases.some((item) => `${item.file} ${item.method}` === key)
      const roles: readonly string[] | null =
        initial?.roles ?? extra?.roles ?? (client || mutation ? ["admin", "logist"] : null)
      return {
        key,
        analysis,
        roles,
        parameters: roles
          ? {
              id: "fixture order/client/driver where required",
              routeId: "fixture route where required",
              tenant: "both",
            }
          : null,
        body: !mutation
          ? null
          : key.includes("payments")
            ? { orderId: "fixture order", isPaid: true }
            : key.includes("document-dispatch")
              ? { document: "invoice", channel: "messenger", recipient: "own client phone" }
              : key.includes("negotiation")
                ? { kind: "note", text: "Проверенная запись" }
                : { requirements: "fixture marker" },
        expectedFixture: roles ? "successful nonempty fixture response, checked markers and side effects" : null,
        unverifiedReason: roles ? null : "scenario, roles, fixture and successful call not yet established",
      }
    })
    expect(methodTable).toHaveLength(methods.length)
    expect(new Set(methodTable.map((row) => row.key)).size).toBe(methods.length)
    const missing = methods.filter((key) => {
      const row = methodTable.find((item) => item.key === key)
      const analysis = row?.analysis
      if (!row || !analysis) return true
      if (analysis.disposition === "exclude") {
        expect(analysis.models).toEqual([])
        expect(analysis.externalCalls).toEqual([])
        expect(analysis.unknownCount).toBe(0)
        return false
      }
      if (analysis.disposition !== "test" || !row.roles || !row.parameters || !row.expectedFixture) return true
      const entry = cases.find((candidate) => `${candidate.file} GET` === key)
      const extra = extraGetCases.find((candidate) => `${candidate.file} GET` === key)
      const client = clientGetCases.find((candidate) => `${candidate.file} GET` === key)
      const roles: readonly string[] | undefined =
        entry?.roles ??
        extra?.roles ??
        (client ? ["admin", "logist"] : undefined) ??
        (["app/api/orders/[id]/route.ts PATCH", "app/api/payments/route.ts PATCH"].includes(key) ||
        mutationCases.some((item) => `${item.file} ${item.method}` === key)
          ? ["admin", "logist"]
          : undefined)
      if (!roles) return true // No model-specific exemptions have been established yet.
      const done = passed.get(key) ?? new Set<string>()
      return ["a", "b"].some(
        (side) =>
          roles.some((role) => !done.has(`${side}-${role}`)) ||
          !scalingPassed.has(`${key} ${side}`) ||
          (["app/api/notifications/route.ts GET", "app/api/routes/[routeId]/events/route.ts GET"].includes(key) &&
            !associationPassed.has(side)) ||
          (extra
            ? extra.denied.some((role) => !rejected.get(key)?.has(`${side}-${role}`))
            : !rejected.get(key)?.has(side))
      )
    })
    console.info(`Unverified methods (${missing.length}):\n${missing.join("\n")}`)
  })
})

// Exercises the shared scanner independently of database availability.
describe("v28 response marker scanner", () => {
  it("fails closed on markers in changed fields, including duplicates of historical values", () => {
    const before = { text: `Исторический ${markerA}`, unchanged: markerB, nested: { field: "ok" } }
    expect(markerWrites(before, before)).toEqual([])
    expect(markerWrites({ ...before, text: `${before.text}; ещё ${markerA}` }, before)).toEqual(["record.text"])
    expect(markerWrites({ ...before, nested: { field: markerA } }, before)).toEqual(["record.nested.field"])
    expect(markerWrites({ ...before, nested: { field: "safe" } }, before)).toEqual([])
  })
  it("detects both phone representations in body and headers and fails closed on opaque PDFs", async () => {
    await expect(
      inspectResponse(new Response("phone 8 (999) 228-71-01", { headers: { "content-type": "text/plain" } }))
    ).rejects.toThrow()
    await expect(
      inspectResponse(new Response("ok", { headers: { "x-contact": "+7 999 228 72 02" } }))
    ).rejects.toThrow()
    await expect(
      inspectResponse(
        new Response('{"phone":"\\u002b79992287101"}', { headers: { "content-type": "application/json" } })
      )
    ).rejects.toThrow()
    await expect(
      inspectResponse(new Response("opaque", { headers: { "content-type": "application/pdf" } }))
    ).rejects.toThrow()
    await expect(
      inspectResponse(new Response("ordinary content", { headers: { "content-type": "text/plain" } }))
    ).resolves.toBe("ordinary content")
  })
})
