import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ committed: [] as Record<string, unknown>[], failSecond: false }))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    client: { findMany: async () => [] },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => {
      const staged: Record<string, unknown>[] = []
      const tx = {
        client: {
          create: async ({ data }: { data: Record<string, unknown> }) => {
            if (state.failSecond && staged.length === 1) throw new Error("injected failure")
            staged.push(data)
            return { id: `client-${staged.length}` }
          },
        },
      }
      const result = await work(tx)
      state.committed.push(...staged)
      return result
    },
  },
}))
import { importClients } from "@/lib/clients/service"

beforeEach(() => {
  state.committed = []
  state.failSecond = false
})
const input = {
  organizationId: "org-a",
  text: ["Наименование;Телефон", "ООО Альфа;+79000000001", "ООО Бета;+79000000002"].join("\n"),
}

describe("импорт клиентов в транзакции", () => {
  it("при ошибке второй записи вызывающий получает ошибку и первая не фиксируется", async () => {
    state.failSecond = true
    await expect(importClients(input)).rejects.toThrow("injected failure")
    expect(state.committed).toHaveLength(0)
  })
  it("телефоны и обе карточки записываются одной транзакцией", async () => {
    const result = await importClients(input)
    expect(result.result.created).toBe(2)
    expect(state.committed).toHaveLength(2)
    expect(state.committed[0].phones).toContain("+79000000001")
  })
})
