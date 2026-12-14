import { describe, expect, it } from "vitest"
import { expectedQuote, matchesExpectedQuote } from "@/lib/routing/expected-quote"

const economics = { revenue: 120000, knownCostRub: 50000, netCommittedRub: 65000, totalKm: 800, status: "preliminary" }
describe("подтверждённый расчёт рейса", () => {
  it("принимает только показанные сервером суммы и статус", () => {
    const quote = expectedQuote(economics)
    expect(matchesExpectedQuote(quote, economics)).toBe(true)
    expect(matchesExpectedQuote(quote, { ...economics, revenue: 119999 })).toBe(false)
    expect(matchesExpectedQuote(quote, { ...economics, status: "insufficient" })).toBe(false)
    expect(matchesExpectedQuote({ ...quote, knownCostRub: "50000" }, economics)).toBe(false)
    expect(matchesExpectedQuote(null, economics)).toBe(false)
  })
})
