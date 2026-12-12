import { beforeEach, describe, expect, it } from "vitest"
import { POST } from "@/app/api/vehicles/demo/route"
import { DEMO_FEATURE_PREFIX, DEMO_VEHICLES } from "@/lib/fleet/demo-vehicles"
import { matchVehicleArt } from "@/lib/fleet/vehicle-art"
import { createVehicleSchema } from "@/lib/validators"
import { customVehicleFeatures, featuresForSave } from "@/lib/fleet/vehicle-features"
import { memoryDb } from "../__mocks__/prisma-memory"
import { jsonOf, makeRequest, seedWorld, sessionCookie, type World } from "./helpers"

let world: World
let staff: string
beforeEach(async () => {
  world = seedWorld()
  staff = await sessionCookie({ userId: world.adminA, role: "admin", kind: "staff" })
})

async function add(cookie = staff, body?: unknown) {
  return POST(makeRequest("POST", "/api/vehicles/demo", { cookie, body }))
}

describe("тестовый автопарк", () => {
  it("создаёт по одной помеченной машине на модель с допустимыми для редактирования данными", async () => {
    const response = await add(staff, { organizationId: world.orgB })
    expect(response.status).toBe(200)
    expect(await jsonOf(response)).toMatchObject({ success: true, created: 37, skipped: 0 })
    const rows = memoryDb
      .rows("vehicle")
      .filter((row) => row.organizationId === world.orgA && row.plate.startsWith("ТЕСТ-"))
    expect(rows).toHaveLength(DEMO_VEHICLES.length)
    expect(new Set(DEMO_VEHICLES.map((vehicle) => vehicle.plate)).size).toBe(DEMO_VEHICLES.length)
    expect(memoryDb.rows("vehicle").filter((row) => row.organizationId === world.orgB)).toHaveLength(1)
    for (const car of rows) {
      const parsed = createVehicleSchema.safeParse(car)
      expect(parsed.success, `${car.plate}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true)
      expect(matchVehicleArt(car.brand, car.model)).not.toBeNull()
      expect(car.status).toBe("available")
      const markers = customVehicleFeatures(car.features)
      expect(markers.some((value) => value.startsWith(DEMO_FEATURE_PREFIX))).toBe(true)
      expect(featuresForSave([], markers)).toEqual(markers)
    }
  })

  it("повтор, переименование номера и архив не дублируют машины; другую организацию не затрагивает", async () => {
    await add()
    const first = DEMO_VEHICLES[0]
    const row = memoryDb.find("vehicle", (v) => v.organizationId === world.orgA && v.plate === first.plate)!
    row.plate = "ТЕСТ-ИЗМЕНЕН"
    row.archivedAt = new Date()
    const before = memoryDb.rows("vehicle").length
    expect(await jsonOf(await add())).toMatchObject({ created: 0, skipped: 37 })
    expect(memoryDb.rows("vehicle")).toHaveLength(before)
    const secondOrg = await sessionCookie({ userId: world.adminB, role: "admin", kind: "staff" })
    expect(await jsonOf(await add(secondOrg))).toMatchObject({ created: 37, skipped: 0 })
    expect(memoryDb.rows("vehicle").filter((v) => v.organizationId === world.orgB)).toHaveLength(38)
  })

  it("не перезаписывает занятый номер и отказывает без сессии, водителю и сотруднику без организации", async () => {
    const original = memoryDb.find("vehicle", world.vehicleA)!
    original.plate = DEMO_VEHICLES[0].plate
    const response = await add()
    expect(await jsonOf(response)).toMatchObject({ created: 36, skipped: 1 })
    expect(memoryDb.find("vehicle", world.vehicleA)?.brand).toBe(original.brand)
    const count = memoryDb.rows("vehicle").length
    expect((await add("")).status).toBe(401)
    const driver = await sessionCookie({
      userId: world.driverUserA,
      role: "driver",
      kind: "driver",
      driverId: world.driverA,
    })
    expect((await add(driver)).status).toBe(401)
    const noOrg = await sessionCookie({ userId: world.logistNoOrg, role: "logist", kind: "staff" })
    expect((await add(noOrg)).status).toBe(403)
    expect(memoryDb.rows("vehicle")).toHaveLength(count)
  })
})
