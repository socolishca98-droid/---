// lib/mail/templates.ts
//
// Текст письма клиенту: счёт, акт или произвольное письмо. Чистые функции
// без базы и без сети — проверяются unit-тестами (tests/mail-templates.test.mjs).
//
// Данные берём ТЕ ЖЕ, что в печатном бланке (lib/documents/build.ts): единый
// номер (orderDocumentNumber), цена (orderPrice), НДС (vatBreakdown), сумма
// прописью (amountInWords), условия оплаты (paymentTerms). Письмо и бланк не
// расходятся в цифрах — иначе клиент получает одно, а бухгалтерия печатает
// другое.
//
// Реквизиты клиента (если есть в карточке) в письмо НЕ подставляем: письмо
// видит тот, кому оно адресовано, а не весь отдел клиента.

import { formatDateLong, formatWeight, orderDocumentNumber, orderPrice, paymentTerms } from "../documents/build"
import { amountInWords } from "../documents/money-words"
import { vatBreakdown } from "../documents/vat"
import type { CarrierRequisites, DocumentOrder } from "../documents/types"

export type MailTemplateKind = "invoice" | "act" | "custom"

export interface MailLetter {
  subject: string
  text: string
}

export const MAIL_TEMPLATE_LABELS: Record<MailTemplateKind, string> = {
  invoice: "Счёт на оплату",
  act: "Акт выполненных работ",
  custom: "Произвольное письмо",
}

const ROUTE_DASH = " — "

/** Реквизиты исполнителя блоком: пустые строки опускаем. */
function requisitesBlock(carrier: CarrierRequisites): string[] {
  const lines: string[] = [carrier.name]
  const innKpp = carrier.inn ? `ИНН ${carrier.inn}${carrier.kpp ? ` / КПП ${carrier.kpp}` : ""}` : null
  if (innKpp) lines.push(innKpp)
  if (carrier.ogrn) lines.push(`ОГРН ${carrier.ogrn}`)
  if (carrier.legalAddress) lines.push(carrier.legalAddress)
  if (carrier.bankName) {
    const bank = [`Банк: ${carrier.bankName}`]
    if (carrier.bankBic) bank.push(`БИК ${carrier.bankBic}`)
    if (carrier.bankAccount) bank.push(`р/с ${carrier.bankAccount}`)
    lines.push(bank.join(", "))
  }
  if (carrier.phone) lines.push(`Тел.: ${carrier.phone}`)
  if (carrier.email) lines.push(`Почта: ${carrier.email}`)
  return lines
}

/** Подпись в конце письма. */
function signatureBlock(carrier: CarrierRequisites): string[] {
  const lines = ["С уважением,", carrier.name]
  if (carrier.signerName) {
    lines.push(carrier.signerPosition ? `${carrier.signerName}, ${carrier.signerPosition}` : carrier.signerName)
  }
  if (carrier.phone) lines.push(`Тел.: ${carrier.phone}`)
  return lines
}

/** Обращение — без имени: у заказа есть только название компании клиента. */
function greeting(): string {
  return "Здравствуйте!"
}

function routeLine(order: DocumentOrder): string {
  const cargo = order.cargoType?.trim() || "груз"
  return `Грузоперевозка по маршруту ${order.routeFrom}${ROUTE_DASH}${order.routeTo} (${cargo})`
}

/** Сумма и НДС одинаково для счёта и акта. */
function priceLines(order: DocumentOrder): string[] {
  const price = orderPrice(order)
  if (price === null) {
    return ["Цена по заказу не задана — заполните её и поправьте письмо перед отправкой."]
  }
  const vat = vatBreakdown(order.vatType, price)
  if (!vat.confirmed) return ["НДС и итоговая сумма не согласованы — уточните до отправки счёта или акта."]
  const payable = vat.grossAmount
  const lines = [`Итого: ${payable.toLocaleString("ru-RU")} ₽`, vat.label, `Сумма прописью: ${amountInWords(payable)}`]
  const terms = paymentTerms(order)
  if (terms) lines.push(`Условия оплаты: ${terms}`)
  return lines
}

/** Счёт на оплату. */
export function buildInvoiceLetter(order: DocumentOrder, carrier: CarrierRequisites): MailLetter {
  const serviceDate = new Date()
  const number = orderDocumentNumber(order, "invoice")
  const dateStr = formatDateLong(serviceDate) ?? serviceDate.toLocaleDateString("ru-RU")
  const subject = `Счёт на оплату № ${number}`

  const body = [
    greeting(),
    "",
    `Выставляем счёт на оплату № ${number} от ${dateStr} за перевозку груза по маршруту ${
      order.routeFrom
    }${ROUTE_DASH}${order.routeTo}.`,
    "",
    routeLine(order),
    order.weightKg > 0 ? `Вес: ${formatWeight(order.weightKg)}` : null,
    "",
    ...priceLines(order),
    "",
    "Реквизиты для оплаты:",
    ...requisitesBlock(carrier),
    "",
    "Если по счёту будут вопросы — просто ответьте на это письмо.",
    "",
    ...signatureBlock(carrier),
  ]

  return { subject, text: body.filter((line) => line !== null).join("\n") }
}

/** Акт выполненных работ. */
export function buildActLetter(order: DocumentOrder, carrier: CarrierRequisites): MailLetter {
  const serviceDate = new Date()
  const number = orderDocumentNumber(order, "act")
  const dateStr = formatDateLong(serviceDate) ?? serviceDate.toLocaleDateString("ru-RU")
  const subject = `Акт выполненных работ № ${number}`

  const body = [
    greeting(),
    "",
    `Высылаем акт выполненных работ № ${number} от ${dateStr} за перевозку груза по маршруту ${
      order.routeFrom
    }${ROUTE_DASH}${order.routeTo}.`,
    "",
    routeLine(order),
    order.weightKg > 0 ? `Вес: ${formatWeight(order.weightKg)}` : null,
    "",
    ...priceLines(order),
    "",
    "Просим подписать акт и направить один экземпляр в ответ на это письмо.",
    "",
    ...signatureBlock(carrier),
  ]

  return { subject, text: body.filter((line) => line !== null).join("\n") }
}

/** Произвольное письмо: заготовка, которую логист допишет под себя. */
export function buildCustomLetter(order: DocumentOrder, carrier: CarrierRequisites): MailLetter {
  const subject = `По маршруту ${order.routeFrom}${ROUTE_DASH}${order.routeTo}`
  const body = [
    greeting(),
    "",
    `Пишем вам по заказу на перевозку по маршруту ${order.routeFrom}${ROUTE_DASH}${order.routeTo}.`,
    "",
    "",
    ...signatureBlock(carrier),
  ]
  return { subject, text: body.join("\n") }
}

/** Письмо нужного вида. Неизвестный вид — ошибка, а не «что-нибудь». */
export function buildLetter(kind: MailTemplateKind, order: DocumentOrder, carrier: CarrierRequisites): MailLetter {
  if (kind === "invoice") return buildInvoiceLetter(order, carrier)
  if (kind === "act") return buildActLetter(order, carrier)
  if (kind === "custom") return buildCustomLetter(order, carrier)
  throw new Error(`Неизвестный вид письма: ${kind}`)
}
