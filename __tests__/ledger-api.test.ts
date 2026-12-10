import { beforeEach, afterEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  org: vi.fn(),
  read: vi.fn(),
  record: vi.fn(),
  review: vi.fn(),
  store: vi.fn(),
}))
vi.mock("@/lib/auth/session", () => ({ requireStaff: mocks.auth }))
vi.mock("@/lib/org", () => ({ requireOrganization: mocks.org }))
vi.mock("@/lib/payments/ledger-postgres", () => ({ createPostgresLedgerStore: mocks.store }))
vi.mock("@/lib/payments/ledger-service", () => ({
  readLedger: mocks.read,
  recordLedgerEntry: mocks.record,
  reviewLedgerHistory: mocks.review,
}))
import { GET, POST } from "@/app/api/payments/ledger/route"
import { proxy } from "@/proxy"

const request = (method: "GET" | "POST", body?: unknown) =>
  new NextRequest("http://localhost/api/payments/ledger?orderId=order-a", {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  })

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv("NODE_ENV", "test")
  vi.stubEnv("PAYMENT_LEDGER_EXPERIMENTAL", "1")
  vi.stubEnv("DATABASE_URL", "postgresql://localhost/test")
  mocks.auth.mockResolvedValue({ ok: true, value: { user: { id: "staff-a" } } })
  mocks.org.mockReturnValue({ ok: true, organizationId: "org-a", userId: "staff-a" })
  mocks.store.mockReturnValue("store")
  mocks.read.mockResolvedValue({ position: { historyComplete: false }, entries: [] })
  mocks.record.mockResolvedValue({ duplicate: false })
})
afterEach(() => vi.unstubAllEnvs())

describe("экспериментальный API журнала", () => {
  it("в production выключен даже при установленном флаге", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const result = await GET(request("GET"))
    expect(result.status).toBe(503)
    expect((await result.json()).code).toBe("ledger_disabled")
    expect(mocks.store).not.toHaveBeenCalled()
  })

  it("без флага или с SQLite отключён", async () => {
    vi.stubEnv("PAYMENT_LEDGER_EXPERIMENTAL", "0")
    expect((await GET(request("GET"))).status).toBe(503)
    vi.stubEnv("PAYMENT_LEDGER_EXPERIMENTAL", "1")
    vi.stubEnv("DATABASE_URL", "file:./dev.db")
    expect((await GET(request("GET"))).status).toBe(503)
  })

  it("без штабной сессии запрос не достигает журнала", async () => {
    mocks.auth.mockResolvedValue({ ok: false, response: new Response(null, { status: 401 }) })
    expect((await GET(request("GET"))).status).toBe(401)
    expect(mocks.store).not.toHaveBeenCalled()
  })

  it("чтение передаёт организацию из сессии и не кэшируется", async () => {
    const res = await GET(request("GET"))
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(mocks.read).toHaveBeenCalledWith("store", "org-a", "order-a")
  })

  it("запись требует подтверждения и не принимает организацию или сотрудника из тела", async () => {
    const payload = {
      action: "payment",
      orderId: "order-a",
      eventId: "event-001",
      amountKopecks: "10001",
      occurredAt: "2026-11-30T10:00:00.000Z",
    }
    expect((await POST(request("POST", payload))).status).toBe(400)
    expect((await POST(request("POST", { ...payload, confirmed: true, organizationId: "org-b" }))).status).toBe(400)
    expect(mocks.record).not.toHaveBeenCalled()
    expect((await POST(request("POST", { ...payload, confirmed: true }))).status).toBe(200)
    expect(mocks.record).toHaveBeenCalledWith(
      "store",
      expect.objectContaining({ organizationId: "org-a", actorId: "staff-a", kind: "payment", amountKopecks: "10001" })
    )
  })

  it("сверка записывает автора из сессии и требует подтверждения", async () => {
    mocks.review.mockResolvedValue({ duplicate: false, historyComplete: true })
    const body = { action: "complete", orderId: "order-a", eventId: "review-001", confirmed: true }
    expect((await POST(request("POST", body))).status).toBe(200)
    expect(mocks.review).toHaveBeenCalledWith(
      "store",
      expect.objectContaining({ organizationId: "org-a", actorId: "staff-a", kind: "complete", confirmed: true })
    )
  })

  it("CSRF через proxy не обходится произвольным Bearer", async () => {
    const res = await proxy(
      new NextRequest("http://localhost/api/payments/ledger", {
        method: "POST",
        headers: { authorization: "Bearer fake" },
      })
    )
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe("csrf_failed")
  })
})
