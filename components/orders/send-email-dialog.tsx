"use client"

// components/orders/send-email-dialog.tsx
//
// «Написать клиенту»: письмо по заказу через SMTP организации.
//
// Письмо уходит ТЕКСТОМ (без PDF-вложений) — счёт/акт словами и цифрами,
// как договорились. Данные для счёта и акта берём те же, что в печатном
// бланке (orderDocumentNumber / orderPrice / vatBreakdown), поэтому письмо
// и бланк не расходятся. Текст можно править как угодно перед отправкой.
// Каждое отправленное письмо записывается в ленту переговоров заказа.

import { useCallback, useEffect, useState } from "react"
import { Loader2, Mail, Send } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"

import { vatBreakdown } from "@/lib/documents/vat"
import { buildLetter, MAIL_TEMPLATE_LABELS, type MailTemplateKind } from "@/lib/mail/templates"
import type { DocumentOrder } from "@/lib/documents/types"

interface RawOrder {
  id: string
  routeFrom: string
  routeTo: string
  cargoType: string | null
  weight: number | null
  price: number | null
  agreedPrice: number | null
  clientName: string | null
  clientContact: string | null
  clientId?: string | null
  paymentType: string | null
  vatType: string | null
  deferredDays: number | null
  deadline: string | null
  createdAt: string
}

interface RawSettings {
  parkName?: string | null
  legalName?: string | null
  inn?: string | null
  kpp?: string | null
  ogrn?: string | null
  legalAddress?: string | null
  phone?: string | null
  email?: string | null
  bankName?: string | null
  bankBic?: string | null
  bankAccount?: string | null
  signerName?: string | null
  signerPosition?: string | null
}

interface MailStatusResponse {
  connected: boolean
  connection: { fromEmail: string; status: string } | null
}

const EMAIL_LIKE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

function toDocumentOrder(raw: RawOrder): DocumentOrder {
  return {
    id: raw.id,
    routeFrom: raw.routeFrom,
    routeTo: raw.routeTo,
    cargoType: raw.cargoType ?? "груз",
    weightKg: raw.weight ?? 0,
    volumeM3: null,
    priceRub: raw.price,
    agreedPriceRub: raw.agreedPrice,
    createdAt: new Date(raw.createdAt),
    clientName: raw.clientName,
    clientContact: raw.clientContact,
    clientInn: null,
    clientKpp: null,
    clientAddress: null,
    clientPhone: null,
    paymentType: raw.paymentType,
    vatType: raw.vatType,
    deferredDays: raw.deferredDays,
    deadline: raw.deadline ? new Date(raw.deadline) : null,
    notes: null,
  }
}

function toCarrierRequisites(data: RawSettings | null) {
  return {
    name: data?.legalName || data?.parkName || "Перевозчик не указан",
    legalName: data?.legalName ?? null,
    inn: data?.inn ?? null,
    kpp: data?.kpp ?? null,
    ogrn: data?.ogrn ?? null,
    legalAddress: data?.legalAddress ?? null,
    phone: data?.phone ?? null,
    email: data?.email ?? null,
    bankName: data?.bankName ?? null,
    bankBic: data?.bankBic ?? null,
    bankAccount: data?.bankAccount ?? null,
    signerName: data?.signerName ?? null,
    signerPosition: data?.signerPosition ?? null,
  }
}

export function SendEmailDialog({
  orderId,
  defaultTemplate = "invoice",
  triggerClassName,
  triggerLabel = "Написать клиенту",
  onSent,
  defaultOpen = false,
}: {
  orderId: string
  /** Какой шаблон открыть по умолчанию: счёт (или акт — со страницы бланка). */
  defaultTemplate?: MailTemplateKind
  triggerClassName?: string
  triggerLabel?: string
  /** Вызывается после успешной отправки (чтобы обновить ленту). */
  onSent?: () => void
  defaultOpen?: boolean
}) {
  const pathname = usePathname()
  const orgHref = pathname?.startsWith("/lm") ? "/lm/organization" : "/organization"

  const [open, setOpen] = useState(defaultOpen)
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [rawOrder, setRawOrder] = useState<RawOrder | null>(null)
  const [carrier, setCarrier] = useState<RawSettings | null>(null)
  const [mailStatus, setMailStatus] = useState<MailStatusResponse | null>(null)
  const [clientEmail, setClientEmail] = useState("")

  const [template, setTemplate] = useState<MailTemplateKind>(defaultTemplate)
  const [to, setTo] = useState("")
  const [subject, setSubject] = useState("")
  const [text, setText] = useState("")

  /** Пересобрать тему и текст по данным заказа для выбранного шаблона. */
  const applyTemplate = useCallback((kind: MailTemplateKind, order: RawOrder, carrierData: RawSettings | null) => {
    const letter = buildLetter(kind, toDocumentOrder(order), toCarrierRequisites(carrierData))
    setSubject(letter.subject)
    setText(letter.text)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const [orderRes, settingsRes, mailRes] = await Promise.all([
        fetch(`/api/orders/${orderId}`, { cache: "no-store" }),
        fetch("/api/fleet/settings", { cache: "no-store" }),
        fetch("/api/mail/settings", { cache: "no-store" }),
      ])
      const orderData = await orderRes.json().catch(() => null)
      if (!orderRes.ok || !orderData?.success) {
        setLoadError(orderData?.error || "Заказ не найден")
        return
      }
      const loaded: RawOrder = orderData.order as RawOrder
      const settingsData = settingsRes.ok ? await settingsRes.json().catch(() => null) : null
      const mailData = mailRes.ok ? await mailRes.json().catch(() => null) : null
      const carrierData: RawSettings | null = settingsData?.settings ?? null

      setRawOrder(loaded)
      setCarrier(carrierData)
      setMailStatus(
        mailData?.success
          ? { connected: Boolean(mailData.connected), connection: mailData.connection ?? null }
          : { connected: false, connection: null }
      )

      // Адрес получателя: почта из карточки клиента; если в поле «Контакт»
      // заказа записан e-mail — тоже годится. Иначе оставляем пустым.
      let prefilled = ""
      const clientId: string | null = loaded.clientId ?? null
      if (clientId) {
        try {
          const cRes = await fetch(`/api/clients/${clientId}`, { cache: "no-store" })
          if (cRes.ok) {
            const cData = await cRes.json().catch(() => null)
            const fromCard = String(cData?.client?.email ?? "").trim()
            if (EMAIL_LIKE.test(fromCard)) prefilled = fromCard
          }
        } catch {
          // карточка не критична: поле можно вписать руками
        }
      }
      if (!prefilled && loaded.clientContact && EMAIL_LIKE.test(loaded.clientContact.trim())) {
        prefilled = loaded.clientContact.trim()
      }
      setClientEmail(prefilled)
      setTo(prefilled)
      applyTemplate(template, loaded, carrierData)
    } catch {
      setLoadError("Не удалось загрузить данные заказа")
    } finally {
      setLoading(false)
    }
    // template намеренно не в зависимостях: пересборка — по нажатию на шаблон
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, applyTemplate])

  // Открываем диалог — грузим данные свежими (цена/реквизиты могли измениться)
  useEffect(() => {
    if (open) void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const switchTemplate = (kind: MailTemplateKind) => {
    setTemplate(kind)
    if (rawOrder) applyTemplate(kind, rawOrder, carrier)
  }

  const notConnected = mailStatus !== null && !mailStatus.connected
  const vatBlocked = template !== "custom" && (!rawOrder || !vatBreakdown(rawOrder.vatType, 0).confirmed)
  const canSend =
    !vatBlocked &&
    !loading &&
    !sending &&
    !notConnected &&
    to.trim().length > 0 &&
    EMAIL_LIKE.test(to.trim()) &&
    subject.trim().length > 0 &&
    text.trim().length > 0

  const send = async () => {
    setSending(true)
    try {
      const response = await fetch(`/api/orders/${orderId}/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ to: to.trim(), subject: subject.trim(), text, template }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data?.success) {
        toast.error(data?.error || "Письмо не отправлено")
        return
      }
      if (!data.logged || data.trackingLogged === false) toast.warning(data.message)
      else toast.success(data.message || "Письмо принято почтовым сервером")
      setOpen(false)
      onSent?.()
    } catch {
      toast.error("Ошибка связи с сервером")
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          className={
            triggerClassName ??
            "inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-secondary px-3 text-sm font-medium text-foreground hover:bg-secondary/80"
          }
        >
          <Mail className="h-4 w-4" />
          {triggerLabel}
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Письмо клиенту</DialogTitle>
          <DialogDescription>
            {mailStatus?.connection?.fromEmail
              ? `Письмо уйдёт с ящика организации: ${mailStatus.connection.fromEmail}. Отправленное письмо записывается в ленту заказа.`
              : "Письмо уйдёт с ящика организации. Отправленное письмо записывается в ленту заказа."}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Собираем данные заказа…
          </div>
        ) : loadError ? (
          <p className="py-10 text-center text-sm text-destructive">{loadError}</p>
        ) : (
          <div className="space-y-3">
            {notConnected ? (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
                Почта организации не подключена.{" "}
                <Link href={orgHref} className="font-medium underline">
                  Подключить ящик в настройках
                </Link>
              </div>
            ) : null}

            {vatBlocked ? (
              <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                Сначала укажите согласованный НДС в условиях оплаты заказа. Обычное письмо доступно.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(MAIL_TEMPLATE_LABELS) as MailTemplateKind[]).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => switchTemplate(kind)}
                  className={[
                    "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                    template === kind
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:text-foreground",
                  ].join(" ")}
                >
                  {MAIL_TEMPLATE_LABELS[kind]}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mail-to">Получатель</Label>
              <Input
                id="mail-to"
                type="email"
                inputMode="email"
                autoComplete="off"
                placeholder="zakaz@example.ru"
                value={to}
                onChange={(event) => setTo(event.target.value)}
                disabled={sending}
              />
              {clientEmail && to !== clientEmail ? (
                <p className="text-xs text-muted-foreground">
                  Почта из карточки клиента:{" "}
                  <button type="button" className="underline" onClick={() => setTo(clientEmail)}>
                    {clientEmail}
                  </button>
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mail-subject">Тема</Label>
              <Input
                id="mail-subject"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                disabled={sending}
                maxLength={200}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mail-text">Текст письма</Label>
              <Textarea
                id="mail-text"
                rows={12}
                className="font-mono text-xs leading-relaxed"
                value={text}
                onChange={(event) => setText(event.target.value)}
                disabled={sending}
              />
              <p className="text-xs text-muted-foreground">
                Текст собран по данным заказа — правьте как угодно перед отправкой.
              </p>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={() => setOpen(false)} disabled={sending}>
            Отмена
          </Button>
          <Button onClick={() => void send()} disabled={!canSend}>
            {sending ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Send className="h-4 w-4 mr-1.5" />}
            Отправить
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
