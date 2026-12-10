import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const { query } = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: query } }))
import { GET } from "@/app/api/health/route"

const request = (path: string) => new NextRequest(`http://localhost${path}`)

describe("проверки живости и готовности", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgresql://user:password@db.example/test")
    query.mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it("живость не зависит от настроек и доступности БД", async () => {
    vi.stubEnv("DATABASE_URL", "")
    const response = await GET(request("/api/health?check=live"))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: "alive" })
    expect(query).not.toHaveBeenCalled()
  })

  it("готова только при успешном запросе БД и не кэшируется", async () => {
    query.mockResolvedValue([{ "?column?": 1 }])
    const response = await GET(request("/api/health?check=ready"))
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(await response.json()).toEqual({ status: "ready" })
  })

  it("ошибка и отсутствие настройки БД дают 503 без раскрытия ошибки", async () => {
    query.mockRejectedValue(new Error("secret connection details"))
    const response = await GET(request("/api/health?check=ready"))
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ status: "not_ready" })
    vi.stubEnv("DATABASE_URL", "")
    query.mockClear()
    expect((await GET(request("/api/health?check=ready"))).status).toBe(503)
    expect(query).not.toHaveBeenCalled()
  })

  it("при зависшем запросе readiness ограничен по времени", async () => {
    vi.useFakeTimers()
    query.mockReturnValue(new Promise(() => {}))
    const pending = GET(request("/api/health?check=ready"))
    await vi.advanceTimersByTimeAsync(3000)
    expect((await pending).status).toBe(503)
  })

  it("старый health сохраняет HTTP 200 при ошибке БД", async () => {
    query.mockRejectedValue(new Error("unreachable"))
    const response = await GET(request("/api/health"))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.status).toBe("ok")
    expect(body.database.reachable).toBe(false)
  })
})
