"use client"

import { useCallback, useEffect, useState } from "react"
import { VEHICLE_EXPENSE_TYPES } from "@/lib/fleet/vehicle-expense"

type Expense = {
  id: string
  type: string
  amount: number
  spentAt: string
  note: string | null
  voidedAt: string | null
  voidReason: string | null
  hasReceipt: boolean
}
type Data = { expenses: Expense[]; truncated: boolean; vehicle?: { id: string; plate: string } }
function localToday() {
  const date = new Date()
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-")
}
async function prepareReceiptForUpload(file: File): Promise<File> {
  if (file.size <= 2 * 1024 * 1024) return file
  if (typeof createImageBitmap !== "function") throw new Error("Сожмите фото до 2 МБ и выберите снова.")
  const image = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 2400 / image.width, 2400 / image.height)
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("Не удалось сжать фото. Выберите файл до 2 МБ.")
    ctx.fillStyle = "white"
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.85, 0.7, 0.5]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality))
      if (blob && blob.size <= 2 * 1024 * 1024) return new File([blob], "receipt.jpg", { type: "image/jpeg" })
    }
    throw new Error("Не удалось сжать фото до 2 МБ.")
  } finally {
    image.close()
  }
}
async function encodeReceipt(file: File) {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error("Не удалось прочитать фото чека."))
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(file)
  })
  return { mime: file.type, data: dataUrl.slice(dataUrl.indexOf(",") + 1) }
}
export function VehicleExpensePanel({ vehicleId }: { vehicleId?: string }) {
  const driverMode = !vehicleId
  const url = driverMode
    ? "/api/m/vehicle-expenses"
    : `/api/fleet/vehicle-expenses?vehicleId=${encodeURIComponent(vehicleId)}`
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const [ocrBusy, setOcrBusy] = useState(false)
  const [ocrMessage, setOcrMessage] = useState("")
  const [receiptFile, setReceiptFile] = useState<File | null>(null)
  const [clientId, setClientId] = useState("")
  const [open, setOpen] = useState(false)
  const [type, setType] = useState("materials")
  const [amount, setAmount] = useState("")
  const [spentAt, setSpentAt] = useState(localToday)
  const [note, setNote] = useState("")
  const [voidId, setVoidId] = useState("")
  const [voidReason, setVoidReason] = useState("")
  const load = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: "no-store" })
      const result = await res.json()
      if (!res.ok || !result.success) throw new Error(result.error || "Не удалось загрузить расходы")
      setData(result)
      setError("")
    } catch (e) {
      setData(null)
      setError(e instanceof Error ? e.message : "Ошибка сети")
    }
  }, [url])
  useEffect(() => {
    void load()
  }, [load])
  async function recognizeReceipt(file: File) {
    if (ocrBusy || busy) return
    setReceiptFile(null)
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 12 * 1024 * 1024) {
      setOcrMessage("Выберите JPEG, PNG или WebP размером не более 12 МБ; данные можно ввести вручную.")
      return
    }
    setOcrBusy(true)
    setOcrMessage("")
    try {
      const prepared = await prepareReceiptForUpload(file)
      setReceiptFile(prepared)
      const response = await fetch("/api/vehicle-receipt/recognize", {
        method: "POST",
        headers: { "Content-Type": prepared.type },
        body: prepared,
      })
      const result = await response.json()
      if (!response.ok || !result.success) throw new Error(result.error || "Не удалось распознать чек.")
      const receipt = result.receipt
      const hasAmount = Number.isInteger(receipt?.total) && receipt.total > 0 && receipt.total <= 10_000_000
      if (hasAmount) setAmount(String(receipt.total))
      if (typeof receipt?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(receipt.date)) {
        const day = new Date(`${receipt.date}T12:00:00Z`)
        if (!Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === receipt.date) setSpentAt(receipt.date)
      }
      const vendor = typeof receipt?.vendor === "string" ? receipt.vendor.trim().slice(0, 120) : ""
      const warnings = Array.isArray(receipt?.warnings)
        ? receipt.warnings.filter((w: unknown): w is string => typeof w === "string").slice(0, 3)
        : []
      setOcrMessage(
        [
          hasAmount
            ? "Данные предложены — обязательно проверьте сумму и дату."
            : "Сумма не найдена или вне допустимого диапазона — проверьте её вручную.",
          vendor ? `Организация на чеке: ${vendor}.` : "",
          ...warnings,
          "Фото будет прикреплено после сохранения расхода.",
        ]
          .filter(Boolean)
          .join(" ")
      )
    } catch (error) {
      setOcrMessage(
        `${error instanceof Error ? error.message : "Ошибка соединения."} Данные можно ввести вручную. Если фото подготовлено, оно будет прикреплено при сохранении.`
      )
    } finally {
      setOcrBusy(false)
    }
  }
  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (busy || ocrBusy || !data) return
    const requestId = clientId || crypto.randomUUID()
    setClientId(requestId)
    setBusy(true)
    setError("")
    setNotice("")
    let requestSent = false
    try {
      const receipt = receiptFile ? await encodeReceipt(receiptFile) : undefined
      requestSent = true
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: requestId,
          ...(receipt ? { receipt } : {}),
          type,
          amount,
          spentAt,
          note,
          ...(driverMode ? { expectedVehicleId: data.vehicle?.id } : {}),
        }),
      })
      const result = await res.json()
      if (!res.ok || !result.success) throw new Error(result.error || "Не удалось сохранить расход")
      setClientId("")
      setOcrMessage("")
      setReceiptFile(null)
      setAmount("")
      setNote("")
      setSpentAt(localToday())
      setOpen(false)
      setNotice("Расход сохранён.")
      await load()
    } catch (e) {
      const message = e instanceof Error ? e.message : "Ошибка сети"
      setError(
        requestSent
          ? `${message}. Возможно, расход уже сохранён. Проверьте журнал или повторите отправку с теми же данными.`
          : message
      )
    } finally {
      setBusy(false)
    }
  }
  async function voidExpense(event: React.FormEvent) {
    event.preventDefault()
    if (busy || !voidId || !voidReason.trim()) return
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const res = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: voidId, reason: voidReason }),
      })
      const result = await res.json()
      if (!res.ok || !result.success) throw new Error(result.error || "Не удалось аннулировать расход")
      setVoidId("")
      setVoidReason("")
      setNotice("Расход аннулирован и исключён из отчёта.")
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка сети")
    } finally {
      setBusy(false)
    }
  }
  const field = "w-full rounded-xl border border-border bg-background p-3 text-foreground"
  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <h2 className="font-semibold">Расходы машины вне рейса</h2>
      <p className="text-xs text-muted-foreground">
        {driverMode ? `Ваши записи · ${data?.vehicle?.plate || "машина"}. ` : ""}Не записывайте здесь расход повторно,
        если он уже учтён в рейсе или отчёте. Работы в журнале ТО учитываются отдельно.
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}{" "}
          <button type="button" onClick={() => void load()} className="underline">
            Обновить
          </button>
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-green-500">
          {notice}
        </p>
      )}
      {!open && (
        <button
          type="button"
          disabled={!data}
          onClick={() => {
            setOpen(true)
            setNotice("")
            setOcrMessage("")
          }}
          className="min-h-[44px] w-full rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-50"
        >
          Добавить расход
        </button>
      )}
      {open && (
        <form onSubmit={save} className="space-y-3">
          <div className="space-y-2 rounded-xl border border-border p-3 text-sm">
            <label className="block font-medium">
              Фото чека для распознавания
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                disabled={ocrBusy || busy}
                className="mt-2 block w-full text-xs"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ""
                  if (file) void recognizeReceipt(file)
                }}
              />
            </label>
            <p className="text-xs text-muted-foreground">
              JPEG, PNG или WebP до 12 МБ. Большое фото сжимается. Оно будет прикреплено к расходу после сохранения;
              геоданные удаляются.
            </p>
            {receiptFile && !ocrBusy && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span>Фото готово к прикреплению</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setReceiptFile(null)
                    setOcrMessage("Фото удалено из формы.")
                  }}
                  className="min-h-[44px] underline"
                >
                  Убрать фото
                </button>
              </div>
            )}
            {ocrBusy && <p role="status">Распознаём чек…</p>}
            {ocrMessage && (
              <p role="status" className="break-words text-xs text-amber-500">
                {ocrMessage}
              </p>
            )}
          </div>
          <fieldset disabled={ocrBusy || busy} className="space-y-3">
            <label className="block space-y-1 text-sm">
              <span>Вид расхода</span>
              <select className={field} value={type} onChange={(e) => setType(e.target.value)}>
                {Object.entries(VEHICLE_EXPENSE_TYPES).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1 text-sm">
              <span>Сумма, ₽ (целые рубли)</span>
              <input
                className={field}
                type="number"
                inputMode="numeric"
                min="1"
                max="10000000"
                step="1"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <label className="block space-y-1 text-sm">
              <span>Дата</span>
              <input
                className={field}
                type="date"
                required
                value={spentAt}
                onChange={(e) => setSpentAt(e.target.value)}
              />
            </label>
            <label className="block space-y-1 text-sm">
              <span>Что куплено или сделано</span>
              <textarea
                className={field}
                maxLength={500}
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <div className="flex gap-2">
              <button
                disabled={busy}
                className="min-h-[44px] flex-1 rounded-xl bg-primary text-primary-foreground disabled:opacity-50"
                type="submit"
              >
                {busy ? "Сохраняем…" : "Сохранить"}
              </button>
              <button
                disabled={busy}
                type="button"
                className="min-h-[44px] rounded-xl border border-border px-4"
                onClick={() => {
                  setOpen(false)
                  setReceiptFile(null)
                  setOcrMessage("")
                  setAmount("")
                  setNote("")
                  setType("materials")
                  setSpentAt(localToday())
                  if (clientId) {
                    setClientId("")
                    setNotice("Проверьте журнал: прерванная попытка могла сохраниться.")
                    void load()
                  }
                }}
              >
                Отмена
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {data &&
        (data.expenses.length ? (
          <ul className="space-y-2">
            {data.expenses.map((e) => (
              <li key={e.id} className="rounded-xl bg-background/50 p-3 text-sm">
                <div className="flex justify-between gap-2">
                  <strong>{VEHICLE_EXPENSE_TYPES[e.type as keyof typeof VEHICLE_EXPENSE_TYPES] || e.type}</strong>
                  <strong>{e.amount.toLocaleString("ru-RU")} ₽</strong>
                </div>
                <p className="mt-1 break-words text-xs text-muted-foreground">
                  {e.spentAt.slice(0, 10).split("-").reverse().join(".")}
                  {e.note ? ` · ${e.note}` : ""}
                </p>
                {e.hasReceipt && (
                  <a
                    className="mt-2 inline-block min-h-[44px] py-2 text-xs text-primary underline"
                    href={`/api/vehicle-receipt/file?id=${encodeURIComponent(e.id)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Открыть чек
                  </a>
                )}
                {e.voidedAt ? (
                  <p className="mt-2 text-xs text-amber-500">Аннулирован{e.voidReason ? ` · ${e.voidReason}` : ""}</p>
                ) : (
                  !driverMode &&
                  (voidId === e.id ? (
                    <form onSubmit={voidExpense} className="mt-2 space-y-2">
                      <label className="block text-xs">
                        Причина аннулирования
                        <textarea
                          className={`${field} mt-1`}
                          value={voidReason}
                          maxLength={500}
                          required
                          onChange={(event) => setVoidReason(event.target.value)}
                        />
                      </label>
                      <div className="flex gap-2">
                        <button
                          disabled={busy}
                          type="submit"
                          className="min-h-[44px] rounded-xl bg-destructive px-3 text-destructive-foreground"
                        >
                          Подтвердить аннулирование
                        </button>
                        <button
                          disabled={busy}
                          type="button"
                          onClick={() => {
                            setVoidId("")
                            setVoidReason("")
                          }}
                          className="min-h-[44px] px-2 underline"
                        >
                          Отмена
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setVoidId(e.id)
                        setVoidReason("")
                      }}
                      className="mt-2 min-h-[44px] text-xs text-muted-foreground underline"
                    >
                      Аннулировать ошибочную запись
                    </button>
                  ))
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Записей пока нет.</p>
        ))}
      {data?.truncated && <p className="text-xs text-amber-500">Показаны последние 100 записей.</p>}
    </section>
  )
}
