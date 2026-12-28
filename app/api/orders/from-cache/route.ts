// app/api/orders/from-cache/route.ts
//
// POST /api/orders/from-cache — «Взять в работу» груз из накопленной базы ATI.
//
// Зачем: раньше заказ рождался только в момент оформления рейса (POST /api/routes),
// а до рейса груз жил строкой общей таблицы AtiCache — без статуса, без заметок и
// без истории торгов. То есть этапов «Поиск» и «Согласование» у заказа физически
// не существовало. Теперь заказ создаётся в начале процесса:
//   Поиск → Согласование → Маршрут → Документы → Назначение → Контроль.
//
// Три правила, которые здесь важны:
//  1. AtiCache — накопленная база ОРГАНИЗАЦИИ: грузы, найденные её токеном
//     ATI.SU на её площадках. Взять можно только груз из своей базы — строки
//     другой организации невидимы (проверка ниже).
//  2. organizationId берётся из проверенной сессии, а не из тела запроса.
//  3. Внутри организации один груз берётся один раз: @@unique([organizationId, atiCacheId])
//     → повторный запрос возвращает 409 и уже созданный заказ.

import { NextRequest, NextResponse } from "next/server"

import { prisma } from "@/lib/prisma"
import { historicalAtiContact, independentOrderContact } from "@/lib/ati/contact-policy"
import { linkedOrderClientPhones } from "@/lib/clients/order-contacts"
import { requireStaff } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { ensureOrderClient } from "@/lib/clients/service"
import { logAudit } from "@/lib/audit"
import { getClientIp } from "@/lib/rate-limiter"
import { normalizeOrderStatus, orderStageOf, orderStatusLabel } from "@/lib/orders/stages"
import { getActiveAtiToken } from "@/lib/ati/connection"

export const dynamic = "force-dynamic"

/** Груз можно взять в работу, пока он не помечен снятым/неактуальным. */
const UNAVAILABLE_CACHE_STATUSES = ["expired", "archived"] as const

function publicOrder(
  order: {
    id: string
    organizationId: string | null
    status: string
    source?: string | null
    atiCacheId: string | null
    routeFrom: string
    routeTo: string
    distance: number
    weight: number
    price: number | null
    agreedPrice: number | null
    negotiationStatus: string
    cargoType: string
    clientName: string | null
    clientContact: string
    clientId?: string | null
    deadline: Date | null
    createdAt: Date
  },
  linkedPhone: string | undefined,
  organizationId: string,
  linkedCache: { id: string; organizationId: string | null; contactPhone: string | null } | null | undefined
) {
  const status = normalizeOrderStatus(order.status) ?? "search"
  const { clientId: _clientId, organizationId: _organizationId, ...publicFields } = order
  return {
    ...publicFields,
    clientContact: linkedPhone ?? independentOrderContact(order, { organizationId, linkedCache }) ?? "",
    status,
    stage: orderStageOf(status),
    statusLabel: orderStatusLabel(status),
    createdAt: order.createdAt.toISOString(),
    deadline: order.deadline?.toISOString() ?? null,
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response

  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  let body: { cacheId?: unknown; fetchContacts?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ success: false, error: "Некорректное тело запроса" }, { status: 400 })
  }

  const cacheId = String(body.cacheId ?? "").trim()
  if (!cacheId || cacheId.length > 100) {
    return NextResponse.json(
      { success: false, error: "Нужен cacheId — идентификатор груза в накопленной базе" },
      { status: 400 }
    )
  }

  try {
    // org-audit: ok — груз ищется по id, но принадлежит ли он организации
    // сессии проверяется сразу: чужая строка базы неотличима от несуществующей
    const cache = await prisma.atiCache.findUnique({ where: { id: cacheId } })
    if (!cache || cache.organizationId !== org.organizationId) {
      // Нога плана — не обязательно груз биржи: план строится и из ручных
      // заказов организации, и экран отправки для КАЖДОЙ ноги зовёт этот
      // эндпоинт. Раньше такая нога получала 404, и рейс из плана ручных
      // заказов нельзя было отправить вообще. Если cacheId — это id уже
      // существующего заказа нашей организации, берём его: дубликат не нужен.
      // Чужой заказ, как и чужой груз, неотличим от несуществующего.
      const ownOrder = await prisma.order.findFirst({
        where: scopedWhere(org.organizationId, { id: cacheId }),
        select: {
          id: true,
          organizationId: true,
          status: true,
          source: true,
          atiCacheId: true,
          routeFrom: true,
          routeTo: true,
          distance: true,
          weight: true,
          price: true,
          agreedPrice: true,
          negotiationStatus: true,
          cargoType: true,
          clientName: true,
          clientContact: true,
          clientId: true,
          deadline: true,
          createdAt: true,
        },
      })
      if (ownOrder) {
        const linkedCaches = ownOrder.atiCacheId
          ? await prisma.atiCache.findMany({
              where: { organizationId: org.organizationId, id: { in: [ownOrder.atiCacheId] } },
              select: { id: true, organizationId: true, contactPhone: true },
            })
          : []
        const linkedCache = linkedCaches.find(
          (row) => row.organizationId === org.organizationId && row.id === ownOrder.atiCacheId
        )
        return NextResponse.json({
          success: true,
          order: publicOrder(
            ownOrder,
            (await linkedOrderClientPhones(org.organizationId, [ownOrder])).get(ownOrder.id),
            org.organizationId,
            linkedCache
          ),
          message: "Это уже заказ вашей организации — рейс собирается из него",
        })
      }
      return NextResponse.json({ success: false, error: "Груз в накопленной базе не найден" }, { status: 404 })
    }

    if (UNAVAILABLE_CACHE_STATUSES.includes(cache.status as never)) {
      return NextResponse.json(
        { success: false, error: "Груз снят или неактуален — взять в работу нельзя" },
        { status: 410 }
      )
    }

    // Этот груз уже взят нашей организацией? Не плодим дубликаты.
    const existing = await prisma.order.findFirst({
      where: scopedWhere(org.organizationId, { atiCacheId: cache.id }),
      select: {
        id: true,
        organizationId: true,
        status: true,
        source: true,
        atiCacheId: true,
        routeFrom: true,
        routeTo: true,
        distance: true,
        weight: true,
        price: true,
        agreedPrice: true,
        negotiationStatus: true,
        cargoType: true,
        clientName: true,
        clientContact: true,
        clientId: true,
        deadline: true,
        createdAt: true,
      },
    })
    if (existing) {
      return NextResponse.json(
        {
          success: false,
          error: "Этот груз уже взят в работу вашей организацией",
          code: "already_taken",
          order: publicOrder(
            existing,
            (await linkedOrderClientPhones(org.organizationId, [existing])).get(existing.id),
            org.organizationId,
            cache
          ),
        },
        { status: 409 }
      )
    }

    // Контактов фрахтователя у нас нет и быть не должно: ATI API их не отдаёт
    // (проверено — /firms/{id}, /firms/{id}/contacts, /loads/{id}/contacts все
    // 404), а за автоматический сбор контактов ATI.SU делает замечания.
    // Телефон фрахтователя логист смотрит в «Паспорте фирмы» на самом ATI —
    // ссылка на него есть в карточке груза (firmUrl).
    const contactPhone: string | null = historicalAtiContact()
    const contactName: string | null = null
    const contactEmail: string | null = null

    const created = await prisma.order.create({
      data: {
        organizationId: org.organizationId,
        source: "ATI",
        sourceId: cache.atiLoadId ? String(cache.atiLoadId) : null,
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
        // Сохраняем происхождение ставки: числовая оценка не становится
        // согласованной ценой просто из-за переноса объявления в заказ.
        priceStatus: cache.priceStatus ?? null,
        priceNegotiable: !cache.price,
        paymentType: cache.paymentType || null,
        clientName: cache.firmName || null,
        clientContact: contactPhone || "",
        clientFirmId: cache.firmId ? String(cache.firmId) : null,
        // Дата погрузки не является сроком доставки.
        deadline: null,
        status: "search",
        negotiationStatus: "new",
        takenAt: new Date(),
        takenById: org.userId,
        aiScore: cache.aiScore ?? 50,
        aiReason: cache.aiReason ?? null,
      },
      select: {
        id: true,
        organizationId: true,
        status: true,
        source: true,
        atiCacheId: true,
        routeFrom: true,
        routeTo: true,
        distance: true,
        weight: true,
        price: true,
        agreedPrice: true,
        negotiationStatus: true,
        cargoType: true,
        clientName: true,
        clientContact: true,
        clientId: true,
        deadline: true,
        createdAt: true,
      },
    })

    // Клиентская база: заказ из общей базы тоже заводит недостающую карточку
    // (владелец: «создаётся заказ — создаётся карточка клиента»). Сбой не роняет.
    let clientWarning: string | undefined
    let linkedClientId: string | null = created.clientId ?? null
    if (created.clientName) {
      try {
        const linked = await ensureOrderClient({
          organizationId: org.organizationId,
          orderId: created.id,
          clientName: created.clientName,
          clientContact: created.clientContact,
          // Что биржа знает о расчётах — тоже в карточку, если её там нет
          paymentType: cache.paymentType || null,
          vatType: cache.vatIncluded ? "included" : null,
        })
        linkedClientId = linked
        if (!linked) clientWarning = "Заказ сохранён без привязки к клиенту. Проверьте карточку клиента."
      } catch (clientError) {
        console.error("[orders/from-cache] не удалось привязать клиента к заказу:", clientError)
        clientWarning = "Заказ сохранён без привязки к клиенту. Проверьте карточку клиента."
      }
    }

    await logAudit({
      organizationId: org.organizationId,
      actorId: org.userId,
      actorEmail: auth.value.user.email ?? null,
      action: "order_take_from_base",
      targetId: created.id,
      targetType: "order",
      metadata: {
        atiCacheId: cache.id,
        atiLoadId: cache.atiLoadId ? String(cache.atiLoadId) : null,
        routeFrom: created.routeFrom,
        routeTo: created.routeTo,
        status: created.status,
      },
      ip: getClientIp(request),
    })

    return NextResponse.json({
      success: true,
      order: publicOrder(
        created,
        (await linkedOrderClientPhones(org.organizationId, [{ id: created.id, clientId: linkedClientId }])).get(
          created.id
        ),
        org.organizationId,
        cache
      ),
      ...(clientWarning ? { warning: clientWarning } : {}),
      contacts: {
        name: contactName,
        phone: contactPhone,
        email: contactEmail,
        firmName: cache.firmName || null,
        firmId: cache.firmId ? String(cache.firmId) : null,
      },
      message: "Груз взят в работу — этап «Поиск». Дальше согласование.",
    })
  } catch (error) {
    // Нарушение уникальности (гонка двух одновременных «взять в работу»)
    const message = error instanceof Error ? error.message : "Неизвестная ошибка"
    if (/Unique constraint/i.test(message) || /organizationId_atiCacheId/.test(message)) {
      return NextResponse.json(
        {
          success: false,
          error: "Этот груз уже взят в работу вашей организацией",
          code: "already_taken",
        },
        { status: 409 }
      )
    }
    console.error("[orders/from-cache] error:", message)
    return NextResponse.json({ success: false, error: "Не удалось взять груз в работу" }, { status: 500 })
  }
}
