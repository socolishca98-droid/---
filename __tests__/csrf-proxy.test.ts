import { beforeAll, describe, expect, it } from "vitest"
import { NextRequest } from "next/server"
import { proxy } from "@/proxy"
import { shouldAddCsrf } from "@/lib/csrf-client"

beforeAll(() => {
  process.env.AUTH_SECRET ||= "csrf-proxy-tests-secret-0123456789abcdef0123456789"
})

describe("CSRF: мобильные и cookie-запросы", () => {
  for (const path of ["/api/m/sos", "/api/m/location", "/api/orders"]) {
    it(`${path}: случайный Bearer не отключает CSRF`, async () => {
      const result = await proxy(
        new NextRequest(`http://localhost${path}`, { method: "POST", headers: { authorization: "Bearer fake" } })
      )
      expect(result.status).toBe(403)
      expect((await result.json()).code).toBe("csrf_failed")
    })
  }
  it("совпадающие cookie и заголовок проходят CSRF, затем работает проверка сессии", async () => {
    const result = await proxy(
      new NextRequest("http://localhost/api/m/sos", {
        method: "POST",
        headers: { cookie: "loginex_csrf=token123", "x-csrf-token": "token123" },
      })
    )
    expect(result.status).toBe(401)
    expect((await result.json()).code).not.toBe("csrf_failed")
  })
  it("серверный cron по секрету не требует CSRF", async () => {
    const result = await proxy(new NextRequest("http://localhost/api/ati/cron", { method: "POST" }))
    expect(result.status).not.toBe(403)
  })
  it("токен добавляется своему мобильному API, но не внешнему сайту", () => {
    expect(shouldAddCsrf("/api/m/sos", "POST", "https://loginex.test")).toBe(true)
    expect(shouldAddCsrf("https://other.test/api/m/sos", "POST", "https://loginex.test")).toBe(false)
    expect(shouldAddCsrf("//other.test/api/orders", "POST", "https://loginex.test")).toBe(false)
    expect(shouldAddCsrf("/api/auth/csrf", "GET", "https://loginex.test")).toBe(false)
    expect(shouldAddCsrf("/api/ati/cron", "POST", "https://loginex.test")).toBe(false)
  })
})
