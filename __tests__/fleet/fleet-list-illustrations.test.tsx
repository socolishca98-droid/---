// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import LogistFleetPage from "@/app/lm/fleet/page"

const mocks = vi.hoisted(() => ({
  vehicles: [
    {
      id: "v1",
      plate: "А421ВС750",
      brand: "Volvo",
      model: "FH 460",
      type: "Рефрижератор",
      capacity: 20000,
      volume: 86,
      status: "available",
      features: '["Гидроборт"]',
    },
    {
      id: "v2",
      plate: "В108МК799",
      brand: "КамАЗ",
      model: "5490 Neo",
      type: "Фура",
      capacity: 20000,
      status: "available",
    },
    {
      id: "v3",
      plate: "ТЕСТ-3",
      brand: "Другая",
      model: "Неизвестная",
      type: "Тент",
      capacity: 5000,
      features: '["Тестовая машина: volvo-fh","коники"]',
      status: "maintenance",
    },
  ],
}))
vi.mock("@/hooks/use-staff-session", () => ({ useStaffSession: () => ({ user: { name: "Логист" } }) }))
vi.mock("@/hooks/use-json-api", () => ({
  useJsonApi: (url: string) => ({
    loading: false,
    error: null,
    data:
      url === "/api/vehicles"
        ? { vehicles: mocks.vehicles }
        : url === "/api/maintenance"
          ? { vehicles: [], totals: {} }
          : { drivers: [] },
    reload: vi.fn(),
  }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/components/logist-mobile/app-header", () => ({ LogistHeader: () => null }))
vi.mock("@/components/fleet/add-vehicle-dialog", () => ({
  AddVehicleDialog: ({ open }: { open: boolean }) => (open ? <div>Форма машины</div> : null),
}))
vi.mock("@/components/maintenance/repair-form", () => ({ RepairForm: () => null }))
vi.mock("@/components/logist-mobile/vehicle-docs-panel", () => ({ VehicleDocsPanel: () => <p>Документы</p> }))

let root: Root
let host: HTMLDivElement
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement("div")
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root.render(<LogistFleetPage />))
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

it("в списке рядом с данными показывает подходящие миниатюры и общий вариант для неизвестной модели", () => {
  const images = [...host.querySelectorAll('a[title="Условная иллюстрация машины"] img')]
  expect(images).toHaveLength(3)
  const src = images.map((image) => decodeURIComponent(image.getAttribute("src") ?? ""))
  expect(src[0]).toContain("/fleet-thumbs/volvo-fh.webp")
  expect(src[1]).toContain("/fleet-thumbs/kamaz-5490.webp")
  expect(src[2]).toContain("/fleet-thumbs/truck.webp")
  expect(images[0].closest("a")?.getAttribute("aria-label")).toBe("Открыть карточку машины А421ВС750")
  for (const image of images) {
    expect(image.getAttribute("sizes")).toBe("(max-width: 389px) 108px, 132px")
    expect(image.getAttribute("loading")).toBe("lazy")
    expect(image.getAttribute("alt")).toBe("")
    expect(image.closest("a")?.getAttribute("href")).toMatch(/^\/lm\/fleet\/v[123]$/)
  }
  expect(host.textContent).toContain("Гидроборт")
  expect(host.textContent).toContain("Тестовая машина")
  expect(host.textContent).not.toContain("Тестовая машина: volvo-fh")
  expect(host.textContent).toContain("коники")
  expect(host.textContent).toContain("до 20 т · 86 м³")
  expect(host.textContent).toContain("Документы")
  expect(host.textContent).not.toContain("Добавить тестовый автопарк")
})

it("сохраняет действия добавления и редактирования машины", async () => {
  const add = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Добавить машину"))!
  await act(async () => add.click())
  expect(host.textContent).toContain("Форма машины")
  const edit = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Изменить машину"))!
  expect(edit).toBeTruthy()
})
