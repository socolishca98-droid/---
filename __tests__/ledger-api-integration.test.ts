import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"

const state = vi.hoisted(() => ({ db: null as PGlite | null }))
vi.mock("@/lib/auth/session", () => ({
  requireStaff: async (request: NextRequest) => {
    const testUser = request.headers.get("x-test-session")
    if (testUser !== "a" && testUser !== "b")
      return { ok: false, response: NextResponse.json({ success: false }, { status: 401 }) }
    return { ok: true, value: { user: { id: `staff-${testUser}`, organizationId: `org-${testUser}` }, kind: "staff" } }
  },
}))
vi.mock("@/lib/org", () => ({
  requireOrganization: (session: { user: { id: string; organizationId: string } }) => ({
    ok: true,
    organizationId: session.user.organizationId,
    userId: session.user.id,
  }),
}))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: (work: (tx: unknown) => Promise<unknown>) =>
      state.db!.transaction((tx) =>
        work({
          $queryRaw: async (query: { text: string; values: unknown[] }) =>
            (await tx.query(query.text, query.values)).rows,
          $executeRaw: async (query: { text: string; values: unknown[] }) =>
            (await tx.query(query.text, query.values)).affectedRows,
        })
      ),
  },
}))
import { GET, POST } from "@/app/api/payments/ledger/route"

function req(method: "GET" | "POST", user: string, body?: unknown) {
  return new NextRequest("http://localhost/api/payments/ledger?orderId=order-a", {
    method,
    headers: { "x-test-session": user, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

describe("API журнала с настоящим адаптером через PGlite", () => {
  beforeAll(async () => {
    vi.stubEnv("NODE_ENV", "test")
    vi.stubEnv("PAYMENT_LEDGER_EXPERIMENTAL", "1")
    vi.stubEnv("DATABASE_URL", "postgresql://test/db")
    state.db = new PGlite()
    await state.db.exec(
      'CREATE TABLE "Order" ("id" TEXT PRIMARY KEY, "organizationId" TEXT, "status" TEXT, "price" INT, "agreedPrice" INT); INSERT INTO "Order" VALUES (\'order-a\',\'org-a\',\'in_route\',100000,NULL)'
    )
    await state.db.exec(readFileSync("audit/payment-ledger-proposal/postgres.sql", "utf8"))
    await state.db.exec(
      readFileSync("prisma/deploy-migrations/2026-12-12-payment-ledger-corrections.postgres.sql", "utf8")
    )
  })
  afterAll(async () => {
    await state.db?.close()
    vi.unstubAllEnvs()
  })

  it("регистрирует предоплату, отклоняет чужую организацию, повтор и лишний возврат", async () => {
    expect((await GET(req("GET", "no-session"))).status).toBe(401)
    expect((await GET(req("GET", "b"))).status).toBe(404)
    const payment = {
      action: "payment",
      orderId: "order-a",
      eventId: "payment-integration-1",
      amountKopecks: "3000000",
      occurredAt: "2026-11-30T10:00:00.000Z",
      confirmed: true,
    }
    expect((await POST(req("POST", "b", payment))).status).toBe(404)
    const res = await POST(req("POST", "a", payment))
    expect(res.status).toBe(200)
    expect((await res.json()).position.recordedPayments).toBe("3000000")
    expect((await (await POST(req("POST", "a", payment))).json()).duplicate).toBe(true)
    expect((await POST(req("POST", "a", { ...payment, amountKopecks: "1" }))).status).toBe(409)
    const complete = { action: "complete", orderId: "order-a", eventId: "review-integration-1", confirmed: true }
    expect((await POST(req("POST", "a", complete))).status).toBe(200)
    expect((await (await GET(req("GET", "a"))).json()).position.amountToPay).toBe("7000000")
    await state.db!.exec('UPDATE "Order" SET "status"=\'cancelled\' WHERE "id"=\'order-a\'')
    const refund = { ...payment, action: "refund", eventId: "refund-integration-1", amountKopecks: "1000000" }
    expect((await (await POST(req("POST", "a", refund))).json()).position.refundDue).toBe("2000000")
    expect(
      (await POST(req("POST", "a", { ...refund, eventId: "refund-integration-2", amountKopecks: "2000001" }))).status
    ).toBe(409)
    const correction = {
      action: "void",
      orderId: "order-a",
      eventId: "void-integration-1",
      targetEventId: refund.eventId,
      reason: "Ошибочный ввод",
      confirmed: true,
    }
    expect((await POST(req("POST", "b", correction))).status).toBe(404)
    expect((await POST(req("POST", "a", { ...correction, confirmed: false }))).status).toBe(400)
    expect((await POST(req("POST", "a", correction))).status).toBe(200)
    expect((await (await POST(req("POST", "a", correction))).json()).duplicate).toBe(true)
    const corrected = await (await GET(req("GET", "a"))).json()
    expect(corrected.position.recordedRefunds).toBe("0")
    expect(corrected.position.historyComplete).toBe(false)
    expect(corrected.entries.find((entry: { eventId: string }) => entry.eventId === refund.eventId).voidReason).toBe(
      "Ошибочный ввод"
    )
  })
})
