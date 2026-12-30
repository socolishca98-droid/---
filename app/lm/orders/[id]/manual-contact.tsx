"use client"

import { useEffect, useRef, useState } from "react"

/** Explicit independent input; never prefill from the legacy order contact. */
export function ManualOrderContact({ orderId }: { orderId: string }) {
  const [enabled, setEnabled] = useState(false)
  const [phone, setPhone] = useState<string | null>(null)
  const [input, setInput] = useState("")
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const version = useRef(0)
  const url = `/api/orders/${encodeURIComponent(orderId)}/manual-contact`
  useEffect(() => {
    let controller: AbortController | null = null
    const clear = () => {
      version.current++
      controller?.abort()
      setEnabled(false)
      setPhone(null)
      setInput("")
      setMessage("")
      setBusy(false)
    }
    const load = () => {
      clear()
      controller = new AbortController()
      const current = controller
      void fetch(url, { credentials: "include", cache: "no-store", signal: current.signal })
        .then(async (response) => {
          if (!response.ok) return
          const data: { success?: boolean; phone?: unknown; origin?: unknown } = await response.json()
          if (!current.signal.aborted && data.success === true) {
            setEnabled(true)
            if (data.origin === "MANUAL" && typeof data.phone === "string") setPhone(data.phone)
          }
        })
        .catch(() => {})
    }
    const onVisibility = () => {
      if (document.visibilityState === "visible") load()
      else clear()
    }
    load()
    window.addEventListener("focus", load)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      version.current++
      controller?.abort()
      window.removeEventListener("focus", load)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [url])
  async function save() {
    const current = version.current
    setBusy(true)
    setMessage("")
    try {
      const response = await fetch(url, {
        method: "PUT",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: input }),
      })
      const data: { success?: boolean; phone?: unknown } = await response.json()
      if (current !== version.current) return
      if (!response.ok || !data.success || typeof data.phone !== "string") {
        setMessage("Не удалось сохранить номер. Проверьте ввод.")
        return
      }
      setPhone(data.phone)
      setInput("")
      setMessage("Номер сохранён для заказа.")
    } catch {
      if (current === version.current) setMessage("Не удалось сохранить номер. Попробуйте ещё раз.")
    } finally {
      if (current === version.current) setBusy(false)
    }
  }
  if (!enabled) return null
  return (
    <div className="mt-3 border-t pt-3 text-sm">
      <p className="font-semibold">Независимый контакт заказа</p>
      <p className="text-xs text-muted-foreground">
        Введите номер, который организация вправе хранить. Контакты ATI автоматически не сохраняются.
      </p>
      {phone && (
        <p>
          Сохранённый номер: <a href={`tel:${phone}`}>{phone}</a>
        </p>
      )}
      <label className="block mt-2">
        Новый номер
        <input
          className="block w-full rounded border p-2"
          type="tel"
          value={input}
          onChange={(event) => setInput(event.target.value)}
        />
      </label>
      <button className="mt-2 underline" type="button" disabled={busy || !input.trim()} onClick={() => void save()}>
        Сохранить введённый номер
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  )
}
