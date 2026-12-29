// __tests__/isolation/orders-process.test.ts
//
// Функциональные тесты задачи 2 «Заказы как процесс»:
//   Поиск → Согласование → Маршрут → Документы → Назначение → Контроль.
//
// Проверяется то, что нельзя проверить типами:
//   * заказ рождается в своей организации и на этапе «Поиск»;
//   * база ATI (AtiCache) у каждой организации своя — чужая строка не отдаётся;
//   * чужой заказ не читается и не меняется (404, а не 403);
//   * на холст/в рейс попадают только согласованные заказы;
//   * смена цены и статуса автоматически попадает в ленту согласования.
//
// Запуск: npm run test:isolation

import { beforeEach, describe, expect, it, vi } from "vitest"

import { memoryDb } from "../__mocks__/prisma-memory"
import { prisma } from "@/lib/prisma"
import {
  cid,
  expectNoForeignIds,
  jsonOf,
  makeRequest,
  rowOf,
  routeContext,
  seedWorld,
  sessionCookie,
  type World,
} from "./helpers"

import { POST as takeFromCachePost } from "@/app/api/orders/from-cache/route"
import { GET as sandboxGet, DELETE as sandboxDelete } from "@/app/api/ati/sandbox/route"
import { GET as negotiationGet, POST as negotiationPost } from "@/app/api/orders/[id]/negotiation/route"
import { GET as orderGet, PATCH as orderPatch } from "@/app/api/orders/[id]/route"
import { POST as selectOrderClient } from "@/app/api/orders/[id]/client/route"
import { GET as ordersGet, POST as ordersPost } from "@/app/api/orders/route"
import { GET as routesGet, POST as routesPost } from "@/app/api/routes/route"
import { GET as routeGet, PATCH as routePatch } from "@/app/api/routes/[routeId]/route"
import { GET as routesHistoryGet } from "@/app/api/routes/history/route"
import { POST as preparePost } from "@/app/api/routes/prepare/route"

let world: World
let cookieA: string
let cookieB: string

/** Строка накопленной базы ATI: у каждой организации свой кэш (по умолчанию — А). */
function seedCacheRow(slug: string, overrides: Record<string, unknown> = {}) {
  const id = cid(slug)
  memoryDb.insert("atiCache", {
    id,
    organizationId: world.orgA,
    atiLoadId: `ati-${slug}`,
    routeFrom: "Москва",
    routeTo: "Казань",
    distance: 800,
    weight: 5000,
    volume: 20,
    cargoType: "Стройматериалы",
    loadingType: "pallets",
    price: 45000,
    paymentType: "nal",
    firmName: "ООО Ромашка",
    firmId: "7712345678",
    contactName: "Иван",
    contactPhone: "+7 900 000-00-00",
    note: "Погрузка с 9:00",
    status: "new",
    aiScore: 70,
    aiReason: "Подходит по направлению",
    loadingDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    ...overrides,
  })
  return id
}

/** Заказ организации на нужном этапе (по умолчанию — согласованный, без рейса). */
function seedOrder(slug: string, organizationId: string, overrides: Record<string, unknown> = {}) {
  const id = cid(slug)
  memoryDb.insert("order", {
    id,
    organizationId,
    source: "manual",
    routeFrom: "Москва",
    routeTo: "Тула",
    distance: 180,
    weight: 3000,
    price: 25000,
    cargoType: "Груз",
    clientName: "Клиент",
    clientContact: "",
    deadline: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    status: "agreed",
    negotiationStatus: "agreed",
    routeId: null,
    ...overrides,
  })
  return id
}

function auditRows(action: string) {
  return memoryDb.rows("auditLog").filter((row) => row.action === action)
}

function negotiationRows(orderId: string) {
  return memoryDb.rows("orderNegotiation").filter((row) => row.orderId === orderId)
}

beforeEach(async () => {
  world = seedWorld()
  cookieA = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
  cookieB = await sessionCookie({ userId: world.adminB, role: "admin", kind: "staff" })
})

// ---------------------------------------------------------------------------
// Взять в работу из накопленной базы
// ---------------------------------------------------------------------------

describe("взять груз в работу (POST /api/orders/from-cache)", () => {
  it("создаёт заказ своей организации на этапе «Поиск»", async () => {
    const cacheId = seedCacheRow("cache1")

    const response = await takeFromCachePost(
      makeRequest("POST", "/api/orders/from-cache", { cookie: cookieA, body: { cacheId } })
    )
    const data = await jsonOf(response)

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.order.status).toBe("search")
    expect(data.order.stage).toBe("search")
    expect(data.order.atiCacheId).toBe(cacheId)

    const order = rowOf("order", data.order.id)
    expect(order.organizationId).toBe(world.orgA)
    expect(order.status).toBe("search")
    expect(order.negotiationStatus).toBe("new")
    expect(order.takenById).toBe(world.adminA)
    expect(order.routeFrom).toBe("Москва")
    expect(order.routeTo).toBe("Казань")
    expect(order.price).toBe(45000)
    expectNoForeignIds(data, world)
  })

  it("груз из кэша чужой организации не отдаётся — 404, заказ не создаётся", async () => {
    // у организации Б своя строка кэша; организация А её не видит
    const cacheId = seedCacheRow("cache2", { organizationId: world.orgB })

    const response = await takeFromCachePost(
      makeRequest("POST", "/api/orders/from-cache", { cookie: cookieA, body: { cacheId } })
    )
    const data = await jsonOf(response)

    expect(response.status).toBe(404)
    expect(data.success).toBe(false)
    expect(memoryDb.rows("order").filter((row) => row.atiCacheId === cacheId).length).toBe(0)

    // своя строка кэша при этом никуда не делась
    expect(rowOf("atiCache", cacheId).status).toBe("new")
  })

  it("второй раз тот же груз в своей организации взять нельзя — 409", async () => {
    const cacheId = seedCacheRow("cache3")
    const first = await jsonOf(
      await takeFromCachePost(makeRequest("POST", "/api/orders/from-cache", { cookie: cookieA, body: { cacheId } }))
    )

    const response = await takeFromCachePost(
      makeRequest("POST", "/api/orders/from-cache", { cookie: cookieA, body: { cacheId } })
    )
    const data = await jsonOf(response)

    expect(response.status).toBe(409)
    expect(data.code).toBe("already_taken")
    expect(data.order.id).toBe(first.order.id)
    // дубль не создан
    expect(
      memoryDb.rows("order").filter((row) => row.atiCacheId === cacheId && row.organizationId === world.orgA).length
    ).toBe(1)
  })

  it("несуществующего груза нет — 404, снятого груза — 410", async () => {
    const missing = await takeFromCachePost(
      makeRequest("POST", "/api/orders/from-cache", {
        cookie: cookieA,
        body: { cacheId: cid("nocache") },
      })
    )
    expect(missing.status).toBe(404)

    const expiredId = seedCacheRow("cacheexpired", { status: "expired" })
    const expired = await takeFromCachePost(
      makeRequest("POST", "/api/orders/from-cache", { cookie: cookieA, body: { cacheId: expiredId } })
    )
    expect(expired.status).toBe(410)
    expect((await jsonOf(expired)).success).toBe(false)
  })

  it("без cacheId — 400, без сессии — 401", async () => {
    const noBody = await takeFromCachePost(makeRequest("POST", "/api/orders/from-cache", { cookie: cookieA, body: {} }))
    expect(noBody.status).toBe(400)

    const anonymous = await takeFromCachePost(
      makeRequest("POST", "/api/orders/from-cache", { body: { cacheId: seedCacheRow("cache4") } })
    )
    expect(anonymous.status).toBe(401)
  })

  it("действие пишется в журнал аудита своей организации", async () => {
    const cacheId = seedCacheRow("cache5")
    const data = await jsonOf(
      await takeFromCachePost(makeRequest("POST", "/api/orders/from-cache", { cookie: cookieA, body: { cacheId } }))
    )

    const rows = auditRows("order_take_from_base")
    expect(rows.length).toBe(1)
    expect(rows[0].organizationId).toBe(world.orgA)
    expect(rows[0].targetId).toBe(data.order.id)
    // lib/audit.ts кладёт metadata строкой JSON — так же, как в реальной базе
    expect(JSON.parse(rows[0].metadata).atiCacheId).toBe(cacheId)
  })
})

describe("ручное создание заказа (POST /api/orders)", () => {
  it("заказ, заведённый вручную, начинается с этапа «Согласование»", async () => {
    const response = await ordersPost(
      makeRequest("POST", "/api/orders", {
        cookie: cookieA,
        body: {
          routeFrom: "Москва",
          routeTo: "Тверь",
          weight: 18000,
          price: 45000,
          cargoType: "Стройматериалы",
          clientName: "Иван",
          clientContact: "+79251112233",
          requirements: "тент, боковая загрузка",
        },
      })
    )
    const data = await jsonOf(response)

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)

    const order = rowOf("order", data.order.id)
    expect(order.organizationId).toBe(world.orgA)
    // цена ещё не согласована — заказ ждёт переговоров, а не «в поиске»
    expect(order.status).toBe("negotiation")
    expect(order.negotiationStatus).toBe("new")
    expect(order.requirements).toBe("тент, боковая загрузка")
    expect(order.weight).toBe(18000)
  })

  it("ручной заказ без срока сохраняется без выдуманной даты, запятая и тип клиента не теряются", async () => {
    const response = await ordersPost(
      makeRequest("POST", "/api/orders", {
        cookie: cookieA,
        body: {
          routeFrom: "Москва",
          routeTo: "Тверь",
          volume: "12,5",
          clientName: "Петров Иван",
          clientKind: "individual",
        },
      })
    )
    const data = await jsonOf(response)
    expect(response.status).toBe(200)
    expect(rowOf("order", data.order.id).deadline).toBeNull()
    expect(rowOf("order", data.order.id).volume).toBe(12.5)
    const client = memoryDb.rows("client").find((row) => row.name === "Петров Иван")
    expect(client?.clientKind).toBe("individual")
  })

  it("на строку накопленной базы заказ у организации один", async () => {
    const cacheId = seedCacheRow("cache8")
    const body = {
      routeFrom: "Москва",
      routeTo: "Казань",
      atiCacheId: cacheId,
    }

    const first = await ordersPost(makeRequest("POST", "/api/orders", { cookie: cookieA, body }))
    expect(first.status).toBe(200)

    const second = await ordersPost(makeRequest("POST", "/api/orders", { cookie: cookieA, body }))
    const data = await jsonOf(second)

    expect(second.status).toBe(409)
    expect(data.code).toBe("already_taken")
    expect(
      memoryDb.rows("order").filter((row) => row.atiCacheId === cacheId && row.organizationId === world.orgA).length
    ).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// Песочница: список заказов и возврат в базу
// ---------------------------------------------------------------------------

describe("песочница заказов (GET/DELETE /api/ati/sandbox)", () => {
  it("показывает только заказы своей организации", async () => {
    const own = seedOrder("sandboxa", world.orgA, { status: "agreed", routeId: null })
    const foreign = seedOrder("sandboxb", world.orgB, { status: "agreed", routeId: null })

    const response = await sandboxGet(makeRequest("GET", "/api/ati/sandbox", { cookie: cookieA }))
    const data = await jsonOf(response)

    expect(response.status).toBe(200)
    expect(Array.isArray(data)).toBe(true)
    const ids = data.map((row: any) => row.id)
    // заказ организации А виден, заказ организации Б — нет
    expect(ids).toContain(own)
    expect(ids).not.toContain(foreign)
    expect(ids).not.toContain(world.orderB)
    expectNoForeignIds(data, world)
  })

  it("заказы в рейсе и закрытые в песочницу не попадают", async () => {
    const inRoute = seedOrder("sandboxinroute", world.orgA, { status: "in_route", routeId: world.routeA })
    const closed = seedOrder("sandboxclosed", world.orgA, { status: "delivered" })
    const free = seedOrder("sandboxfree", world.orgA, { status: "agreed", routeId: null })

    const data = await jsonOf(await sandboxGet(makeRequest("GET", "/api/ati/sandbox", { cookie: cookieA })))
    const ids = data.map((row: any) => row.id)

    expect(ids).toContain(free)
    expect(ids).not.toContain(inRoute)
    expect(ids).not.toContain(closed)
  })

  it("чужой заказ вернуть в базу нельзя — 404", async () => {
    const response = await sandboxDelete(
      makeRequest("DELETE", "/api/ati/sandbox", { cookie: cookieA, body: { id: world.orderB } })
    )
    expect(response.status).toBe(404)
    // заказ организации Б на месте
    expect(rowOf("order", world.orderB).id).toBe(world.orderB)
  })

  it("заказ в рейсе вернуть в базу нельзя — 409", async () => {
    const response = await sandboxDelete(
      makeRequest("DELETE", "/api/ati/sandbox", { cookie: cookieA, body: { id: world.orderA } })
    )
    expect(response.status).toBe(409)
    expect(rowOf("order", world.orderA).id).toBe(world.orderA)
  })

  it("свой заказ из базы ATI возвращается в базу и пишется аудит", async () => {
    const cacheId = seedCacheRow("cache6")
    const taken = await jsonOf(
      await takeFromCachePost(makeRequest("POST", "/api/orders/from-cache", { cookie: cookieA, body: { cacheId } }))
    )
    const orderId = taken.order.id

    const response = await sandboxDelete(
      makeRequest("DELETE", "/api/ati/sandbox", { cookie: cookieA, body: { id: orderId } })
    )
    const data = await jsonOf(response)

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(memoryDb.find("order", orderId)).toBeUndefined()
    // строка кэша организации не пострадала
    expect(rowOf("atiCache", cacheId).id).toBe(cacheId)

    const rows = auditRows("order_return_to_base")
    expect(rows.length).toBe(1)
    expect(rows[0].organizationId).toBe(world.orgA)
    expect(rows[0].targetId).toBe(orderId)
  })
})

// ---------------------------------------------------------------------------
// Согласование: лента переговоров
// ---------------------------------------------------------------------------

describe("согласование заказа (GET/POST /api/orders/:id/negotiation)", () => {
  it("чужой заказ не читается и не комментируется — 404", async () => {
    const read = await negotiationGet(
      makeRequest("GET", `/api/orders/${world.orderB}/negotiation`, { cookie: cookieA }),
      routeContext({ id: world.orderB })
    )
    expect(read.status).toBe(404)

    const write = await negotiationPost(
      makeRequest("POST", `/api/orders/${world.orderB}/negotiation`, {
        cookie: cookieA,
        body: { kind: "note", text: "Чужой заказ" },
      }),
      routeContext({ id: world.orderB })
    )
    expect(write.status).toBe(404)
    expect(negotiationRows(world.orderB).length).toBe(0)
  })

  it("заметка и предложение цены добавляются в ленту своей организации", async () => {
    const orderId = seedOrder("nego1", world.orgA, { status: "negotiation", negotiationStatus: "in_progress" })
    const ctx = routeContext({ id: orderId })

    const note = await jsonOf(
      await negotiationPost(
        makeRequest("POST", `/api/orders/${orderId}/negotiation`, {
          cookie: cookieA,
          body: { kind: "note", text: "Клиент просит отсрочку платежа" },
        }),
        ctx
      )
    )
    expect(note.success).toBe(true)
    expect(note.entry.kind).toBe("note")
    expect(note.entry.authorId).toBe(world.adminA)

    const offer = await negotiationPost(
      makeRequest("POST", `/api/orders/${orderId}/negotiation`, {
        cookie: cookieA,
        body: { kind: "price_offer", text: "Предложили 23 000", priceOffer: 23000 },
      }),
      ctx
    )
    expect(offer.status).toBe(200)

    const rows = negotiationRows(orderId)
    expect(rows.length).toBe(2)
    for (const row of rows) {
      expect(row.organizationId).toBe(world.orgA)
      expect(row.orderId).toBe(orderId)
    }

    const feed = await jsonOf(
      await negotiationGet(makeRequest("GET", `/api/orders/${orderId}/negotiation`, { cookie: cookieA }), ctx)
    )
    expect(feed.success).toBe(true)
    expect(feed.entries.length).toBe(2)
    expect(feed.order.id).toBe(orderId)
    expect(feed.entries.some((entry: any) => entry.priceOffer === 23000)).toBe(true)
    expectNoForeignIds(feed, world)
  })

  it("предложение цены без суммы и пустая запись отклоняются — 400", async () => {
    const orderId = seedOrder("nego2", world.orgA)
    const ctx = routeContext({ id: orderId })

    const noPrice = await negotiationPost(
      makeRequest("POST", `/api/orders/${orderId}/negotiation`, {
        cookie: cookieA,
        body: { kind: "price_offer", text: "Дорого" },
      }),
      ctx
    )
    expect(noPrice.status).toBe(400)

    const empty = await negotiationPost(
      makeRequest("POST", `/api/orders/${orderId}/negotiation`, { cookie: cookieA, body: { kind: "note" } }),
      ctx
    )
    expect(empty.status).toBe(400)
    expect(negotiationRows(orderId).length).toBe(0)
  })

  it("автоматические виды записей руками добавить нельзя — 400", async () => {
    const orderId = seedOrder("nego3", world.orgA)
    const ctx = routeContext({ id: orderId })

    for (const kind of ["price_change", "status_change", "свой вид"]) {
      const response = await negotiationPost(
        makeRequest("POST", `/api/orders/${orderId}/negotiation`, {
          cookie: cookieA,
          body: { kind, text: "Обход автоматики" },
        }),
        ctx
      )
      expect(response.status).toBe(400)
    }
    expect(negotiationRows(orderId).length).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// Этапы заказа: переходы и автоматическая история
// ---------------------------------------------------------------------------

describe("этапы заказа (PATCH /api/orders/:id)", () => {
  it("прежнее значение статуса принимается и приводится к канону", async () => {
    const orderId = seedOrder("stage1", world.orgA, { status: "search", negotiationStatus: "new" })

    const response = await orderPatch(
      makeRequest("PATCH", `/api/orders/${orderId}`, {
        cookie: cookieA,
        body: { status: "processing" },
      }),
      routeContext({ id: orderId })
    )
    const data = await jsonOf(response)

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(rowOf("order", orderId).status).toBe("negotiation")

    // смена статуса попала в ленту согласования автоматически
    const feed = negotiationRows(orderId)
    expect(feed.length).toBe(1)
    expect(feed[0].kind).toBe("status_change")
    expect(feed[0].organizationId).toBe(world.orgA)
  })

  it("запрещённый переход отклоняется — 400 и список доступных этапов", async () => {
    const orderId = seedOrder("stage2", world.orgA, { status: "search" })

    const response = await orderPatch(
      makeRequest("PATCH", `/api/orders/${orderId}`, { cookie: cookieA, body: { status: "in_transit" } }),
      routeContext({ id: orderId })
    )
    const data = await jsonOf(response)

    expect(response.status).toBe(400)
    expect(data.code).toBe("invalid_status_transition")
    expect(Array.isArray(data.allowed)).toBe(true)
    expect(data.allowed).not.toContain("control")
    // заказ не изменился
    expect(rowOf("order", orderId).status).toBe("search")
    expect(negotiationRows(orderId).length).toBe(0)
  })

  it("неизвестный статус отклоняется — 400", async () => {
    const orderId = seedOrder("stage3", world.orgA, { status: "search" })
    const response = await orderPatch(
      makeRequest("PATCH", `/api/orders/${orderId}`, { cookie: cookieA, body: { status: "прогулка" } }),
      routeContext({ id: orderId })
    )
    expect(response.status).toBe(400)
    expect(rowOf("order", orderId).status).toBe("search")
  })

  it("торг по цене автоматически попадает в ленту согласования", async () => {
    const orderId = seedOrder("stage4", world.orgA, { status: "negotiation", price: 25000 })

    const response = await orderPatch(
      makeRequest("PATCH", `/api/orders/${orderId}`, {
        cookie: cookieA,
        body: { price: 23000, agreedPrice: 23000 },
      }),
      routeContext({ id: orderId })
    )

    expect(response.status).toBe(200)
    expect(rowOf("order", orderId).agreedPrice).toBe(23000)

    const feed = negotiationRows(orderId)
    expect(feed.length).toBe(2)
    expect(feed.every((row) => row.kind === "price_change")).toBe(true)
    expect(feed.some((row) => row.priceOffer === 23000)).toBe(true)
    expect(feed.every((row) => row.organizationId === world.orgA)).toBe(true)
  })

  it("мобильное согласование сохраняет цену, статус и историю одной операцией", async () => {
    const orderId = seedOrder("mobileagree", world.orgA, {
      status: "negotiation",
      negotiationStatus: "in_progress",
      agreedPrice: null,
    })
    const response = await orderPatch(
      makeRequest("PATCH", `/api/orders/${orderId}`, {
        cookie: cookieA,
        body: { status: "agreed", negotiationStatus: "agreed", agreedPrice: 23000 },
      }),
      routeContext({ id: orderId })
    )
    expect(response.status).toBe(200)
    expect(rowOf("order", orderId)).toMatchObject({
      status: "agreed",
      negotiationStatus: "agreed",
      agreedPrice: 23000,
      price: 25000,
    })
    expect(negotiationRows(orderId).some((row) => row.kind === "price_change" && row.priceOffer === 23000)).toBe(true)
    expect(negotiationRows(orderId).some((row) => row.kind === "status_change")).toBe(true)
  })

  it("согласование без установленной цены не выдаёт предварительную цену за согласованную", async () => {
    const orderId = seedOrder("mobilenoprice", world.orgA, {
      status: "negotiation",
      negotiationStatus: "in_progress",
      agreedPrice: null,
    })
    const response = await orderPatch(
      makeRequest("PATCH", `/api/orders/${orderId}`, {
        cookie: cookieA,
        body: { status: "agreed", negotiationStatus: "agreed", agreedPrice: null },
      }),
      routeContext({ id: orderId })
    )
    expect(response.status).toBe(200)
    expect(rowOf("order", orderId)).toMatchObject({
      status: "agreed",
      negotiationStatus: "agreed",
      agreedPrice: null,
      price: 25000,
    })
  })

  it("помощник не меняет назначенный или закрытый заказ и чужие заказы", async () => {
    for (const [slug, overrides] of [
      ["route", { routeId: world.routeA }],
      ["driver", { assignedDriverId: world.driverA }],
      ["closed", { status: "delivered" }],
      ["archived", { archivedAt: new Date() }],
    ] as const) {
      const orderId = seedOrder(`guard${slug}`, world.orgA, { agreedPrice: 100, ...overrides })
      const response = await orderPatch(
        makeRequest("PATCH", `/api/orders/${orderId}`, {
          cookie: cookieA,
          body: { assistantAgreement: true, negotiationStatus: "agreed", agreedPrice: 200 },
        }),
        routeContext({ id: orderId })
      )
      expect(response.status).toBe(409)
      expect(rowOf("order", orderId).agreedPrice).toBe(100)
    }
    const foreign = seedOrder("guardforeign", world.orgB, { agreedPrice: 100 })
    const response = await orderPatch(
      makeRequest("PATCH", `/api/orders/${foreign}`, {
        cookie: cookieA,
        body: { assistantAgreement: true, negotiationStatus: "agreed", agreedPrice: 200 },
      }),
      routeContext({ id: foreign })
    )
    expect(response.status).toBe(404)
  })

  it("помощник сохраняет ставку только пока заказ не назначили и не изменили", async () => {
    const orderId = seedOrder("guardsuccess", world.orgA, {
      status: "search",
      negotiationStatus: "new",
      agreedPrice: null,
    })
    const request = () =>
      makeRequest("PATCH", `/api/orders/${orderId}`, {
        cookie: cookieA,
        body: { assistantAgreement: true, negotiationStatus: "agreed", agreedPrice: 27000 },
      })
    const update = prisma.order.updateMany.bind(prisma.order)
    const spy = vi.spyOn(prisma.order, "updateMany").mockImplementationOnce((args) => {
      memoryDb.find("order", orderId)!.routeId = world.routeA
      return update(args)
    })
    try {
      const stale = await orderPatch(request(), routeContext({ id: orderId }))
      expect(stale.status).toBe(409)
      expect(rowOf("order", orderId).agreedPrice).toBeNull()
    } finally {
      spy.mockRestore()
    }
    memoryDb.find("order", orderId)!.routeId = null
    const success = await orderPatch(request(), routeContext({ id: orderId }))
    expect(success.status).toBe(200)
    expect(rowOf("order", orderId)).toMatchObject({ status: "agreed", agreedPrice: 27000 })
  })

  it("итог переговоров переводит заказ: договорились → согласован", async () => {
    const orderId = seedOrder("stage5", world.orgA, { status: "search", negotiationStatus: "new" })

    const response = await orderPatch(
      makeRequest("PATCH", `/api/orders/${orderId}`, {
        cookie: cookieA,
        body: { negotiationStatus: "agreed", agreedPrice: 24000 },
      }),
      routeContext({ id: orderId })
    )

    expect(response.status).toBe(200)
    const order = rowOf("order", orderId)
    expect(order.negotiationStatus).toBe("agreed")
    expect(order.status).toBe("agreed")
    expect(negotiationRows(orderId).some((row) => row.kind === "status_change")).toBe(true)
  })

  it("не договорились → заказ отклонён", async () => {
    const orderId = seedOrder("stage6", world.orgA, { status: "negotiation", negotiationStatus: "in_progress" })

    const response = await orderPatch(
      makeRequest("PATCH", `/api/orders/${orderId}`, { cookie: cookieA, body: { negotiationStatus: "lost" } }),
      routeContext({ id: orderId })
    )

    expect(response.status).toBe(200)
    expect(rowOf("order", orderId).status).toBe("rejected")
  })

  it("чужой заказ не меняется — 404", async () => {
    const before = rowOf("order", world.orderB).status
    const response = await orderPatch(
      makeRequest("PATCH", `/api/orders/${world.orderB}`, { cookie: cookieA, body: { status: "cancelled" } }),
      routeContext({ id: world.orderB })
    )
    expect(response.status).toBe(404)
    expect(rowOf("order", world.orderB).status).toBe(before)
  })
})

// ---------------------------------------------------------------------------
// Рейс из согласованных заказов
// ---------------------------------------------------------------------------

describe("сборка рейса (POST /api/routes)", () => {
  it("чужой заказ в рейс не берётся — 404", async () => {
    const response = await routesPost(
      makeRequest("POST", "/api/routes", { cookie: cookieA, body: { orderIds: [world.orderB] } })
    )
    expect(response.status).toBe(404)
    expect(rowOf("order", world.orderB).routeId).toBe(world.routeB)
  })

  it("несогласованный заказ в рейс не берётся — 409 orders_not_agreed", async () => {
    const orderId = seedOrder("route1", world.orgA, { status: "search", negotiationStatus: "new" })

    const response = await routesPost(
      makeRequest("POST", "/api/routes", { cookie: cookieA, body: { orderIds: [orderId] } })
    )
    const data = await jsonOf(response)

    expect(response.status).toBe(409)
    expect(data.code).toBe("orders_not_agreed")
    expect(data.orderIds).toEqual([orderId])
    expect(rowOf("order", orderId).routeId).toBeNull()
  })

  it("заказ из другого рейса не перетягивается — 409 orders_already_in_route", async () => {
    const response = await routesPost(
      makeRequest("POST", "/api/routes", { cookie: cookieA, body: { orderIds: [world.orderA] } })
    )
    const data = await jsonOf(response)

    expect(response.status).toBe(409)
    expect(data.code).toBe("orders_already_in_route")
    expect(rowOf("order", world.orderA).routeId).toBe(world.routeA)
  })

  it("согласованный заказ привязывается к рейсу, машина не обязательна", async () => {
    const orderId = seedOrder("route2", world.orgA, { status: "agreed", routeId: null })

    const response = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: { orderIds: [orderId], name: "Рейс: Москва — Тула" },
      })
    )
    const data = await jsonOf(response)

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.ordersCount).toBe(1)

    const route = rowOf("route", data.routeId)
    expect(route.organizationId).toBe(world.orgA)
    expect(route.vehicleId).toBeNull()
    expect(route.name).toBe("Рейс: Москва — Тула")

    const order = rowOf("order", orderId)
    expect(order.routeId).toBe(data.routeId)
    expect(order.status).toBe("in_route")
    expect(order.routeSequence).toBe(1)

    // переход «согласован → в рейсе» записан в ленту согласования
    const feed = negotiationRows(orderId)
    expect(feed.length).toBe(1)
    expect(feed[0].kind).toBe("status_change")
    expect(feed[0].organizationId).toBe(world.orgA)

    expectNoForeignIds(data, world)
  })

  it("несколько согласованных заказов — один рейс с порядком точек", async () => {
    const first = seedOrder("route3a", world.orgA, { status: "agreed", routeId: null })
    const second = seedOrder("route3b", world.orgA, { status: "agreed", routeId: null, routeTo: "Рязань" })

    const data = await jsonOf(
      await routesPost(makeRequest("POST", "/api/routes", { cookie: cookieA, body: { orderIds: [first, second] } }))
    )

    expect(data.success).toBe(true)
    expect(data.ordersCount).toBe(2)
    expect(rowOf("order", first).routeSequence).toBe(1)
    expect(rowOf("order", second).routeSequence).toBe(2)
    expect(rowOf("order", first).routeId).toBe(rowOf("order", second).routeId)
  })

  it("груз без заказа создаётся в рейсе и связывается со строкой базы", async () => {
    const cacheId = seedCacheRow("cache7")

    // The assistant's two-stage workflow explicitly confirms a rate before
    // attaching an independent order to a route.
    const direct = await routesPost(
      makeRequest("POST", "/api/routes", {
        cookie: cookieA,
        body: {
          orders: [
            {
              atiCacheId: cacheId,
              routeFrom: "Москва",
              routeTo: "Казань",
              distance: 800,
              weight: 5000,
              price: 45000,
              cargo: "Стройматериалы",
            },
          ],
        },
      })
    )
    expect(direct.status).toBe(409)
    expect((await jsonOf(direct)).code).toBe("confirmation_required")
    const cached = rowOf("atiCache", cacheId)
    const prepared = await preparePost(
      makeRequest("POST", "/api/routes/prepare", {
        cookie: cookieA,
        body: {
          items: [
            {
              source: "cache",
              id: cacheId,
              agreedPrice: 45000,
              expectedCargo: {
                routeFrom: "Москва",
                routeTo: "Казань",
                weight: 5000,
                volume: 20,
                truckType: null,
                loadingDate: (cached.loadingDate as Date).toISOString(),
              },
            },
          ],
        },
      })
    )
    expect(prepared.status).toBe(200)
    const created = await jsonOf(prepared)
    expect(created.orders).toHaveLength(1)
    const data = await jsonOf(
      await routesPost(
        makeRequest("POST", "/api/routes", {
          cookie: cookieA,
          body: { orderIds: [created.orders[0].id] },
        })
      )
    )

    expect(data.success).toBe(true)
    const orders = memoryDb.rows("order").filter((row) => row.atiCacheId === cacheId)
    expect(orders.length).toBe(1)
    expect(orders[0].organizationId).toBe(world.orgA)
    expect(orders[0].status).toBe("in_route")
    // общая база не помечается: груз виден другим организациям
    expect(rowOf("atiCache", cacheId).status).toBe("new")
  })

  it("пустой рейс не создаётся — 400", async () => {
    const response = await routesPost(makeRequest("POST", "/api/routes", { cookie: cookieA, body: {} }))
    expect(response.status).toBe(400)
  })
})

describe("заказ заводит карточку клиента (POST /api/orders)", () => {
  const ATI_SCREENSHOT = {
    routeFrom: "Ярославль",
    routeTo: "Алабуга",
    weight: 20000,
    price: 100000,
    cargoType: "Металлоконструкции",
    clientName: "Уралтранслогистик (Парк Сервисез, ООО)",
    clientContact: "+7922209-23-57 (Гирева)",
  }

  it("клиент из заявки (скриншот АТИ) попадает в базу: заказ создаётся, телефон и контакт разобраны", async () => {
    const response = await ordersPost(makeRequest("POST", "/api/orders", { cookie: cookieA, body: ATI_SCREENSHOT }))
    const data = await jsonOf(response)

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)

    const cards = memoryDb.rows("client").filter((row) => row.organizationId === world.orgA)
    expect(cards).toHaveLength(1)
    const card = cards[0]
    expect(card.name).toBe("Уралтранслогистик (Парк Сервисез, ООО)")
    expect(card.nameKey).toBe("уралтранслогистик парк сервисез")
    expect(card.phone).toBe("+79222092357")
    expect(card.contactName).toBe("Гирева")
    expect(JSON.parse(card.phones as string)).toEqual(["+79222092357"])
    expect(card.source).toBe("order")

    const order = rowOf("order", data.order.id)
    expect(order.clientId).toBe(card.id)
  })

  it("повторный заказ требует явного выбора похожей карточки", async () => {
    const first = await ordersPost(
      makeRequest("POST", "/api/orders", {
        cookie: cookieA,
        body: { ...ATI_SCREENSHOT, clientName: "ООО Ромашка", clientContact: "" },
      })
    )
    expect(first.status).toBe(200)
    const card = memoryDb.rows("client").find((row) => row.organizationId === world.orgA && row.nameKey === "ромашка")!
    const withoutChoice = await ordersPost(
      makeRequest("POST", "/api/orders", {
        cookie: cookieA,
        body: { ...ATI_SCREENSHOT, clientName: "Ромашка", clientContact: "" },
      })
    )
    expect(withoutChoice.status).toBe(409)
    expect((await jsonOf(withoutChoice)).code).toBe("client_selection_required")
    const chosen = await ordersPost(
      makeRequest("POST", "/api/orders", {
        cookie: cookieA,
        body: { ...ATI_SCREENSHOT, clientName: "Ромашка", clientContact: "", clientId: card.id },
      })
    )
    expect(chosen.status).toBe(200)
    expect(rowOf("order", (await jsonOf(chosen)).order.id).clientId).toBe(card.id)
  })

  it("карточку другой организации нельзя выбрать", async () => {
    const foreignId = cid("otherclient")
    memoryDb.insert("client", {
      id: foreignId,
      organizationId: world.orgB,
      name: "Уралтранслогистик Парк Сервисез",
      nameKey: "уралтранслогистик парк сервисез",
    })
    const response = await ordersPost(
      makeRequest("POST", "/api/orders", { cookie: cookieA, body: { ...ATI_SCREENSHOT, clientId: foreignId } })
    )
    expect(response.status).toBe(400)
  })

  it("клиент из импорта привязывается только после явного выбора", async () => {
    const existingId = cid("existing")
    memoryDb.insert("client", {
      id: existingId,
      organizationId: world.orgA,
      name: "Уралтранслогистик Парк Сервисез",
      nameKey: "уралтранслогистик парк сервисез",
      phone: "+79222092357",
      source: "import",
    })
    const response = await ordersPost(
      makeRequest("POST", "/api/orders", { cookie: cookieA, body: { ...ATI_SCREENSHOT, clientId: existingId } })
    )
    const data = await jsonOf(response)
    expect(response.status).toBe(200)
    expect(rowOf("order", data.order.id).clientId).toBe(existingId)
  })

  it("похожее имя из ATI не привязывает заказ и не дописывает чужой телефон", async () => {
    const existingId = cid("sameclient")
    memoryDb.insert("client", {
      id: existingId,
      organizationId: world.orgA,
      name: "Ромашка",
      nameKey: "ромашка",
      phone: "+70000000000",
      source: "import",
    })
    const cacheId = seedCacheRow("sameclientload")
    const response = await takeFromCachePost(
      makeRequest("POST", "/api/orders/from-cache", { cookie: cookieA, body: { cacheId } })
    )
    const data = await jsonOf(response)
    expect(response.status).toBe(200)
    expect(data.warning).toMatch(/без привязки/)
    expect(rowOf("order", data.order.id).clientId ?? null).toBeNull()
    expect(rowOf("client", existingId).phone).toBe("+70000000000")
  })

  it("смена имени заказчика отцепляет прежнюю карточку и не переносит контакт в одноимённую", async () => {
    const oldId = cid("oldclient")
    const newId = cid("newclient")
    memoryDb.insert("client", {
      id: oldId,
      organizationId: world.orgA,
      name: "Старый",
      nameKey: "старый",
      source: "order",
    })
    memoryDb.insert("client", {
      id: newId,
      organizationId: world.orgA,
      name: "Ромашка",
      nameKey: "ромашка",
      phone: "+70000000000",
      source: "order",
    })
    const id = seedOrder("renameclient", world.orgA, { clientId: oldId, clientName: "Старый" })
    const response = await orderPatch(
      makeRequest("PATCH", `/api/orders/${id}`, {
        cookie: cookieA,
        body: { clientName: "Ромашка", clientContact: "+79991112233" },
      }),
      routeContext({ id })
    )
    const data = await jsonOf(response)
    expect(response.status).toBe(200)
    expect(data.warning).toMatch(/не привязан/)
    expect(rowOf("order", id).clientId).toBeNull()
    expect(rowOf("client", newId).phone).toBe("+70000000000")
    expect(rowOf("client", oldId).phone).toBeFalsy()
  })

  it("после проверки клиент выбирается явно, без переноса контактов в его карточку", async () => {
    const clientId = cid("selected")
    memoryDb.insert("client", {
      id: clientId,
      organizationId: world.orgA,
      name: "Ромашка",
      nameKey: "ромашка",
      phone: "+70000000000",
    })
    const orderId = seedOrder("selection", world.orgA, {
      clientId: null,
      clientName: "Ромашка",
      clientContact: "+79999999999",
    })
    const response = await selectOrderClient(
      makeRequest("POST", `/api/orders/${orderId}/client`, { cookie: cookieA, body: { clientId } }),
      routeContext({ id: orderId })
    )
    expect(response.status).toBe(200)
    expect(rowOf("order", orderId).clientId).toBe(clientId)
    expect(rowOf("client", clientId).phone).toBe("+70000000000")
  })

  it("нельзя привязать чужого клиента или изменить чужой заказ", async () => {
    const ownClient = cid("ownclient")
    const foreignClient = cid("foreignclient")
    memoryDb.insert("client", { id: ownClient, organizationId: world.orgA, name: "Один", nameKey: "один" })
    memoryDb.insert("client", { id: foreignClient, organizationId: world.orgB, name: "Два", nameKey: "два" })
    const ownOrder = seedOrder("ownorder", world.orgA, { clientId: null })
    const foreignOrder = seedOrder("foreignorder", world.orgB, { clientId: null })
    const foreign = await selectOrderClient(
      makeRequest("POST", `/api/orders/${ownOrder}/client`, { cookie: cookieA, body: { clientId: foreignClient } }),
      routeContext({ id: ownOrder })
    )
    expect(foreign.status).toBe(404)
    const wrongOrder = await selectOrderClient(
      makeRequest("POST", `/api/orders/${foreignOrder}/client`, { cookie: cookieA, body: { clientId: ownClient } }),
      routeContext({ id: foreignOrder })
    )
    expect(wrongOrder.status).toBe(404)
    expect(rowOf("order", ownOrder).clientId).toBeNull()
    expect(rowOf("order", foreignOrder).clientId).toBeNull()
  })

  it("клиент создаётся только в своей организации: чужая база не пополняется", async () => {
    const response = await ordersPost(makeRequest("POST", "/api/orders", { cookie: cookieB, body: ATI_SCREENSHOT }))
    expect(response.status).toBe(200)

    const a = memoryDb.rows("client").filter((row) => row.organizationId === world.orgA)
    const b = memoryDb.rows("client").filter((row) => row.organizationId === world.orgB)
    expect(a).toHaveLength(0)
    expect(b).toHaveLength(1)
  })
})

describe("контакт связанного клиента в списке заказов", () => {
  it("показывает своего клиента, не раскрывая ATI и чужого клиента", async () => {
    const own = cid("ownclientphone"),
      foreign = cid("foreignclientphone")
    memoryDb.insert("client", {
      id: own,
      organizationId: world.orgA,
      name: "Свой",
      nameKey: "свой",
      phone: "+70000000111",
    })
    memoryDb.insert("client", {
      id: foreign,
      organizationId: world.orgB,
      name: "Чужой",
      nameKey: "чужой",
      phone: "+70000000222",
    })
    const cacheId = seedCacheRow("cachePhoneOnly", { contactPhone: "+70000000333" })
    const ownOrder = seedOrder("ownphone", world.orgA, {
      clientId: own,
      routeId: world.routeA,
      clientContact: "+70000000111",
    })
    const ownEmptyOrder = seedOrder("ownphone-empty", world.orgA, {
      clientId: own,
      routeId: world.routeA,
      clientContact: "",
    })
    const cacheOrder = seedOrder("cachephone", world.orgA, {
      clientId: null,
      atiCacheId: cacheId,
      source: "ATI",
      routeId: world.routeA,
    })
    const foreignOrder = seedOrder("foreignphone", world.orgA, { clientId: foreign, routeId: world.routeA })
    const response = await ordersGet(makeRequest("GET", "/api/orders", { cookie: cookieA }))
    expect(response.status).toBe(200)
    const body = await jsonOf(response)
    const byId = new Map(body.orders.map((order: any) => [order.id, order])) as Map<string, any>
    expect(byId.get(ownOrder).clientPhone).toBe("+70000000111")
    expect(byId.get(cacheOrder).clientPhone).toBeNull()
    expect(byId.get(foreignOrder).clientPhone).toBeNull()
    expect(JSON.stringify(body)).not.toContain("+70000000222")
    expect(JSON.stringify(body)).not.toContain("+70000000333")
    for (const [id, expected] of [
      [ownOrder, "+70000000111"],
      [ownEmptyOrder, ""],
      [cacheOrder, ""],
      [foreignOrder, ""],
    ] as const) {
      const detail = await orderGet(makeRequest("GET", `/api/orders/${id}`, { cookie: cookieA }), routeContext({ id }))
      const negotiation = await negotiationGet(
        makeRequest("GET", `/api/orders/${id}/negotiation`, { cookie: cookieA }),
        routeContext({ id })
      )
      expect(detail.status).toBe(200)
      expect(negotiation.status).toBe(200)
      expect((await jsonOf(detail)).order.clientContact).toBe(expected)
      expect((await jsonOf(negotiation)).order.clientContact).toBe(expected)
    }
    const list = await routesGet(makeRequest("GET", "/api/routes?includeClosed=1", { cookie: cookieA }))
    const detail = await routeGet(
      makeRequest("GET", `/api/routes/${world.routeA}`, { cookie: cookieA }),
      routeContext({ routeId: world.routeA })
    )
    const patch = await routePatch(
      makeRequest("PATCH", `/api/routes/${world.routeA}`, { cookie: cookieA, body: { notes: "тест" } }),
      routeContext({ routeId: world.routeA })
    )
    const history = await routesHistoryGet(makeRequest("GET", "/api/routes/history?days=0", { cookie: cookieA }))
    for (const response of [list, detail, patch, history]) expect(response.status).toBe(200)
    const listRoute = (await jsonOf(list)).routes.find((route: any) => route.id === world.routeA)
    const historyRoute = (await jsonOf(history)).routes.find((route: any) => route.id === world.routeA)
    const historyById = new Map(historyRoute.orders.map((order: any) => [order.id, order])) as Map<string, any>
    expect(historyById.get(ownOrder).client.phone).toBe("+70000000111")
    expect(historyById.get(foreignOrder).client.phone).toBeNull()
    for (const [id, expected] of [
      [ownOrder, "+70000000111"],
      [ownEmptyOrder, ""],
      [foreignOrder, ""],
    ] as const) {
      const fromCache = await takeFromCachePost(
        makeRequest("POST", "/api/orders/from-cache", { cookie: cookieA, body: { cacheId: id } })
      )
      expect(fromCache.status).toBe(200)
      expect((await jsonOf(fromCache)).order.clientContact).toBe(expected)
    }
    for (const orders of [
      listRoute.orders,
      (await jsonOf(detail)).route.orders,
      (await jsonOf(patch)).route.orders,
      historyRoute.orders,
    ]) {
      const byId = new Map(orders.map((order: any) => [order.id, order])) as Map<string, any>
      expect(byId.get(ownOrder).clientContact).toBe("+70000000111")
      expect(byId.get(ownEmptyOrder).clientContact ?? "").toBe("")
      expect(byId.get(cacheOrder).clientContact ?? "").toBe("")
      expect(byId.get(foreignOrder).clientContact ?? "").toBe("")
      expect(JSON.stringify(orders)).not.toContain("+70000000222")
      expect(JSON.stringify(orders)).not.toContain("+70000000333")
    }
  })
})

describe("v21: сравнение номера заказа с tenant-scoped ATI-кэшем в GET /api/orders", () => {
  it("показывает свой Client и свой номер, скрывает совпадение и чужую организацию", async () => {
    const client = cid("v21-own-client")
    memoryDb.insert("client", {
      id: client,
      organizationId: world.orgA,
      name: "Свой",
      nameKey: "v21",
      phone: "+7 901 555-11-22",
    })
    const cache = seedCacheRow("v21-cache", { contactPhone: "+7 (900) 111-22-33" })
    const ownClient = seedOrder("v21-client", world.orgA, {
      clientId: client,
      atiCacheId: cache,
      clientContact: "+7 901 555-11-22",
    })
    const noCache = seedOrder("v21-manual", world.orgA, { clientContact: "+7 902 111-22-33" })
    const copied = seedOrder("v21-copy", world.orgA, { atiCacheId: cache, clientContact: "8 900 111-22-33" })
    const different = seedOrder("v21-different", world.orgA, { atiCacheId: cache, clientContact: "+7 903 111-22-33" })
    const other = seedOrder("v21-other", world.orgB, { clientContact: "+7 904 111-22-33" })
    const response = await ordersGet(makeRequest("GET", "/api/orders", { cookie: cookieA }))
    expect(response.status).toBe(200)
    const body = await jsonOf(response)
    const byId = new Map(body.orders.map((row: any) => [row.id, row])) as Map<string, any>
    expect(byId.get(ownClient).clientPhone).toBe("+7 901 555-11-22")
    expect(byId.get(noCache).clientContact).toBe("+7 902 111-22-33")
    expect(byId.get(copied).clientContact).toBe("")
    expect(byId.get(different).clientContact).toBe("+7 903 111-22-33")
    expect(byId.has(other)).toBe(false)
    expect(JSON.stringify(body)).not.toContain("8 900 111-22-33")
    expect(JSON.stringify(body)).not.toContain("+7 (900) 111-22-33")
    expect(JSON.stringify(body)).not.toContain("+7 904 111-22-33")

    for (const [id, expected] of [
      [ownClient, "+7 901 555-11-22"],
      [noCache, "+7 902 111-22-33"],
      [copied, ""],
      [different, "+7 903 111-22-33"],
    ] as const) {
      const detail = await orderGet(makeRequest("GET", `/api/orders/${id}`, { cookie: cookieA }), routeContext({ id }))
      expect(detail.status).toBe(200)
      const payload = await jsonOf(detail)
      expect(payload.order.clientContact).toBe(expected)
      expect(JSON.stringify(payload)).not.toContain("8 900 111-22-33")
      expect(JSON.stringify(payload)).not.toContain("+7 (900) 111-22-33")
    }
    const foreign = await orderGet(
      makeRequest("GET", `/api/orders/${other}`, { cookie: cookieA }),
      routeContext({ id: other })
    )
    expect(foreign.status).toBe(404)
    expect(JSON.stringify(await jsonOf(foreign))).not.toContain("+7 904 111-22-33")
  })
})

describe("history contact provenance", () => {
  it("returns own Client and independent Order, but never a cache copy or foreign data", async () => {
    const cacheId = seedCacheRow("history-contact-cache", { contactPhone: "+70000000333" })
    const clientId = cid("history-own-client")
    memoryDb.insert("client", {
      id: clientId,
      organizationId: world.orgA,
      name: "Own",
      nameKey: "own",
      phone: "+70000000111",
    })
    const ownClient = seedOrder("history-client", world.orgA, {
      routeId: world.routeA,
      clientId,
      clientContact: "+70000000111",
    })
    const emptyClient = seedOrder("history-client-empty", world.orgA, {
      routeId: world.routeA,
      clientId,
      clientContact: "",
    })
    const manual = seedOrder("history-manual", world.orgA, { routeId: world.routeA, clientContact: "+70000000444" })
    const different = seedOrder("history-different", world.orgA, {
      routeId: world.routeA,
      atiCacheId: cacheId,
      clientContact: "+70000000555",
    })
    const same = seedOrder("history-same", world.orgA, {
      routeId: world.routeA,
      atiCacheId: cacheId,
      clientContact: "+7 (000) 000-03-33",
    })
    const foreign = seedOrder("history-foreign", world.orgB, { routeId: world.routeA, clientContact: "+70000000666" })
    const response = await routesHistoryGet(makeRequest("GET", "/api/routes/history?days=0", { cookie: cookieA }))
    expect(response.status).toBe(200)
    const body = await jsonOf(response)
    const route = body.routes.find((value: any) => value.id === world.routeA)
    const byId = new Map(route.orders.map((value: any) => [value.id, value])) as Map<string, any>
    expect(byId.get(ownClient).clientContact).toBe("+70000000111")
    expect(byId.get(emptyClient).clientContact).toBe("")
    expect(byId.get(manual).clientContact).toBe("+70000000444")
    expect(byId.get(different).clientContact).toBe("+70000000555")
    expect(byId.get(same).clientContact).toBeNull()
    expect(byId.has(foreign)).toBe(false)
    expect(JSON.stringify(body)).not.toContain("+70000000333")
    expect(JSON.stringify(body)).not.toContain("+70000000666")
  })
})

describe("from-cache existing order contact provenance", () => {
  it("returns own independent contact and Client, redacts cache copies and foreign orders", async () => {
    const cacheId = seedCacheRow("take-provenance-cache", { contactPhone: "+70000000333" })
    const clientId = cid("take-own-client")
    memoryDb.insert("client", {
      id: clientId,
      organizationId: world.orgA,
      name: "Own",
      nameKey: "own",
      phone: "+70000000111",
    })
    const client = seedOrder("take-client", world.orgA, { clientId, clientContact: "+70000000111" })
    const emptyClient = seedOrder("take-client-empty", world.orgA, { clientId, clientContact: "" })
    const manual = seedOrder("take-manual", world.orgA, { clientContact: "+70000000444" })
    const different = seedOrder("take-different", world.orgA, { atiCacheId: cacheId, clientContact: "+70000000555" })
    const same = seedOrder("take-same", world.orgA, { atiCacheId: cacheId, clientContact: "+7 (000) 000-03-33" })
    const foreign = seedOrder("take-foreign", world.orgB, { clientContact: "+70000000666" })
    for (const [id, expected] of [
      [client, "+70000000111"],
      [emptyClient, ""],
      [manual, "+70000000444"],
      [different, "+70000000555"],
      [same, ""],
    ] as const) {
      const response = await takeFromCachePost(
        makeRequest("POST", "/api/orders/from-cache", { cookie: cookieA, body: { cacheId: id } })
      )
      expect(response.status).toBe(200)
      const body = await jsonOf(response)
      expect(body.order.clientContact).toBe(expected)
      expect(JSON.stringify(body)).not.toContain("+70000000333")
      expect(JSON.stringify(body)).not.toContain("+70000000666")
    }
    const response = await takeFromCachePost(
      makeRequest("POST", "/api/orders/from-cache", { cookie: cookieA, body: { cacheId: foreign } })
    )
    expect(response.status).toBe(404)
  })
})

describe("v25: tenant-scoped contact comparison across route and order surfaces", () => {
  it("route list, route detail and route PATCH return only permitted contacts", async () => {
    const cacheIds = Array.from({ length: 4 }, (_, i) =>
      seedCacheRow(`v25-route-cache-${i}`, { contactPhone: "+70000000333" })
    )
    const clientId = cid("v25-route-client")
    const foreignClientId = cid("v25-route-client-b")
    memoryDb.insert("client", {
      id: clientId,
      organizationId: world.orgA,
      name: "Own",
      nameKey: "v25own",
      phone: "+70000000111",
    })
    memoryDb.insert("client", {
      id: foreignClientId,
      organizationId: world.orgB,
      name: "Foreign",
      nameKey: "v25foreign",
      phone: "+70000000666",
    })
    const own = seedOrder("v25-client", world.orgA, {
      routeId: world.routeA,
      clientId,
      atiCacheId: cacheIds[0],
      clientContact: "+70000000111",
    })
    const ownCopied = seedOrder("v25-own-copy", world.orgA, {
      routeId: world.routeA,
      clientId,
      atiCacheId: seedCacheRow("v25-own-copy-cache", { contactPhone: "+70000000333" }),
      clientContact: "+70000000333",
    })
    const ownEmpty = seedOrder("v25-own-empty", world.orgA, { routeId: world.routeA, clientId, clientContact: "" })
    const manual = seedOrder("v25-manual", world.orgA, { routeId: world.routeA, clientContact: "+70000000444" })
    const same = seedOrder("v25-copy", world.orgA, {
      routeId: world.routeA,
      atiCacheId: cacheIds[1],
      clientContact: "+70000000333",
    })
    const different = seedOrder("v25-distinct", world.orgA, {
      routeId: world.routeA,
      atiCacheId: cacheIds[2],
      clientContact: "+70000000555",
    })
    const foreignClient = seedOrder("v25-client-foreign", world.orgA, {
      routeId: world.routeA,
      clientId: foreignClientId,
      atiCacheId: cacheIds[3],
      clientContact: "+70000000333",
    })
    const foreign = seedOrder("v25-order-foreign", world.orgB, { routeId: world.routeA, clientContact: "+70000000777" })
    const responses = [
      await routesGet(makeRequest("GET", "/api/routes?includeClosed=1", { cookie: cookieA })),
      await routeGet(
        makeRequest("GET", `/api/routes/${world.routeA}`, { cookie: cookieA }),
        routeContext({ routeId: world.routeA })
      ),
      await routePatch(
        makeRequest("PATCH", `/api/routes/${world.routeA}`, { cookie: cookieA, body: { notes: "v25" } }),
        routeContext({ routeId: world.routeA })
      ),
    ]
    for (const [index, response] of responses.entries()) {
      expect(response.status).toBe(200)
      const body = await jsonOf(response)
      const route = index === 0 ? body.routes.find((value: any) => value.id === world.routeA) : body.route
      const orders = new Map(route.orders.map((value: any) => [value.id, value])) as Map<string, any>
      expect(orders.get(own).clientContact).toBe("+70000000111")
      expect(orders.get(ownCopied).clientContact).toBe("")
      expect(orders.get(ownEmpty).clientContact).toBe("")
      expect(orders.get(manual).clientContact).toBe("+70000000444")
      expect(orders.get(same).clientContact).toBe("")
      expect(orders.get(different).clientContact).toBe("+70000000555")
      expect(orders.get(foreignClient).clientContact).toBe("")
      expect(orders.has(foreign)).toBe(false)
      const json = JSON.stringify(body)
      expect(json).not.toContain("+70000000333")
      expect(json).not.toContain("+70000000666")
      expect(json).not.toContain("+70000000777")
    }
  })

  it("order PATCH and negotiation GET apply the same contact rule", async () => {
    const cacheIds = Array.from({ length: 4 }, (_, i) =>
      seedCacheRow(`v25-order-cache-${i}`, { contactPhone: "+70000000333" })
    )
    const clientId = cid("v25-order-client")
    const foreignClientId = cid("v25-order-client-b")
    memoryDb.insert("client", {
      id: clientId,
      organizationId: world.orgA,
      name: "Own",
      nameKey: "v25orderown",
      phone: "+70000000111",
    })
    memoryDb.insert("client", {
      id: foreignClientId,
      organizationId: world.orgB,
      name: "Foreign",
      nameKey: "v25orderforeign",
      phone: "+70000000666",
    })
    const cases = [
      [
        seedOrder("v25-p-client", world.orgA, { clientId, atiCacheId: cacheIds[0], clientContact: "+70000000111" }),
        "+70000000111",
      ],
      [
        seedOrder("v26-p-client-copy", world.orgA, {
          clientId,
          atiCacheId: seedCacheRow("v26-p-client-copy-cache", { contactPhone: "+70000000333" }),
          clientContact: "+70000000333",
        }),
        "",
      ],
      [seedOrder("v26-p-client-empty", world.orgA, { clientId, clientContact: "" }), ""],
      [seedOrder("v25-p-manual", world.orgA, { clientContact: "+70000000444" }), "+70000000444"],
      [seedOrder("v25-p-copy", world.orgA, { atiCacheId: cacheIds[1], clientContact: "+70000000333" }), ""],
      [
        seedOrder("v25-p-distinct", world.orgA, { atiCacheId: cacheIds[2], clientContact: "+70000000555" }),
        "+70000000555",
      ],
      [
        seedOrder("v25-p-foreign-client", world.orgA, {
          clientId: foreignClientId,
          atiCacheId: cacheIds[3],
          clientContact: "+70000000333",
        }),
        "",
      ],
    ] as const
    for (const [id, expected] of cases) {
      const responses = [
        await orderPatch(
          makeRequest("PATCH", `/api/orders/${id}`, { cookie: cookieA, body: { cargoType: "synthetic" } }),
          routeContext({ id })
        ),
        await negotiationGet(
          makeRequest("GET", `/api/orders/${id}/negotiation`, { cookie: cookieA }),
          routeContext({ id })
        ),
      ]
      for (const response of responses) {
        expect(response.status).toBe(200)
        const body = await jsonOf(response)
        expect(body.order.clientContact).toBe(expected)
        expect(JSON.stringify(body)).not.toContain("+70000000333")
        expect(JSON.stringify(body)).not.toContain("+70000000666")
      }
    }
    const foreign = seedOrder("v25-p-foreign", world.orgB, { clientContact: "+70000000777" })
    const patch = await orderPatch(
      makeRequest("PATCH", `/api/orders/${foreign}`, { cookie: cookieA, body: { cargoType: "synthetic" } }),
      routeContext({ id: foreign })
    )
    const negotiation = await negotiationGet(
      makeRequest("GET", `/api/orders/${foreign}/negotiation`, { cookie: cookieA }),
      routeContext({ id: foreign })
    )
    expect(patch.status).toBe(404)
    expect(negotiation.status).toBe(404)
    expect(JSON.stringify(await jsonOf(patch))).not.toContain("+70000000777")
    expect(JSON.stringify(await jsonOf(negotiation))).not.toContain("+70000000777")
  })
})

describe("v25: sandbox contact provenance", () => {
  it("returns the tenant Client and independent order without historical or foreign phones", async () => {
    const cacheIds = Array.from({ length: 4 }, (_, i) =>
      seedCacheRow(`v25-sandbox-cache-${i}`, { contactPhone: "+70000000333" })
    )
    const clientId = cid("v25-sandbox-client")
    const foreignClientId = cid("v25-sandbox-client-b")
    memoryDb.insert("client", {
      id: clientId,
      organizationId: world.orgA,
      name: "Own",
      nameKey: "v25sandboxown",
      phone: "+70000000111",
    })
    memoryDb.insert("client", {
      id: foreignClientId,
      organizationId: world.orgB,
      name: "Foreign",
      nameKey: "v25sandboxforeign",
      phone: "+70000000666",
    })
    const own = seedOrder("v25-s-client", world.orgA, {
      clientId,
      atiCacheId: cacheIds[0],
      clientContact: "+70000000111",
    })
    const ownCopied = seedOrder("v26-s-own-copy", world.orgA, {
      clientId,
      atiCacheId: seedCacheRow("v26-s-client-copy-cache", { contactPhone: "+70000000333" }),
      clientContact: "+70000000333",
    })
    const manual = seedOrder("v25-s-manual", world.orgA, { clientContact: "+70000000444" })
    const same = seedOrder("v25-s-copy", world.orgA, { atiCacheId: cacheIds[1], clientContact: "+70000000333" })
    const different = seedOrder("v25-s-different", world.orgA, {
      atiCacheId: cacheIds[2],
      clientContact: "+70000000555",
    })
    const alienClient = seedOrder("v25-s-alien-client", world.orgA, {
      clientId: foreignClientId,
      atiCacheId: cacheIds[3],
      clientContact: "+70000000333",
    })
    const alienOrder = seedOrder("v25-s-alien-order", world.orgB, { clientContact: "+70000000777" })
    const response = await sandboxGet(makeRequest("GET", "/api/ati/sandbox", { cookie: cookieA }))
    expect(response.status).toBe(200)
    const body = await jsonOf(response)
    const byId = new Map(body.map((row: any) => [row.id, row])) as Map<string, any>
    for (const [id, expected] of [
      [own, "+70000000111"],
      [ownCopied, ""],
      [manual, "+70000000444"],
      [same, ""],
      [different, "+70000000555"],
      [alienClient, ""],
    ] as const) {
      expect(byId.get(id).phone).toBe(expected)
      expect(byId.get(id).clientPhone).toBe(expected)
    }
    expect(byId.has(alienOrder)).toBe(false)
    const json = JSON.stringify(body)
    expect(json).not.toContain("+70000000333")
    expect(json).not.toContain("+70000000666")
    expect(json).not.toContain("+70000000777")
  })
})
