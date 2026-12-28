// Seed ONLY the fresh, guarded CI scratch_oldschema. Never print credentials.
import { PrismaClient } from "@prisma/client"
import { hashPassword } from "../lib/auth/password.ts"
import { validateOldSchemaTarget } from "./real-env-oldschema.mjs"
const url = process.env.DATABASE_URL ?? ""
if (!validateOldSchemaTarget(url, process.env) || process.env.DIRECT_URL !== url || !process.env.V16_TEST_PASSWORD)
  throw Error("scratch seed rejected")
const prefix = process.env.V16_FIXTURE_PREFIX
if (!["v16", "v16baseline", "v16flags", "v16probe"].includes(prefix)) throw Error("scratch fixture rejected")
const db = new PrismaClient()
const now = process.env.V16_FIXTURE_NOW ? new Date(process.env.V16_FIXTURE_NOW) : new Date()
if (!Number.isFinite(now.getTime())) throw Error("fixture time rejected")
try {
  const secret = await hashPassword(process.env.V16_TEST_PASSWORD)
  await db.organization.create({ data: { id: `${prefix}-org`, name: "Одноразовая организация v16" } })
  await db.user.create({
    data: {
      id: `${prefix}-user`,
      organizationId: `${prefix}-org`,
      name: "Тестовый логист",
      email: `${prefix}@example.invalid`,
      passwordHash: secret.hash,
      passwordSalt: secret.salt,
      role: "logist",
      status: "active",
    },
  })
  await db.vehicle.create({
    data: {
      id: `${prefix}-vehicle`,
      organizationId: `${prefix}-org`,
      plate: prefix.toUpperCase(),
      type: "тент",
      capacity: 10000,
      volume: 40,
      status: "available",
      fuelConsumptionPer100: 22,
    },
  })
  await db.driver.create({
    data: {
      id: `${prefix}-driver`,
      organizationId: `${prefix}-org`,
      name: "Тестовый водитель",
      phone:
        prefix === "v16"
          ? "79990000016"
          : prefix === "v16baseline"
            ? "79990000026"
            : prefix === "v16flags"
              ? "79990000036"
              : "79990000046",
      vehicleId: `${prefix}-vehicle`,
      status: "available",
    },
  })
  await db.client.create({
    data: {
      id: `${prefix}-client`,
      organizationId: `${prefix}-org`,
      name: "Тестовый клиент",
      nameKey: `${prefix}-client`,
      phone:
        prefix === "v16"
          ? "79990000017"
          : prefix === "v16baseline"
            ? "79990000027"
            : prefix === "v16flags"
              ? "79990000037"
              : "79990000047",
    },
  })
  await db.order.create({
    data: {
      id: `${prefix}-order`,
      organizationId: `${prefix}-org`,
      source: "manual",
      routeFrom: "Ярославль",
      routeTo: "Нижний Новгород",
      distance: 360,
      weight: 4000,
      volume: 15,
      cargoType: "груз",
      price: 75000,
      agreedPrice: 75000,
      priceStatus: "CONFIRMED",
      negotiationStatus: "agreed",
      clientId: `${prefix}-client`,
      clientName: "Тестовый клиент",
      clientContact: "",
      status: "agreed",
      createdAt: now,
      updatedAt: now,
    },
  })
  await db.atiCache.create({
    data: {
      id: `${prefix}-cache`,
      organizationId: `${prefix}-org`,
      atiLoadId: `${prefix}-cache`,
      routeFrom: "Ярославль",
      routeTo: "Нижний Новгород",
      distance: 360,
      weight: 4000,
      volume: 15,
      truckType: "тент",
      price: 75000,
      priceStatus: "CONFIRMED",
      scannedAt: now,
      expiresAt: new Date(now.getTime() + 8 * 86400000),
    },
  })
  await db.fleetSettings.create({
    data: {
      organizationId: `${prefix}-org`,
      baseAddress: "Ярославль",
      baseRegion: "Ярославская область",
      baseLat: 57.626,
      baseLng: 39.884,
      operatingCostPerKm: 20,
    },
  })
  for (const [cityId, name, region, lat, lon] of [
    [76, "Ярославль", "Ярославская область", 57.626, 39.884],
    [52, "Нижний Новгород", "Нижегородская область", 56.3269, 44.0059],
  ])
    await db.atiCity.upsert({
      where: { cityId },
      update: {},
      create: { cityId, name, region, lat, lon, nameKey: name.toLowerCase() },
    })
  console.log("Одноразовые записи созданы")
} finally {
  await db.$disconnect()
}
