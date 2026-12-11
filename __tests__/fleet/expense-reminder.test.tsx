// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it } from "vitest"
import { ExpenseReminder, remindAboutExpenses } from "@/components/driver-mobile/expense-reminder"

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  localStorage.clear()
  host = document.createElement("div")
  document.body.appendChild(host)
  root = createRoot(host)
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  localStorage.clear()
})
it("напоминание появляется после смены и закрывается только на этом устройстве", async () => {
  await act(async () => root.render(<ExpenseReminder driverId="d1" />))
  expect(host.textContent).not.toContain("Проверьте расходы")
  await act(async () => remindAboutExpenses("d1"))
  expect(host.textContent).toContain("Проверьте расходы за смену")
  expect(host.textContent).toContain("без push-уведомлений")
  expect(localStorage.getItem("loginex-expense-review:d1")).toBe("pending")
  await act(async () => host.querySelector("button")!.click())
  expect(host.textContent).not.toContain("Проверьте расходы")
  expect(localStorage.getItem("loginex-expense-review:d1")).toBeNull()
})
it("напоминание другого водителя не отображается", async () => {
  await act(async () => root.render(<ExpenseReminder driverId="d1" />))
  await act(async () => remindAboutExpenses("d2"))
  expect(host.textContent).not.toContain("Проверьте расходы")
  await act(async () => root.render(<ExpenseReminder driverId="d2" />))
  expect(host.textContent).toContain("Проверьте расходы за смену")
})
