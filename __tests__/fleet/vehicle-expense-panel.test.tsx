// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { VehicleExpensePanel } from "@/components/fleet/vehicle-expense-panel"

let host: HTMLDivElement
let root: Root
let fetchMock: ReturnType<typeof vi.fn>
const json = (data: unknown, ok = true) => ({ ok, json: async () => data })
const list = () => json({ success: true, expenses: [], truncated: false, vehicle: { id: "v1", plate: "А001АА" } })
async function click(label: string) {
  const button = Array.from(host.querySelectorAll("button")).find((item) => item.textContent?.includes(label))
  if (!button) throw new Error(`Кнопка не найдена: ${label}`)
  await act(async () => button.click())
}
async function selectPhoto() {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
  const file = new File(["sample image"], "receipt.png", { type: "image/png" })
  Object.defineProperty(input, "files", { configurable: true, value: [file] })
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })))
}
async function waitFor(predicate: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)))
  }
  throw new Error("Не дождались обновления формы")
}
async function amount(value: string) {
  const input = host.querySelector<HTMLInputElement>('input[type="number"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement("div")
  document.body.appendChild(host)
  root = createRoot(host)
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
  vi.stubGlobal("crypto", { randomUUID: () => "12345678-1234-4123-8123-123456789abc" })
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})
it("после сбоя OCR сохраняет подготовленное фото и повторяет сетевой запрос с тем же ключом", async () => {
  const submissions: Record<string, unknown>[] = []
  fetchMock.mockImplementation(async (url: string, options?: RequestInit) => {
    if (url === "/api/vehicle-receipt/recognize") return json({ success: false, error: "OCR недоступен" }, false)
    if (options?.method === "POST") {
      submissions.push(JSON.parse(String(options.body)))
      if (submissions.length === 1) throw new TypeError("Ошибка сети")
      return json({ success: true })
    }
    return list()
  })
  await act(async () => root.render(<VehicleExpensePanel />))
  await click("Добавить расход")
  await selectPhoto()
  expect(host.textContent).toContain("OCR недоступен")
  expect(host.textContent).toContain("Фото готово к прикреплению")
  expect(submissions).toHaveLength(0)
  await amount("1250")
  await click("Сохранить")
  await waitFor(() => host.textContent!.includes("Возможно, расход уже сохранён"))
  expect(host.textContent).toContain("Фото готово к прикреплению")
  await click("Сохранить")
  await waitFor(() => submissions.length === 2 && host.textContent!.includes("Расход сохранён"))
  expect(submissions[0]).toEqual(submissions[1])
  expect(submissions[0]).toMatchObject({
    clientId: "12345678-1234-4123-8123-123456789abc",
    expectedVehicleId: "v1",
    amount: "1250",
    receipt: { mime: "image/png", data: "c2FtcGxlIGltYWdl" },
  })
  expect(host.textContent).not.toContain("Фото готово к прикреплению")
})
it("при отмене и удалении фото оно не остаётся в следующей записи", async () => {
  const submissions: Record<string, unknown>[] = []
  fetchMock.mockImplementation(async (url: string, options?: RequestInit) => {
    if (url === "/api/vehicle-receipt/recognize")
      return json({ success: true, receipt: { total: 300, date: "2026-11-30" } })
    if (options?.method === "POST") {
      submissions.push(JSON.parse(String(options.body)))
      return json({ success: true })
    }
    return list()
  })
  await act(async () => root.render(<VehicleExpensePanel vehicleId="v1" />))
  await click("Добавить расход")
  await selectPhoto()
  expect(host.querySelector<HTMLInputElement>('input[type="number"]')!.value).toBe("300")
  await click("Отмена")
  await click("Добавить расход")
  expect(host.textContent).not.toContain("Фото готово к прикреплению")
  expect(host.querySelector<HTMLInputElement>('input[type="number"]')!.value).toBe("")
  await amount("300")
  await click("Сохранить")
  await waitFor(() => submissions.length === 1)
  expect(submissions[0]).not.toHaveProperty("receipt")
})

it("фото можно удалить до сохранения, не удаляя введённые поля", async () => {
  let saved: Record<string, unknown> | undefined
  fetchMock.mockImplementation(async (url: string, options?: RequestInit) => {
    if (url === "/api/vehicle-receipt/recognize") return json({ success: true, receipt: { total: 300 } })
    if (options?.method === "POST") {
      saved = JSON.parse(String(options.body))
      return json({ success: true })
    }
    return list()
  })
  await act(async () => root.render(<VehicleExpensePanel vehicleId="v1" />))
  await click("Добавить расход")
  await selectPhoto()
  await click("Убрать фото")
  expect(host.querySelector<HTMLInputElement>('input[type="number"]')!.value).toBe("300")
  await click("Сохранить")
  await waitFor(() => Boolean(saved))
  expect(saved).not.toHaveProperty("receipt")
})
