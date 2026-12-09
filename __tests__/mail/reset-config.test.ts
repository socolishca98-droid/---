import { afterEach, describe, expect, it, vi } from "vitest"
vi.mock("server-only", () => ({}))
import { appUrl, getMailOutbox, resetMailOutbox, sendEmail } from "@/lib/mailer"

afterEach(() => {
  vi.unstubAllEnvs()
  resetMailOutbox()
})

describe("настройка восстановления в production", () => {
  it.each([
    "",
    "http://localhost:3000",
    "http://example.com",
    "https://localhost",
    "https://host.local",
    "https://127.0.0.1",
    "https://[::1]",
    "https://host.internal",
    "https://example.com/?token=x",
  ])("не выдаёт ссылку с неподходящим APP_URL: %s", (value) => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("APP_URL", value)
    vi.stubEnv("NEXTAUTH_URL", "")
    expect(() => appUrl()).toThrow(/APP_URL/)
  })
  it("принимает настроенный HTTPS-адрес", () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("APP_URL", "https://example.com/")
    expect(appUrl()).toBe("https://example.com")
  })
  it("консольный драйвер в production не пишет письмо и ссылку", async () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("MAIL_DRIVER", "console")
    const spy = vi.spyOn(console, "log")
    expect((await sendEmail({ to: "user@example.com", subject: "test", text: "secret-reset-token" })).ok).toBe(false)
    expect(getMailOutbox()).toHaveLength(0)
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})
