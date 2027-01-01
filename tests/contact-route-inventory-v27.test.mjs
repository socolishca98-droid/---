import test from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"

function routes(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name)
    return entry.isDirectory() ? routes(file) : /^route\.(?:ts|tsx|js|jsx)$/.test(entry.name) ? [file] : []
  })
}

test("v27 contact inventory records each route file and its directly exported HTTP methods", () => {
  const inventory = readFileSync("docs/route-builder-contact-inventory-v27.md", "utf8")
  const documented = [
    ...inventory.matchAll(
      /^\| `(app\/api\/[^`]+\/route\.(?:ts|tsx|js|jsx))`\s*\|\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\|/gm
    ),
  ].map((match) => `${match[1]} ${match[2]}`)
  const actual = routes("app/api").flatMap((file) => {
    const text = readFileSync(file, "utf8")
    const methods = [
      ...text.matchAll(/export\s+(?:async\s+function|const|function)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g),
    ].map((match) => `${file} ${match[1]}`)
    assert.ok(methods.length, `${file}: no direct HTTP method recorded; review exports and inventory`)
    return methods
  })
  assert.equal(new Set(documented).size, documented.length, "duplicate inventory rows")
  assert.deepEqual(documented.sort(), actual.sort())
})
