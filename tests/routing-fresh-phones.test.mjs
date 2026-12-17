import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
const require = createRequire(import.meta.url)
const { phonesForRoute } = require("../.test-build/lib/routing/fresh-phones.js")
const row = (phone, time) => ({ id: "cargo", contactPhone: phone, scannedAt: time })
const old = "2026-11-01T10:00:00Z",
  latest = "2026-11-01T11:00:00Z"
test("new observation masks the old opened phone if contact was invalidated", () => {
  const result = phonesForRoute([row("+79160000001", old)], [row(null, latest)], { cargo: "+79160000001" })
  assert.equal(result.cargo, "")
})
test("new valid phone is used; old data does not override an explicit opening", () => {
  assert.equal(phonesForRoute([row("+79160000001", old)], [row("+79160000002", latest)], {}).cargo, "+79160000002")
  assert.equal(
    phonesForRoute([row(null, latest)], [row("+79160000001", old)], { cargo: "+79160000002" }).cargo,
    "+79160000002"
  )
  assert.equal(phonesForRoute([row(null, old)], [row(null, old)], { cargo: "+79160000002" }).cargo, "+79160000002")
})

test("a newly opened phone overrides the snapshot it was requested for, but not a later scan", () => {
  const route = [row("+79160000001", old)]
  const opened = { cargo: "+79160000003" }
  assert.equal(phonesForRoute(route, [row(null, latest)], opened, { cargo: latest }).cargo, opened.cargo)
  assert.equal(phonesForRoute(route, [row(null, "2026-11-01T12:00:00Z")], opened, { cargo: latest }).cargo, "")
  assert.equal(phonesForRoute([row(null, latest)], [row(null, latest)], opened, { cargo: old }).cargo, "")
})
