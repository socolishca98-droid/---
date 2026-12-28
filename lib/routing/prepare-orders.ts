import type { Prisma } from "@prisma/client"
import { normalizeOrderStatus, orderStatusLabel } from "../orders/stages"
import { historicalAtiContact, independentOrderContact } from "../ati/contact-policy"

export type PrepareItem = {
  source: "order" | "cache"
  id: string
  agreedPrice: number
  /** Версия существующего заказа, видимая логисту до подготовки. */
  expectedUpdatedAt?: string
  expectedOrderId?: string
  previousAgreedPrice?: number
  expectedCargo?: {
    routeFrom: string
    routeTo: string
    weight: number | null
    volume: number | null
    truckType: string | null
    loadingDate: string | null
  }
}

export class PreparationError extends Error {
  constructor(
    public code: string,
    message: string
  ) {
    super(message)
  }
}

const selected = {
  id: true,
  organizationId: true,
  source: true,
  atiCacheId: true,
  status: true,
  negotiationStatus: true,
  agreedPrice: true,
  updatedAt: true,
  routeId: true,
  assignedDriverId: true,
  assignedVehicleId: true,
  archivedAt: true,
  clientId: true,
  clientName: true,
  clientContact: true,
} as const

/** All mutations occur in the caller's transaction; any failure rolls back the entire batch. */
export async function prepareOrders(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string
    userId: string
    userName: string | null
    userEmail: string | null
    ip: string | null
    items: PrepareItem[]
  }
) {
  const { organizationId, items } = input
  const seenOrders = new Set<string>()
  const result: Array<{
    id: string
    updatedAt: string
    cacheId: string | null
    clientId: string | null
    clientName: string | null
    clientContact: string
    paymentType: string | null
    vatIncluded: boolean
  }> = []
  const contactOrders: Array<{
    id: string
    organizationId: string | null
    atiCacheId: string | null
    clientId: string | null
    clientContact: string
  }> = []
  for (const item of items) {
    let cache: Awaited<ReturnType<typeof tx.atiCache.findFirst>> | null = null
    let order: Prisma.OrderGetPayload<{ select: typeof selected }> | null = null
    if (item.source === "cache") {
      cache = await tx.atiCache.findFirst({ where: { organizationId, id: item.id } })
      if (!cache) throw new PreparationError("load_unavailable", "Груз не найден в базе вашей организации")
      if (cache.status !== "new")
        throw new PreparationError("load_unavailable", "Груз недоступен для нового заказа — обновите подбор")
      // Cache retention is not the shipper's withdrawal. A boundary value
      // requires rechecking and cannot be turned into a confirmed order.
      const expiresAt = cache.expiresAt instanceof Date ? cache.expiresAt.getTime() : NaN
      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now())
        throw new PreparationError(
          "load_refresh_required",
          "Срок хранения данных груза истёк или требует проверки — обновите подбор"
        )
      const expected = item.expectedCargo
      if (
        !expected ||
        expected.routeFrom !== cache.routeFrom ||
        expected.routeTo !== cache.routeTo ||
        expected.weight !== (cache.weight ?? null) ||
        expected.volume !== (cache.volume ?? null) ||
        expected.truckType !== (cache.truckType ?? null) ||
        (expected.loadingDate ? new Date(expected.loadingDate).getTime() : null) !==
          (cache.loadingDate?.getTime() ?? null)
      )
        throw new PreparationError("load_changed", "Данные груза изменились после подбора. Обновите маршрут")
      // Compare the snapshot first: a changed load must not be hidden by a
      // missing confirmation. A client-provided cache/estimated price is never
      // a substitute for an explicit rate in this preparation request.
      if (!Number.isSafeInteger(item.agreedPrice) || item.agreedPrice <= 0 || item.agreedPrice > 2147483647)
        throw new PreparationError("confirmation_required", "Укажите согласованную логистом ставку")
      // Lock the source record until commit, conditional on everything used
      // to create the order and on the ETA/point/body data used downstream.
      const locked = await tx.atiCache.updateMany({
        where: {
          id: cache.id,
          organizationId,
          status: cache.status,
          expiresAt: { gt: new Date() },
          routeFrom: cache.routeFrom,
          routeTo: cache.routeTo,
          weight: cache.weight,
          volume: cache.volume,
          truckType: cache.truckType,
          loadingDate: cache.loadingDate,
          unloadingDate: cache.unloadingDate,
          rawJson: cache.rawJson,
          price: cache.price,
          priceStatus: cache.priceStatus,
          cargoType: cache.cargoType,
          loadingType: cache.loadingType,
          note: cache.note,
          distance: cache.distance,
          firmName: cache.firmName,
          firmId: cache.firmId,
          contactPhone: cache.contactPhone,
          paymentType: cache.paymentType,
          vatIncluded: cache.vatIncluded,
          aiScore: cache.aiScore,
          aiReason: cache.aiReason,
        },
        data: { status: cache.status },
      })
      if (locked.count !== 1)
        throw new PreparationError("load_changed", "Данные груза изменились во время подготовки. Обновите маршрут")
      order = await tx.order.findFirst({ where: { organizationId, atiCacheId: cache.id }, select: selected })
      // A retry after a lost response is safe. An independently created or
      // edited order must never be silently overwritten by stale ATI data.
      if (order) {
        const replay = order.negotiationStatus === "agreed" && order.agreedPrice === item.agreedPrice
        const knownPrevious =
          item.expectedOrderId === order.id &&
          order.negotiationStatus === "agreed" &&
          order.agreedPrice === item.previousAgreedPrice
        if (!replay && !knownPrevious)
          throw new PreparationError(
            "order_changed",
            "Груз уже взят в работу с другими условиями. Обновите подбор и проверьте заказ"
          )
      }
      if (!order && item.expectedOrderId)
        throw new PreparationError("order_changed", "Подготовленный заказ больше недоступен. Обновите подбор")
      if (!order) {
        order = await tx.order.create({
          data: {
            organizationId,
            source: "ATI",
            sourceId: cache.atiLoadId || null,
            atiCacheId: cache.id,
            routeFrom: cache.routeFrom,
            routeTo: cache.routeTo,
            distance: cache.distance ?? 0,
            weight: cache.weight ?? 0,
            volume: cache.volume ?? null,
            cargoType: cache.cargoType || "Груз",
            loadingType: cache.loadingType || "other",
            requirements: cache.note || null,
            price: cache.price ?? 0,
            priceStatus: cache.priceStatus ?? null,
            priceNegotiable: !cache.price,
            paymentType: cache.paymentType || null,
            clientName: cache.firmName || null,
            clientContact: historicalAtiContact() ?? "",
            clientFirmId: cache.firmId || null,
            deadline: null,
            status: "search",
            negotiationStatus: "new",
            takenAt: new Date(),
            takenById: input.userId,
            aiScore: cache.aiScore ?? 50,
            aiReason: cache.aiReason ?? null,
          },
          select: selected,
        })
        await tx.auditLog.create({
          data: {
            organizationId,
            actorId: input.userId,
            actorEmail: input.userEmail,
            action: "order_take_from_base",
            targetId: order.id,
            targetType: "order",
            ip: input.ip,
            metadata: JSON.stringify({
              atiCacheId: cache.id,
              atiLoadId: cache.atiLoadId,
              routeFrom: cache.routeFrom,
              routeTo: cache.routeTo,
              status: "search",
            }),
          },
        })
      }
    } else {
      if (!Number.isSafeInteger(item.agreedPrice) || item.agreedPrice <= 0 || item.agreedPrice > 2147483647)
        throw new PreparationError("confirmation_required", "Укажите согласованную логистом ставку")
      order = await tx.order.findFirst({ where: { organizationId, id: item.id }, select: selected })
      if (!order) throw new PreparationError("order_unavailable", "Заказ не найден")
      if (!item.expectedUpdatedAt || order.updatedAt.toISOString() !== item.expectedUpdatedAt)
        throw new PreparationError("order_changed", "Заказ изменился. Обновите подбор и проверьте условия")
    }
    if (seenOrders.has(order.id))
      throw new PreparationError("duplicate_order", "Один и тот же заказ указан в маршруте дважды")
    seenOrders.add(order.id)
    const status = normalizeOrderStatus(order.status)
    if (
      order.routeId ||
      order.assignedDriverId ||
      order.assignedVehicleId ||
      order.archivedAt ||
      !status ||
      !["search", "negotiation", "agreed"].includes(status)
    )
      throw new PreparationError("order_unavailable", "Заказ уже назначен, закрыт или недоступен. Обновите подбор")
    const priceChanged = order.agreedPrice !== item.agreedPrice
    const statusChanged = status !== "agreed"
    if (priceChanged || statusChanged || order.negotiationStatus !== "agreed") {
      const updated = await tx.order.updateMany({
        where: {
          id: order.id,
          organizationId,
          routeId: null,
          assignedDriverId: null,
          assignedVehicleId: null,
          archivedAt: null,
          status: order.status,
          agreedPrice: order.agreedPrice,
          negotiationStatus: order.negotiationStatus,
          updatedAt: order.updatedAt,
        },
        data: { status: "agreed", negotiationStatus: "agreed", agreedPrice: item.agreedPrice },
      })
      if (updated.count !== 1)
        throw new PreparationError("order_changed", "Заказ изменился во время подготовки. Обновите подбор")
      if (priceChanged)
        await tx.orderNegotiation.create({
          data: {
            organizationId,
            orderId: order.id,
            kind: "price_change",
            text: `Согласованная цена: ${order.agreedPrice ?? "не задана"} → ${item.agreedPrice}`,
            priceOffer: item.agreedPrice,
            authorId: input.userId,
            authorName: input.userName,
          },
        })
      if (statusChanged)
        await tx.orderNegotiation.create({
          data: {
            organizationId,
            orderId: order.id,
            kind: "status_change",
            text: `Статус: ${orderStatusLabel(order.status)} → ${orderStatusLabel("agreed")}`,
            authorId: input.userId,
            authorName: input.userName,
          },
        })
      order = await tx.order.findFirst({ where: { organizationId, id: order.id }, select: selected })
      if (!order) throw new PreparationError("order_changed", "Заказ недоступен")
    }
    contactOrders.push(order)
    result.push({
      id: order.id,
      updatedAt: order.updatedAt.toISOString(),
      cacheId: cache?.id ?? null,
      clientId: order.clientId,
      clientName: order.clientName,
      clientContact: "",
      paymentType: cache?.paymentType ?? null,
      vatIncluded: cache?.vatIncluded ?? false,
    })
  }
  const cacheIds = [...new Set(contactOrders.flatMap((order) => (order.atiCacheId ? [order.atiCacheId] : [])))]
  const clientIds = [...new Set(contactOrders.flatMap((order) => (order.clientId ? [order.clientId] : [])))]
  const caches = cacheIds.length
    ? await tx.atiCache.findMany({
        where: { organizationId, id: { in: cacheIds } },
        select: { id: true, organizationId: true, contactPhone: true },
      })
    : []
  const clients = clientIds.length
    ? await tx.client.findMany({
        where: { organizationId, id: { in: clientIds } },
        select: { id: true, organizationId: true, phone: true },
      })
    : []
  const cacheMap = new Map(
    caches
      .filter((cache) => cache.organizationId === organizationId && cacheIds.includes(cache.id))
      .map((cache) => [cache.id, cache])
  )
  const clientMap = new Map(
    clients
      .filter((client) => client.organizationId === organizationId && clientIds.includes(client.id))
      .map((client) => [client.id, client.phone])
  )
  for (let index = 0; index < result.length; index++) {
    const order = contactOrders[index]
    result[index].clientContact =
      (order.clientId ? clientMap.get(order.clientId) : null) ??
      independentOrderContact(order, {
        organizationId,
        linkedCache: order.atiCacheId ? cacheMap.get(order.atiCacheId) : null,
      }) ??
      ""
  }
  return result
}
