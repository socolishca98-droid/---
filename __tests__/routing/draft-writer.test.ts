import { expect, it, vi } from "vitest"
import { DraftWriter } from "@/lib/logist-mobile/draft-writer"

it("сохраняет по порядку с последней версией и не теряет изменения во время запроса", async () => {
  let release!: (value: { ok: true; revision: string }) => void
  const calls: unknown[] = []
  const write = vi.fn((value: string | null, rev: string | null) => {
    calls.push([value, rev])
    if (calls.length === 1)
      return new Promise<{ ok: true; revision: string }>((resolve) => {
        release = resolve
      })
    return Promise.resolve({ ok: true as const, revision: "v2" })
  })
  const writer = new DraftWriter<string>(null, write, () => {})
  const first = writer.enqueue("first")
  const second = writer.enqueue("second")
  const last = writer.enqueue("last")
  release({ ok: true, revision: "v1" })
  expect(await Promise.all([first, second, last])).toEqual([true, true, true])
  expect(calls).toEqual([
    ["first", null],
    ["last", "v1"],
  ])
})
it("конфликт останавливает запись и не переписывает другую вкладку", async () => {
  const notify = vi.fn()
  const write = vi.fn(async () => ({ ok: false as const, conflict: true, message: "conflict" }))
  const writer = new DraftWriter<string>("old", write, notify)
  expect(await writer.enqueue("mine")).toBe(false)
  expect(await writer.enqueue("more")).toBe(false)
  expect(write).toHaveBeenCalledTimes(1)
  expect(notify).toHaveBeenCalledWith("conflict", "conflict")
})
