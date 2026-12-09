import { beforeEach, describe, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ lookup: vi.fn(), createTransport: vi.fn(), verify: vi.fn(), close: vi.fn() }))
vi.mock("node:dns/promises", () => ({ lookup: mocks.lookup }))
vi.mock("nodemailer", () => ({ default: { createTransport: mocks.createTransport } }))
import { isPublicSmtpIpv4, verifySmtp } from "@/lib/mail/send"

const config = {
  host: "smtp.example.com",
  port: 465,
  secure: true,
  username: "u",
  password: "p",
  fromName: null,
  fromEmail: "a@example.com",
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.verify.mockResolvedValue(true)
  mocks.createTransport.mockReturnValue({ verify: mocks.verify, close: mocks.close })
})
describe("защита SMTP от SSRF", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "::ffff:127.0.0.1",
    "198.18.0.1",
  ])("запрещает адрес %s", (address) => {
    expect(isPublicSmtpIpv4(address)).toBe(false)
  })
  it("отклоняет смешанный DNS-ответ и не открывает соединение", async () => {
    mocks.lookup.mockResolvedValue([
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ])
    expect((await verifySmtp(config)).ok).toBe(false)
    expect(mocks.createTransport).not.toHaveBeenCalled()
  })
  it("не соединяется с произвольным портом даже для сохранённой старой настройки", async () => {
    expect((await verifySmtp({ ...config, port: 5432 })).ok).toBe(false)
    expect(mocks.lookup).not.toHaveBeenCalled()
    expect(mocks.createTransport).not.toHaveBeenCalled()
  })
  it("закрепляет проверенный IP и сохраняет имя для проверки TLS", async () => {
    mocks.lookup.mockResolvedValue([{ address: "8.8.8.8", family: 4 }])
    expect((await verifySmtp(config)).ok).toBe(true)
    expect(mocks.lookup).toHaveBeenCalledTimes(1)
    expect(mocks.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ host: "8.8.8.8", tls: { servername: config.host } })
    )
  })
  it("запрещает IP metadata без DNS-запроса", async () => {
    expect((await verifySmtp({ ...config, host: "169.254.169.254" })).ok).toBe(false)
    expect(mocks.lookup).not.toHaveBeenCalled()
    expect(mocks.createTransport).not.toHaveBeenCalled()
  })
})
