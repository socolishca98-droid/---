import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"

test("AST classification covers the current inventory and is conservative about unknown calls", () => {
  execFileSync(process.execPath, ["scripts/contact-classification-v29.mjs", "--check"], { stdio: "pipe" })
  const data = JSON.parse(readFileSync("docs/route-builder-contact-classification-v29.json", "utf8"))
  const inventory = [
    ...readFileSync("docs/route-builder-contact-inventory-v27.md", "utf8").matchAll(
      /^\| `(app\/api\/[^`]+\/route\.ts)`\s*\|\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\|/gm
    ),
  ]
    .map((m) => `${m[1]} ${m[2]}`)
    .sort()
  assert.deepEqual(data.entries.map((e) => `${e.file} ${e.method}`).sort(), inventory)
  assert.equal(new Set(inventory).size, inventory.length)
  assert.equal(data.totals.total, inventory.length)
  for (const entry of data.entries) {
    assert.ok(["test", "exclude"].includes(entry.disposition))
    if (entry.disposition === "exclude")
      assert.ok(!entry.models.length && !entry.externalCalls.length && !entry.unknownCount)
  }
  const pages = [
    ...readFileSync("docs/route-builder-contact-inventory-v27.md", "utf8").matchAll(
      /^- `(app\/(?:[^`]+\/)?page\.tsx)`/gm
    ),
  ]
    .map((match) => match[1])
    .sort()
  assert.deepEqual(data.pageEntries.map((entry) => entry.file).sort(), pages)
  assert.equal(data.pageTotals.total, pages.length)
  for (const entry of data.pageEntries) {
    if (entry.disposition === "exclude")
      assert.ok(!entry.models.length && !entry.externalCalls.length && !entry.unknownCount)
  }
  const orders = data.entries.find((entry) => entry.file === "app/api/orders/route.ts" && entry.method === "GET")
  assert.ok(orders.models.includes("Order") && orders.models.includes("AtiCache"))
  assert.equal(orders.disposition, "test")
})
