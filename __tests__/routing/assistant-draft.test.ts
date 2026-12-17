import { expect, it } from "vitest"
import { assistantDraftKey, readAssistantDraft } from "@/lib/logist-mobile/assistant-draft"
const draft = {
  version: 1,
  savedAt: "2026-11-30T10:00:00Z",
  startCity: "Ярославль",
  vehicleId: "v1",
  maxHours: 72,
  detourKm: 150,
  startRadiusKm: 300,
  keepIds: ["a"],
  excludeIds: ["b"],
  prices: { a: 10000 },
  dispatchUncertain: false,
}
it("сохраняет только допустимый ограниченный формат и отдельный ключ организации и сотрудника", () => {
  expect(readAssistantDraft(JSON.stringify(draft))).toEqual(draft)
  expect(
    readAssistantDraft(JSON.stringify({ ...draft, returnCity: "Москва", returnBy: "2026-12-01T12:00:00.000Z" }))
      ?.returnBy
  ).toBe("2026-12-01T12:00:00.000Z")
  expect(readAssistantDraft(JSON.stringify({ ...draft, returnBy: "2026-02-30T12:00:00Z" }))).toBeNull()
  expect(assistantDraftKey("a", "bc")).not.toBe(assistantDraftKey("ab", "c"))
  expect(assistantDraftKey("a", "u")).not.toBe(assistantDraftKey("b", "u"))
})
it("не восстанавливает повреждённый, противоречивый или чуждый формат", () => {
  expect(readAssistantDraft("{")).toBeNull()
  expect(readAssistantDraft(JSON.stringify({ ...draft, version: 2 }))).toBeNull()
  expect(readAssistantDraft(JSON.stringify({ ...draft, excludeIds: ["a"] }))).toBeNull()
  expect(readAssistantDraft(JSON.stringify({ ...draft, prices: { a: -1 } }))).toBeNull()
  expect(readAssistantDraft(JSON.stringify({ ...draft, prices: { notKept: 1 } }))).toBeNull()
  expect(readAssistantDraft(JSON.stringify({ ...draft, keepIds: ["a", "a"] }))).toBeNull()
  expect(
    readAssistantDraft(JSON.stringify({ ...draft, excludeIds: Array.from({ length: 200 }, (_, i) => `x${i}`) }))
  ).toBeNull()
  expect(readAssistantDraft(JSON.stringify({ ...draft, phone: "+79161234567" }))).toBeNull()
})
