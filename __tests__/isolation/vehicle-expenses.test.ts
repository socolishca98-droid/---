import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { prisma } from "@/lib/prisma"
import { GET as staffGet, POST as staffPost, PATCH as staffPatch } from "@/app/api/fleet/vehicle-expenses/route"
import { GET as driverGet, POST as driverPost } from "@/app/api/m/vehicle-expenses/route"
import { DELETE as deleteVehicle } from "@/app/api/vehicles/[id]/route"
import { memoryDb } from "../__mocks__/prisma-memory"
import { cid, jsonOf, makeRequest, routeContext, seedWorld, sessionCookie, type World } from "./helpers"
let world: World
let staff: string
let driver: string
const expense = {
  clientId: "12345678-1234-4123-8123-123456789abc",
  type: "materials",
  amount: 1250,
  spentAt: "2026-11-29",
  note: "Фильтр",
}
beforeEach(async () => {
  world = seedWorld()
  staff = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
  driver = await sessionCookie({ userId: world.driverUserA, role: "driver", kind: "driver", driverId: world.driverA })
})
afterEach(() => vi.restoreAllMocks())
const staffUrl = (id: string) => `/api/fleet/vehicle-expenses?vehicleId=${id}`
describe("расходы машины вне рейса", () => {
  it("сотрудник может записать только свою машину; подмена организации и полей запрещена", async () => {
    expect(
      (await staffPost(makeRequest("POST", staffUrl(world.vehicleB), { cookie: staff, body: expense }))).status
    ).toBe(404)
    expect(
      (await staffPost(makeRequest("POST", staffUrl(world.vehicleA), { cookie: driver, body: expense }))).status
    ).toBe(401)
    expect(
      (
        await staffPost(
          makeRequest("POST", staffUrl(world.vehicleA), {
            cookie: staff,
            body: { ...expense, organizationId: world.orgB },
          })
        )
      ).status
    ).toBe(400)
    const res = await staffPost(makeRequest("POST", staffUrl(world.vehicleA), { cookie: staff, body: expense }))
    expect(res.status).toBe(201)
    const rows = memoryDb.rows("vehicleExpense")
    expect(
      (await staffPost(makeRequest("POST", staffUrl(world.vehicleA), { cookie: staff, body: expense }))).status
    ).toBe(201)
    expect(
      (
        await staffPost(
          makeRequest("POST", staffUrl(world.vehicleA), { cookie: staff, body: { ...expense, amount: 999 } })
        )
      ).status
    ).toBe(409)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      organizationId: world.orgA,
      vehicleId: world.vehicleA,
      createdById: world.adminA,
      amount: 1250,
    })
    expect(new Date(rows[0].spentAt).toISOString()).toBe("2026-11-29T12:00:00.000Z")
    expect(memoryDb.rows("routeExpense")).toHaveLength(0)
  })
  it("водитель записывает только закреплённую машину и видит только свои записи", async () => {
    const url = "/api/m/vehicle-expenses"
    const foreign = { ...expense, expectedVehicleId: world.vehicleB }
    expect((await driverPost(makeRequest("POST", url, { cookie: driver, body: foreign }))).status).toBe(409)
    expect(
      (
        await driverPost(
          makeRequest("POST", url, {
            cookie: driver,
            body: { ...expense, expectedVehicleId: world.vehicleA, vehicleId: world.vehicleB },
          })
        )
      ).status
    ).toBe(400)
    const res = await driverPost(
      makeRequest("POST", url, { cookie: driver, body: { ...expense, expectedVehicleId: world.vehicleA } })
    )
    expect(res.status).toBe(201)
    await staffPost(
      makeRequest("POST", staffUrl(world.vehicleA), {
        cookie: staff,
        body: { ...expense, clientId: "12345678-1234-4123-8123-123456789abd", note: "Штаб" },
      })
    )
    const list = await jsonOf(await driverGet(makeRequest("GET", url, { cookie: driver })))
    expect(list.expenses).toHaveLength(1)
    expect(list.expenses[0].note).toBe("Фильтр")
    const all = await jsonOf(await staffGet(makeRequest("GET", staffUrl(world.vehicleA), { cookie: staff })))
    expect(all.expenses).toHaveLength(2)
    memoryDb.find("driver", world.driverA)!.vehicleId = null
    expect(
      (
        await driverPost(
          makeRequest("POST", url, { cookie: driver, body: { ...expense, expectedVehicleId: world.vehicleA } })
        )
      ).status
    ).toBe(409)
  })
  it("при переназначении между проверкой и блокировкой не записывает расход и не перезаписывает водителя", async () => {
    const delegate = prisma.driver
    const update = delegate.updateMany.bind(delegate)
    const spy = vi.spyOn(delegate, "updateMany").mockImplementationOnce((args) => {
      const current = memoryDb.find("driver", world.driverA)!
      current.vehicleId = world.vehicleB
      current.updatedAt = new Date(current.updatedAt.getTime() + 1000)
      return update(args)
    })
    const response = await driverPost(
      makeRequest("POST", "/api/m/vehicle-expenses", {
        cookie: driver,
        body: { ...expense, expectedVehicleId: world.vehicleA },
      })
    )
    expect(response.status).toBe(409)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(memoryDb.find("driver", world.driverA)!.vehicleId).toBe(world.vehicleB)
    expect(memoryDb.rows("vehicleExpense")).toHaveLength(0)
  })
  it("сохранение расхода не меняет время обновления карточки водителя", async () => {
    const before = memoryDb.find("driver", world.driverA)!.updatedAt
    const response = await driverPost(
      makeRequest("POST", "/api/m/vehicle-expenses", {
        cookie: driver,
        body: { ...expense, expectedVehicleId: world.vehicleA },
      })
    )
    expect(response.status).toBe(201)
    expect(memoryDb.find("driver", world.driverA)!.updatedAt).toEqual(before)
  })
  it("при изменении других данных водителя до блокировки безопасно просит повторить", async () => {
    const delegate = prisma.driver
    const update = delegate.updateMany.bind(delegate)
    vi.spyOn(delegate, "updateMany").mockImplementationOnce((args) => {
      const current = memoryDb.find("driver", world.driverA)!
      current.updatedAt = new Date(current.updatedAt.getTime() + 1000)
      return update(args)
    })
    const response = await driverPost(
      makeRequest("POST", "/api/m/vehicle-expenses", {
        cookie: driver,
        body: { ...expense, expectedVehicleId: world.vehicleA },
      })
    )
    expect(response.status).toBe(409)
    expect(memoryDb.rows("vehicleExpense")).toHaveLength(0)
  })
  it("сотрудник аннулирует ошибку с причиной, запись остаётся в истории", async () => {
    const created = await jsonOf(
      await staffPost(makeRequest("POST", staffUrl(world.vehicleA), { cookie: staff, body: expense }))
    )
    const body = { id: created.expense.id, reason: "Дубль" }
    expect((await staffPatch(makeRequest("PATCH", staffUrl(world.vehicleA), { cookie: driver, body }))).status).toBe(
      401
    )
    expect((await staffPatch(makeRequest("PATCH", staffUrl(world.vehicleB), { cookie: staff, body }))).status).toBe(404)
    expect(
      (
        await staffPatch(
          makeRequest("PATCH", staffUrl(world.vehicleA), { cookie: staff, body: { ...body, reason: "" } })
        )
      ).status
    ).toBe(400)
    expect((await staffPatch(makeRequest("PATCH", staffUrl(world.vehicleA), { cookie: staff, body }))).status).toBe(200)
    const item = memoryDb.find("vehicleExpense", body.id)!
    expect(item).toMatchObject({ voidReason: "Дубль", voidedById: world.adminA })
    expect(item.voidedAt).toBeInstanceOf(Date)
    expect(
      (await staffPost(makeRequest("POST", staffUrl(world.vehicleA), { cookie: staff, body: expense }))).status
    ).toBe(409)
  })

  it("машина с одними только расходами архивируется, а не удаляется", async () => {
    const id = cid("expense-only")
    memoryDb.insert("vehicle", {
      id,
      organizationId: world.orgA,
      plate: "Т123ТТ76",
      type: "Тент",
      capacity: 1000,
      archivedAt: null,
    })
    expect((await staffPost(makeRequest("POST", staffUrl(id), { cookie: staff, body: expense }))).status).toBe(201)
    const response = await deleteVehicle(
      makeRequest("DELETE", `/api/vehicles/${id}`, { cookie: staff }),
      routeContext({ id })
    )
    expect(response.status).toBe(200)
    expect((await jsonOf(response)).archived).toBe(true)
    expect(memoryDb.find("vehicle", id)?.archivedAt).toBeInstanceOf(Date)
    expect(memoryDb.rows("vehicleExpense")).toHaveLength(1)
  })

  it("архивация между проверкой и записью не создаёт расход сотрудника", async () => {
    const delegate = prisma.vehicle
    const update = delegate.updateMany.bind(delegate)
    vi.spyOn(delegate, "updateMany").mockImplementationOnce((args) => {
      const vehicle = memoryDb.find("vehicle", world.vehicleA)!
      vehicle.archivedAt = new Date()
      return update(args)
    })
    const response = await staffPost(makeRequest("POST", staffUrl(world.vehicleA), { cookie: staff, body: expense }))
    expect(response.status).toBe(409)
    expect((await jsonOf(response)).error).toContain("архивирована")
    expect(memoryDb.rows("vehicleExpense")).toHaveLength(0)
  })
  it("расход, появившийся до блокировки машины, переводит удаление в архивирование", async () => {
    const id = cid("expense-race")
    memoryDb.insert("vehicle", {
      id,
      organizationId: world.orgA,
      plate: "В555ВВ76",
      type: "тент",
      capacity: 1000,
      archivedAt: null,
    })
    const delegate = prisma.vehicle
    const update = delegate.updateMany.bind(delegate)
    vi.spyOn(delegate, "updateMany").mockImplementationOnce((args) => {
      memoryDb.insert("vehicleExpense", {
        id: cid("racing-expense"),
        organizationId: world.orgA,
        vehicleId: id,
        type: "materials",
        amount: 500,
        spentAt: new Date(),
        createdById: world.adminA,
        clientId: expense.clientId,
      })
      return update(args)
    })
    const response = await deleteVehicle(
      makeRequest("DELETE", `/api/vehicles/${id}`, { cookie: staff }),
      routeContext({ id })
    )
    expect(response.status).toBe(200)
    expect((await jsonOf(response)).archived).toBe(true)
    expect(memoryDb.find("vehicle", id)?.archivedAt).toBeInstanceOf(Date)
    expect(memoryDb.rows("vehicleExpense")).toHaveLength(1)
  })
  it("удаляет машину без истории и очищает закрепление и кэш водителя", async () => {
    const id = cid("empty-vehicle")
    memoryDb.insert("vehicle", {
      id,
      organizationId: world.orgA,
      plate: "Х777ХХ76",
      type: "тент",
      capacity: 1000,
      archivedAt: null,
    })
    const row = memoryDb.find("driver", world.driverA)!
    row.vehicleId = id
    row.vehiclePlate = "Х777ХХ76"
    row.vehicleType = "тент"
    const response = await deleteVehicle(
      makeRequest("DELETE", `/api/vehicles/${id}`, { cookie: staff }),
      routeContext({ id })
    )
    expect(response.status).toBe(200)
    expect(memoryDb.find("vehicle", id)).toBeUndefined()
    expect(row).toMatchObject({ vehicleId: null, vehiclePlate: null, vehicleType: null })
  })
  it("не принимает неверные даты и суммы и не разрешает новые затраты на архивную машину", async () => {
    for (const payload of [
      { ...expense, spentAt: "2026-02-30" },
      { ...expense, amount: 0 },
      { ...expense, amount: 1.5 },
    ]) {
      expect(
        (await staffPost(makeRequest("POST", staffUrl(world.vehicleA), { cookie: staff, body: payload }))).status
      ).toBe(400)
    }
    memoryDb.find("vehicle", world.vehicleA)!.archivedAt = new Date()
    expect(
      (await staffPost(makeRequest("POST", staffUrl(world.vehicleA), { cookie: staff, body: expense }))).status
    ).toBe(409)
    expect(memoryDb.rows("vehicleExpense")).toHaveLength(0)
  })
})
