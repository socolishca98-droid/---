import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
const { parsePlanRequest } = await import("../lib/routing/api.ts")
const now = new Date("2026-10-22T12:55:00.000Z")
test("absent selectedIds remains undefined", () => assert.equal(parsePlanRequest({}, now).selectedIds, undefined))
test("empty selectedIds remains []", () => assert.deepEqual(parsePlanRequest({ selectedIds: [] }, now).selectedIds, []))
test("loadPool constructs in:[] for both databases, not an unrestricted query", () => {
  const src = readFileSync("lib/routing/service.ts", "utf8")
  assert.match(src, /atiLoadId: \{\s*\.\.\.\(selectedIds \? \{ in: selectedIds \}/)
  assert.match(src, /id: \{\s*\.\.\.\(selectedIds \? \{ in: selectedIds \}/)
  assert.equal(Boolean([]), true)
})
