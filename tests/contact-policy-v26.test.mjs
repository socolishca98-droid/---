import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"

const { independentOrderContact, baselineOrderContact } = await import("../lib/ati/contact-policy.ts")
const cache = { id: "cache", organizationId: "A", contactPhone: "+7 (912) 345-67-89" }
const row = { organizationId: "A", atiCacheId: "cache", clientContact: "" }
const ctx = { organizationId: "A", linkedCache: cache }
const cases = [
  ["unknown organization", { ...row, clientContact: "Иван" }, { organizationId: "", linkedCache: cache }, null],
  ["different organization", { ...row, organizationId: "B", clientContact: "Иван" }, ctx, null],
  ["not linked", { ...row, atiCacheId: null, clientContact: "8 912 345-67-89" }, ctx, "8 912 345-67-89"],
  ["missing cache", { ...row, clientContact: "Иван" }, { organizationId: "A", linkedCache: null }, null],
  [
    "foreign cache",
    { ...row, clientContact: "Иван" },
    { organizationId: "A", linkedCache: { ...cache, organizationId: "B" } },
    null,
  ],
  [
    "blank cache phone",
    { ...row, clientContact: "Иван" },
    { organizationId: "A", linkedCache: { ...cache, contactPhone: "" } },
    "Иван",
  ],
  ["name", { ...row, clientContact: "Иван" }, ctx, "Иван"],
  ["nickname", { ...row, clientContact: "@ivan" }, ctx, "@ivan"],
  ["email", { ...row, clientContact: "ivan@example.test" }, ctx, "ivan@example.test"],
  ["different phone", { ...row, clientContact: "+7 913 345-67-89" }, ctx, "+7 913 345-67-89"],
  ["matching 8", { ...row, clientContact: "Иван: 8 912 345-67-89" }, ctx, null],
  ["matching extension", { ...row, clientContact: "+7 (912) 345-67-89 доб. 123" }, ctx, null],
  ["multiple numbers", { ...row, clientContact: "+7 913 345-67-89; 8 (912) 345 67 89" }, ctx, null],
  [
    "unparseable cache",
    { ...row, clientContact: "Иван" },
    { organizationId: "A", linkedCache: { ...cache, contactPhone: "нет номера" } },
    "Иван",
  ],
]
for (const [name, order, context, expected] of cases) {
  test(name, () => assert.equal(independentOrderContact(order, context), expected))
}
test("linked Client can preserve but cannot add or replace the baseline value", () => {
  assert.equal(
    baselineOrderContact({ ...row, clientContact: "8 912 345-67-89" }, ctx, "+7 912 345 67 89"),
    "8 912 345-67-89"
  )
  assert.equal(baselineOrderContact({ ...row, clientContact: "" }, ctx, "+7 912 345 67 89"), "")
  assert.equal(baselineOrderContact({ ...row, clientContact: "+7 912 345 67 89" }, ctx, "+7 913 345 67 89"), null)
})

test("linked historical phones are hidden in free text without replacing independent values", async () => {
  const { hideHistoricalContactText } = await import("../lib/ati/contact-policy.ts")
  const orders = [{ organizationId: "A", atiCacheId: "cache" }]
  const caches = new Map([["cache", cache]])
  assert.equal(hideHistoricalContactText("Позвонить 8 (912) 345-67-89", "A", orders, caches), null)
  assert.equal(hideHistoricalContactText('{"phone":"+79123456789"}', "A", orders, caches), null)
  assert.equal(
    hideHistoricalContactText("Позвонить +7 913 345-67-89", "A", orders, caches),
    "Позвонить +7 913 345-67-89"
  )
  assert.equal(hideHistoricalContactText("Важная заметка", "A", orders, new Map()), "Важная заметка")
  assert.equal(hideHistoricalContactText("Позвонить +7 913 345-67-89", "A", orders, new Map()), null)
  assert.equal(hideHistoricalContactText("Позвонить +7 913 345-67-89", "B", orders, caches), null)
})
