"use client"
import { useEffect, useRef, useState } from "react"
import type { CsvIssue, CsvWarning, ManualImportLoad } from "@/lib/import/orders-csv"

type Reply = {
  enabled?: boolean
  ok?: boolean
  stored?: boolean
  accepted?: ManualImportLoad[]
  rejected?: CsvIssue[]
  warnings?: CsvWarning[]
  maxBytes?: number
  message?: string
}
export function ManualImportPanel({
  scope,
  onChange,
}: {
  scope: string
  onChange: (loads: ManualImportLoad[]) => void
}) {
  const [enabled, setEnabled] = useState(false),
    [stored, setStored] = useState(false),
    [maxBytes, setMaxBytes] = useState(0)
  const [accepted, setAccepted] = useState<ManualImportLoad[]>([]),
    [rejected, setRejected] = useState<CsvIssue[]>([]),
    [warnings, setWarnings] = useState<CsvWarning[]>([])
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("")
  const [lastAccepted, setLastAccepted] = useState<number | null>(null)
  const generation = useRef(0)
  useEffect(() => {
    generation.current++
    setBusy(false)
    const controller = new AbortController()
    setEnabled(false)
    setAccepted([])
    setRejected([])
    setWarnings([])
    setLastAccepted(null)
    setError("")
    onChange([])
    if (!scope) return () => controller.abort()
    void fetch("/api/logist/routing/manual-import", {
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const data: Reply = await response.json()
        if (controller.signal.aborted) return
        if (!response.ok || !data.enabled) {
          setEnabled(false)
          return
        }
        setEnabled(true)
        setStored(data.stored === true)
        setMaxBytes(data.maxBytes ?? 0)
        const loads = Array.isArray(data.accepted) ? data.accepted : []
        setAccepted(loads)
        onChange(loads)
      })
      .catch(() => {
        if (!controller.signal.aborted) setEnabled(false)
      })
    return () => controller.abort()
  }, [scope, onChange])
  async function upload(file: File | undefined) {
    if (!file) return
    if (maxBytes && file.size > maxBytes) {
      setError("Файл превышает допустимый размер")
      return
    }
    const version = generation.current
    setBusy(true)
    setError("")
    try {
      const response = await fetch("/api/logist/routing/manual-import", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "text/csv" },
        body: await file.arrayBuffer(),
      })
      const data: Reply = await response.json()
      if (version !== generation.current) return
      if (!response.ok || !data.ok) throw Error(data.message || "Не удалось загрузить файл")
      let loads = Array.isArray(data.accepted) ? data.accepted : []
      setLastAccepted(loads.length)
      setRejected(data.rejected ?? [])
      setWarnings(data.warnings ?? [])
      setStored(data.stored === true)
      if (data.stored === true) {
        const refreshed = await fetch("/api/logist/routing/manual-import", {
          credentials: "include",
          cache: "no-store",
        })
        const current: Reply = await refreshed.json()
        if (version !== generation.current) return
        if (!refreshed.ok || !current.enabled || !Array.isArray(current.accepted)) {
          setAccepted([])
          onChange([])
          throw Error("Заявки сохранены, но не удалось обновить набор")
        }
        loads = current.accepted
      }
      setAccepted(loads)
      onChange(loads)
    } catch (e) {
      if (version === generation.current) setError(e instanceof Error ? e.message : "Не удалось загрузить файл")
    } finally {
      if (version === generation.current) setBusy(false)
    }
  }
  async function clear() {
    const version = generation.current
    setBusy(true)
    setError("")
    try {
      const response = await fetch("/api/logist/routing/manual-import", {
        method: "DELETE",
        credentials: "include",
        cache: "no-store",
      })
      if (version !== generation.current) return
      if (!response.ok) throw Error("Не удалось удалить набор")
      setAccepted([])
      setRejected([])
      setWarnings([])
      setLastAccepted(null)
      onChange([])
    } catch (e) {
      if (version === generation.current) setError(e instanceof Error ? e.message : "Не удалось удалить набор")
    } finally {
      if (version === generation.current) setBusy(false)
    }
  }
  if (!enabled) return null
  return (
    <section className="m-3 rounded-lg border p-3" aria-label="Загрузить заявки">
      <h2 className="font-semibold">Загрузить заявки</h2>
      <p className="text-sm">
        CSV UTF-8: откуда, куда, начало погрузки, вес или объём.{" "}
        <a className="underline" href="/examples/orders-sample.csv" download>
          Скачать пример
        </a>
        .
      </p>
      <label className="block mt-2">
        Файл CSV{" "}
        <input
          type="file"
          accept=".csv,text/csv"
          disabled={busy}
          onChange={(e) => {
            void upload(e.target.files?.[0])
            e.currentTarget.value = ""
          }}
        />
      </label>
      <p role="status">
        Принято: {lastAccepted ?? accepted.length} · В наборе: {accepted.length} · Отклонено:{" "}
        {new Set(rejected.map((x) => x.строка)).size} · Предупреждений: {warnings.length}.{" "}
        {stored ? "Сохранено организацией до истечения TTL." : "Только на этом экране до закрытия."}
      </p>
      {error && <p role="alert">{error}</p>}
      {rejected.length > 0 && (
        <ul>
          {rejected.map((item, i) => (
            <li key={i}>
              Строка {item.строка}, {item.поле}: {item.причина}
            </li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul>
          {warnings.map((item, i) => (
            <li key={i}>{item.reason}</li>
          ))}
        </ul>
      )}
      {accepted.map((load) => (
        <div className="rounded border p-2 mt-2" key={load.id}>
          <strong>Свой заказ</strong> · {load.routeFrom} → {load.routeTo} ·{" "}
          {load.price === null ? "ставка не указана" : `${load.price} ₽`}
        </div>
      ))}
      {(accepted.length > 0 || rejected.length > 0) && (
        <button type="button" disabled={busy} onClick={() => void clear()}>
          Удалить набор
        </button>
      )}
    </section>
  )
}
