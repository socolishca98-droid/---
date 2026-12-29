// Real PostgreSQL contact fixture. In regular CI it is skipped; only the
// explicitly guarded disposable scratch_test workflow is allowed to enable it.
import { randomBytes, randomUUID } from "node:crypto"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { extractPhones } from "@/lib/clients/normalize"
import { STAFF_COOKIE, DRIVER_COOKIE } from "@/lib/auth/constants"
import { buildTokenPayload, signSessionToken } from "@/lib/auth/token"

const enabled = process.env.V28_CONTACT_DB === "1"
const markerA = "+79992287101"
const markerB = "+79992287202"
const allowedPhone = "+79992287303"
const markers = [markerA, markerB]
const prefix = `v28-${randomUUID()}`
const orgId = (side: string) => `${prefix}-org-${side}`
const recordId = (kind: string, side: string) => `${prefix}-${kind}-${side}`

// Fail closed for binary formats whose internal text cannot be inspected here.
// Extend with a real parser before claiming coverage for PDF/zip/other binaries.
async function inspectResponse(response: Response, expectedStatus = 200) {
  expect(response.status).toBe(expectedStatus)
  const contentType = response.headers.get("content-type") ?? ""
  expect(contentType).not.toMatch(/pdf|zip|octet-stream|image\//i)
  const bytes = Buffer.from(await response.arrayBuffer())
  const variants = [bytes.toString("utf8"), bytes.toString("utf16le"), JSON.stringify([...response.headers])]
  for (const variant of variants) {
    const phones = extractPhones(variant)
    for (const marker of markers) expect(phones, `marker in response or headers (${contentType})`).not.toContain(marker)
  }
  return bytes.toString("utf8")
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
  let documentsGet: typeof import("@/app/api/routes/[routeId]/documents/route").GET
  const cookies = new Map<string, string>()
  const deadline = new Date(Date.now() + 86400000)

  beforeAll(async () => {
    checkTarget()
    process.env.AUTH_SECRET = randomBytes(32).toString("hex")
    const { PrismaClient } = await import("@prisma/client")
    db = new PrismaClient()
    // Only the Prisma transport is redirected to the real client: handlers,
    // session verification, and document generation remain the actual code.
    vi.doMock("@/lib/prisma", () => ({ prisma: db }))
    vi.doMock("server-only", () => ({}))
    ;({ GET: ordersGet } = await import("@/app/api/orders/route"))
    ;({ GET: documentsGet } = await import("@/app/api/routes/[routeId]/documents/route"))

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
      await db.notification.create({
        data: {
          organizationId,
          userId: recordId("admin", side),
          userRole: "admin",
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
        data: { organizationId, routeId: recordId("route", side), payload: JSON.stringify({ phone: marker }) },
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
    expect(await db.orderNegotiation.count({ where: { organizationId: { in: [orgId("a"), orgId("b")] } } })).toBe(2)
    expect(await db.routeEvent.count({ where: { organizationId: { in: [orgId("a"), orgId("b")] } } })).toBe(2)
    expect(await db.notification.count({ where: { organizationId: { in: [orgId("a"), orgId("b")] } } })).toBe(2)
    expect(await db.manualRoutePlan.count({ where: { organizationId: { in: [orgId("a"), orgId("b")] } } })).toBe(2)
  })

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
})

// Exercises the shared scanner independently of database availability.
describe("v28 response marker scanner", () => {
  it("detects both phone representations in body and headers and fails closed on opaque PDFs", async () => {
    await expect(
      inspectResponse(new Response("phone 8 (999) 228-71-01", { headers: { "content-type": "text/plain" } }))
    ).rejects.toThrow()
    await expect(
      inspectResponse(new Response("ok", { headers: { "x-contact": "+7 999 228 72 02" } }))
    ).rejects.toThrow()
    await expect(
      inspectResponse(new Response("opaque", { headers: { "content-type": "application/pdf" } }))
    ).rejects.toThrow()
    await expect(
      inspectResponse(new Response("ordinary content", { headers: { "content-type": "text/plain" } }))
    ).resolves.toBe("ordinary content")
  })
})
