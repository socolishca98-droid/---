// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import LogistFleetPage from "@/app/lm/fleet/page"

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  reloadVehicles: vi.fn(),
  reloadMaintenance: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/hooks/use-staff-session", () => ({ useStaffSession: () => ({ user: { name: "Логист" } }) }))
vi.mock("@/hooks/use-json-api", () => ({
  useJsonApi: (url: string) => ({
    loading: false,
    error: null,
    data:
      url === "/api/vehicles"
        ? { vehicles: [] }
        : url === "/api/maintenance"
          ? { vehicles: [], totals: {} }
          : { drivers: [] },
    reload: url === "/api/vehicles" ? mocks.reloadVehicles : mocks.reloadMaintenance,
  }),
}))
vi.mock("@/components/ui/confirm-dialog", () => ({ useConfirm: () => mocks.confirm }))
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }))
vi.mock("@/components/logist-mobile/app-header", () => ({ LogistHeader: () => null }))
vi.mock("@/components/fleet/add-vehicle-dialog", () => ({ AddVehicleDialog: () => null }))
vi.mock("@/components/maintenance/repair-form", () => ({ RepairForm: () => null }))
vi.mock("@/components/logist-mobile/vehicle-docs-panel", () => ({ VehicleDocsPanel: () => null }))

let root: Root
let host: HTMLDivElement
beforeEach(async () => {
  vi.clearAllMocks()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement("div")
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root.render(<LogistFleetPage />))
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})
async function clickDemo() {
  const button = [...host.querySelectorAll("button")].find((item) =>
    item.textContent?.includes("Добавить тестовый автопарк")
  )
  expect(button).toBeDefined()
  await act(async () => button!.click())
}

describe("добавление тестового автопарка", () => {
  it("после подтверждения отправляет запрос и обновляет автопарк", async () => {
    mocks.confirm.mockResolvedValue(true)
    const fetcher = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ success: true, created: 37, skipped: 0 }) })
    vi.stubGlobal("fetch", fetcher)
    await clickDemo()
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ description: expect.stringContaining("условные") })
    )
    expect(fetcher).toHaveBeenCalledWith("/api/vehicles/demo", { method: "POST" })
    expect(mocks.reloadVehicles).toHaveBeenCalledOnce()
    expect(mocks.reloadMaintenance).toHaveBeenCalledOnce()
    expect(mocks.success).toHaveBeenCalledWith(expect.stringContaining("37"))
  })
  it("после отмены не создаёт записи", async () => {
    mocks.confirm.mockResolvedValue(false)
    const fetcher = vi.fn()
    vi.stubGlobal("fetch", fetcher)
    await clickDemo()
    expect(fetcher).not.toHaveBeenCalled()
  })
})
