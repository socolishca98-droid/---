// __tests__/isolation/mail.test.ts
//
// Почта организации (SMTP) многоарендна: у каждой организации СВОЙ ящик,
// свой пароль приложения и свой статус подключения. Проверяем:
//   * пароль хранится зашифрованным и в ответах не возвращается;
//   * подключение/проверка/отключение одной организации не трогают другую;
//   * письмо по заказу уходит ТОЛЬКО своей организации; чужой заказ — 404;
//   * каждое отправленное письмо попадает в ленту переговоров заказа;
//   * несработавшая отправка ленту не засоряет;
//   * водителям почта недоступна (401).
//
// nodemailer замокан: проверяем НАШ код, а не чужой почтовик.
//
// Запуск: npm run test:isolation

import { beforeEach, describe, expect, it, vi } from "vitest"

import { memoryDb, prisma } from "../__mocks__/prisma-memory"
import { jsonOf, makeRequest, routeContext, seedWorld, sessionCookie, type World } from "./helpers"

const nodemailerMocks = vi.hoisted(() => ({
  verify: vi.fn(),
  sendMail: vi.fn(),
  close: vi.fn(),
}))

vi.mock("node:dns/promises", () => ({ lookup: vi.fn().mockResolvedValue([{ address: "8.8.8.8", family: 4 }]) }))

vi.mock("nodemailer", () => ({
  default: {
    createTransport: () => ({
      verify: nodemailerMocks.verify,
      sendMail: nodemailerMocks.sendMail,
      close: nodemailerMocks.close,
    }),
  },
}))

import {
  disconnectMail,
  getMailSendConfig,
  mailConnectionStatus,
  saveMailConnection,
  verifyMailConnection,
} from "@/lib/mail/connection"
import { decryptSecret } from "@/lib/ati/secrets"

import {
  GET as mailSettingsGet,
  PUT as mailSettingsPut,
  DELETE as mailSettingsDelete,
} from "@/app/api/mail/settings/route"
import { POST as mailCheckPost } from "@/app/api/mail/settings/check/route"
import { POST as ordersEmailPost } from "@/app/api/orders/[id]/email/route"

let world: World
let cookieA: string
let cookieB: string
let cookieDriverA: string

const MAIL_INPUT = {
  host: "smtp.example.ru",
  port: 465,
  secure: true,
  username: "buh@romashka.ru",
  fromName: "ООО «Ромашка»",
  fromEmail: "buh@romashka.ru",
  password: "app-password-123",
}

beforeEach(async () => {
  world = seedWorld()
  await prisma.order.update({ where: { id: world.orderA }, data: { vatType: "none" } })
  await prisma.order.update({ where: { id: world.orderB }, data: { vatType: "none" } })
  cookieA = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
  cookieB = await sessionCookie({ userId: world.adminB, role: "admin", kind: "staff" })
  cookieDriverA = await sessionCookie({
    userId: world.driverUserA,
    role: "driver",
    kind: "driver",
    driverId: world.driverA,
  })
  nodemailerMocks.verify.mockReset().mockResolvedValue(true)
  nodemailerMocks.sendMail.mockReset().mockResolvedValue({ messageId: "test-id", accepted: ["zakaz@example.ru"] })
  nodemailerMocks.close.mockReset()
})

function negotiationRows(orderId: string) {
  return memoryDb.rows("orderNegotiation").filter((row) => row.orderId === orderId)
}

// ---------------------------------------------------------------------------
// Настройки подключения
// ---------------------------------------------------------------------------

describe("настройки почты (lib/mail/connection)", () => {
  it("пароль хранится зашифрованным, организация его не получает обратно", async () => {
    const saved = await saveMailConnection(world.orgA, MAIL_INPUT)
    expect(saved.ok).toBe(true)

    const row = memoryDb.rows("mailConnection").find((r) => r.organizationId === world.orgA)!
    expect(row.passwordEncrypted.startsWith("v1.")).toBe(true)
    expect(row.passwordEncrypted).not.toContain("app-password-123")
    expect(decryptSecret(row.passwordEncrypted)).toBe("app-password-123")
    expect(row.status).toBe("unverified")

    const status = await mailConnectionStatus(world.orgA)
    expect(status.connected).toBe(true)
    expect(JSON.stringify(status)).not.toContain("app-password-123")
    expect(JSON.stringify(status)).not.toContain("passwordEncrypted")

    const config = await getMailSendConfig(world.orgA)
    expect(config.ok).toBe(true)
    if (config.ok) expect(config.config.password).toBe("app-password-123")
  })

  it("чужой организации подключение недоступно и не видно", async () => {
    await saveMailConnection(world.orgA, MAIL_INPUT)

    const foreign = await getMailSendConfig(world.orgB)
    expect(foreign.ok).toBe(false)
    if (!foreign.ok) expect(foreign.code).toBe("mail_not_connected")

    const foreignStatus = await mailConnectionStatus(world.orgB)
    expect(foreignStatus.connected).toBe(false)
  })

  it("проверка подключения: успех → active, отказ SMTP → invalid с текстом ошибки", async () => {
    await saveMailConnection(world.orgA, MAIL_INPUT)

    nodemailerMocks.verify.mockResolvedValueOnce(true)
    const ok = await verifyMailConnection(world.orgA)
    expect(ok.ok).toBe(true)
    expect(memoryDb.rows("mailConnection")[0].status).toBe("active")

    nodemailerMocks.verify.mockRejectedValueOnce(new Error("535 5.7.8 неверный пароль"))
    const bad = await verifyMailConnection(world.orgA)
    expect(bad.ok).toBe(false)
    expect(memoryDb.rows("mailConnection")[0].status).toBe("invalid")
    expect(memoryDb.rows("mailConnection")[0].lastError).toContain("535")
  })

  it("отключение одной организации не трогает другую", async () => {
    await saveMailConnection(world.orgA, MAIL_INPUT)
    await saveMailConnection(world.orgB, { ...MAIL_INPUT, username: "buh@other.ru", fromEmail: "buh@other.ru" })

    await disconnectMail(world.orgA)

    expect((await getMailSendConfig(world.orgA)).ok).toBe(false)
    expect((await getMailSendConfig(world.orgB)).ok).toBe(true)
  })

  it("битый шифртекст пароля — понятная ошибка, а не падение", async () => {
    await saveMailConnection(world.orgA, MAIL_INPUT)
    const connectionRow = memoryDb.find("mailConnection", (row: any) => row.organizationId === world.orgA)!
    connectionRow.passwordEncrypted = "мусор.вместо.шифртекста"

    const config = await getMailSendConfig(world.orgA)
    expect(config.ok).toBe(false)
    if (!config.ok) expect(config.code).toBe("invalid")
  })
})

// ---------------------------------------------------------------------------
// HTTP-маршруты настроек
// ---------------------------------------------------------------------------

describe("маршруты настроек почты (/api/mail/settings)", () => {
  it("PUT отклоняет URL вместо хоста и пустой пароль при первом подключении", async () => {
    const badHost = await mailSettingsPut(
      makeRequest("PUT", "/api/mail/settings", {
        cookie: cookieA,
        body: { ...MAIL_INPUT, host: "https://smtp.example.ru" },
      })
    )
    expect(badHost.status).toBe(400)

    const noPassword = await mailSettingsPut(
      makeRequest("PUT", "/api/mail/settings", {
        cookie: cookieA,
        body: { ...MAIL_INPUT, password: "" },
      })
    )
    expect(noPassword.status).toBe(400)
  })

  it("PUT сохраняет без пароля только если подключение уже есть (пароль не затирается)", async () => {
    await saveMailConnection(world.orgA, MAIL_INPUT)

    const response = await mailSettingsPut(
      makeRequest("PUT", "/api/mail/settings", {
        cookie: cookieA,
        body: {
          host: "smtp2.example.ru",
          port: 587,
          secure: false,
          username: "buh@romashka.ru",
          fromEmail: "buh@romashka.ru",
          password: "",
        },
      })
    )
    expect(response.status).toBe(200)

    const config = await getMailSendConfig(world.orgA)
    expect(config.ok).toBe(true)
    if (config.ok) {
      expect(config.config.password).toBe("app-password-123") // прежний пароль на месте
      expect(config.config.host).toBe("smtp2.example.ru")
      expect(config.config.port).toBe(587)
      expect(config.config.secure).toBe(false)
    }
  })

  it("GET не возвращает пароль; DELETE отключает только свою организацию", async () => {
    await saveMailConnection(world.orgA, MAIL_INPUT)
    await saveMailConnection(world.orgB, MAIL_INPUT)

    const getRes = await mailSettingsGet(makeRequest("GET", "/api/mail/settings", { cookie: cookieA }))
    const getData = await jsonOf(getRes)
    expect(getRes.status).toBe(200)
    expect(JSON.stringify(getData)).not.toContain("app-password-123")
    expect(JSON.stringify(getData)).not.toContain("passwordEncrypted")

    await mailSettingsDelete(makeRequest("DELETE", "/api/mail/settings", { cookie: cookieA }))
    expect((await getMailSendConfig(world.orgA)).ok).toBe(false)
    expect((await getMailSendConfig(world.orgB)).ok).toBe(true)
  })

  it("водителю почта недоступна: 401 на GET/PUT/DELETE/check (водительской сессии для штаба нет)", async () => {
    expect((await mailSettingsGet(makeRequest("GET", "/api/mail/settings", { cookie: cookieDriverA }))).status).toBe(
      401
    )
    expect(
      (await mailSettingsPut(makeRequest("PUT", "/api/mail/settings", { cookie: cookieDriverA, body: MAIL_INPUT })))
        .status
    ).toBe(401)
    expect(
      (await mailSettingsDelete(makeRequest("DELETE", "/api/mail/settings", { cookie: cookieDriverA }))).status
    ).toBe(401)
    expect(
      (await mailCheckPost(makeRequest("POST", "/api/mail/settings/check", { cookie: cookieDriverA }))).status
    ).toBe(401)
  })
})

// ---------------------------------------------------------------------------
// Отправка письма по заказу
// ---------------------------------------------------------------------------

describe("POST /api/orders/:id/email", () => {
  async function sendEmail(cookie: string | null, orderId: string, body: Record<string, unknown>) {
    return ordersEmailPost(
      makeRequest("POST", `/api/orders/${orderId}/email`, { cookie, body }),
      routeContext({ id: orderId })
    )
  }

  it("без подключённой почты — понятная ошибка 400, письмо не уходит", async () => {
    const response = await sendEmail(cookieA, world.orderA, {
      to: "zakaz@example.ru",
      subject: "Счёт",
      text: "Здравствуйте!",
      template: "invoice",
    })
    const data = await jsonOf(response)

    expect(response.status).toBe(400)
    expect(data.code).toBe("mail_not_connected")
    expect(nodemailerMocks.sendMail).not.toHaveBeenCalled()
    expect(negotiationRows(world.orderA)).toHaveLength(0)
  })

  it("счёт с несогласованным НДС не отправляется, обычное письмо доступно", async () => {
    await prisma.order.update({ where: { id: world.orderA }, data: { vatType: null } })
    await saveMailConnection(world.orgA, MAIL_INPUT)
    const body = { to: "zakaz@example.ru", subject: "Счёт", text: "Текст", template: "invoice" }
    const blocked = await sendEmail(cookieA, world.orderA, body)
    expect(blocked.status).toBe(400)
    expect((await jsonOf(blocked)).code).toBe("vat_not_confirmed")
    expect(nodemailerMocks.sendMail).not.toHaveBeenCalled()
    const custom = await sendEmail(cookieA, world.orderA, { ...body, template: "custom" })
    expect(custom.status).toBe(200)
  })

  it("отправленное письмо записывается в ленту заказа", async () => {
    await saveMailConnection(world.orgA, MAIL_INPUT)

    const response = await sendEmail(cookieA, world.orderA, {
      to: "zakaz@example.ru",
      subject: "Счёт на оплату № С-2026-12-02-a1b2c3",
      text: "Здравствуйте! Высылаем счёт…",
      template: "invoice",
    })
    const data = await jsonOf(response)

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(nodemailerMocks.sendMail).toHaveBeenCalledTimes(1)

    const call = nodemailerMocks.sendMail.mock.calls[0][0]
    expect(call.to).toBe("zakaz@example.ru")
    expect(call.subject).toContain("Счёт на оплату")
    expect(call.from).toContain("buh@romashka.ru")
    expect(call.from).toContain("ООО «Ромашка»")

    const entries = negotiationRows(world.orderA)
    expect(entries).toHaveLength(2)
    expect(entries[1].kind).toBe("document_dispatch")
    expect(JSON.parse(entries[1].text)).toMatchObject({
      document: "invoice",
      source: "smtp_template",
      recipient: "zakaz@example.ru",
    })
    expect(entries[0].kind).toBe("email")
    expect(entries[0].text).toContain("zakaz@example.ru")
    expect(entries[0].text).toContain("счёт")
    expect(entries[0].authorName).toBe("Админ А")
    // чужая организация запись не получает
    expect(negotiationRows(world.orderB)).toHaveLength(0)
  })

  it("письмо принято SMTP, но сбой истории не предлагает отправлять повторно", async () => {
    await saveMailConnection(world.orgA, MAIL_INPUT)
    const delegate = prisma.orderNegotiation
    const original = delegate.create.bind(delegate)
    const spy = vi.spyOn(delegate, "create").mockImplementation(async (args: any) => {
      if (args.data.kind === "document_dispatch") throw new Error("database unavailable")
      return original(args)
    })
    try {
      const response = await sendEmail(cookieA, world.orderA, {
        to: "zakaz@example.ru",
        subject: "Счёт",
        text: "Текст",
        template: "invoice",
      })
      const data = await jsonOf(response)
      expect(response.status).toBe(200)
      expect(data.success).toBe(true)
      expect(data.trackingLogged).toBe(false)
      expect(data.message).toContain("Не отправляйте повторно")
      expect(negotiationRows(world.orderA)).toHaveLength(1)
    } finally {
      spy.mockRestore()
    }
  })

  it("сервер не принял получателя — записи об отправке нет", async () => {
    await saveMailConnection(world.orgA, MAIL_INPUT)
    nodemailerMocks.sendMail.mockResolvedValueOnce({
      messageId: "test-id",
      accepted: [],
      rejected: ["zakaz@example.ru"],
    })
    const response = await sendEmail(cookieA, world.orderA, {
      to: "zakaz@example.ru",
      subject: "Счёт",
      text: "Текст",
      template: "invoice",
    })
    expect(response.status).toBe(502)
    expect(negotiationRows(world.orderA)).toHaveLength(0)
  })

  it("неудавшаяся отправка — 502 и записи в ленте нет", async () => {
    await saveMailConnection(world.orgA, MAIL_INPUT)
    nodemailerMocks.sendMail.mockRejectedValueOnce(new Error("454 TLS временно недоступен"))

    const response = await sendEmail(cookieA, world.orderA, {
      to: "zakaz@example.ru",
      subject: "Счёт",
      text: "Текст письма",
    })
    const data = await jsonOf(response)

    expect(response.status).toBe(502)
    expect(data.success).toBe(false)
    expect(data.error).toContain("454")
    expect(negotiationRows(world.orderA)).toHaveLength(0)
  })

  it("чужой заказ неотличим от несуществующего: 404", async () => {
    await saveMailConnection(world.orgA, MAIL_INPUT)

    const response = await sendEmail(cookieA, world.orderB, {
      to: "zakaz@example.ru",
      subject: "Счёт",
      text: "Текст письма",
    })

    expect(response.status).toBe(404)
    expect(nodemailerMocks.sendMail).not.toHaveBeenCalled()
  })

  it("невалидный адрес получателя и пустая тема — 400", async () => {
    await saveMailConnection(world.orgA, MAIL_INPUT)

    const badTo = await sendEmail(cookieA, world.orderA, {
      to: "не-почта",
      subject: "Счёт",
      text: "Текст",
    })
    expect(badTo.status).toBe(400)

    const noSubject = await sendEmail(cookieA, world.orderA, {
      to: "zakaz@example.ru",
      subject: "  ",
      text: "Текст",
    })
    expect(noSubject.status).toBe(400)

    const noText = await sendEmail(cookieA, world.orderA, {
      to: "zakaz@example.ru",
      subject: "Счёт",
      text: "   ",
    })
    expect(noText.status).toBe(400)
    expect(nodemailerMocks.sendMail).not.toHaveBeenCalled()
  })

  it("водителю письмо отправить нельзя: 401", async () => {
    await saveMailConnection(world.orgA, MAIL_INPUT)

    const response = await sendEmail(cookieDriverA, world.orderA, {
      to: "zakaz@example.ru",
      subject: "Счёт",
      text: "Текст",
    })
    expect(response.status).toBe(401)
    expect(nodemailerMocks.sendMail).not.toHaveBeenCalled()
  })
})
