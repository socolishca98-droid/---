import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
const require = createRequire(import.meta.url)
const { cacheContactIdentity } = require("../.test-build/lib/ati/cache-contact-identity.js")

test("при смене фирмы телефон прежней компании сбрасывается", () => {
  assert.deepEqual(cacheContactIdentity("old", 4, "new", 4), { firmId: "new", contactChanged: true })
})
test("смена контакта сбрасывает телефон, в том числе на общей бирже без ID", () => {
  assert.equal(cacheContactIdentity("a", 4, "a", null).contactChanged, true)
  assert.equal(cacheContactIdentity("a", 4, "a", 5).contactChanged, true)
  assert.equal(cacheContactIdentity("a", 0, "a", 0).contactChanged, false)
  assert.equal(cacheContactIdentity("a", "bad-id", "a", null).contactChanged, true)
})
test("отсутствие нового ID фирмы не приписывает чужую компанию", () => {
  assert.deepEqual(cacheContactIdentity("a", null, null, null), { firmId: "a", contactChanged: false })
  assert.deepEqual(cacheContactIdentity(null, null, 42, null), { firmId: "42", contactChanged: true })
})
