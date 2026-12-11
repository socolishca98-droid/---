// Destructive isolated CI fixture. Never connect to a real database.
const assert = require("node:assert/strict")
const { spawnSync } = require("node:child_process")
const test = require("node:test")
const { prisma } = require("../../lib/prisma")
const { saveVehicleExpense } = require("../../lib/fleet/save-vehicle-expense")

const url = new URL(process.env.DATABASE_URL || "postgresql://invalid/invalid")
if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== "/ledger_ci") {
  throw new Error("Run only against the isolated local ledger_ci database")
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
function deferred() {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}
const values = { type: "materials", amount: 500, spentAt: new Date("2026-11-29T12:00:00Z"), note: null }
const base = {
  organizationId: "fleet-org",
  vehicleId: "fleet-v",
  driverId: "fleet-d",
  userId: "driver-user",
  clientId: "12345678-1234-4123-8123-123456789abc",
  values,
  receipt: null,
}

test("real PostgreSQL and Prisma: vehicle migration, assignment and archive races", async () => {
  try {
    await prisma.$executeRawUnsafe('CREATE TABLE "Organization" ("id" TEXT PRIMARY KEY)')
    await prisma.$executeRawUnsafe(
      'CREATE TABLE "Vehicle" ("id" TEXT PRIMARY KEY, "organizationId" TEXT, "archivedAt" TIMESTAMP(3), "updatedAt" TIMESTAMP(3) NOT NULL)'
    )
    await prisma.$executeRawUnsafe(
      'CREATE TABLE "Driver" ("id" TEXT PRIMARY KEY, "organizationId" TEXT, "vehicleId" TEXT, "archivedAt" TIMESTAMP(3), "updatedAt" TIMESTAMP(3) NOT NULL)'
    )
    const migrate = () =>
      spawnSync(process.execPath, ["scripts/deploy-vehicle-expenses.mjs"], {
        env: { ...process.env, VERCEL_ENV: "production" },
        encoding: "utf8",
      })
    for (let i = 0; i < 2; i++) {
      const result = migrate()
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
    }
    await prisma.$executeRaw`INSERT INTO "Organization" VALUES ('fleet-org')`
    await prisma.$executeRaw`INSERT INTO "Vehicle" VALUES ('fleet-v', 'fleet-org', NULL, '2026-11-01')`
    await prisma.$executeRaw`INSERT INTO "Driver" VALUES ('fleet-d', 'fleet-org', 'fleet-v', NULL, '2026-11-01')`
    const first = await saveVehicleExpense(base)
    assert.equal(first.conflict, false)
    assert.equal(first.vehicleChanged, false)
    assert.equal((await saveVehicleExpense(base)).expense.id, first.expense.id)
    assert.equal((await saveVehicleExpense({ ...base, values: { ...values, amount: 600 } })).conflict, true)
    const before = await prisma.driver.findFirst({ where: { id: "fleet-d" }, select: { updatedAt: true } })
    assert.equal(before.updatedAt.toISOString(), "2026-11-01T00:00:00.000Z")
    // Hold an assignment open: the expense must wait, then observe the changed vehicle.
    const locked = deferred(),
      release = deferred()
    const assignment = prisma.$transaction(async (tx) => {
      await tx.driver.updateMany({ where: { id: "fleet-d" }, data: { vehicleId: null } })
      locked.resolve()
      await release.promise
    })
    await locked.promise
    let settled = false
    const raced = saveVehicleExpense({ ...base, clientId: "12345678-1234-4123-8123-123456789abd" }).then((result) => {
      settled = true
      return result
    })
    await sleep(100)
    assert.equal(settled, false)
    release.resolve()
    await assignment
    assert.equal((await raced).vehicleChanged, true)
    assert.equal(await prisma.vehicleExpense.count(), 1)
    // Hold the vehicle row while archiving: staff expense waits then must refuse the archived vehicle.
    const held = deferred(),
      releaseArchive = deferred()
    const archive = prisma.$transaction(async (tx) => {
      await tx.vehicle.updateMany({ where: { id: "fleet-v" }, data: { archivedAt: new Date() } })
      held.resolve()
      await releaseArchive.promise
    })
    await held.promise
    settled = false
    const afterArchive = saveVehicleExpense({
      ...base,
      driverId: undefined,
      clientId: "12345678-1234-4123-8123-123456789abe",
    }).then((result) => {
      settled = true
      return result
    })
    await sleep(100)
    assert.equal(settled, false)
    releaseArchive.resolve()
    await archive
    assert.equal((await afterArchive).vehicleChanged, true)
    assert.equal(await prisma.vehicleExpense.count(), 1)
    await assert.rejects(prisma.vehicle.deleteMany({ where: { id: "fleet-v" } }))
  } finally {
    await prisma.$disconnect()
  }
})
