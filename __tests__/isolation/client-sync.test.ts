// @ts-nocheck
// __tests__/isolation/client-sync.test.ts
//
// Клиентская база дозаполняется тем, что программа узнаёт о клиенте
// (владелец: «любой информации об организации — место в базе организации,
// если её там нет»):
//
//   * условия оплаты заказа (форма, НДС, отсрочка) доезжают до пустой
//     карточки клиента при сохранении платежа и при правке заказа;
//   * заполненная карточка НЕ перезаписывается — только пустые поля;
//   * заказ без карточки и с clientName при первом сохранении оплаты
//     заводит карточку и привязывается к ней;
//   * всё строго внутри своей организации.

import { beforeEach, describe, expect, it } from "vitest"

import { memoryDb } from "../__mocks__/prisma-memory"
import { cid, jsonOf, makeRequest, routeContext, rowOf, seedWorld, sessionCookie, type World } from "./helpers"

import { PATCH as paymentsPatch } from "@/app/api/payments/route"
import { PATCH as orderPatch } from "@/app/api/orders/[id]/route"

let world: World
let cookieA: string
let cookieB: string

beforeEach(async () => {
  world = seedWorld()
  cookieA = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
  cookieB = await sessionCookie({ userId: world.adminB, role: "admin", kind: "staff" })

  // заказы seedWorld в оплатах не участвуют: у них нет суммы к выставлению
  for (const id of [world.orderA, world.orderB]) {
    const row = memoryDb.find("order", id)
    if (row) {
      row.price = null
      row.agreedPrice = null
    }
  }
})

function seedClient(slug: string, organizationId: string, extra: Record<string, unknown> = {}) {
  const id = cid(slug)
  const name = (extra.name as string) ?? `ООО ${slug}`
  memoryDb.insert("client", {
    id,
    organizationId,
    name,
    nameKey: name
      .toLowerCase()
      .replace(/^ооо\s+/, "")
      .trim(),
    source: "manual",
    phone: null,
    paymentType: null,
    vatType: null,
    deferredDays: null,
    email: null,
    contactName: null,
    ...extra,
  })
  return id
}

function seedOrder(slug: string, organizationId: string, extra: Record<string, unknown> = {}) {
  const id = cid(slug)
  memoryDb.insert("order", {
    id,
    organizationId,
    source: "manual",
    routeFrom: "Москва",
    routeTo: "Тула",
    distance: 180,
    weight: 3000,
    cargoType: "Груз",
    clientName: "ООО Ромашка",
    clientContact: "",
    price: 25000,
    agreedPrice: null,
    isPaid: false,
    status: "delivered",
    createdAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
    deadline: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
    ...extra,
  })
  return id
}

async function patchPayment(cookie: string, body: Record<string, unknown>) {
  const response = await paymentsPatch(makeRequest("PATCH", "/api/payments", { cookie, body }))
  return { response, data: await jsonOf(response) }
}

async function patchOrder(cookie: string, orderId: string, body: Record<string, unknown>) {
  const response = await orderPatch(
    makeRequest("PATCH", `/api/orders/${orderId}`, { cookie, body }),
    routeContext({ id: orderId })
  )
  return { response, data: await jsonOf(response) }
}

describe("клиентская база дозаполняется о платежах и заказе", () => {
  it("платёжные условия заказа доезжают до пустой карточки", async () => {
    const clientId = seedClient("romashka", world.orgA, { name: "ООО Ромашка" })
    const orderId = seedOrder("sync1", world.orgA, { clientId, clientName: "ООО Ромашка" })

    const { response } = await patchPayment(cookieA, {
      orderId,
      paymentType: "bank",
      vatType: "vat20",
      deferredDays: 14,
    })
    expect(response.status).toBe(200)

    const card = rowOf("client", clientId)
    expect(card.paymentType).toBe("bank")
    expect(card.vatType).toBe("vat20")
    expect(card.deferredDays).toBe(14)
  })

  it("заполненная карточка не перезаписывается — только пустые поля", async () => {
    const clientId = seedClient("romashka", world.orgA, {
      name: "ООО Ромашка",
      paymentType: "cash",
      deferredDays: 7,
    })
    const orderId = seedOrder("sync2", world.orgA, { clientId, clientName: "ООО Ромашка" })

    const { response } = await patchPayment(cookieA, {
      orderId,
      paymentType: "bank",
      vatType: "vat10",
      deferredDays: 30,
    })
    expect(response.status).toBe(200)

    const card = rowOf("client", clientId)
    expect(card.paymentType).toBe("cash") // было «наличные» — осталось
    expect(card.deferredDays).toBe(7) // была отсрочка — осталась
    expect(card.vatType).toBe("vat10") // было пусто — заполнилось
  })

  it("заказ без карточки получает её при первом сохранении оплаты — и привязывается", async () => {
    const orderId = seedOrder("sync3", world.orgA, {
      clientId: null,
      clientName: "ООО Новая компания",
      clientContact: "+7 900 000-11-22 (Иван)",
    })

    const { response } = await patchPayment(cookieA, { orderId, paymentType: "bank" })
    expect(response.status).toBe(200)

    const linked = rowOf("order", orderId)
    expect(linked.clientId).toBeTruthy()

    const card = rowOf("client", linked.clientId)
    expect(card.name).toBe("ООО Новая компания")
    expect(card.paymentType).toBe("bank")
    expect(card.phone).toBe("+79000001122")
    expect(card.organizationId).toBe(world.orgA)
  })

  it("правка контакта через заказ (PATCH /api/orders/:id) дополняет карточку", async () => {
    const clientId = seedClient("romashka", world.orgA, { name: "ООО Ромашка" })
    const orderId = seedOrder("sync4", world.orgA, {
      clientId,
      clientName: "ООО Ромашка",
      clientContact: "",
    })

    const { response } = await patchOrder(cookieA, orderId, {
      clientContact: "+7 900 111-22-33 (Пётр)",
    })
    expect(response.status).toBe(200)

    const card = rowOf("client", clientId)
    expect(card.phone).toBe("+79001112233")
    expect(card.contactName).toBe("Пётр")
  })

  it("чужой заказ чужой сессией не трогается и карточек не плодит", async () => {
    const clientId = seedClient("romashka", world.orgA, { name: "ООО Ромашка" })
    const orderId = seedOrder("sync5", world.orgA, { clientId, clientName: "ООО Ромашка" })

    const foreign = await patchPayment(cookieB, { orderId, paymentType: "bank" })
    expect(foreign.response.status).toBe(404)
    expect(rowOf("client", clientId).paymentType).toBeNull()

    const foreignPatch = await patchOrder(cookieB, orderId, { clientContact: "+7 900 111-22-33" })
    expect(foreignPatch.response.status).toBe(404)
    expect(rowOf("client", clientId).phone).toBeNull()
  })
})
