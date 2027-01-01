import { beforeEach, expect, it, vi } from "vitest"
const m = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/ati/http", () => ({ atiFetch: m.fetch }))
import { searchExchange } from "@/lib/ati/exchange-client"
const page = (status: number, data: unknown) => ({
  ok: status === 200,
  status,
  json: async () => data,
  text: async () => "",
})
beforeEach(() => {
  vi.stubEnv("ATI_WEBAPI_ENABLED", "1")
  vi.useFakeTimers()
  m.fetch.mockReset()
})

it("ошибка после первой страницы не выдаётся за завершённую выдачу", async () => {
  m.fetch.mockResolvedValueOnce(page(200, { loads: [{ id: "one" }] })).mockResolvedValueOnce(page(500, {}))
  const pending = searchExchange("test", "org", { fromCityId: 88, maxPages: 2 })
  await vi.runAllTimersAsync()
  const result = await pending
  expect(result.loads).toHaveLength(1)
  expect(result.warnings).toHaveLength(1)
  vi.useRealTimers()
})
it("404 на следующей странице означает конец выдачи", async () => {
  m.fetch.mockResolvedValueOnce(page(200, { loads: [{ id: "one" }] })).mockResolvedValueOnce(page(404, {}))
  const pending = searchExchange("test", "org", { fromCityId: 88, maxPages: 2 })
  await vi.runAllTimersAsync()
  const result = await pending
  expect(result.loads).toHaveLength(1)
  expect(result.warnings).toEqual([])
  vi.useRealTimers()
})
it("некорректный ответ первой страницы считается ошибкой", async () => {
  m.fetch.mockResolvedValueOnce(page(200, {}))
  await expect(searchExchange("test", "org", { fromCityId: 88, maxPages: 1 })).rejects.toThrow("некорректный")
  vi.useRealTimers()
})
