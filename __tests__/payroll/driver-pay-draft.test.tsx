// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it } from "vitest"
import { DriverPayDraft } from "@/components/logist-mobile/driver-pay-draft"

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement("div")
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})
async function input(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(el, value)
    el.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
async function click(label: string) {
  const button = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes(label))
  if (!button) throw new Error(`No button ${label}`)
  await act(async () => button.click())
}
it("считает смешанные ставки, явно предупреждает об отсутствии сохранения", async () => {
  await act(async () => root.render(<DriverPayDraft />))
  expect(host.textContent).toContain("данные не сохраняются")
  expect(host.textContent).toContain("в отчёты не попадают")
  await input(host.querySelector("input")!, "10000")
  expect(host.textContent).toMatch(/10\s000,00 ₽/)
  await click("Добавить строку")
  const selector = host.querySelectorAll("select")[1]
  await act(async () => {
    selector.value = "km"
    selector.dispatchEvent(new Event("change", { bubbles: true }))
  })
  const inputs = host.querySelectorAll("input")
  await input(inputs[1], "12,50")
  await input(inputs[2], "100")
  expect(host.textContent).toMatch(/11\s250,00 ₽/)
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Удалить строку 2"]')!.click())
  expect(host.querySelectorAll("select")).toHaveLength(1)
  expect(host.textContent).toMatch(/10\s000,00 ₽/)
})
