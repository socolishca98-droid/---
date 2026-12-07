"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { SendEmailDialog } from "@/components/orders/send-email-dialog"
import { ErrorState } from "@/components/logist-mobile/ui"
import { apiSend, useJsonApi } from "@/hooks/use-json-api"
import type { DispatchChannel, DispatchDocument, DispatchEntry } from "@/lib/documents/dispatch"

export const DISPATCH_DOCUMENT_LABEL = { invoice: "Счёт", act: "Акт" } as const
export const DISPATCH_CHANNEL_LABEL = {
  email: "электронная почта",
  messenger: "мессенджер",
  paper: "бумага",
  other: "другой способ",
} as const

export function DispatchDescription({ entry }: { entry: DispatchEntry }) {
  return (
    <>
      <strong>{DISPATCH_DOCUMENT_LABEL[entry.document]}</strong>:{" "}
      {entry.source === "smtp_template"
        ? "письмо по шаблону принято почтовым сервером (без файла; доставка не подтверждена)"
        : `отмечено вручную: ${DISPATCH_CHANNEL_LABEL[entry.channel]}`}{" "}
      · {entry.recipient}
      <span className="block text-muted-foreground">
        {new Date(entry.createdAt).toLocaleString("ru-RU")} {entry.authorName ? `· ${entry.authorName}` : ""}
      </span>
    </>
  )
}

export function DocumentDispatchHistory({ orderId }: { orderId: string }) {
  const { data, error, loading, reload } = useJsonApi<{ entries: DispatchEntry[] }>(
    `/api/orders/${encodeURIComponent(orderId)}/document-dispatch`
  )
  const [open, setOpen] = useState(false)
  const [document, setDocument] = useState<DispatchDocument>("invoice")
  const [channel, setChannel] = useState<DispatchChannel>("messenger")
  const [recipient, setRecipient] = useState("")
  const [busy, setBusy] = useState(false)
  const [cancelling, setCancelling] = useState<string | null>(null)

  useEffect(() => {
    if (window.location.hash === "#document-dispatch")
      window.document.getElementById("document-dispatch")?.scrollIntoView()
  }, [])

  async function cancel(entry: DispatchEntry) {
    if (cancelling || !window.confirm("Отменить эту ручную отметку? Она останется в истории как ошибочная.")) return
    setCancelling(entry.id)
    try {
      const result = await apiSend(
        `/api/orders/${encodeURIComponent(orderId)}/document-dispatch/${encodeURIComponent(entry.id)}/cancel`,
        "POST",
        {}
      )
      if (!result.ok) {
        toast.error(result.error || "Не удалось отменить отметку")
        return
      }
      toast.success("Отметка отменена")
      reload()
    } catch {
      toast.error("Нет связи с сервером. Проверьте историю перед повтором.")
    } finally {
      setCancelling(null)
    }
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      const result = await apiSend(`/api/orders/${encodeURIComponent(orderId)}/document-dispatch`, "POST", {
        document,
        channel,
        recipient,
      })
      if (!result.ok) {
        toast.error(result.error || "Не удалось сохранить отметку")
        return
      }
      toast.success("Ручная отметка сохранена")
      setRecipient("")
      setOpen(false)
      reload()
    } catch {
      toast.error("Нет связи с сервером. Проверьте историю перед повтором.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <section id="document-dispatch" className="mt-3 rounded-xl border border-border bg-background/50 p-3 scroll-mt-20">
      <h3 className="text-[14px] font-semibold text-foreground">История отправки счёта и акта</h3>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        Нет записи — статус неизвестен: старые и внешние отправки не определяются автоматически. Записи не подтверждают
        получение.
      </p>
      {loading ? (
        <p className="mt-3 text-xs text-muted-foreground">Загружаем историю…</p>
      ) : error ? (
        <div className="mt-3">
          <ErrorState message={error} onRetry={reload} />
        </div>
      ) : data?.entries.length ? (
        <ul className="mt-3 max-h-[280px] space-y-2 overflow-auto">
          {data.entries.map((entry) => (
            <li key={entry.id} className="rounded-lg bg-secondary/50 p-2 text-xs leading-relaxed">
              <DispatchDescription entry={entry} />
              {entry.cancelled ? (
                <span className="mt-1 block font-semibold text-destructive">
                  Отменена {new Date(entry.cancelled.createdAt).toLocaleString("ru-RU")}
                  {entry.cancelled.authorName ? ` · ${entry.cancelled.authorName}` : ""}
                </span>
              ) : entry.source === "manual" ? (
                <button
                  type="button"
                  disabled={Boolean(cancelling)}
                  onClick={() => void cancel(entry)}
                  className="mt-1 min-h-[36px] font-semibold text-amber-400 underline underline-offset-2"
                >
                  Отменить ошибочную отметку
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">Записей пока нет.</p>
      )}
      <SendEmailDialog
        orderId={orderId}
        onSent={reload}
        triggerLabel="Письмо по шаблону"
        triggerClassName="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 text-[13px] font-medium text-sky-300"
      />
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="mt-2 min-h-[44px] w-full rounded-xl border border-border px-3 text-[13px] font-semibold text-foreground"
      >
        {open ? "Отменить" : "Отметить внешнюю отправку"}
      </button>
      {open && (
        <form onSubmit={save} className="mt-3 space-y-3 text-xs">
          <p className="text-muted-foreground">Отметьте только то, что уже отправили. Дата записи — сегодняшняя.</p>
          <label className="block">
            Документ
            <select
              className="mt-1 min-h-[44px] w-full rounded-lg border border-border bg-background px-2 text-foreground"
              value={document}
              onChange={(e) => setDocument(e.target.value as DispatchDocument)}
            >
              <option value="invoice">Счёт</option>
              <option value="act">Акт</option>
            </select>
          </label>
          <label className="block">
            Как отправили
            <select
              className="mt-1 min-h-[44px] w-full rounded-lg border border-border bg-background px-2 text-foreground"
              value={channel}
              onChange={(e) => setChannel(e.target.value as DispatchChannel)}
            >
              <option value="messenger">Мессенджер</option>
              <option value="email">Почта вне приложения</option>
              <option value="paper">На бумаге</option>
              <option value="other">Другой способ</option>
            </select>
          </label>
          <label className="block">
            Кому отправили
            <input
              required
              maxLength={200}
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder="Имя, организация или адрес"
              className="mt-1 min-h-[44px] w-full rounded-lg border border-border bg-background px-3 text-foreground"
            />
          </label>
          <button
            type="submit"
            disabled={busy || !recipient.trim()}
            className="min-h-[44px] w-full rounded-xl bg-amber-500 px-3 font-semibold text-black disabled:opacity-50"
          >
            {busy ? "Сохраняем…" : "Сохранить ручную отметку"}
          </button>
        </form>
      )}
    </section>
  )
}
