import { describe, expect, it } from "vitest"
import { calculatePayDraft, formatPayKopecks, type PayDraftLine } from "@/lib/payroll/draft"
const line = (kind: PayDraftLine["kind"], amount: string, quantity = ""): PayDraftLine => ({ kind, amount, quantity })

describe("ручной черновик зарплаты", () => {
  it("складывает несколько способов начисления и отдельно вычитает удержания", () => {
    const { result, error } = calculatePayDraft([
      line("fixed", "30000"),
      line("km", "12,50", "100,25"),
      line("hour", "300", "2"),
      line("shift", "1500", "2"),
      line("trip", "500", "3"),
      line("percent", "50000", "10"),
      line("deduction", "750,25"),
    ])
    expect(error).toBeNull()
    expect(result?.lineKopecks).toEqual([
      BigInt("3000000"),
      BigInt("125313"),
      BigInt("60000"),
      BigInt("300000"),
      BigInt("150000"),
      BigInt("500000"),
      BigInt("75025"),
    ])
    expect(result?.netKopecks).toBe(BigInt("4060288"))
    expect(formatPayKopecks(result!.netKopecks)).toMatch(/40\s602,88 ₽/)
  })
  it("округляет половину копейки в большую сторону, без ошибок float", () => {
    expect(calculatePayDraft([line("hour", "0,01", "0,5")]).result?.netKopecks).toBe(BigInt("1"))
    expect(calculatePayDraft([line("percent", "0,10", "5")]).result?.netKopecks).toBe(BigInt("1"))
  })
  it("не превращает пропущенные и некорректные данные в ноль", () => {
    for (const l of [
      line("fixed", ""),
      line("fixed", "0"),
      line("fixed", "1.001"),
      line("fixed", "-5"),
      line("km", "10", ""),
      line("km", "1", "0.0001"),
      line("percent", "200", "101"),
      line("fixed", "1e5"),
    ]) {
      expect(calculatePayDraft([l]).result).toBeNull()
    }
    expect(calculatePayDraft([]).result).toBeNull()
    expect(calculatePayDraft(Array(21).fill(line("fixed", "1"))).result).toBeNull()
  })
  it("отрицательный остаток показан явно, не приравнивается к нулю", () => {
    const { result } = calculatePayDraft([line("fixed", "10"), line("deduction", "12.40")])
    expect(result?.netKopecks).toBe(-BigInt("240"))
    expect(formatPayKopecks(result!.netKopecks)).toBe("−2,40 ₽")
  })
})
