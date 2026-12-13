// @vitest-environment jsdom
import { vehicleSilhouette } from "@/components/logist-mobile/vehicle-illustration"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { FleetDetail } from "@/components/logist-mobile/fleet-detail"

const mocks = vi.hoisted(() => ({ data: null as any }))
vi.mock("@/hooks/use-staff-session", () => ({ useStaffSession: () => ({ user: { name: "Логист" } }) }))
vi.mock("@/hooks/use-json-api", () => ({
  useJsonApi: () => ({ data: mocks.data, loading: false, error: null, reload: vi.fn() }),
}))
vi.mock("@/components/logist-mobile/app-header", () => ({
  LogistHeader: ({ title }: { title: string }) => <header>{title}</header>,
}))
vi.mock("@/components/fleet/vehicle-expense-panel", () => ({ VehicleExpensePanel: () => <p>Расходы машины</p> }))
vi.mock("@/components/fleet/add-vehicle-dialog", () => ({ AddVehicleDialog: () => null }))
vi.mock("@/components/maintenance/repair-form", () => ({ RepairForm: () => null }))
vi.mock("@/components/logist-mobile/vehicle-docs-panel", () => ({ VehicleDocsPanel: () => <p>Документы машины</p> }))

let root: Root
let host: HTMLDivElement
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement("div")
  document.body.appendChild(host)
  root = createRoot(host)
  mocks.data = {
    person: {
      id: "v1",
      plate: "А001АА76",
      type: "тент",
      brand: "КамАЗ",
      model: "5490",
      capacity: 20000,
      volume: 90,
      length: 13.6,
      width: 2.45,
      height: 2.7,
      fuelConsumptionPer100: 32,
    },
    currentDrivers: [{ id: "d2", name: "Новый водитель" }],
    currentVehicle: null,
    routes: [{ id: "r1", name: "Первый рейс", driverId: "d1", vehicleId: "v1", createdAt: "2026-01-01" }],
    orders: [
      { id: "o1", routeId: "r1", status: "delivered", routeFrom: "Москва", routeTo: "Тула", cargoType: "Паллеты" },
    ],
    expenses: [{ id: "e1", routeId: "r1", type: "fuel", amount: 5000, spentAt: "2026-01-01", liters: 50 }],
    maintenance: [{ id: "m1", type: "tires", description: "Замена шин", cost: 9000, startedAt: "2026-01-01" }],
    routeDrivers: [{ id: "d1", name: "Прошлый водитель" }],
    routeVehicles: [{ id: "v1", plate: "А001АА76" }],
    truncated: {},
  }
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})
async function click(label: string) {
  const button = Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.includes(label))
  if (!button) throw new Error(`Missing ${label}`)
  await act(async () => button.click())
}
it("карточка показывает фактические поля, текущего и указанного в рейсе водителя, ссылки на заказы", async () => {
  await act(async () => root.render(<FleetDetail kind="vehicle" id="v1" />))
  expect(host.textContent).toContain("13.6 × 2.45 × 2.7 м")
  expect(host.textContent).toContain("Новый водитель")
  expect(host.textContent).toContain("Прошлый водитель")
  expect(
    Array.from(host.querySelectorAll("a")).find((a) => a.getAttribute("href") === ["", "lm", "orders", "o1"].join("/"))
  ).toBeTruthy()
  await click("Расходы")
  expect(host.textContent).toMatch(/5\s000/)
  expect(host.textContent).toContain("Замена шин")
  expect(host.textContent).toContain("Не складывайте их без сверки")
  await click("ТО и документы")
  expect(host.textContent).toContain("Документы машины")
})
it("в карточке водителя текущая машина отдельно от машины рейса", async () => {
  mocks.data.person = { id: "d1", name: "Водитель", phone: "79000000000" }
  mocks.data.currentVehicle = { id: "v2", plate: "В222ВВ76", type: "фургон" }
  await act(async () => root.render(<FleetDetail kind="driver" id="d1" />))
  expect(
    Array.from(host.querySelectorAll("a")).find((a) => a.getAttribute("href") === ["", "lm", "fleet", "v2"].join("/"))
  ).toBeTruthy()
  expect(host.textContent).toContain("А001АА76")
  expect(host.textContent).toContain("Первый рейс")
  expect(
    Array.from(host.querySelectorAll("a")).some((a) => a.getAttribute("href") === ["", "lm", "routes", "r1"].join("/"))
  ).toBe(true)
  expect(host.textContent).toContain("Стоимость не указана")
  expect(host.textContent).toContain("Стоимость заказа не является зарплатой")
  expect(host.textContent).not.toContain("Рейс: Москва")
  expect(
    Array.from(host.querySelectorAll("a")).find((a) => a.getAttribute("href") === ["", "lm", "orders", "o1"].join("/"))
  ).toBeTruthy()
})

it("черновик зарплаты доступен в карточке и сохраняется при переключении вкладок, но не записывается", async () => {
  mocks.data.person = { id: "d1", name: "Водитель", phone: null }
  await act(async () => root.render(<FleetDetail kind="driver" id="d1" />))
  await click("Расчёт зарплаты")
  expect(host.textContent).toContain("данные не сохраняются")
  const field = host.querySelector('input[inputmode="decimal"]') as HTMLInputElement
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(field, "1000")
    field.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await click("Заказы и рейсы")
  await click("Расчёт зарплаты")
  expect(field.value).toBe("1000")
  mocks.data.person = { id: "d2", name: "Другой водитель", phone: null }
  await act(async () => root.render(<FleetDetail kind="driver" id="d2" />))
  expect((host.querySelector('input[inputmode="decimal"]') as HTMLInputElement).value).toBe("")
})

it("показывает стоимость заказа отдельно от зарплаты и не выдаёт оценку за согласованную цену", async () => {
  mocks.data.person = { id: "d1", name: "Водитель", phone: null }
  mocks.data.orders = [
    {
      id: "agreed",
      status: "delivered",
      routeFrom: "А",
      routeTo: "Б",
      cargoType: "Груз",
      price: 9000,
      agreedPrice: 12000,
      priceStatus: "ESTIMATED",
    },
    {
      id: "estimated",
      status: "agreed",
      routeFrom: "Б",
      routeTo: "В",
      cargoType: "Груз",
      price: 8000,
      priceStatus: "ESTIMATED",
    },
    {
      id: "unknown",
      status: "agreed",
      routeFrom: "В",
      routeTo: "Г",
      cargoType: "Груз",
      price: 6000,
      priceStatus: "UNKNOWN",
    },
    { id: "empty", status: "cancelled", routeFrom: "Г", routeTo: "Д", cargoType: "Груз", price: 0 },
  ]
  await act(async () => root.render(<FleetDetail kind="driver" id="d1" />))
  const card = (id: string) => host.querySelector(`a[href="/lm/orders/${id}"]`)?.textContent ?? ""
  expect(card("agreed")).toContain("Согласованная стоимость")
  expect(card("agreed")).toMatch(/12\s000/)
  expect(card("estimated")).toContain("Расчётная стоимость")
  expect(card("estimated")).toMatch(/8\s000/)
  expect(card("unknown")).toContain("Стоимость не распознана")
  expect(card("unknown")).not.toMatch(/6\s000/)
  expect(card("empty")).toContain("Стоимость не указана")
  expect(card("empty")).not.toContain("0 ₽")
})

it("семейство иллюстрации не подменяет модель", () => {
  expect(vehicleSilhouette("ГАЗ", "Газель Next", "тент")).toBe("light")
  expect(vehicleSilhouette("КамАЗ", "5490", "тент")).toBe("tractor")
  expect(vehicleSilhouette("КамАЗ", "65115", "бортовая")).toBe("truck")
})

it("карточка автоматически меняет иллюстрацию по данным и сохраняет общий вариант для неизвестной модели", async () => {
  mocks.data.person.brand = "Рено"
  mocks.data.person.model = "Мидлум 220"
  await act(async () => root.render(<FleetDetail kind="vehicle" id="v1" />))
  expect(
    decodeURIComponent(host.querySelector('img[alt="Условная иллюстрация типа машины"]')?.getAttribute("src") ?? "")
  ).toContain("/fleet-thumbs/renault-midlum.webp")
  expect(host.textContent).toContain("20 т")
  mocks.data.person.brand = "Другая"
  mocks.data.person.model = "Неизвестная"
  await act(async () => root.render(<FleetDetail kind="vehicle" id="v1" />))
  expect(
    decodeURIComponent(host.querySelector('img[alt="Условная иллюстрация типа машины"]')?.getAttribute("src") ?? "")
  ).toContain("/fleet-thumbs/truck.webp")
})
