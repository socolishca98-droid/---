// lib/mail/send.ts
//
// Отправка письма через SMTP организации. Тонкая обёртка над nodemailer:
// никакой магии — сервер, порт, логин и пароль приложения берутся из
// MailConnection организации (lib/mail/connection.ts).
//
// Таймауты короткие: если почтовик лежит, логист должен увидеть понятную
// ошибку за 15 секунд, а не ждать минуту, глядя на «Отправка…».

import nodemailer from "nodemailer"

import { sanitizeMailError } from "@/lib/mail/validate"

export interface MailSendConfig {
  host: string
  port: number
  secure: boolean
  username: string
  password: string
  fromName: string | null
  fromEmail: string
}

export interface SendResult {
  ok: boolean
  /** Краткая ошибка для UI/лога; пароль в ней не бывает. */
  error?: string
}

function createTransport(config: MailSendConfig) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.username, pass: config.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    // tls.rejectUnauthorized не трогаем: самоподписанный сертификат должен
    // падать с ошибкой, а не отправлять письмо молча в обход проверки.
  })
}

/** «Имя <mail@домен>» — имя без спецсимволов проверено при сохранении. */
export function buildFrom(config: MailSendConfig): string {
  const name = config.fromName?.trim()
  return name ? `${name} <${config.fromEmail}>` : config.fromEmail
}

/** Живая проверка: SMTP логинится и отвечает. Пароль никуда не сохраняется. */
export async function verifySmtp(config: MailSendConfig): Promise<SendResult> {
  const transport = createTransport(config)
  try {
    await transport.verify()
    return { ok: true }
  } catch (error) {
    return { ok: false, error: sanitizeMailError(error, "SMTP не отвечает") }
  } finally {
    transport.close()
  }
}

/** Отправка одного письма. Ошибку возвращаем, а не бросаем: UI покажет как есть. */
export async function sendSmtpMail(
  config: MailSendConfig,
  message: { to: string; subject: string; text: string }
): Promise<SendResult> {
  const transport = createTransport(config)
  try {
    const result = await transport.sendMail({
      from: buildFrom(config),
      to: message.to,
      subject: message.subject,
      text: message.text,
    })
    if (!Array.isArray(result.accepted) || result.accepted.length === 0) {
      return { ok: false, error: "почтовый сервер не подтвердил приём получателя; проверьте почту перед повтором" }
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: sanitizeMailError(error, "отправка не подтверждена; проверьте почту перед повтором") }
  } finally {
    transport.close()
  }
}
