// lib/documents/load.ts
//
// Загрузка данных рейса для печати документов (задача 3, пункт 3).
//
// Рейс, его заказы, машина, водитель и реквизиты организации читаются ТОЛЬКО
// в границах проверенной организации: чужой рейс не откроется, реквизиты и
// заказы другой организации в документы не попадут.

import { prisma } from "@/lib/prisma"
import { baselineOrderContact, hideHistoricalContactText } from "@/lib/ati/contact-policy"
import { linkedOrderCaches } from "@/lib/ati/linked-order-caches"
import { clientNameKey } from "@/lib/clients/normalize"
import { scopedWhere } from "@/lib/org"

import { buildRouteDocuments } from "./build"
import { missingForDocuments, type MissingItem } from "./missing"
import type { CarrierRequisites, DocumentKind, DocumentOrder, DocumentRoute, PrintDocument } from "./types"

export type RouteDocumentsResult =
  | {
      ok: true
      /** Чего не хватает для бланков — со ссылками, куда дозаполнить. */
      missing: MissingItem[]
      documents: PrintDocument[]
      route: { id: string; name: string | null; ordersCount: number }
    }
  | { ok: false; error: "route_not_found" }

function requisitesFromSettings(
  settings: {
    parkName: string | null
    legalName: string | null
    inn: string | null
    kpp: string | null
    ogrn: string | null
    legalAddress: string | null
    phone: string | null
    email: string | null
    bankName: string | null
    bankBic: string | null
    bankAccount: string | null
    signerName: string | null
    signerPosition: string | null
  } | null,
  organizationName: string
): CarrierRequisites {
  return {
    // Название организации есть всегда; реквизиты заполняются в настройках
    name: settings?.parkName?.trim() || organizationName,
    legalName: settings?.legalName ?? null,
    inn: settings?.inn ?? null,
    kpp: settings?.kpp ?? null,
    ogrn: settings?.ogrn ?? null,
    legalAddress: settings?.legalAddress ?? null,
    phone: settings?.phone ?? null,
    email: settings?.email ?? null,
    bankName: settings?.bankName ?? null,
    bankBic: settings?.bankBic ?? null,
    bankAccount: settings?.bankAccount ?? null,
    signerName: settings?.signerName ?? null,
    signerPosition: settings?.signerPosition ?? null,
  }
}

/**
 * Документы рейса для печати.
 * `kinds` — выбранные галочками виды (ТТН / путевой лист / договор-заявка).
 */
/** Фактический пробег рейса по одометрам: оба значения нужны и конец > начала. */
function tripDistanceKm(start: number | null | undefined, end: number | null | undefined): number | null {
  if (typeof start !== "number" || typeof end !== "number") return null
  const diff = end - start
  return diff > 0 ? diff : null
}

export async function loadRouteDocuments(params: {
  organizationId: string
  routeId: string
  kinds: DocumentKind[]
}): Promise<RouteDocumentsResult> {
  const { organizationId, routeId, kinds } = params

  const route = await prisma.route.findFirst({
    where: scopedWhere(organizationId, { id: routeId }),
    select: {
      id: true,
      name: true,
      status: true,
      notes: true,
      startedAt: true,
      completedAt: true,
      createdAt: true,
      totalDistance: true,
      startOdometer: true,
      endOdometer: true,
      totalCost: true,
      fuelExpense: true,
      cargoWeight: true,
      driver: { select: { name: true, phone: true } },
      vehicle: {
        select: { plate: true, type: true, brand: true, model: true, capacity: true },
      },
    },
  })

  if (!route) return { ok: false, error: "route_not_found" }

  const orders = await prisma.order.findMany({
    where: scopedWhere(organizationId, { routeId }),
    orderBy: [{ routeSequence: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      organizationId: true,
      atiCacheId: true,
      routeFrom: true,
      routeTo: true,
      cargoType: true,
      weight: true,
      volume: true,
      price: true,
      agreedPrice: true,
      createdAt: true,
      clientName: true,
      clientContact: true,
      clientId: true,
      paymentType: true,
      vatType: true,
      deferredDays: true,
      deadline: true,
      requirements: true,
    },
  })

  // Реквизиты клиента для «ИНН / адрес» в бланках: берём из карточки клиента.
  // Старые заказы связаны с клиентом только по имени — тогда ищем по
  // нормализованному названию (та же логика, что при импорте базы клиентов).
  const clients = await prisma.client.findMany({
    where: scopedWhere(organizationId, {}),
    select: {
      id: true,
      nameKey: true,
      inn: true,
      kpp: true,
      address: true,
      contactName: true,
      phone: true,
    },
  })
  const clientById = new Map(clients.map((client) => [client.id, client]))
  const clientByName = new Map(clients.map((client) => [client.nameKey, client]))

  const settings = await prisma.fleetSettings.findFirst({
    where: scopedWhere(organizationId),
    select: {
      parkName: true,
      baseAddress: true,
      legalName: true,
      inn: true,
      kpp: true,
      ogrn: true,
      legalAddress: true,
      phone: true,
      email: true,
      bankName: true,
      bankBic: true,
      bankAccount: true,
      signerName: true,
      signerPosition: true,
    },
  })

  // org-audit: manual — читается сама организация вызывающего (по её же id из сессии), только название для печати
  const organization = await prisma.organization.findFirst({
    where: { id: organizationId },
    select: { name: true },
  })

  const caches = await linkedOrderCaches(organizationId, orders)
  const documentOrders: DocumentOrder[] = orders.map((order) => {
    const client =
      (order.clientId ? clientById.get(order.clientId) : undefined) ?? clientByName.get(clientNameKey(order.clientName))
    return {
      id: order.id,
      routeFrom: order.routeFrom,
      routeTo: order.routeTo,
      cargoType: order.cargoType,
      weightKg: order.weight ?? 0,
      volumeM3: order.volume ?? null,
      priceRub: order.price ?? null,
      agreedPriceRub: order.agreedPrice ?? null,
      createdAt: order.createdAt ?? new Date(),
      clientName: order.clientName ?? null,
      // Контакт в заказе — снимок на момент заказа; пустой добираем из карточки
      clientContact: order.clientContact
        ? baselineOrderContact(
            order,
            { organizationId, linkedCache: order.atiCacheId ? caches.get(order.atiCacheId) : null },
            order.clientId ? clientById.get(order.clientId)?.phone : null
          )
        : (client?.contactName ?? null),
      clientInn: client?.inn ?? null,
      clientKpp: client?.kpp ?? null,
      clientAddress: client?.address ?? null,
      clientPhone: client?.phone ?? null,
      paymentType: order.paymentType ?? null,
      vatType: order.vatType ?? null,
      deferredDays: order.deferredDays ?? null,
      deadline: order.deadline ?? null,
      notes: hideHistoricalContactText(order.requirements, organizationId, [order], caches),
    }
  })

  const documentRoute: DocumentRoute = {
    id: route.id,
    name: route.name ?? null,
    status: route.status,
    startedAt: route.startedAt ?? null,
    completedAt: route.completedAt ?? null,
    createdAt: route.createdAt ?? new Date(),
    totalDistanceKm: route.totalDistance ?? null,
    // Путевой лист требует факт, а не план: если водитель записал одометр
    // (начало и конец рейса), показываем реальный пробег
    tripDistanceKm: tripDistanceKm(route.startOdometer, route.endOdometer),
    totalCostRub: route.totalCost ?? null,
    fuelExpenseRub: route.fuelExpense ?? null,
    cargoWeightKg: route.cargoWeight ?? null,
    notes: hideHistoricalContactText(route.notes, organizationId, orders, caches),
    baseAddress: settings?.baseAddress ?? null,
    orders: documentOrders,
    crew: {
      vehiclePlate: route.vehicle?.plate ?? null,
      vehicleType: route.vehicle?.type ?? null,
      vehicleBrand: route.vehicle?.brand ?? null,
      vehicleModel: route.vehicle?.model ?? null,
      vehicleCapacityKg: route.vehicle?.capacity ?? null,
      driverName: route.driver?.name ?? null,
      driverPhone: route.driver?.phone ?? null,
    },
  }

  const carrier = requisitesFromSettings(settings, organization?.name ?? "Перевозчик")

  return {
    ok: true,
    // «Чего не хватает» считаем здесь же: страница печати показывает это до
    // печати, чтобы бланки не уходили с пустыми строками.
    missing: missingForDocuments({
      route: {
        driverName: documentRoute.crew.driverName,
        vehiclePlate: documentRoute.crew.vehiclePlate,
        orders: documentOrders,
      },
      requisites: carrier,
    }),
    documents: buildRouteDocuments({
      route: documentRoute,
      carrier,
      kinds,
    }),
    route: { id: route.id, name: route.name ?? null, ordersCount: documentOrders.length },
  }
}
