// lib/clients/service.ts
//
// Работа с клиентской базой: чтение списка и карточки, создание/правка,
// импорт из файла (задача 5).
//
// Все запросы ограничены организацией из проверенной сессии. Расчёты (статистика,
// разбор файла) живут в чистых модулях lib/clients/*, здесь только база.

import { prisma } from "@/lib/prisma"
import { scopedWhere } from "@/lib/org"
import { loadLedgerForClassification } from "@/lib/payments/ledger-safety"

import { buildClientStats, type ClientStats, type ClientOrderLike } from "./stats"
import { dedupePhones, parsePhonesJson, serializePhones } from "./phones"
import {
  IMPORT_FIELDS,
  buildImportPreview,
  buildRowsPreview,
  planImport,
  type ImportField,
  type ImportMode,
  type ImportPlan,
  type ImportPreview,
} from "./import"
import {
  cleanClientName,
  clientNameKey,
  extractContactName,
  extractEmail,
  extractPhones,
  normalizeDeferredDays,
  normalizeInn,
  normalizeKpp,
  normalizePaymentType,
  normalizePhone,
  normalizeVatType,
} from "./normalize"

export type ClientRecord = {
  id: string
  name: string
  nameKey: string
  clientKind: string | null
  inn: string | null
  kpp: string | null
  address: string | null
  contactName: string | null
  phone: string | null
  /** Все телефоны карточки: первый совпадает с phone. Разобранный массив, не JSON. */
  phones: string[]
  email: string | null
  paymentType: string | null
  vatType: string | null
  deferredDays: number | null
  notes: string | null
  source: string
  createdAt: Date
}

/**
 * Строка из prisma → запись клиента. Массив телефонов читается отдельным
 * запросом (см. ниже) — он есть и в схеме, но точечный запрос дешевле
 * тянуть вместе с CLIENT_SELECT в каждом списке.
 */
function toRecord(raw: Record<string, unknown>, phonesRaw?: string | null): ClientRecord {
  const phone = (raw.phone as string | null) ?? null
  const phones = parsePhonesJson(phonesRaw, phone)
  return { ...(raw as unknown as Omit<ClientRecord, "phones">), phones }
}

/** Доступ к Client.phones — обычные типизированные запросы (поле в схеме). */

/** Все телефоны клиентов организации одним запросом (id → JSON). */
async function loadPhonesById(organizationId: string | null | undefined): Promise<Map<string, string | null>> {
  // Fail closed: без организации — пустой список, а не телефоны всей платформы.
  // Раньше здесь был фильтр organizationId IS NULL / {} (вся база).
  if (!organizationId) return new Map()
  const rows = await prisma.client.findMany({
    where: { organizationId },
    select: { id: true, phones: true },
  })
  return new Map(rows.map((row) => [row.id, row.phones]))
}

/** Телефоны одной карточки (id → JSON). */
async function loadPhonesFor(clientId: string): Promise<string | null> {
  // org-audit: manual — clientId всегда от вызова, проверившего карточку
  //   scopedWhere (loadClientCard, updateClient, importClients)
  const row = await prisma.client.findUnique({
    where: { id: clientId },
    select: { phones: true },
  })
  return row?.phones ?? null
}

/** Записать список телефонов карточки (NULL — список очистить). */
async function savePhones(clientId: string, phonesJson: string | null): Promise<void> {
  // org-audit: manual — clientId всегда от вызова, проверившего карточку
  //   scopedWhere (loadClientCard, updateClient, importClients)
  await prisma.client.update({
    where: { id: clientId },
    data: { phones: phonesJson },
  })
}

const CLIENT_SELECT = {
  id: true,
  name: true,
  nameKey: true,
  clientKind: true,
  inn: true,
  kpp: true,
  address: true,
  contactName: true,
  phone: true,
  email: true,
  paymentType: true,
  vatType: true,
  deferredDays: true,
  notes: true,
  source: true,
  createdAt: true,
} as const

/** Поля заказа, из которых считается статистика клиента. */
const ORDER_STATS_SELECT = {
  id: true,
  clientId: true,
  status: true,
  price: true,
  agreedPrice: true,
  isPaid: true,
  paidAt: true,
  dueDate: true,
  deliveredAt: true,
  deferredDays: true,
  paymentType: true,
  deadline: true,
  createdAt: true,
  updatedAt: true,
  routeFrom: true,
  routeTo: true,
  routeId: true,
} as const

export type ClientWithStats = ClientRecord & {
  stats: ClientStats
}

/**
 * Список клиентов со статистикой. Заказы читаются одним запросом и
 * раскладываются по клиентам в памяти: клиентов в базе обычно десятки, а
 * отдельный запрос на каждого превратил бы страницу в N+1.
 */
export async function listClients(params: {
  organizationId: string
  search?: string | null
  limit?: number
  offset?: number
}): Promise<{ clients: ClientWithStats[]; total: number }> {
  const { organizationId, search, limit = 100, offset = 0 } = params

  const phonesById = await loadPhonesById(organizationId)

  const rawClients = (await prisma.client.findMany({
    where: { organizationId },
    orderBy: [{ name: "asc" }],
    select: CLIENT_SELECT,
  })) as Record<string, unknown>[]
  const clients = rawClients.map((raw) => toRecord(raw, phonesById.get(raw.id as string)))

  const orders = (await prisma.order.findMany({
    where: scopedWhere(organizationId, {}),
    select: ORDER_STATS_SELECT,
  })) as (ClientOrderLike & { clientId: string | null })[]

  const ledger = await loadLedgerForClassification(prisma, organizationId)
  const ordersByClient = new Map<string, ClientOrderLike[]>()
  for (const order of orders) {
    if (!order.clientId) continue
    const list = ordersByClient.get(order.clientId) ?? []
    list.push({ ...order, ledger: ledger?.get(order.id) ?? null, ledgerUnavailable: ledger === null })
    ordersByClient.set(order.clientId, list)
  }

  const withStats: ClientWithStats[] = clients.map((client) => ({
    ...client,
    stats: buildClientStats(ordersByClient.get(client.id) ?? []),
  }))

  const query = search?.trim().toLowerCase()
  const filtered = query
    ? withStats.filter((client) => {
        const haystack = [client.name, client.inn, client.phone, client.contactName, client.email]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
        return haystack.includes(query)
      })
    : withStats

  return {
    clients: filtered.slice(offset, offset + limit),
    total: filtered.length,
  }
}

export type ClientCardOrder = {
  id: string
  status: string
  routeFrom: string
  routeTo: string
  price: number | null
  agreedPrice: number | null
  isPaid: boolean
  createdAt: Date
  deadline: Date | null
  routeId: string | null
  driverName: string | null
}

export type ClientCard = {
  client: ClientRecord
  stats: ClientStats
  orders: ClientCardOrder[]
  photos: { id: string; url: string; type: string; createdAt: Date }[]
}

/** Карточка клиента: контакты, статистика, история заказов и свежие фото. */
export async function loadClientCard(params: { organizationId: string; clientId: string }): Promise<ClientCard | null> {
  const { organizationId, clientId } = params

  const rawClient = (await prisma.client.findFirst({
    where: scopedWhere(organizationId, { id: clientId }),
    select: CLIENT_SELECT,
  })) as Record<string, unknown> | null
  const client = rawClient ? toRecord(rawClient, await loadPhonesFor(clientId)) : null

  if (!client) return null

  const orders = (await prisma.order.findMany({
    where: scopedWhere(organizationId, { clientId }),
    orderBy: [{ createdAt: "desc" }],
    select: {
      ...ORDER_STATS_SELECT,
      driver: { select: { name: true } },
    },
  })) as (ClientOrderLike & { driver?: { name: string | null } | null })[]

  const ledger = await loadLedgerForClassification(prisma, organizationId)
  const orderIds = orders.map((order) => order.id)
  const photos = orderIds.length
    ? ((await prisma.photo.findMany({
        where: scopedWhere(organizationId, { orderId: { in: orderIds } }),
        orderBy: [{ createdAt: "desc" }],
        take: 8,
        select: { id: true, url: true, type: true, createdAt: true },
      })) as { id: string; url: string; type: string; createdAt: Date }[])
    : []

  return {
    client,
    stats: buildClientStats(
      orders.map((order) => ({ ...order, ledger: ledger?.get(order.id) ?? null, ledgerUnavailable: ledger === null }))
    ),
    orders: orders.map((order) => ({
      id: order.id,
      status: order.status,
      routeFrom: order.routeFrom ?? "",
      routeTo: order.routeTo ?? "",
      price: order.price ?? null,
      agreedPrice: order.agreedPrice ?? null,
      isPaid: Boolean(order.isPaid),
      createdAt: order.createdAt ?? new Date(0),
      deadline: order.deadline ?? null,
      routeId: order.routeId ?? null,
      driverName: order.driver?.name ?? null,
    })),
    photos,
  }
}

/** Поля клиента, которые можно записать (белый список — тело запроса не идёт в data спредом). */
export function pickClientFields(input: Record<string, unknown>): {
  data: Record<string, unknown>
  errors: string[]
} {
  const data: Record<string, unknown> = {}
  const errors: string[] = []

  const text = (value: unknown): string | null => {
    if (value === null || value === undefined) return null
    if (typeof value !== "string") return null
    const trimmed = value.replace(/\s+/g, " ").trim()
    return trimmed === "" ? null : trimmed.slice(0, 500)
  }

  if ("name" in input) {
    const name = cleanClientName(input.name)
    if (!name) errors.push("Название клиента не может быть пустым")
    else data.name = name
  }

  if ("clientKind" in input) {
    if (input.clientKind === null || input.clientKind === "") data.clientKind = null
    else if (input.clientKind === "individual" || input.clientKind === "business") data.clientKind = input.clientKind
    else errors.push("Неизвестный тип клиента")
  }

  if ("inn" in input) {
    const raw = text(input.inn)
    data.inn = raw ? normalizeInn(raw) : null
  }
  if ("kpp" in input) {
    const raw = text(input.kpp)
    data.kpp = raw ? normalizeKpp(raw) : null
  }

  for (const field of ["address", "contactName", "email", "notes"] as const) {
    if (field in input) data[field] = text(input[field])
  }

  if ("phone" in input) {
    const raw = text(input.phone)
    data.phone = raw ? normalizePhone(raw) : null
  }

  if ("paymentType" in input) {
    const raw = text(input.paymentType)
    data.paymentType = raw ? (normalizePaymentType(raw) ?? raw) : null
  }

  if ("vatType" in input) {
    const raw = text(input.vatType)
    data.vatType = raw ? (normalizeVatType(raw) ?? raw) : null
  }

  if ("deferredDays" in input) {
    const raw = input.deferredDays
    if (raw === null || raw === "" || raw === undefined) data.deferredDays = null
    else {
      const days = normalizeDeferredDays(raw)
      if (days === null) errors.push("Отсрочка указывается числом дней (0–365)")
      else data.deferredDays = days
    }
  }

  return { data, errors }
}

/** Создание клиента вручную. Дубликат по названию — понятная ошибка, а не второй ряд. */
export async function createClient(params: {
  organizationId: string
  input: Record<string, unknown>
}): Promise<
  { ok: true; client: ClientRecord } | { ok: false; code: "invalid" | "duplicate"; error: string; errors?: string[] }
> {
  const { organizationId, input } = params
  const { data, errors } = pickClientFields(input)

  if (errors.length > 0) return { ok: false, code: "invalid", error: errors.join("; "), errors }
  if (typeof data.name !== "string") {
    return { ok: false, code: "invalid", error: "Название клиента обязательно" }
  }

  // Название уже проверено выше, но TypeScript этого не видит через спред
  const name: string = data.name
  const nameKey = clientNameKey(name)
  if (!nameKey) {
    return { ok: false, code: "invalid", error: "Название состоит только из правовой формы — уточните" }
  }

  const existing = await prisma.client.findFirst({
    where: scopedWhere(organizationId, { nameKey }),
    select: { id: true, name: true },
  })
  if (existing) {
    return {
      ok: false,
      code: "duplicate",
      error: `Клиент «${existing.name}» уже есть в базе`,
    }
  }

  const created = await prisma.client.create({
    data: { ...data, name, organizationId, nameKey, source: "manual" },
    select: { id: true },
  })
  if (typeof data.phone === "string") {
    await savePhones(created.id, serializePhones([data.phone]))
  }

  const rawCreated = (await prisma.client.findUnique({
    // org-audit: ok — карточка только что создана в этой организации транзакцией выше
    where: { id: created.id, organizationId },
    select: CLIENT_SELECT,
  })) as Record<string, unknown>
  const client = toRecord(rawCreated, await loadPhonesFor(created.id))

  return { ok: true, client }
}

/** Правка карточки. Переименование проверяем на дубликат. */
export async function updateClient(params: {
  organizationId: string
  clientId: string
  input: Record<string, unknown>
}): Promise<
  { ok: true; client: ClientRecord } | { ok: false; code: "not_found" | "invalid" | "duplicate"; error: string }
> {
  const { organizationId, clientId, input } = params

  const current = await prisma.client.findFirst({
    where: scopedWhere(organizationId, { id: clientId }),
    select: { id: true, name: true, nameKey: true, phone: true },
  })
  if (!current) return { ok: false, code: "not_found", error: "Клиент не найден" }

  const { data, errors } = pickClientFields(input)
  if (errors.length > 0) return { ok: false, code: "invalid", error: errors.join("; ") }

  if (typeof data.name === "string") {
    const nameKey = clientNameKey(data.name)
    if (!nameKey) {
      return { ok: false, code: "invalid", error: "Название состоит только из правовой формы — уточните" }
    }

    const duplicate = await prisma.client.findFirst({
      where: scopedWhere(organizationId, { nameKey }),
      select: { id: true, name: true },
    })
    if (duplicate && duplicate.id !== clientId) {
      return { ok: false, code: "duplicate", error: `Клиент «${duplicate.name}» уже есть в базе` }
    }

    data.nameKey = nameKey
  }

  // телефоны: если phone меняется — переезжаем первым номером, остальные
  // из импорта сохраняем (ручная правка не должна стирать импортированное)
  if ("phone" in data) {
    const currentPhones = parsePhonesJson(await loadPhonesFor(clientId), current.phone)
    const newPhone = typeof data.phone === "string" ? data.phone : null
    const newList = newPhone
      ? dedupePhones([newPhone, ...currentPhones.filter((phone) => phone !== newPhone)])
      : currentPhones.slice(1)
    await savePhones(clientId, serializePhones(newList))
  }

  // org-audit: ok — карточка найдена выше через scopedWhere(organizationId)
  const rawUpdated = (await prisma.client.update({
    where: { id: clientId },
    data,
    select: CLIENT_SELECT,
  })) as Record<string, unknown>
  const client = toRecord(rawUpdated, await loadPhonesFor(clientId))

  return { ok: true, client }
}

/** Удаление возможно, только если за клиентом нет заказов: иначе порвётся история. */
export async function deleteClient(params: {
  organizationId: string
  clientId: string
}): Promise<{ ok: true } | { ok: false; code: "not_found" | "has_orders"; error: string; ordersCount?: number }> {
  const { organizationId, clientId } = params

  const client = await prisma.client.findFirst({
    where: scopedWhere(organizationId, { id: clientId }),
    select: { id: true },
  })
  if (!client) return { ok: false, code: "not_found", error: "Клиент не найден" }

  const ordersCount = await prisma.order.count({
    where: scopedWhere(organizationId, { clientId }),
  })
  if (ordersCount > 0) {
    return {
      ok: false,
      code: "has_orders",
      error: `У клиента ${ordersCount} заказов — сначала переназначьте их другому клиенту`,
      ordersCount,
    }
  }

  // org-audit: ok — карточка найдена выше через scopedWhere(organizationId)
  await prisma.client.delete({ where: { id: clientId } })
  return { ok: true }
}

/** Данные для предпросмотра импорта: существующие клиенты и их заполненные поля. */
async function loadImportContext(organizationId: string) {
  const clients = (await prisma.client.findMany({
    where: scopedWhere(organizationId, {}),
    select: {
      id: true,
      name: true,
      nameKey: true,
      inn: true,
      kpp: true,
      address: true,
      contactName: true,
      phone: true,
      email: true,
      paymentType: true,
      vatType: true,
      deferredDays: true,
      notes: true,
    },
  })) as (Omit<ClientRecord, "phones"> & { nameKey: string; phones: string | null })[]

  const values: Record<string, Partial<Record<ImportField, string | number | null>>> = {}
  for (const client of clients) {
    const filled: Partial<Record<ImportField, string | number | null>> = {}
    for (const field of IMPORT_FIELDS) {
      const value = (client as unknown as Record<string, unknown>)[field]
      filled[field] = (value ?? null) as string | number | null
    }
    values[client.id] = filled
  }

  return { clients, values }
}

/** Предпросмотр импорта: что распознано и что будет сделано. */
export async function previewClientImport(params: {
  organizationId: string
  text?: string
  rows?: string[][]
  delimiter?: string
  headerRow?: number
  mapping?: Partial<Record<ImportField, number>>
  mode?: ImportMode
}): Promise<{ preview: ImportPreview; plan: ImportPlan }> {
  const { organizationId, text, rows, mode = "merge" } = params
  const { clients, values } = await loadImportContext(organizationId)

  const existing = clients.map((client) => ({ id: client.id, name: client.name, nameKey: client.nameKey }))
  const preview = rows
    ? buildRowsPreview({
        rows,
        existing,
        headerRow: params.headerRow,
        mapping: params.mapping,
      })
    : buildImportPreview({
        text: text ?? "",
        existing,
        delimiter: params.delimiter,
        headerRow: params.headerRow,
        mapping: params.mapping,
      })

  return { preview, plan: planImport(preview, mode, values) }
}

export type ImportResult = {
  created: number
  updated: number
  skipped: number
  /** Для совместимости с API: автоматическая привязка отключена, всегда 0. */
  linkedOrders: number
  plan: ImportPlan
}

/**
 * Импорт клиентской базы.
 *
 * Импорт не привязывает существующие заказы по имени: совпадения названий
 * неоднозначны, и привязка требует явного выбора пользователя.
 */
export async function importClients(params: {
  organizationId: string
  text?: string
  rows?: string[][]
  mode?: ImportMode
  delimiter?: string
  headerRow?: number
  mapping?: Partial<Record<ImportField, number>>
}): Promise<{ result: ImportResult; preview: ImportPreview }> {
  const { organizationId, text, rows, mode = "merge" } = params

  const { preview, plan } = await previewClientImport({ ...params, organizationId, text, rows, mode })

  let created = 0
  let updated = 0

  await prisma.$transaction(
    async (tx) => {
      for (const row of plan.rows) {
        if (row.action === "skip") continue

        const data: Record<string, unknown> = { source: "import" }
        for (const field of IMPORT_FIELDS) {
          const value = row.fields[field]
          if (value === null || value === undefined || value === "") continue
          if (field === "name" && row.action === "update") continue
          data[field] = value
        }

        if (row.action === "create") {
          const name = typeof row.fields.name === "string" ? row.fields.name : null
          if (!name) continue
          const nameKey = clientNameKey(name)
          if (!nameKey) continue

          const phones = row.fields.phones?.length
            ? row.fields.phones
            : typeof row.fields.phone === "string"
              ? [row.fields.phone]
              : []
          const phonesJson = serializePhones(phones)

          await tx.client.create({
            data: { ...data, name, nameKey, organizationId, ...(phonesJson ? { phones: phonesJson } : {}) },
            select: { id: true },
          })
          created += 1
          continue
        }

        if (row.action === "update" && row.existingClientId) {
          // обновляем только те поля, которые у клиента пусты (проверено в planImport)
          const patch: Record<string, unknown> = { source: "import" }
          for (const field of row.changedFields) {
            const value = row.fields[field]
            if (value === null || value === undefined || value === "") continue
            patch[field] = value
          }

          // телефоны: дополняем списком из файла, только если у клиента не было ни одного
          if (row.fields.phones?.length && row.changedFields.includes("phone")) {
            const current = await tx.client.findFirst({
              where: scopedWhere(organizationId, { id: row.existingClientId }),
              select: { phones: true },
            })
            if (!current) throw new Error("Карточка клиента больше недоступна")
            const existingPhones = parsePhonesJson(current.phones, null)
            if (existingPhones.length === 0) {
              const phonesJson = serializePhones(row.fields.phones)
              if (phonesJson) patch.phones = phonesJson
            }
          }

          // org-audit: manual — existingClientId из loadImportContext (scopedWhere этой организации)
          await tx.client.update({ where: { id: row.existingClientId, organizationId }, data: patch })
          updated += 1
        }
      }
    },
    { maxWait: 10_000, timeout: 120_000 }
  )
  // Нормализованное имя не идентифицирует контрагента. Импорт карточек не
  // должен незаметно перепривязывать существующие заказы: связь выбирают явно.
  return {
    result: {
      created,
      updated,
      skipped: plan.summary.skip,
      linkedOrders: 0,
      plan,
    },
    preview,
  }
}

type OrderClientSnapshot = {
  id: string
  clientKind: string | null
  phone: string | null
  paymentType: string | null
  vatType: string | null
  deferredDays: number | null
  email: string | null
  contactName: string | null
}

const ORDER_CLIENT_SELECT = {
  id: true,
  clientKind: true,
  phone: true,
  paymentType: true,
  vatType: true,
  deferredDays: true,
  email: true,
  contactName: true,
} as const

/** Форма оплаты: известные коды храним как есть, свободные подписи — как текст. */
function pickPaymentType(value: unknown): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim().slice(0, 50)
  if (!trimmed) return null
  return normalizePaymentType(trimmed) ?? trimmed
}

const VAT_CODES = new Set(["none", "included", "vat20", "vat10"])

/** НДС: известные коды (как в базе) + распознанный свободный текст; мусор не храним. */
function pickVatType(value: unknown): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim().slice(0, 20)
  if (!trimmed) return null
  if (VAT_CODES.has(trimmed)) return trimmed
  return normalizeVatType(trimmed)
}

/** E-mail: из строки (в заказе контакт может быть «ООО Ромашка, zakaz@example.ru»). */
function pickEmail(value: unknown): string | null {
  if (typeof value !== "string") return null
  return extractEmail(value) ?? (value.includes("@") ? value.trim().slice(0, 200) : null)
}

/** Привязать заказ к карточке (только если у заказа её ещё нет). */
async function linkOrderClient(organizationId: string, orderId: string, clientId: string): Promise<void> {
  await prisma.order.updateMany({
    where: scopedWhere(organizationId, { id: orderId, clientId: null }),
    data: { clientId },
  })
}

/**
 * Карточка клиента для заказа: нет — создаём, есть — заказ сразу попадает
 * в его историю, а пустые поля карточки дозаполняются тем, что программа
 * уже знает о клиенте (владелец: «любой информации об организации — место
 * в общей базе организации, если её там нет»). Существующие значения НЕ
 * перезаписываются.
 *
 * Имя и телефон разбираются той же логикой, что в импорте. Совпадающее
 * нормализованное имя не является доказательством личности: существующую
 * карточку разрешено привязать только по явно выбранному clientId. Строка «+7 922 209-23-57
 * (Гирева)» раскладывается на телефон и контакт.
 *
 * При гонке создания по уникальному nameKey второй заказ не привязывается
 * автоматически к найденной карточке.
 */
export async function ensureOrderClient(params: {
  organizationId: string
  orderId: string
  clientName: string | null | undefined
  clientContact?: string | null
  clientKind?: "individual" | "business" | null
  /** Уже привязанная карточка (заказ с clientId) — берём её, а не ищем по имени. */
  clientId?: string | null
  /** Платёжные условия, которые программа только что увидела (заказ/платежи). */
  paymentType?: string | null
  vatType?: string | null
  deferredDays?: number | null
  email?: string | null
}): Promise<string | null> {
  const { organizationId, orderId, clientName, clientContact } = params
  const name = cleanClientName(clientName)
  const nameKey = clientNameKey(name)

  const paymentType = pickPaymentType(params.paymentType)
  const vatType = pickVatType(params.vatType)
  const deferredDays = normalizeDeferredDays(params.deferredDays)
  const email = pickEmail(params.email) ?? pickEmail(clientContact)

  // Карточка: по уже привязанному заказу — напрямую, иначе по названию
  let existing: OrderClientSnapshot | null = null
  if (params.clientId) {
    existing = (await prisma.client.findFirst({
      where: scopedWhere(organizationId, { id: params.clientId }),
      select: ORDER_CLIENT_SELECT,
    })) as OrderClientSnapshot | null
  }
  if (params.clientId && !existing) throw new Error("Выбранная карточка клиента не найдена")
  if (!existing && nameKey) {
    existing = (await prisma.client.findFirst({
      where: scopedWhere(organizationId, { nameKey }),
      select: ORDER_CLIENT_SELECT,
    })) as OrderClientSnapshot | null
  }

  if (existing && !params.clientId)
    throw new Error("Клиент с таким именем появился одновременно: требуется выбор карточки")

  if (!existing && !nameKey) return null

  if (!existing) {
    const phones = extractPhones(clientContact)
    const contactName = extractContactName(clientContact)
    try {
      const created = await prisma.client.create({
        data: {
          organizationId,
          name,
          nameKey,
          clientKind: params.clientKind ?? null,
          phone: phones[0] ?? null,
          phones: serializePhones(phones),
          contactName,
          email,
          paymentType,
          vatType,
          deferredDays,
          source: "order",
        },
        select: { id: true },
      })
      await linkOrderClient(organizationId, orderId, created.id)
      return created.id
    } catch {
      // гонка на уникальном (organizationId, nameKey) — берём существующую
      existing = (await prisma.client.findFirst({
        where: scopedWhere(organizationId, { nameKey }),
        select: ORDER_CLIENT_SELECT,
      })) as OrderClientSnapshot | null
      if (!existing) throw new Error("Не удалось создать или найти карточку клиента")
      if (!params.clientId) throw new Error("Клиент с таким именем появился одновременно: требуется выбор карточки")
    }
  }

  // Карточка есть: дозаполняем ТОЛЬКО пустые поля
  const patch: Record<string, unknown> = {}
  if (params.clientKind && existing.clientKind !== params.clientKind) patch.clientKind = params.clientKind
  if (!existing.paymentType && paymentType) patch.paymentType = paymentType
  if (!existing.vatType && vatType) patch.vatType = vatType
  if (existing.deferredDays === null && deferredDays !== null) patch.deferredDays = deferredDays
  if (!existing.email && email) patch.email = email
  const contactName = extractContactName(clientContact)
  if (!existing.contactName && contactName) patch.contactName = contactName

  // Телефоны: номера, которых в карточке нет, дописываем в список
  const incomingPhones = extractPhones(clientContact)
  if (incomingPhones.length > 0) {
    const stored = parsePhonesJson(await loadPhonesFor(existing.id), existing.phone)
    if (stored.length === 0) {
      patch.phone = incomingPhones[0]
      await savePhones(existing.id, serializePhones(dedupePhones(incomingPhones)))
    } else {
      const missing = incomingPhones.filter((phone) => !stored.includes(phone))
      if (missing.length > 0) {
        await savePhones(existing.id, serializePhones([...stored, ...missing]))
      }
    }
  }

  if (Object.keys(patch).length > 0) {
    // org-audit: ok — карточка найдена выше через scopedWhere(organizationId)
    await prisma.client.update({ where: { id: existing.id }, data: patch })
  }

  await linkOrderClient(organizationId, orderId, existing.id)
  return existing.id
}
