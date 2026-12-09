// app/api/orders/[id]/email/route.ts
//
// Письмо клиенту по заказу (счёт / акт / произвольное) через SMTP
// организации. Каждое ОТПРАВЛЕННОЕ письмо попадает в ленту переговоров
// заказа — «Иван отправил счёт на zakaz@…»: видят все сотрудники штаба,
// водителям лента недоступна (requireStaff).
//
// Письмо уходит текстом, без вложений: бланк клиент при желании распечатает
// из своей почты — так решил владелец.

import { NextRequest, NextResponse } from "next/server"

import { vatBreakdown } from "@/lib/documents/vat"
import { DISPATCH_KIND, type DispatchPayload } from "@/lib/documents/dispatch"
import { prisma } from "@/lib/prisma"
import { requireStaff } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { getMailSendConfig } from "@/lib/mail/connection"
import { sendSmtpMail } from "@/lib/mail/send"
import { isValidBody, isValidEmail, isValidSubject, MAIL_BODY_MAX } from "@/lib/mail/validate"

export const dynamic = "force-dynamic"

type RouteParams = { params: Promise<{ id: string }> }

const MAX_BODY = MAIL_BODY_MAX + 2_000

/** Человеческое имя шаблона для ленты; неизвестное значение — просто «письмо». */
const TEMPLATE_LABELS: Record<string, string> = {
  invoice: "счёт",
  act: "акт",
  custom: "письмо",
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  const { id } = await params
  if (!id) {
    return NextResponse.json({ success: false, error: "Не указан заказ" }, { status: 400 })
  }

  let body: { to?: unknown; subject?: unknown; text?: unknown; template?: unknown }
  try {
    const raw = await request.text()
    if (raw.length > MAX_BODY) {
      return NextResponse.json(
        { success: false, error: `Слишком длинное письмо (максимум ${MAIL_BODY_MAX} символов)` },
        { status: 400 }
      )
    }
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ success: false, error: "Некорректное тело запроса" }, { status: 400 })
  }

  const to = String(body.to ?? "").trim()
  if (!isValidEmail(to)) {
    return NextResponse.json(
      { success: false, error: "Укажите корректный адрес получателя (например zakaz@example.ru)" },
      { status: 400 }
    )
  }
  const subject = String(body.subject ?? "").trim()
  if (!isValidSubject(subject)) {
    return NextResponse.json(
      { success: false, error: "Тема письма обязательна и не длиннее 200 символов, без переносов строк" },
      { status: 400 }
    )
  }
  const text = String(body.text ?? "")
  if (!isValidBody(text)) {
    return NextResponse.json(
      { success: false, error: `Текст письма обязателен и не длиннее ${MAIL_BODY_MAX} символов` },
      { status: 400 }
    )
  }
  const template = String(body.template ?? "custom").trim()
  const templateLabel = TEMPLATE_LABELS[template] ?? "письмо"

  // Чужой заказ неотличим от несуществующего: ищем внутри организации.
  const order = await prisma.order.findFirst({
    where: scopedWhere(org.organizationId, { id }),
    select: { id: true, routeFrom: true, routeTo: true, vatType: true },
  })
  if (!order) {
    return NextResponse.json({ success: false, error: "Заказ не найден" }, { status: 404 })
  }

  if ((template === "invoice" || template === "act") && !vatBreakdown(order.vatType, 0).confirmed) {
    return NextResponse.json(
      {
        success: false,
        code: "vat_not_confirmed",
        error: "Сначала согласуйте и укажите НДС в условиях заказа. Произвольное письмо по-прежнему доступно.",
      },
      { status: 400 }
    )
  }

  const mail = await getMailSendConfig(org.organizationId)
  if (!mail.ok) {
    return NextResponse.json({ success: false, code: mail.code, error: mail.error }, { status: 400 })
  }

  const sent = await sendSmtpMail(mail.config, { to, subject, text: text.trim() })
  if (!sent.ok) {
    return NextResponse.json(
      { success: false, error: `Отправка не подтверждена: ${sent.error}. Проверьте почту перед повтором.` },
      { status: 502 }
    )
  }

  // Письмо уже ушло — запись в ленту best-effort: её сбой не должен превращать
  // «письмо отправлено» в ошибку для пользователя. Но и молча терять запись
  // нельзя — пишем в лог и честно говорим в ответе.
  let logged = true
  try {
    await prisma.orderNegotiation.create({
      data: {
        organizationId: org.organizationId,
        orderId: order.id,
        kind: "email",
        // Лента — краткая сводка, а не полная копия письма
        text: `Отправлен ${templateLabel} на ${to}: «${subject}»`.slice(0, 500),
        authorId: org.userId,
        authorName: auth.value.user.name ?? auth.value.user.email ?? null,
      },
    })
  } catch (error) {
    logged = false
    console.error("[orders/email] письмо ушло, но запись в ленту не сохранилась:", error)
  }

  let trackingLogged = true
  if (template === "invoice" || template === "act") {
    const payload: DispatchPayload = {
      version: 1,
      document: template,
      source: "smtp_template",
      channel: "email",
      recipient: to,
    }
    try {
      await prisma.orderNegotiation.create({
        data: {
          organizationId: org.organizationId,
          orderId: order.id,
          kind: DISPATCH_KIND,
          text: JSON.stringify(payload),
          authorId: org.userId,
          authorName: auth.value.user.name ?? auth.value.user.email ?? null,
        },
      })
    } catch (error) {
      trackingLogged = false
      console.error("[orders/email] письмо принято SMTP, но история отправки не сохранена:", error)
    }
  }
  return NextResponse.json({
    success: true,
    logged,
    trackingLogged,
    message:
      !logged || !trackingLogged
        ? "Письмо принято почтовым сервером, но не все записи истории сохранены. Не отправляйте повторно, пока не проверите почту."
        : "Письмо принято почтовым сервером. Доставка получателю не подтверждена.",
  })
}
