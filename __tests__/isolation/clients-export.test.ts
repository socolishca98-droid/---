// __tests__/isolation/clients-export.test.ts
//
// Выгрузка клиентской базы и шаблон для импорта (/api/clients/export,
// /api/clients/import/template).
//
// Выгрузка открывает Excel-файл на экране бухгалтера — чужие карточки и
// телефоны туда попадать не должны ни в одну строку. Шаблон проверяем на
// то, ради чего он сделан: открывается в Excel (BOM) и зовёт те самые
// колонки, которые понимает импорт.

import { beforeEach, describe, expect, it } from "vitest"

import { memoryDb } from "../__mocks__/prisma-memory"
import { cid, makeRequest, seedWorld, sessionCookie, type World } from "./helpers"

import { GET as exportGet } from "@/app/api/clients/export/route"
import { GET as templateGet } from "@/app/api/clients/import/template/route"

let world: World
let cookieA: string
let cookieB: string
let cookieDriverA: string

function seedClient(slug: string, organizationId: string, extra: Record<string, unknown> = {}) {
  const name = (extra.name as string) ?? `ООО ${slug}`
  const id = cid(slug)
  memoryDb.insert("client", {
    id,
    organizationId,
    name,
    nameKey: String(name)
      .toLowerCase()
      .replace(/^ооо\s+/, "")
      .trim(),
    source: "manual",
    ...extra,
  })
  return id
}

beforeEach(async () => {
  world = seedWorld()
  cookieA = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
  cookieB = await sessionCookie({ userId: world.adminB, role: "admin", kind: "staff" })
  cookieDriverA = await sessionCookie({
    userId: world.driverUserA,
    role: "driver",
    kind: "driver",
    driverId: world.driverA,
  })
})

describe("выгрузка клиентской базы (GET /api/clients/export)", () => {
  it("CSV своей организации: BOM, заголовки, BOM-байты; чужие клиенты не попадают", async () => {
    seedClient("romashka", world.orgA, {
      name: "ООО Ромашка",
      inn: "760100000000",
      contactName: "Иван Сергеевич",
      address: "Ярославль, ул. Советская, 1",
      notes: "Позвонить за час",
    })
    seedClient("tulpan", world.orgB, { name: "ООО Тюльпан", organizationId: world.orgB, inn: "770100000000" })

    const response = await exportGet(makeRequest("GET", "/api/clients/export", { cookie: cookieA }))
    const bytes = new Uint8Array(await response.clone().arrayBuffer())
    const csv = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toContain("text/csv")
    expect(response.headers.get("content-disposition")).toContain("clients-")
    expect(response.headers.get("x-clients-count")).toBe("1")

    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf])
    expect(csv).toContain("Клиент;ИНН;КПП;Адрес")
    expect(csv).toContain("ООО Ромашка")
    expect(csv).toContain("760100000000")
    expect(csv).toContain("Позвонить за час")

    expect(csv).not.toContain("ООО Тюльпан")
    expect(csv).not.toContain("770100000000")
  })

  it("выгрузка чужой сессии содержит только своих клиентов", async () => {
    seedClient("romashka", world.orgA, { name: "ООО Ромашка" })
    seedClient("tulpan", world.orgB, { name: "ООО Тюльпан", organizationId: world.orgB })

    const responseB = await exportGet(makeRequest("GET", "/api/clients/export", { cookie: cookieB }))
    const csvB = await responseB.text()

    expect(responseB.headers.get("x-clients-count")).toBe("1")
    expect(csvB).toContain("ООО Тюльпан")
    expect(csvB).not.toContain("ООО Ромашка")
  })

  it("выгружает больше 500 клиентов и защищает текст от CSV-формул", async () => {
    for (let n = 0; n < 501; n += 1) {
      seedClient(`many${n}`, world.orgA, { name: n === 500 ? "=1+1" : `Клиент ${n}` })
    }
    const response = await exportGet(makeRequest("GET", "/api/clients/export", { cookie: cookieA }))
    const csv = await response.text()
    expect(response.status).toBe(200)
    expect(response.headers.get("x-clients-count")).toBe("501")
    expect(csv).toContain("'=1+1")
  })

  it("пустая база — только заголовки и счётчик 0", async () => {
    const response = await exportGet(makeRequest("GET", "/api/clients/export", { cookie: cookieA }))
    const csv = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get("x-clients-count")).toBe("0")
    expect(csv.trim().split("\r\n")).toHaveLength(1)
    expect(csv).toContain("Клиент;ИНН")
  })

  it("без сессии — 401, водительская сессия штабной роут не открывает", async () => {
    expect((await exportGet(makeRequest("GET", "/api/clients/export"))).status).toBe(401)
    expect((await exportGet(makeRequest("GET", "/api/clients/export", { cookie: cookieDriverA }))).status).toBe(401)
  })

  it("телефоны со спецсимволами экранируются: строка не рассыпается на колонки", async () => {
    seedClient("romashka", world.orgA, {
      name: 'ООО "Север"; Ярославль',
      phone: "+7 495 123-45-67",
    })

    const response = await exportGet(makeRequest("GET", "/api/clients/export", { cookie: cookieA }))
    const csv = await response.text()

    expect(csv).toContain('"ООО ""Север""; Ярославль"')
    expect(csv).toContain("+7 495 123-45-67")
  })
})

describe("шаблон для импорта (GET /api/clients/import/template)", () => {
  it("BOM + заголовки, которые понимает автоопределение импорта", async () => {
    const response = await templateGet(makeRequest("GET", "/api/clients/import/template", { cookie: cookieA }))
    const bytes = new Uint8Array(await response.clone().arrayBuffer())
    const csv = await response.text()
    const headerLine = csv.split("\r\n")[0]

    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toContain("text/csv")
    expect(response.headers.get("content-disposition")).toContain("clients-import-template.csv")

    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf])
    // каждая колонка шаблона обязана находится в синонимах автоопределения
    for (const column of [
      "Название",
      "ИНН",
      "КПП",
      "Адрес",
      "Контактное лицо",
      "Телефон",
      "E-mail",
      "Оплата",
      "НДС",
      "Отсрочка",
      "Примечание",
    ]) {
      expect(headerLine).toContain(column)
    }
    // примеры из шаблона: юридической формы ровно две, одна организация и одно ИП
    expect(csv).toContain("ООО «Северный путь»")
    expect(csv).toContain("ИП Кузнецов")
  })

  it("без сессии — 401", async () => {
    expect((await templateGet(makeRequest("GET", "/api/clients/import/template"))).status).toBe(401)
  })
})
