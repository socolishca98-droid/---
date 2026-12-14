import { describe, expect, it } from "vitest"
import { routeCrewConflict } from "@/lib/routes/crew-conflict"

describe("конфликт машины или водителя в открытом рейсе", () => {
  it("распознаёт Prisma P2002 по полю или по имени индекса", () => {
    expect(routeCrewConflict({ code: "P2002", meta: { target: ["vehicleId"] } })).toBe("vehicle")
    expect(routeCrewConflict({ code: "P2002", meta: { target: "Route_one_open_driver" } })).toBe("driver")
  })
  it("не прячет другие ошибки под занятость экипажа", () => {
    expect(routeCrewConflict({ code: "P2002", meta: { target: ["organizationId", "atiCacheId"] } })).toBeNull()
    expect(routeCrewConflict({ code: "P2021", meta: { target: "vehicleId" } })).toBeNull()
    expect(routeCrewConflict(null)).toBeNull()
  })
})
