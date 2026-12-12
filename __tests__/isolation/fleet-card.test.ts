import { beforeEach, describe, expect, it } from "vitest"
import { GET } from "@/app/api/fleet/card/route"
import { memoryDb } from "../__mocks__/prisma-memory"
import { cid, jsonOf, makeRequest, seedWorld, sessionCookie, type World } from "./helpers"

let world: World
let staff: string
let driverCookie: string
beforeEach(async () => {
  world = seedWorld()
  staff = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
  driverCookie = await sessionCookie({
    userId: world.driverUserA,
    role: "driver",
    kind: "driver",
    driverId: world.driverA,
  })
})
async function card(kind: string, id: string, cookie = staff) {
  const response = await GET(makeRequest("GET", `/api/fleet/card?kind=${kind}&id=${id}`, { cookie }))
  return { response, body: (await jsonOf(response)) as any }
}

describe("карточки машины и водителя", () => {
  it("только сотрудник видит карточку своей организации", async () => {
    expect((await card("vehicle", world.vehicleA, "")).response.status).toBe(401)
    expect((await card("driver", world.driverA, driverCookie)).response.status).toBe(401)
    expect((await card("vehicle", world.vehicleB)).response.status).toBe(404)
    expect((await card("driver", world.driverB)).response.status).toBe(404)
    expect((await card("other", world.vehicleA)).response.status).toBe(400)
  })
  it("показывает рейс и его заказы, расходы и работы, не подменяя водителя текущим закреплением", async () => {
    const previous = cid("former")
    memoryDb.insert("driver", {
      id: previous,
      organizationId: world.orgA,
      name: "Прежний водитель",
      phone: "79990000001",
      status: "available",
    })
    memoryDb.find("route", world.routeA)!.driverId = previous
    memoryDb.find("order", world.orderA)!.routeId = world.routeA
    memoryDb.insert("routeExpense", {
      id: cid("fuel"),
      organizationId: world.orgA,
      routeId: world.routeA,
      amount: 5000,
      type: "fuel",
      spentAt: new Date(),
    })
    memoryDb.insert("routeExpense", {
      id: cid("foreigncost"),
      organizationId: world.orgB,
      routeId: world.routeB,
      amount: 987654,
      type: "fuel",
      spentAt: new Date(),
    })
    const { response, body } = await card("vehicle", world.vehicleA)
    expect(response.status).toBe(200)
    expect(body.routes.map((r: any) => r.id)).toContain(world.routeA)
    expect(body.orders.map((o: any) => o.id)).toContain(world.orderA)
    expect(body.routeDrivers).toContainEqual({ id: previous, name: "Прежний водитель" })
    expect(body.currentDrivers.map((d: any) => d.id)).toContain(world.driverA)
    expect(body.expenses[0].amount).toBe(5000)
    expect(body.maintenance.map((m: any) => m.id)).toContain(world.maintenanceA)
    expect(JSON.stringify(body)).not.toContain("987654")
    expect(JSON.stringify(body)).not.toContain(world.orderB)
    expect(JSON.stringify(body)).not.toContain(world.maintenanceB)
  })
  it("история водителя берётся из рейсов и отдельных назначений, а не из текущей машины", async () => {
    const formerVehicle = cid("formervehicle")
    memoryDb.insert("vehicle", {
      id: formerVehicle,
      organizationId: world.orgA,
      plate: "Б111ББ76",
      type: "truck",
      capacity: 1000,
    })
    memoryDb.find("route", world.routeA)!.vehicleId = formerVehicle
    memoryDb.find("order", world.orderA)!.routeId = world.routeA
    Object.assign(memoryDb.find("order", world.orderA)!, { price: 5000, agreedPrice: 7000, priceStatus: "CONFIRMED" })
    const direct = cid("direct")
    memoryDb.insert("order", {
      id: direct,
      organizationId: world.orgA,
      assignedDriverId: world.driverA,
      routeId: null,
      routeFrom: "А",
      routeTo: "Б",
      status: "agreed",
      cargoType: "Груз",
      source: "manual",
      clientContact: "",
      weight: 1,
      distance: 1,
    })
    const { body } = await card("driver", world.driverA)
    expect(body.currentVehicle.id).toBe(world.vehicleA)
    expect(body.routeVehicles).toContainEqual({ id: formerVehicle, plate: "Б111ББ76" })
    expect(body.orders.map((o: any) => o.id)).toEqual(expect.arrayContaining([world.orderA, direct]))
    expect(body.orders.find((o: any) => o.id === world.orderA)).toMatchObject({
      price: 5000,
      agreedPrice: 7000,
      priceStatus: "CONFIRMED",
    })
    expect(body.expenses).toEqual([])
    expect(JSON.stringify(body)).not.toContain(world.orderB)
  })
})
