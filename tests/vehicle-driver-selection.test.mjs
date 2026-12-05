import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const {
  driverForSelectedVehicle,
  changesFleetAssignment,
} = require("../.test-build/lib/logist-mobile/vehicle-driver-selection.js")
const drivers = [
  { id: "a", vehicleId: "one" },
  { id: "b", vehicleId: "two" },
  { id: "c", vehicleId: null },
]

test("vehicle selection chooses the linked driver, but does not erase a manual choice for an unassigned vehicle", () => {
  assert.equal(driverForSelectedVehicle("one", "c", drivers), "a")
  assert.equal(driverForSelectedVehicle("empty", "c", drivers), "c")
  assert.equal(driverForSelectedVehicle("", "c", drivers), "c")
})

test("warn only when creating a route would change an existing permanent assignment", () => {
  assert.equal(changesFleetAssignment("two", "a", drivers), true)
  assert.equal(changesFleetAssignment("one", "a", drivers), false)
  assert.equal(changesFleetAssignment("two", "c", drivers), false)
  assert.equal(changesFleetAssignment("", "a", drivers), false)
  assert.equal(changesFleetAssignment("two", "", drivers), false)
})
