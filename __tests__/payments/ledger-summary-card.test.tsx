import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { LedgerSummaryCard } from "@/components/payments/ledger-summary-card"

describe("карточка итогов журнала", () => {
  it("отдельно показывает нулевые суммы и предупреждает о возможной неполноте", () => {
    const html = renderToStaticMarkup(
      <LedgerSummaryCard totals={{ recordedPayments: "0", recordedRefunds: "0", incompleteOrders: 0 }} />
    )
    expect(html).toContain('aria-label="Итоги журнала операций"')
    expect(html).toMatch(/<details(?![^>]*\sopen(?:\s|=|>))/)
    expect(html).toContain("Журнал операций")
    expect(html).toContain("За всё время")
    expect(html).toContain("Поступило")
    expect(html).toContain("Возвращено")
    expect(html.match(/0,00 ₽/g)).toHaveLength(2)
    expect(html).toContain("Данные могут быть неполными")
    expect(html).toContain("Несверенных историй в журнале: 0")
  })

  it("не теряет копейки, большие суммы и количество несверенных историй", () => {
    const html = renderToStaticMarkup(
      <LedgerSummaryCard
        totals={{ recordedPayments: "9007199254740991", recordedRefunds: "1501", incompleteOrders: 3 }}
      />
    )
    expect(html).toContain("90 071 992 547 409,91 ₽")
    expect(html).toContain("15,01 ₽")
    expect(html).toContain("Несверенных историй в журнале: 3")
    expect(html).toContain("overflow-wrap:anywhere")
  })
})
