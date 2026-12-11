// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ExperimentalLedger } from "@/components/payments/experimental-ledger"

const initialLedger = {
  success: true,
  orderStatus: "cancelled",
  position: {
    recordedPayments: "100000",
    recordedRefunds: "0",
    recordedBalance: "100000",
    refundDue: null,
    contractKopecks: "500000",
    amountToPay: null,
    overpaid: null,
    historyComplete: false,
  },
  entries: [
    {
      eventId: "existing-0001",
      kind: "payment",
      amountKopecks: "100000",
      occurredAt: "2026-01-01T10:00:00Z",
      recordedAt: "2026-01-01T10:00:00Z",
      reference: null,
    },
  ],
}
let root: Root
let host: HTMLDivElement
let requests: Array<{ method: string; body?: Record<string, unknown> }>
let postFails: boolean

function button(text: string) {
  const item = Array.from(document.querySelectorAll("button")).find((element) => element.textContent?.includes(text))
  if (!item) throw new Error(`Button not found: ${text}`)
  return item
}
async function click(text: string) {
  await act(async () => {
    button(text).click()
    await Promise.resolve()
  })
}
function setValue(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value)
  element.dispatchEvent(new Event("input", { bubbles: true }))
  element.dispatchEvent(new Event("change", { bubbles: true }))
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  window.history.replaceState(null, "", "/orders/order-1")
  sessionStorage.clear()
  requests = []
  postFails = false
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, options: RequestInit) => {
      const method = options.method ?? "GET"
      requests.push({ method, body: options.body ? JSON.parse(String(options.body)) : undefined })
      if (method === "POST")
        return {
          ok: !postFails,
          status: postFails ? 503 : 200,
          json: async () => (postFails ? { success: false, error: "Нет подтверждения" } : { success: true }),
        }
      return { ok: true, status: 200, json: async () => initialLedger }
    })
  )
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root.render(<ExperimentalLedger orderId="order-1" />)
    await Promise.resolve()
  })
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

describe("платежи в карточке заказа", () => {
  it("не вытесняет заказ формой и показывает предупреждение о возврате", async () => {
    expect(document.body.textContent).toContain("Проверьте возврат")
    expect(document.body.textContent).not.toContain("Новая операция")
    await click("Платежи и возвраты")
    expect(document.body.textContent).toContain("История не сверена")
    expect(document.body.textContent).toContain("Осталось вернуть при отмене: неизвестно")
    expect(document.body.textContent).toContain("Поступление")
    expect(document.body.textContent).not.toContain("Новая операция")
    await click("Добавить операцию")
    expect(document.body.textContent).toContain("Новая операция")
    expect(document.body.textContent).toContain("Операция действительно выполнена")
  })

  it("сохраняет ключ неподтверждённой операции и повторяет с тем же ключом", async () => {
    await click("Платежи и возвраты")
    await click("Добавить операцию")
    await act(async () => {
      setValue(document.querySelector("select")!, "refund")
      const inputs = Array.from(document.querySelectorAll("input"))
      setValue(
        inputs.find((input) => input.inputMode === "decimal")!,
        "200,50"
      )
      setValue(
        inputs.find((input) => input.type === "datetime-local")!,
        "2026-01-02T10:00"
      )
      inputs.find((input) => input.type === "checkbox")!.click()
    })
    postFails = true
    await click("Зафиксировать операцию")
    const first = requests.find((request) => request.method === "POST")!.body!
    expect(first).toMatchObject({ action: "refund", amountKopecks: "20050", orderId: "order-1", confirmed: true })
    expect(sessionStorage.getItem("payment-ledger-pending:order-1")).toContain(String(first.eventId))
    expect(document.body.textContent).toContain("Нет подтверждения операции")
    postFails = false
    await click("Повторить сохранение")
    const posts = requests.filter((request) => request.method === "POST")
    expect(posts[1].body).toEqual(first)
    expect(sessionStorage.getItem("payment-ledger-pending:order-1")).toBeNull()
    expect(document.body.textContent).not.toContain("Новая операция")
  })
  it("восстанавливает незавершённый запрос и не отправляет его автоматически", async () => {
    await act(async () => root.unmount())
    sessionStorage.setItem(
      "payment-ledger-pending:order-1",
      JSON.stringify({
        action: "refund",
        orderId: "order-1",
        eventId: "refund-retry-001",
        confirmed: true,
        amountKopecks: "20050",
        occurredAt: "2026-01-02T10:00:00.000Z",
      })
    )
    root = createRoot(host)
    await act(async () => {
      root.render(<ExperimentalLedger orderId="order-1" />)
      await Promise.resolve()
    })
    expect(document.body.textContent).toContain("Операция ожидает подтверждения")
    expect(requests.filter((request) => request.method === "POST")).toHaveLength(0)
    await click("Платежи и возвраты")
    expect(document.body.textContent).toContain("Повторить сохранение")
    expect(button("Отметить историю сверенной").disabled).toBe(true)
  })

  it("открывает журнал по прямой ссылке из раздела оплат", async () => {
    await act(async () => root.unmount())
    window.history.replaceState(null, "", "/orders/order-1#payment-ledger")
    HTMLElement.prototype.scrollIntoView = vi.fn()
    root = createRoot(host)
    await act(async () => {
      root.render(<ExperimentalLedger orderId="order-1" />)
      await Promise.resolve()
    })
    expect(document.body.textContent).toContain("История не сверена")
    expect(document.body.textContent).toContain("Добавить операцию")
    expect(document.body.textContent).not.toContain("Новая операция")
  })
  it("не теряет незавершённый ввод при закрытии окна и не отправляет его автоматически", async () => {
    await click("Платежи и возвраты")
    await click("Добавить операцию")
    await act(async () => {
      setValue(document.querySelector('input[inputmode="decimal"]')!, "1200,50")
    })
    await act(async () => {
      ;(document.querySelector('button[aria-label="Закрыть"]') as HTMLButtonElement).click()
    })
    expect(requests.filter((request) => request.method === "POST")).toHaveLength(0)
    await click("Платежи и возвраты")
    expect((document.querySelector('input[inputmode="decimal"]') as HTMLInputElement).value).toBe("1200,50")
  })

  it("аннулирует только выбранную запись после явного подтверждения", async () => {
    vi.spyOn(window, "prompt").mockReturnValue("Ошибка в документе")
    vi.spyOn(window, "confirm").mockReturnValue(true)
    await click("Платежи и возвраты")
    await click("Аннулировать запись")
    const post = requests.find((request) => request.method === "POST")!.body!
    expect(post).toMatchObject({
      action: "void",
      orderId: "order-1",
      confirmed: true,
      targetEventId: "existing-0001",
      reason: "Ошибка в документе",
    })
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("Деньги при этом не переводятся"))
    vi.restoreAllMocks()
  })
})
