// __tests__/isolation/payments.test.ts
//
// Оплаты (задача 6): /api/payments (GET/PATCH/POST) и /api/payments/export.
//
// Проверяем то, ради чего страница оплат и нужна: суммы и просрочка считаются по
// своим заказам, отметка оплаты не выходит за границы организации, напоминание —
// это настоящее уведомление логистам (и не чаще одного раза в день), а выгрузка
// для бухгалтерии не уводит чужие данные.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { memoryDb } from "../__mocks__/prisma-memory"
import { cid, jsonOf, makeRequest, routeContext, seedWorld, sessionCookie, type World } from "./helpers"

import { GET as paymentsGet, PATCH as paymentsPatch, POST as paymentsPost } from "@/app/api/payments/route"
import { GET as exportGet } from "@/app/api/payments/export/route"
import { PATCH as orderPatch } from "@/app/api/orders/[id]/route"

// Изоляционные API-тесты используют in-memory Prisma, не умеющую выполнять SQL.
// Журнал подменяется отдельно; интеграция с PostgreSQL проверяется своим набором.
const ledgerMock = vi.hoisted(() => ({ byOrganization: new Map<string, Map<string, unknown>>(), fail: false }))
vi.mock("@/lib/payments/ledger-overview", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/payments/ledger-overview")>()
  return {
    ...actual,
    loadLedgerOverview: async (_db: unknown, organizationId: string) => {
      if (ledgerMock.fail) throw new Error("journal unavailable")
      return ledgerMock.byOrganization.get(organizationId) ?? new Map()
    },
  }
})

let world: World
let cookieA: string
let cookieB: string
let cookieDriverA: string

const PAST = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)
const TODAY = new Date()

function seedOrder(slug: string, extra: Record<string, unknown> = {}) {
  const id = cid(slug)
  memoryDb.insert("order", {
    id,
    organizationId: world.orgA,
    source: "manual",
    routeFrom: "Москва",
    routeTo: "Казань",
    distance: 800,
    weight: 1000,
    cargoType: "Груз",
    clientContact: "",
    clientName: "ООО Ромашка",
    status: "delivered",
    createdAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
    deadline: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000),
    price: 50000,
    isPaid: false,
    dueDate: TODAY,
    ...extra,
  })
  return id
}

function seedClient(slug: string, organizationId: string, name: string, extra: Record<string, unknown> = {}) {
  const id = cid(slug)
  memoryDb.insert("client", {
    id,
    organizationId,
    name,
    nameKey: name
      .toLowerCase()
      .replace(/^ооо\s+/, "")
      .trim(),
    source: "manual",
    ...extra,
  })
  return id
}

async function listPayments(cookie: string, query = "") {
  const response = await paymentsGet(makeRequest("GET", `/api/payments${query}`, { cookie }))
  return { response, data: await jsonOf(response) }
}

async function patchPayment(cookie: string, body: Record<string, unknown>) {
  const response = await paymentsPatch(makeRequest("PATCH", "/api/payments", { cookie, body }))
  return { response, data: await jsonOf(response) }
}

async function remind(cookie: string, body: Record<string, unknown>) {
  const response = await paymentsPost(makeRequest("POST", "/api/payments", { cookie, body }))
  return { response, data: await jsonOf(response) }
}

function remindersOf(organizationId: string) {
  return memoryDb
    .rows("notification")
    .filter((row) => row.organizationId === organizationId && row.type === "payment_overdue")
}

beforeEach(async () => {
  ledgerMock.byOrganization.clear()
  ledgerMock.fail = false
  vi.stubEnv("DATABASE_URL", "postgresql://localhost/isolated")
  vi.stubEnv("PAYMENT_LEDGER_DISABLED", "0")
  world = seedWorld()
  cookieA = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
  cookieB = await sessionCookie({ userId: world.adminB, role: "admin", kind: "staff" })
  cookieDriverA = await sessionCookie({
    userId: world.driverUserA,
    role: "driver",
    kind: "driver",
    driverId: world.driverA,
  })

  // заказы seedWorld в оплатах не участвуют: у них нет суммы к выставлению
  for (const id of [world.orderA, world.orderB]) {
    const row = memoryDb.find("order", id)
    if (row) {
      row.price = null
      row.agreedPrice = null
      row.status = "rejected"
    }
  }
})

afterEach(() => vi.unstubAllEnvs())

describe("список оплат (GET /api/payments)", () => {
  it("без сессии — 401, водительская сессия оплат не видит", async () => {
    const anonymous = await listPayments("")
    expect(anonymous.response.status).toBe(401)

    const driver = await listPayments(cookieDriverA)
    expect(driver.response.status).toBe(401)
  })

  it("считает суммы, отсрочку и просрочку по своим заказам", async () => {
    seedOrder("paid", {
      price: 40000,
      isPaid: true,
      paidAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
      dueDate: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
    })
    seedOrder("waiting", { price: 30000, deferredDays: 20, dueDate: new Date(Date.now() + 5 * 86400000) })
    const overdueId = seedOrder("overdue", { price: 20000, dueDate: PAST })
    seedOrder("agreed", { price: 10000, agreedPrice: 15000 })

    const { response, data } = await listPayments(cookieA, "?tab=all")

    expect(response.status).toBe(200)
    expect(data.stats.totalOrders).toBe(4)
    expect(data.stats.totalRevenue).toBe(75000) // 40k отмечено + 20k и 15k к получению; 30k на проверке
    expect(data.stats.totalPaid).toBe(40000)
    expect(data.stats.totalPending).toBe(35000)
    expect(data.stats.totalDeferred).toBe(35000)
    expect(data.stats.deferredCount).toBe(2)
    expect(data.stats.totalOverdue).toBe(20000)
    expect(data.stats.overdueCount).toBe(1)
    expect(data.stats.avgPaymentDays).toBe(2) // оплатили на 2 дня раньше срока

    const overdueRow = data.orders.find((row: any) => row.id === overdueId)
    expect(overdueRow.overdueDays).toBe(10)
    expect(overdueRow.isOverdue).toBe(true)
  })

  it("условие предоплаты видно, но не означает фактически полученную сумму", async () => {
    const id = seedOrder("prepay-condition", { price: 20000, paymentType: "prepay", isPaid: false })
    const { response, data } = await listPayments(cookieA)
    const row = data.orders.find((item: { id: string }) => item.id === id)
    expect(response.status).toBe(200)
    expect(row.paymentType).toBe("prepay")
    expect(row.isPaid).toBe(false)
    expect(row.bucket).toBe("review")
    expect(data.stats.totalPending).toBe(0)
    expect(data.stats.totalPaid).toBe(0)
    const csvResponse = await exportGet(makeRequest("GET", "/api/payments/export", { cookie: cookieA }))
    expect(await csvResponse.text()).toContain("Предоплата")
  })

  it("показывает отменённое условие предоплаты для сверки без долга и без утечки", async () => {
    const id = seedOrder("cancelled-prepay", { status: "cancelled", paymentType: "prepay", isPaid: false, price: 0 })
    const foreign = seedOrder("foreign-cancelled-prepay", {
      organizationId: world.orgB,
      status: "cancelled",
      paymentType: "prepay",
      isPaid: false,
    })
    const { data } = await listPayments(cookieA, "?tab=all")
    expect(data.orders.map((row: { id: string }) => row.id)).toContain(id)
    expect(data.orders.map((row: { id: string }) => row.id)).not.toContain(foreign)
    expect(data.stats.totalPending).toBe(0)
    expect(data.debtors).toHaveLength(0)
    expect((await listPayments(cookieA, "?tab=pending")).data.orders).toHaveLength(0)
    const csv = await (await exportGet(makeRequest("GET", "/api/payments/export", { cookie: cookieA }))).text()
    expect(csv).toContain(id)
    expect(csv).not.toContain(foreign)
    expect(csv).toContain("Проверить оплату и возврат")
  })

  it("недоступная база журнала не разрешает выгрузку и напоминания", async () => {
    vi.stubEnv("DATABASE_URL", "file:isolated.db")
    try {
      const id = seedOrder("ledger-unavailable", { dueDate: PAST })
      const { data } = await listPayments(cookieA, "?tab=all")
      expect(data.ledgerAvailable).toBe(false)
      expect(data.orders.find((row: { id: string }) => row.id === id).bucket).toBe("review")
      expect((await exportGet(makeRequest("GET", "/api/payments/export", { cookie: cookieA }))).status).toBe(503)
      expect((await remind(cookieA, { orderId: id })).response.status).toBe(503)
      expect(remindersOf(world.orgA)).toHaveLength(0)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("при отключённом журнале не выгружает неполные платежи и не отправляет старые напоминания", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/isolated")
    vi.stubEnv("PAYMENT_LEDGER_DISABLED", "1")
    try {
      const id = seedOrder("disabled-ledger", { dueDate: PAST })
      const { data } = await listPayments(cookieA)
      expect(data.ledgerAvailable).toBe(false)
      expect((await exportGet(makeRequest("GET", "/api/payments/export", { cookie: cookieA }))).status).toBe(503)
      expect((await remind(cookieA, { orderId: id })).response.status).toBe(503)
      expect(remindersOf(world.orgA)).toHaveLength(0)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("API разделяет будущие заказы, сверку журнала и реально наступивший срок", async () => {
    const upcoming = seedOrder("upcoming", { status: "negotiation", dueDate: PAST, price: 11000 })
    const prepay = seedOrder("advance", { paymentType: "prepay", isPaid: true, price: 12000 })
    const partial = seedOrder("partial", { price: 13000, agreedPrice: 13000, dueDate: PAST })
    const settled = seedOrder("settled", { price: 14000, agreedPrice: 14000, dueDate: PAST })
    const cancel = seedOrder("cancel-with-money", { status: "cancelled", price: 15000 })
    const returned = seedOrder("cancel-returned", { status: "cancelled", price: 16000 })
    const due = seedOrder("due", { price: 17000, dueDate: PAST })
    const foreign = seedOrder("foreign-ledger", { organizationId: world.orgB, price: 999000, dueDate: PAST })
    const entry = (p: string, r: string, historyComplete: boolean) => ({
      recordedPayments: p,
      recordedRefunds: r,
      historyComplete,
    })
    ledgerMock.byOrganization.set(
      world.orgA,
      new Map([
        [partial, entry("300000", "0", true)],
        [settled, entry("1400000", "0", true)],
        [cancel, entry("500000", "100000", false)],
        [returned, entry("700000", "700000", true)],
      ])
    )
    ledgerMock.byOrganization.set(world.orgB, new Map([[foreign, entry("100000", "0", false)]]))

    const all = await listPayments(cookieA, "?tab=all")
    const bucket = (id: string) => all.data.orders.find((r: { id: string }) => r.id === id)?.bucket
    expect(all.data.ledgerAvailable).toBe(true)
    expect([
      bucket(upcoming),
      bucket(prepay),
      bucket(partial),
      bucket(settled),
      bucket(cancel),
      bucket(returned),
      bucket(due),
    ]).toEqual(["planned", "review", "review", "settled", "review", "closed", "pending"])
    expect(all.data.orders.some((r: { id: string }) => r.id === foreign)).toBe(false)
    expect(all.data.stats.totalPending).toBe(17000)
    expect(all.data.stats.totalPaid).toBe(0)
    expect(all.data.debtors.reduce((sum: number, d: { debt: number }) => sum + d.debt, 0)).toBe(17000)
    expect((await listPayments(cookieA, "?tab=paid")).data.orders.map((r: { id: string }) => r.id)).toEqual([settled])

    const csv = await (await exportGet(makeRequest("GET", "/api/payments/export?tab=all", { cookie: cookieA }))).text()
    expect(csv).toContain("Предстоящий заказ · Не долг")
    expect(csv).toContain("Оплачено по журналу")
    expect(csv).toContain("Проверить оплату и возврат")
    expect(csv).not.toContain(foreign)
    const reminders = await remind(cookieA, { allOverdue: true })
    expect(reminders.data.created).toBe(1)
    expect(reminders.data.orders.map((r: { orderId: string }) => r.orderId)).toEqual([due])

    const changed = await patchPayment(cookieA, { orderId: partial, vatType: "vat20" })
    expect(changed.data.order.bucket).toBe("review")
    expect(changed.data.order.ledger.recordedPayments).toBe("300000")
  })

  it("ошибка чтения журнала не принимается за пустую историю", async () => {
    const id = seedOrder("journal-error", { status: "delivered", dueDate: PAST })
    ledgerMock.fail = true
    const result = await listPayments(cookieA, "?tab=all")
    expect(result.data.ledgerAvailable).toBe(false)
    expect(result.data.orders.find((r: { id: string }) => r.id === id).bucket).toBe("review")
    expect((await exportGet(makeRequest("GET", "/api/payments/export", { cookie: cookieA }))).status).toBe(503)
    expect((await remind(cookieA, { orderId: id })).response.status).toBe(503)
    expect(remindersOf(world.orgA)).toHaveLength(0)
  })

  it("чужие заказы и нулевые суммы в оплаты не попадают", async () => {
    const mineId = seedOrder("mine", { price: 20000 })
    const foreignId = seedOrder("foreign", { price: 999000, organizationId: world.orgB })
    seedOrder("empty", { price: 0 })

    const { data } = await listPayments(cookieA, "?tab=all")

    expect(data.orders.map((row: any) => row.id)).toEqual([mineId])
    expect(JSON.stringify(data)).not.toContain("999000")
    expect(JSON.stringify(data)).not.toContain(foreignId)
  })

  it("вкладки: ожидают, с отсрочкой, просрочены, оплачено", async () => {
    const plainId = seedOrder("plain", { price: 10000 })
    const deferredId = seedOrder("deferred", {
      price: 20000,
      deferredDays: 14,
      deliveredAt: new Date(Date.now() - 13 * 86400000),
      dueDate: null,
    })
    const overdueId = seedOrder("overdue", { price: 30000, dueDate: PAST })
    const paidId = seedOrder("paid", { price: 40000, isPaid: true, paidAt: TODAY })

    const pending = await listPayments(cookieA, "?tab=pending")
    expect(pending.data.orders.map((row: { id: string }) => row.id)).toEqual(
      expect.arrayContaining([plainId, overdueId])
    )
    expect(pending.data.orders).toHaveLength(2)

    const deferred = await listPayments(cookieA, "?tab=deferred")
    expect(deferred.data.orders.map((row: any) => row.id)).toEqual(expect.arrayContaining([overdueId, plainId]))
    expect((await listPayments(cookieA, "?tab=planned")).data.orders.map((row: { id: string }) => row.id)).toContain(
      deferredId
    )

    const overdue = await listPayments(cookieA, "?tab=overdue")
    expect(overdue.data.orders.map((row: any) => row.id)).toEqual([overdueId])

    const paid = await listPayments(cookieA, "?tab=paid")
    expect(paid.data.orders.map((row: any) => row.id)).toEqual([paidId])

    // неизвестная вкладка не ломает запрос — отдаётся весь список
    const garbage = await listPayments(cookieA, "?tab=нет-такой")
    expect(garbage.data.orders).toHaveLength(4)
    expect(garbage.data.tab).toBe("all")

    // статистика считается по всей базе, а не по выбранной вкладке
    expect(overdue.data.stats.pendingCount).toBe(2)
    expect(overdue.data.stats.paidCount).toBe(1)
  })

  it("поиск по клиенту, городу и номеру заказа", async () => {
    seedOrder("romashka", { price: 10000, clientName: "ООО Ромашка", routeTo: "Казань" })
    const tulpanId = seedOrder("tulpan", {
      price: 20000,
      clientName: "ООО Тюльпан",
      routeFrom: "Питер",
      routeTo: "Новгород",
    })

    const byClient = await listPayments(cookieA, "?tab=all&q=тюльпан")
    expect(byClient.data.orders).toHaveLength(1)
    expect(byClient.data.orders[0].clientName).toBe("ООО Тюльпан")

    const byCity = await listPayments(cookieA, "?tab=all&q=казань")
    expect(byCity.data.orders).toHaveLength(1)

    const byId = await listPayments(cookieA, `?tab=all&q=${tulpanId}`)
    expect(byId.data.orders).toHaveLength(1)
  })

  it("должники группируются по клиенту: карточка, суммы и просрочка", async () => {
    const client = seedClient("romashka", world.orgA, "ООО Ромашка", { inn: "760100000000" })
    seedOrder("debt1", { clientId: client, clientName: "ООО Ромашка", price: 30000, dueDate: PAST })
    seedOrder("debt2", { clientId: client, clientName: "ООО Ромашка", price: 20000 })
    seedOrder("noCard1", { clientName: 'ООО "Тюльпан"', price: 10000, dueDate: PAST })
    seedOrder("noCard2", { clientName: "Тюльпан", price: 5000 })
    seedOrder("paid", { clientId: client, clientName: "ООО Ромашка", price: 70000, isPaid: true, paidAt: TODAY })

    const { data } = await listPayments(cookieA, "?tab=pending")

    expect(data.debtors).toHaveLength(2)

    const romashka = data.debtors.find((debtor: any) => debtor.clientId === client)
    expect(romashka.debt).toBe(50000)
    expect(romashka.ordersCount).toBe(2)
    expect(romashka.overdue).toBe(30000)
    expect(romashka.inn).toBe("760100000000")

    // «ООО "Тюльпан"» и «Тюльпан» — один должник, а не два
    const tulpan = data.debtors.find((debtor: any) => debtor.clientId === null)
    expect(tulpan.debt).toBe(15000)
    expect(tulpan.ordersCount).toBe(2)

    // оплаченный заказ в долги не попал
    expect(data.debtors.reduce((sum: number, debtor: any) => sum + debtor.ordersCount, 0)).toBe(4)
  })
})

describe("условия и отметка оплаты (PATCH /api/payments)", () => {
  it("чужой заказ — 404, ничего не меняется", async () => {
    const foreign = seedOrder("foreign", { price: 50000, organizationId: world.orgB })

    const { response } = await patchPayment(cookieA, { orderId: foreign, isPaid: true })

    expect(response.status).toBe(404)
    expect(memoryDb.find("order", foreign)?.isPaid).toBe(false)
  })

  it("отметка оплаты фиксирует дату, снятие — возвращает в работу", async () => {
    const orderId = seedOrder("mine", { price: 50000 })

    const paid = await patchPayment(cookieA, { orderId, isPaid: true })
    expect(paid.response.status).toBe(200)
    expect(paid.data.order.isPaid).toBe(true)
    expect(paid.data.order.paidAt).toBeTruthy()

    const listAfterPaid = await listPayments(cookieA, "?tab=pending")
    expect(listAfterPaid.data.orders).toHaveLength(0)

    const reset = await patchPayment(cookieA, { orderId, isPaid: false })
    expect(reset.data.order.isPaid).toBe(false)
    expect(reset.data.order.paidAt).toBeNull()
  })

  it("отсрочка считается только от фактической доставки и не сохраняется как ручная дата", async () => {
    // 1) есть фактическая доставка — срок считаем от неё
    const delivered = seedOrder("mine", {
      price: 50000,
      createdAt: new Date("2026-09-01T10:00:00"),
      deadline: new Date("2026-09-05T10:00:00"),
      deliveredAt: new Date("2026-09-10T10:00:00"),
      dueDate: null,
    })

    const byDelivery = await patchPayment(cookieA, { orderId: delivered, deferredDays: 14 })

    expect(byDelivery.data.order.deferredDays).toBe(14)
    expect(new Date(byDelivery.data.order.dueDate).toISOString().slice(0, 10)).toBe("2026-09-24")

    // сохранённый срок и то, что показывает список платежей, — одна и та же дата
    const list = await listPayments(cookieA, "?tab=all")
    const row = list.data.orders.find((item: { id: string }) => item.id === delivered)
    expect(new Date(row.dueDate).toISOString().slice(0, 10)).toBe("2026-09-24")

    expect(memoryDb.find("order", delivered)?.dueDate).toBeNull()

    // Даты создания и дедлайна не подтверждают дату доставки.
    const planned = seedOrder("mine2", {
      price: 50000,
      createdAt: new Date("2026-09-01T10:00:00"),
      deadline: new Date("2026-09-05T10:00:00"),
      deliveredAt: null,
      dueDate: null,
    })

    const byDeadline = await patchPayment(cookieA, { orderId: planned, deferredDays: 14 })
    expect(byDeadline.data.order.dueDate).toBeNull()

    // снятие отсрочки убирает и срок
    const cleared = await patchPayment(cookieA, { orderId: delivered, deferredDays: null })
    expect(cleared.data.order.dueDate).toBeNull()
  })

  it("мусор в полях отклоняется понятной ошибкой", async () => {
    const orderId = seedOrder("mine", { price: 50000 })

    const badDays = await patchPayment(cookieA, { orderId, deferredDays: 9999 })
    expect(badDays.response.status).toBe(400)
    expect(badDays.data.error).toContain("0 до 365")

    const badPrice = await patchPayment(cookieA, { orderId, price: -100 })
    expect(badPrice.response.status).toBe(400)

    const badDate = await patchPayment(cookieA, { orderId, dueDate: "не дата" })
    expect(badDate.response.status).toBe(400)

    const unknown = await patchPayment(cookieA, { orderId, isPaid: true, clientId: world.orgB })
    expect(unknown.response.status).toBe(400)
    expect(unknown.data.error).toContain("clientId")

    expect(memoryDb.find("order", orderId)?.isPaid).toBe(false)
  })
})

describe("напоминания о просрочке (POST /api/payments)", () => {
  it("создаёт уведомление логистам организации и не повторяет его в тот же день", async () => {
    const orderId = seedOrder("overdue", { price: 45000, dueDate: PAST, clientContact: "+79000000001" })

    const first = await remind(cookieA, { orderId })
    expect(first.response.status).toBe(200)
    expect(first.data.created).toBe(1)
    expect(first.data.totalAmount).toBe(45000)

    const created = remindersOf(world.orgA)
    expect(created).toHaveLength(1)
    expect(created[0].userRole).toBe("logist")
    expect(created[0].orderId).toBe(orderId)
    expect(created[0].title).toBe("Просрочена оплата")
    expect(String(created[0].message)).toContain("10 дн.")
    expect(remindersOf(world.orgB)).toHaveLength(0)

    // повтор в тот же день — не новый спам, а понятный ответ
    const second = await remind(cookieA, { orderId })
    expect(second.data.created).toBe(0)
    expect(second.data.skipped).toBe(1)
    expect(remindersOf(world.orgA)).toHaveLength(1)

    // напоминание видно в списке оплат
    const { data } = await listPayments(cookieA, "?tab=overdue")
    expect(data.orders[0].reminderCount).toBe(1)
    expect(data.orders[0].remindedAt).toBeTruthy()
  })

  it("«напомнить всем» обходит все просроченные и не трогает оплаченные", async () => {
    const overdue1 = seedOrder("overdue1", { price: 10000, dueDate: PAST })
    const overdue2 = seedOrder("overdue2", { price: 20000, dueDate: new Date(Date.now() - 3 * 86400000) })
    seedOrder("waiting", { price: 30000, dueDate: new Date(Date.now() + 86400000) })
    seedOrder("paid", { price: 40000, isPaid: true, paidAt: TODAY, dueDate: PAST })

    const { response, data } = await remind(cookieA, { allOverdue: true })

    expect(response.status).toBe(200)
    expect(data.created).toBe(2)
    expect(data.totalAmount).toBe(30000)

    const created = remindersOf(world.orgA)
    expect(created).toHaveLength(2)
    expect(created.map((row) => row.orderId).sort()).toEqual([overdue1, overdue2].sort())
  })

  it("чужие заказы не напоминают и напоминаний по ним нет", async () => {
    const foreign = seedOrder("foreign", { price: 50000, dueDate: PAST, organizationId: world.orgB })

    const single = await remind(cookieA, { orderId: foreign })
    expect(single.response.status).toBe(404)

    const bulk = await remind(cookieA, { allOverdue: true })
    expect(bulk.data.created).toBe(0)
    expect(remindersOf(world.orgA)).toHaveLength(0)
    expect(remindersOf(world.orgB)).toHaveLength(0)
  })

  it("без просрочек — понятный ответ, а не пустое уведомление", async () => {
    seedOrder("waiting", { price: 30000, dueDate: new Date(Date.now() + 86400000) })

    const { data } = await remind(cookieA, { allOverdue: true })

    expect(data.created).toBe(0)
    expect(data.message).toContain("Просроченных оплат нет")
    expect(remindersOf(world.orgA)).toHaveLength(0)
  })

  it("без orderId и allOverdue — 400", async () => {
    const { response, data } = await remind(cookieA, {})

    expect(response.status).toBe(400)
    expect(data.error).toContain("orderId")
  })
})

describe("выгрузка для бухгалтерии (GET /api/payments/export)", () => {
  it("CSV своей организации: BOM, заголовки и суммы; чужие данные не попадают", async () => {
    const mineId = seedOrder("mine", {
      price: 45000,
      clientName: "ООО Ромашка",
      clientContact: "+79000000001",
      dueDate: PAST,
      paymentType: "bank_transfer",
      vatType: "vat20",
    })
    seedOrder("foreign", {
      price: 999000,
      clientName: "ООО Чужой",
      organizationId: world.orgB,
    })

    const response = await exportGet(makeRequest("GET", "/api/payments/export?tab=pending", { cookie: cookieA }))
    // Response.text() по стандарту съедает BOM, поэтому проверяем исходные байты
    const bytes = new Uint8Array(await response.clone().arrayBuffer())
    const csv = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toContain("text/csv")
    expect(response.headers.get("content-disposition")).toContain("payments-pending-")
    expect(response.headers.get("x-payments-count")).toBe("1")
    expect(response.headers.get("x-payments-pending")).toBe("45000")

    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf])
    expect(csv).toContain("Заказ;Дата заказа;Клиент;ИНН;")
    expect(csv).toContain("ООО Ромашка")
    expect(csv).toContain("45000")
    expect(csv).toContain("НДС 22%")
    expect(csv).toContain("Безнал")
    expect(csv).toContain("Просрочен на 10 дн.")
    expect(csv).toContain(mineId)

    expect(csv).not.toContain("999000")
    expect(csv).not.toContain("ООО Чужой")
  })

  it("поиск ограничивает CSV теми же заказами, что и список", async () => {
    const match = seedOrder("csv-match", { clientName: "ООО Тюльпан", price: 10000 })
    const other = seedOrder("csv-other", { clientName: "ООО Ромашка", price: 20000 })
    const listed = await listPayments(cookieA, "?tab=all&q=тюльпан")
    const response = await exportGet(makeRequest("GET", "/api/payments/export?tab=all&q=тюльпан", { cookie: cookieA }))
    const csv = await response.text()
    expect(listed.data.orders.map((row: { id: string }) => row.id)).toEqual([match])
    expect(response.headers.get("x-payments-count")).toBe("1")
    expect(csv).toContain(match)
    expect(csv).not.toContain(other)
  })

  it("выгрузка чужой сессии не содержит заказов соседней организации", async () => {
    const mineId = seedOrder("mine", { price: 10000 })
    seedOrder("foreign", { price: 20000, organizationId: world.orgB })

    const responseB = await exportGet(makeRequest("GET", "/api/payments/export", { cookie: cookieB }))
    const csvB = await responseB.text()

    expect(responseB.headers.get("x-payments-count")).toBe("1")
    expect(csvB).toContain("20000")
    expect(csvB).not.toContain(mineId)
  })

  it("без сессии — 401", async () => {
    const response = await exportGet(makeRequest("GET", "/api/payments/export"))
    expect(response.status).toBe(401)
  })
})

describe("отменённые заказы и оплаты", () => {
  it("отмены видны для проверки, но не создают долг или напоминание", async () => {
    const excluded = ["cancelled", "rejected", "expired", " cancelled "].map((status, index) =>
      seedOrder(`excluded${index}`, { status, dueDate: PAST, price: 10000 + index })
    )
    const paid = seedOrder("cancelled-paid", {
      status: "cancelled",
      isPaid: true,
      paidAt: TODAY,
      price: 40000,
      dueDate: PAST,
    })
    const delivered = seedOrder("valid-delivered", { status: "delivered", dueDate: PAST, price: 20000 })
    const active = seedOrder("valid-active", { status: "in_route", price: 30000 })

    for (const tab of ["all", "pending", "deferred", "overdue", "paid", "review"]) {
      const { data } = await listPayments(cookieA, `?tab=${tab}`)
      expect(data.orders.map((row: { id: string }) => row.id)).not.toEqual(
        expect.arrayContaining([excluded[1], excluded[2]])
      )
      expect(data.stats.totalOrders).toBe(5)
      expect(data.stats.totalPending).toBe(50000)
      expect(data.stats.totalPaid).toBe(0)
      expect(data.stats.totalOverdue).toBe(20000)
      expect(data.debtors[0].debt).toBe(50000)
    }
    const review = await listPayments(cookieA, "?tab=review")
    expect(review.data.orders.map((row: { id: string }) => row.id)).toEqual(
      expect.arrayContaining([excluded[0], excluded[3], paid])
    )
    const all = await listPayments(cookieA, "?tab=all")
    expect(all.data.orders.map((row: { id: string }) => row.id)).toEqual(
      expect.arrayContaining([paid, delivered, active])
    )
    const response = await exportGet(makeRequest("GET", "/api/payments/export?tab=all", { cookie: cookieA }))
    const csv = await response.text()
    expect(response.headers.get("x-payments-count")).toBe("5")
    expect(csv).toContain(paid)
    expect(csv).toContain("Проверить оплату и возврат")
    expect(csv).toContain(excluded[0])
    expect(csv).not.toContain(excluded[1])
    expect(csv).not.toContain(excluded[2])

    for (const id of excluded) {
      const single = await remind(cookieA, { orderId: id })
      expect(single.data.created).toBe(0)
    }
    const bulk = await remind(cookieA, { allOverdue: true })
    expect(bulk.data.created).toBe(1)
    expect(remindersOf(world.orgA).map((row) => row.orderId)).toEqual([delivered])
    expect(memoryDb.find("order", paid)?.isPaid).toBe(true)
    expect(memoryDb.find("order", paid)?.paidAt).toEqual(TODAY)
  })
})

describe("смена статуса и крайние случаи оплаты", () => {
  it("после отмены через API заказ исчезает из задолженности и не создаёт напоминание", async () => {
    const id = seedOrder("cancel-transition", { status: "agreed", dueDate: PAST, price: 45000 })
    expect((await listPayments(cookieA, "?tab=overdue")).data.orders.map((row: { id: string }) => row.id)).toContain(id)
    const response = await orderPatch(
      makeRequest("PATCH", `/api/orders/${id}`, { cookie: cookieA, body: { status: "cancelled" } }),
      routeContext({ id })
    )
    expect(response.status).toBe(200)
    const after = await listPayments(cookieA, "?tab=all")
    expect(after.data.orders.find((row: { id: string }) => row.id === id)?.bucket).toBe("review")
    expect(after.data.stats.totalPending).toBe(0)
    expect(after.data.debtors).toHaveLength(0)
    expect((await remind(cookieA, { orderId: id })).data.created).toBe(0)
    expect(memoryDb.find("order", id)?.price).toBe(45000)
    expect(memoryDb.find("order", id)?.isPaid).toBe(false)
  })

  it("отмена уже оплаченного заказа сохраняет дату, сумму и историю в оплатах", async () => {
    const id = seedOrder("paid-cancel-transition", {
      status: "agreed",
      isPaid: true,
      paidAt: TODAY,
      dueDate: PAST,
      price: 45000,
    })
    const response = await orderPatch(
      makeRequest("PATCH", `/api/orders/${id}`, { cookie: cookieA, body: { status: "cancelled" } }),
      routeContext({ id })
    )
    expect(response.status).toBe(200)
    const after = await listPayments(cookieA, "?tab=review")
    expect(after.data.orders).toHaveLength(1)
    expect(after.data.orders[0]).toMatchObject({ id, status: "cancelled", isPaid: true, amount: 45000 })
    expect(after.data.stats.totalPaid).toBe(0)
    expect(after.data.stats.totalPending).toBe(0)
    expect(memoryDb.find("order", id)?.paidAt).toEqual(TODAY)
    expect((await remind(cookieA, { orderId: id })).data.created).toBe(0)
  })

  it("по заказу без суммы напоминания не создаются", async () => {
    const id = seedOrder("zero-reminder", { price: 0, dueDate: PAST })
    expect((await remind(cookieA, { orderId: id })).data.created).toBe(0)
    expect((await remind(cookieA, { allOverdue: true })).data.created).toBe(0)
    expect(remindersOf(world.orgA)).toHaveLength(0)
  })
})

describe("v25: payment contact provenance", () => {
  it("list, update and reminders use only tenant Client or independent Order phone", async () => {
    const cacheIds = Array.from({ length: 4 }, (_, i) => {
      const id = cid(`v25-payment-cache-${i}`)
      memoryDb.insert("atiCache", {
        id,
        organizationId: world.orgA,
        atiLoadId: `v25-payment-ati-${i}`,
        status: "new",
        contactPhone: "+70000000333",
      })
      return id
    })
    const ownClient = seedClient("v25paymentclient", world.orgA, "V25 Own", { phone: "+70000000111" })
    const foreignClient = seedClient("v25paymentforeign", world.orgB, "V25 Foreign", { phone: "+70000000666" })
    const cases = [
      [
        seedOrder("v25-payment-own", {
          clientId: ownClient,
          atiCacheId: cacheIds[0],
          clientContact: "+70000000333",
          dueDate: PAST,
        }),
        null,
      ],
      [
        seedOrder("v26-payment-client-baseline", { clientId: ownClient, clientContact: "+70000000111", dueDate: PAST }),
        "+70000000111",
      ],
      [seedOrder("v26-payment-empty-baseline", { clientId: ownClient, clientContact: "", dueDate: PAST }), ""],
      [seedOrder("v25-payment-manual", { clientContact: "+70000000444", dueDate: PAST }), "+70000000444"],
      [seedOrder("v25-payment-copy", { atiCacheId: cacheIds[1], clientContact: "+70000000333", dueDate: PAST }), null],
      [
        seedOrder("v25-payment-different", { atiCacheId: cacheIds[2], clientContact: "+70000000555", dueDate: PAST }),
        "+70000000555",
      ],
      [
        seedOrder("v25-payment-foreign-client", {
          clientId: foreignClient,
          atiCacheId: cacheIds[3],
          clientContact: "+70000000333",
          dueDate: PAST,
        }),
        null,
      ],
    ] as const
    const foreign = seedOrder("v25-payment-foreign-order", {
      organizationId: world.orgB,
      clientContact: "+70000000777",
      dueDate: PAST,
    })
    const { response, data } = await listPayments(cookieA)
    expect(response.status).toBe(200)
    const byId = new Map(data.orders.map((row: any) => [row.id, row])) as Map<string, any>
    for (const [id, expected] of cases) expect(byId.get(id).clientContact).toBe(expected)
    expect(byId.has(foreign)).toBe(false)
    for (const forbidden of ["+70000000333", "+70000000666", "+70000000777"])
      expect(JSON.stringify(data)).not.toContain(forbidden)
    for (const [id, expected] of cases) {
      const patched = await patchPayment(cookieA, { orderId: id, paymentType: "nal" })
      expect(patched.response.status).toBe(200)
      expect(patched.data.order.clientContact).toBe(expected)
      expect(JSON.stringify(patched.data)).not.toContain("+70000000333")
      const reminder = await remind(cookieA, { orderId: id })
      expect(reminder.response.status).toBe(200)
    }
    const notifications = JSON.stringify(remindersOf(world.orgA))
    expect(notifications).not.toContain("+70000000333")
    expect(notifications).not.toContain("+70000000666")
    expect(notifications).not.toContain("+70000000777")
    const denied = await patchPayment(cookieA, { orderId: foreign, paymentType: "nal" })
    expect(denied.response.status).toBe(404)
  })
})
