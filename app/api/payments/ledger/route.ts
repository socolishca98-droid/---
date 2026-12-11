// Ручная регистрация уже совершённых операций; банковские переводы не выполняются.
import { NextRequest, NextResponse } from "next/server"
import { requireStaff } from "@/lib/auth/session"
import { requireOrganization } from "@/lib/org"
import { prisma } from "@/lib/prisma"
import { LedgerError } from "@/lib/payments/ledger"
import { createPostgresLedgerStore } from "@/lib/payments/ledger-postgres"
import { readLedger, recordLedgerEntry, reviewLedgerHistory, voidLedgerEntry } from "@/lib/payments/ledger-service"

export const dynamic = "force-dynamic"

function enabled(): boolean {
  return process.env.PAYMENT_LEDGER_DISABLED !== "1" && /^postgres(?:ql)?:\/\//i.test(process.env.DATABASE_URL ?? "")
}

function failure(error: unknown): NextResponse {
  if (error instanceof LedgerError) {
    const status = ["order_not_found", "entry_not_found"].includes(error.code)
      ? 404
      : [
            "idempotency_conflict",
            "unchanged_review",
            "refund_exceeds_recorded",
            "not_cancelled",
            "already_voided",
            "void_breaks_balance",
          ].includes(error.code)
        ? 409
        : 400
    return NextResponse.json({ success: false, code: error.code, error: error.message }, { status })
  }
  const code = (error as { code?: unknown })?.code
  if (code === "P2034" || code === "P2002") {
    return NextResponse.json(
      { success: false, code: "retry", error: "Конфликт изменений. Повторите с тем же ключом операции." },
      { status: 409 }
    )
  }
  console.error("[payment-ledger] storage error")
  return NextResponse.json(
    { success: false, error: "Журнал временно недоступен. Повторите с тем же ключом операции." },
    { status: 503 }
  )
}

async function access(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth
  const org = requireOrganization(auth.value)
  if (!org.ok) return org
  if (!enabled()) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { success: false, code: "ledger_disabled", error: "Журнал предоплат ещё не включён." },
        { status: 503 }
      ),
    }
  }
  return { ok: true as const, org }
}

export async function GET(request: NextRequest) {
  const auth = await access(request)
  if (!auth.ok) return auth.response
  const orderId = request.nextUrl.searchParams.get("orderId")
  if (!orderId || orderId.length > 128)
    return NextResponse.json({ success: false, error: "Укажите заказ" }, { status: 400 })
  try {
    const data = await readLedger(createPostgresLedgerStore(prisma), auth.org.organizationId, orderId)
    return NextResponse.json({ success: true, ...data }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    return failure(error)
  }
}

export async function POST(request: NextRequest) {
  const auth = await access(request)
  if (!auth.ok) return auth.response
  const body = await request.json().catch(() => null)
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(
      (key) =>
        ![
          "action",
          "orderId",
          "eventId",
          "amountKopecks",
          "occurredAt",
          "reference",
          "confirmed",
          "targetEventId",
          "reason",
        ].includes(key)
    ) ||
    typeof body.orderId !== "string" ||
    !body.orderId ||
    body.orderId.length > 128 ||
    body.confirmed !== true
  ) {
    return NextResponse.json({ success: false, error: "Проверьте данные и подтвердите действие" }, { status: 400 })
  }
  const context = {
    organizationId: auth.org.organizationId,
    actorId: auth.org.userId,
    orderId: body.orderId,
    eventId: body.eventId,
  }
  try {
    const store = createPostgresLedgerStore(prisma)
    if (body.action === "payment" || body.action === "refund") {
      const result = await recordLedgerEntry(store, {
        ...context,
        kind: body.action,
        amountKopecks: body.amountKopecks,
        occurredAt: body.occurredAt,
        reference: body.reference,
      })
      return NextResponse.json({ success: true, ...result })
    }
    if (body.action === "void") {
      const result = await voidLedgerEntry(store, {
        ...context,
        targetEventId: body.targetEventId,
        reason: body.reason,
        confirmed: true,
      })
      return NextResponse.json({ success: true, ...result })
    }
    if (body.action === "complete" || body.action === "reopen") {
      const result = await reviewLedgerHistory(store, { ...context, kind: body.action, confirmed: true })
      return NextResponse.json({ success: true, ...result })
    }
    return NextResponse.json({ success: false, error: "Неизвестное действие" }, { status: 400 })
  } catch (error) {
    return failure(error)
  }
}
