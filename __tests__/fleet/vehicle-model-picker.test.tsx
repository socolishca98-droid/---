// @vitest-environment jsdom
import type { ReactNode } from "react"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { AddVehicleDialog } from "@/components/fleet/add-vehicle-dialog"

vi.mock("@/components/ui/dialog", () => {
  const Box = ({ children }: { children: ReactNode }) => <div>{children}</div>
  return { Dialog: Box, DialogContent: Box, DialogHeader: Box, DialogTitle: Box, DialogFooter: Box }
})
vi.mock("@/components/ui/select", () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>
  return { Select: Box, SelectContent: Box, SelectItem: Box, SelectTrigger: Box, SelectValue: Box }
})

vi.mock("@/components/ui/checkbox", () => ({ Checkbox: () => <span /> }))

it("выбор известной модели меняет только марку и модель, не остальные характеристики", async () => {
  const host = document.createElement("div")
  document.body.appendChild(host)
  const root = createRoot(host)
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const save = vi.fn().mockResolvedValue(undefined)
  const vehicle = {
    id: "v1",
    plate: "А123АА76",
    type: "Тент",
    brand: "Другая",
    model: "Модель",
    capacity: 3200,
    volume: 18,
    fuelConsumptionPer100: 17,
    features: '["Коники"]',
  }
  try {
    await act(async () =>
      root.render(<AddVehicleDialog open onOpenChange={() => {}} onSubmit={save} vehicle={vehicle} />)
    )
    const selector = host.querySelector<HTMLSelectElement>("#known-vehicle-model")!
    await act(async () => {
      selector.value = "man-tgm"
      selector.dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(host.querySelector<HTMLInputElement>("#brand")?.value).toBe("MAN")
    expect(host.querySelector<HTMLInputElement>("#model")?.value).toBe("TGM")
    await act(async () =>
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    )
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0][0]).toMatchObject({
      brand: "MAN",
      model: "TGM",
      plate: "А123АА76",
      type: "Тент",
      capacity: "3200",
      volume: "18",
      fuelConsumptionPer100: "17",
      features: ["Коники"],
    })
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
