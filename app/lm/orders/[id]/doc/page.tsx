"use client"

// app/lm/orders/[id]/doc/page.tsx
//
// Быстрый бланк по одному заказу: счёт на оплату или акт выполненных работ.
// Реквизиты перевозчика берём из тех же настроек, что и печатные документы
// рейса (/api/fleet/settings), НДС считаем тем же кодом, что ТТН/акт рейса
// (lib/documents/vat.ts). Раньше страница читала /api/organization, где
// реквизитов нет, и печатала пустые «Не указано» без НДС и суммы прописью.

import { useEffect, useState } from "react"
import { useParams } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, Printer } from "lucide-react"

import { amountInWords } from "@/lib/documents/money-words"
import { NON_STANDARD_FORM_NOTE, orderDocumentNumber, orderPrice, paymentTerms } from "@/lib/documents/build"
import { vatBreakdown } from "@/lib/documents/vat"
import { SendEmailDialog } from "@/components/orders/send-email-dialog"

interface OrderDoc {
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

interface CarrierSettings {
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

interface ClientCardLite {
  inn?: string | null
  kpp?: string | null
  address?: string | null
}

/**
 * Номер бланка — тот же, что в печати рейса (lib/documents/build.ts,
 * orderDocumentNumber): один и тот же счёт/акт из любого места носит один номер.
 */

export default function OrderDocumentPage() {
  const params = useParams<{ id: string }>()
  const [docType, setDocType] = useState<"invoice" | "act">("invoice")

  const [order, setOrder] = useState<OrderDoc | null>(null)
  const [carrier, setCarrier] = useState<CarrierSettings | null>(null)
  const [client, setClient] = useState<ClientCardLite | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    if (sp.get("type") === "act") setDocType("act")
    let alive = true
    Promise.all([
      fetch(`/api/orders/${params.id}`).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/fleet/settings").then((r) => (r.ok ? r.json() : null)),
    ])
      .then(async ([oData, sData]) => {
        if (!alive) return
        const loaded: OrderDoc | null = oData?.order ?? oData ?? null
        setOrder(loaded)
        setCarrier(sData?.settings ?? null)
        // Карточка клиента — best-effort: без неё бланк всё равно печатается
        const clientId: string | null = loaded?.clientId ?? null
        if (clientId) {
          try {
            const cRes = await fetch(`/api/clients/${clientId}`)
            if (cRes.ok) {
              const cData = await cRes.json()
              if (alive) setClient(cData?.client ?? null)
            }
          } catch {
            // реквизиты клиента не критичны для бланка
          }
        }
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [params.id])

  if (loading) {
    return <div className="p-6 text-sm text-muted-foreground">Готовим документ...</div>
  }

  if (!order) {
    return (
      <div className="p-6 text-sm">
        Заказ не найден.{" "}
        <Link href="/lm/orders" className="underline">
          К заказам
        </Link>
      </div>
    )
  }

  const dateStr = new Date().toLocaleDateString("ru-RU")
  const number = orderDocumentNumber(order, docType)
  const title = docType === "act" ? `Акт выполненных работ № ${number}` : `Счёт на оплату № ${number}`

  const carrierName = carrier?.legalName || carrier?.parkName || "Перевозчик не указан"
  const documentOrder = {
    id: order.id,
    routeFrom: order.routeFrom,
    routeTo: order.routeTo,
    cargoType: order.cargoType ?? "груз",
    weightKg: order.weight ?? 0,
    volumeM3: null,
    priceRub: order.price,
    agreedPriceRub: order.agreedPrice,
    createdAt: new Date(order.createdAt),
    clientName: order.clientName,
    clientContact: order.clientContact,
    clientInn: client?.inn ?? null,
    clientKpp: client?.kpp ?? null,
    clientAddress: client?.address ?? null,
    clientPhone: null,
    paymentType: order.paymentType,
    vatType: order.vatType,
    deferredDays: order.deferredDays,
    deadline: order.deadline ? new Date(order.deadline) : null,
    notes: null,
  }
  const price = orderPrice(documentOrder)
  const gross = price ?? 0
  const vat = vatBreakdown(order.vatType, gross)
  const payable = price !== null && vat.confirmed ? vat.grossAmount : null
  const terms = paymentTerms(documentOrder)

  return (
    <div className="lm-document min-h-screen px-4 pb-4 pt-[calc(16px+env(safe-area-inset-top))] sm:p-8 print:min-h-0 print:bg-white print:p-0">
      <div className="mx-auto mb-6 flex max-w-3xl flex-wrap items-center justify-between gap-3 print:hidden">
        <Link
          href={`/lm/orders/${order.id}`}
          className="lm-hero-secondary inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-sm font-medium"
        >
          <ArrowLeft className="h-4 w-4" />
          Назад к заказу
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <div className="lm-segmented flex rounded-xl p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setDocType("invoice")}
              className={`min-h-10 rounded-lg px-3 ${docType === "invoice" ? "lm-builder-mode-active" : "text-muted-foreground"}`}
            >
              Счёт
            </button>
            <button
              type="button"
              onClick={() => setDocType("act")}
              className={`min-h-10 rounded-lg px-3 ${docType === "act" ? "lm-builder-mode-active" : "text-muted-foreground"}`}
            >
              Акт
            </button>
          </div>
          <SendEmailDialog
            orderId={order.id}
            defaultTemplate={docType}
            triggerLabel="Написать клиенту"
            triggerClassName="lm-hero-secondary inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 text-sm font-semibold"
          />
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!vat.confirmed}
            className="lm-hero-primary inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 text-sm font-semibold"
          >
            <Printer className="h-4 w-4" />
            Печать / Сохранить PDF
          </button>
        </div>
      </div>

      {!vat.confirmed ? (
        <p className="mx-auto mb-3 max-w-3xl rounded-lg bg-amber-100 p-3 text-sm text-amber-900 print:hidden">
          Черновик: укажите согласованный НДС в условиях заказа до печати и отправки.
        </p>
      ) : null}
      {!vat.confirmed ? <p className="hidden print:block">Документ не готов: НДС не согласован.</p> : null}
      <div className="mx-auto mb-2 max-w-3xl text-xs text-muted-foreground print:hidden">
        Предпросмотр: нажмите на любой текст в бланке (услуга, сумма, заказчик, реквизиты), чтобы поправить перед
        печатью.
      </div>

      <div
        className={`mx-auto max-w-3xl rounded-xl border border-zinc-300 bg-white p-4 text-zinc-900 shadow-sm sm:p-10 print:border-0 print:p-0 print:shadow-none ${!vat.confirmed ? "print:hidden" : ""}`}
      >
        <div className="border-b border-zinc-300 pb-4">
          <p className="text-xs uppercase tracking-wider text-zinc-500">{carrierName}</p>
          <h1 className="mt-1 text-xl font-bold text-zinc-900">
            {title} · дата формирования {dateStr}
          </h1>
        </div>

        <div className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
          <div className="rounded-lg bg-zinc-50 p-3.5">
            <p className="text-xs font-semibold uppercase text-zinc-500">Исполнитель</p>
            <p className="mt-1 font-semibold">{carrierName}</p>
            {carrier?.inn && (
              <p className="text-xs text-zinc-600">
                ИНН: {carrier.inn}
                {carrier.kpp ? ` / КПП: ${carrier.kpp}` : ""}
              </p>
            )}
            {carrier?.ogrn && <p className="text-xs text-zinc-600">ОГРН: {carrier.ogrn}</p>}
            {carrier?.legalAddress && <p className="mt-1 text-xs text-zinc-600">{carrier.legalAddress}</p>}
            {carrier?.phone && <p className="mt-1 text-xs text-zinc-600">Тел.: {carrier.phone}</p>}
            {carrier?.bankName && (
              <p className="mt-1 text-xs text-zinc-600">
                Банк: {carrier.bankName}
                {carrier.bankBic ? `, БИК ${carrier.bankBic}` : ""}
                {carrier.bankAccount ? `, р/с ${carrier.bankAccount}` : ""}
              </p>
            )}
          </div>

          <div className="rounded-lg bg-zinc-50 p-3.5">
            <p className="text-xs font-semibold uppercase text-zinc-500">Заказчик</p>
            <p className="mt-1 font-semibold">{order.clientName || "Не указан"}</p>
            {(client?.inn || client?.kpp) && (
              <p className="text-xs text-zinc-600">
                ИНН: {client?.inn || "—"}
                {client?.kpp ? ` / КПП: ${client.kpp}` : ""}
              </p>
            )}
            {client?.address && <p className="mt-1 text-xs text-zinc-600">{client.address}</p>}
            {order.clientContact && <p className="mt-1 text-xs text-zinc-600">Контакт: {order.clientContact}</p>}
          </div>
        </div>

        <div className="mt-6 overflow-x-auto print:overflow-visible">
          <table className="min-w-[440px] w-full border-collapse text-sm print:min-w-0">
            <thead>
              <tr className="border-b border-t border-zinc-300 bg-zinc-50 text-left text-xs uppercase text-zinc-600">
                <th className="py-2.5 pl-2">Наименование услуги</th>
                <th className="py-2.5 text-right">Вес</th>
                <th className="py-2.5 pr-2 text-right">Сумма</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-zinc-200">
                <td className="py-3 pl-2 outline-none focus:bg-amber-50" contentEditable suppressContentEditableWarning>
                  Грузоперевозка по маршруту {order.routeFrom} — {order.routeTo} ({order.cargoType || "груз"})
                </td>
                <td
                  className="py-3 text-right outline-none focus:bg-amber-50"
                  contentEditable
                  suppressContentEditableWarning
                >
                  {order.weight ? `${order.weight} кг` : "—"}
                </td>
                <td
                  className="py-3 pr-2 text-right font-semibold outline-none focus:bg-amber-50"
                  contentEditable
                  suppressContentEditableWarning
                >
                  {price !== null ? `${price.toLocaleString("ru-RU")} ₽` : "цена не задана"}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="mt-4 space-y-1 text-right">
          <div
            className="text-base font-bold outline-none focus:bg-amber-50"
            contentEditable
            suppressContentEditableWarning
          >
            Итого к оплате: {payable !== null ? `${payable.toLocaleString("ru-RU")} ₽` : "—"}
          </div>
          <p className="text-xs text-zinc-600">
            {price !== null ? vat.label : "НДС не считается: цена по заказу не задана"}
          </p>
          {payable !== null && <p className="text-xs text-zinc-600">Сумма прописью: {amountInWords(payable)}</p>}
          {terms && <p className="text-xs text-zinc-600">Условия оплаты: {terms}</p>}
        </div>

        <div className="mt-10 grid grid-cols-2 gap-8 border-t border-zinc-300 pt-6 text-xs text-zinc-600">
          <div>
            <p className="font-semibold text-zinc-800">Исполнитель</p>
            <p className="mt-6 border-b border-zinc-400 pb-1">
              {carrier?.signerName || "________________"}
              {carrier?.signerPosition ? `, ${carrier.signerPosition}` : ""}
            </p>
          </div>
          <div>
            <p className="font-semibold text-zinc-800">Заказчик</p>
            <p className="mt-6 border-b border-zinc-400 pb-1">________________</p>
          </div>
        </div>
        <p className="mt-6 border-t border-zinc-200 pt-3 text-center text-[10px] leading-snug text-zinc-400">
          {NON_STANDARD_FORM_NOTE}
        </p>
      </div>
    </div>
  )
}
