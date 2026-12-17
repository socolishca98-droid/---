// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { useJsonApi } from "@/hooks/use-json-api"

it("обновление в ожидании повтора не зависает и выполняет новый запрос", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ error: "ошибка" }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ value: "свежие данные" }) })
  vi.stubGlobal("fetch", fetchMock)
  const host = document.createElement("div")
  const root = createRoot(host)
  function Example() {
    const state = useJsonApi<{ value: string }>("/api/example")
    return <button onClick={state.reload}>{state.data?.value ?? (state.loading ? "загрузка" : state.error)}</button>
  }
  try {
    await act(async () => root.render(<Example />))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => host.querySelector("button")!.click())
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(host.textContent).toBe("свежие данные")
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})
