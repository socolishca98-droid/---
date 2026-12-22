import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization } from "@/lib/org"
import { ensureOrderClient } from "@/lib/clients/service"
import { getClientIp } from "@/lib/rate-limiter"
import { prepareOrders, PreparationError, type PrepareItem } from "@/lib/routing/prepare-orders"

export const dynamic = "force-dynamic"

function validCargo(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const cargo = value as Record<string, unknown>
  if (
    Object.keys(cargo).sort().join(",") !==
    ["loadingDate", "routeFrom", "routeTo", "truckType", "volume", "weight"].sort().join(",")
  )
    return false
  const finiteOrNull = (x: unknown) => x === null || (typeof x === "number" && Number.isFinite(x))
  return (
    typeof cargo.routeFrom === "string" &&
    cargo.routeFrom.length > 0 &&
    cargo.routeFrom.length <= 2000 &&
    typeof cargo.routeTo === "string" &&
    cargo.routeTo.length > 0 &&
    cargo.routeTo.length <= 2000 &&
    finiteOrNull(cargo.weight) &&
    finiteOrNull(cargo.volume) &&
    (cargo.truckType === null || (typeof cargo.truckType === "string" && cargo.truckType.length <= 2000)) &&
    (cargo.loadingDate === null ||
      (typeof cargo.loadingDate === "string" && Number.isFinite(Date.parse(cargo.loadingDate))))
  )
}

export async function POST(request: NextRequest) {
  const auth = await requireStaffAuth(request)
  if (auth.error) return auth.error
  const org = requireStaffOrganization(auth.user)
  if (!org.ok) return org.response
  const body = await request.json().catch(() => null)
  if (
    !body ||
    Object.keys(body).some((key) => key !== "items") ||
    !Array.isArray(body.items) ||
    body.items.length < 1 ||
    body.items.length > 50
  )
    return NextResponse.json({ success: false, error: "Укажите от 1 до 50 грузов" }, { status: 400 })
  const keys = new Set<string>()
  for (const item of body.items) {
    if (
      !item ||
      typeof item !== "object" ||
      Object.keys(item).some(
        (key) =>
          ![
            "source",
            "id",
            "agreedPrice",
            "expectedUpdatedAt",
            "expectedOrderId",
            "previousAgreedPrice",
            "expectedCargo",
          ].includes(key)
      ) ||
      !["cache", "order"].includes(item.source) ||
      typeof item.id !== "string" ||
      !item.id.trim() ||
      item.id.length > 100 ||
      item.id !== item.id.trim() ||
      !Number.isSafeInteger(item.agreedPrice) ||
      item.agreedPrice <= 0 ||
      item.agreedPrice > 2147483647 ||
      (item.source === "order" &&
        (typeof item.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(item.expectedUpdatedAt)))) ||
      (item.source === "cache" && (item.expectedUpdatedAt !== undefined || !validCargo(item.expectedCargo))) ||
      (item.source === "order" && item.expectedCargo !== undefined) ||
      (item.source === "order" && (item.expectedOrderId !== undefined || item.previousAgreedPrice !== undefined)) ||
      ((item.expectedOrderId !== undefined || item.previousAgreedPrice !== undefined) &&
        (item.source !== "cache" ||
          typeof item.expectedOrderId !== "string" ||
          !item.expectedOrderId.trim() ||
          item.expectedOrderId.length > 100 ||
          item.expectedOrderId !== item.expectedOrderId.trim() ||
          !Number.isSafeInteger(item.previousAgreedPrice) ||
          item.previousAgreedPrice <= 0 ||
          item.previousAgreedPrice > 2147483647)) ||
      keys.has(`${item.source}:${item.id}`)
    )
      return NextResponse.json(
        { success: false, error: "Проверьте грузы, версии заказов и согласованные ставки" },
        { status: 400 }
      )
    keys.add(`${item.source}:${item.id}`)
  }
  // A client's rate or a planning result is not independently persisted
  // confirmation that an external announcement can be picked up. Until a
  // confirmation workflow exists, do not convert cache proposals directly
  // into agreed orders here. Existing independent orders remain supported.
  if (body.items.some((item: { source: string }) => item.source === "cache"))
    return NextResponse.json({ success: false, code: "confirmation_required", error: "Предварительный груз нельзя подготовить автоматически. Сначала оформите и согласуйте самостоятельный заказ." }, { status: 409 })
  try {
    const items = await prisma.$transaction(
      (tx) =>
        prepareOrders(tx, {
          organizationId: org.organizationId,
          userId: org.userId,
          userName: auth.user.name || auth.user.email || null,
          userEmail: auth.user.email ?? null,
          ip: getClientIp(request),
          items: body.items as PrepareItem[],
        }),
      { timeout: 30000 }
    )
    // Client-card linkage is intentionally after the atomic business-data batch,
    // as in /orders/from-cache. A failure is visible and retryable.
    let warning: string | undefined
    for (const item of items) {
      if (!item.cacheId || item.clientId || !item.clientName) continue
      try {
        const linked = await ensureOrderClient({
          organizationId: org.organizationId,
          orderId: item.id,
          clientName: item.clientName,
          clientContact: item.clientContact,
          paymentType: item.paymentType,
          vatType: item.vatIncluded ? "included" : null,
        })
        if (!linked) warning = "Заказы сохранены, но не все привязаны к клиентам. Проверьте карточки заказов."
      } catch (error) {
        console.error("[routes/prepare] client linkage failed", error)
        warning = "Заказы сохранены, но не все привязаны к клиентам. Проверьте карточки заказов."
      }
    }
    return NextResponse.json({
      success: true,
      orders: items.map((item) => ({ id: item.id, updatedAt: item.updatedAt })),
      ...(warning ? { warning } : {}),
    })
  } catch (error) {
    if (error instanceof PreparationError)
      return NextResponse.json({ success: false, code: error.code, error: error.message }, { status: 409 })
    if (error && typeof error === "object" && "code" in error && error.code === "P2002")
      return NextResponse.json(
        {
          success: false,
          code: "order_changed",
          error: "Груз одновременно взяли в работу. Обновите подбор и проверьте заказ",
        },
        { status: 409 }
      )
    console.error("[routes/prepare] failed", error)
    return NextResponse.json(
      { success: false, error: "Не удалось подтвердить подготовку заказов. Проверьте заказы перед повтором." },
      { status: 500 }
    )
  }
}
