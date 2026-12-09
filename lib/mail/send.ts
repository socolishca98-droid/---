// lib/mail/send.ts
//
// Отправка письма через SMTP организации. Тонкая обёртка над nodemailer:
// никакой магии — сервер, порт, логин и пароль приложения берутся из
// MailConnection организации (lib/mail/connection.ts).
//
// Таймауты короткие: если почтовик лежит, логист должен увидеть понятную
// ошибку за 15 секунд, а не ждать минуту, глядя на «Отправка…».

import nodemailer from "nodemailer"
import { lookup } from "node:dns/promises"
import { isIP } from "node:net"

import { isValidPort, sanitizeMailError } from "@/lib/mail/validate"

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

// SMTP is an outbound network primitive. Resolve once, reject non-public or
// mixed answers, then connect to the validated IP (not a second DNS lookup).
// IPv6 is intentionally unsupported until all special ranges can be verified.
export function isPublicSmtpIpv4(address: string): boolean {
  if (isIP(address) !== 4) return false
  const [a, b, c] = address.split(".").map(Number)
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  )
}

async function createTransport(config: MailSendConfig) {
  if (!isValidPort(config.port)) throw new Error("Разрешены только SMTP-порты 25, 465, 587 и 2525")
  const answers = isIP(config.host) ? [{ address: config.host }] : await lookup(config.host, { all: true, family: 4 })
  if (!answers.length || answers.some((answer) => !isPublicSmtpIpv4(answer.address))) {
    throw new Error("SMTP-сервер должен иметь публичный IPv4-адрес")
  }
  return nodemailer.createTransport({
    host: answers[0].address,
    port: config.port,
    secure: config.secure,
    // Connect to the pinned IP, but validate TLS/SNI against the original name.
    ...(isIP(config.host) ? {} : { tls: { servername: config.host } }),
    auth: { user: config.username, pass: config.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  })
}

/** «Имя <mail@домен>» — имя без спецсимволов проверено при сохранении. */
export function buildFrom(config: MailSendConfig): string {
  const name = config.fromName?.trim()
  return name ? `${name} <${config.fromEmail}>` : config.fromEmail
}

/** Живая проверка: SMTP логинится и отвечает. Пароль никуда не сохраняется. */
export async function verifySmtp(config: MailSendConfig): Promise<SendResult> {
  let transport: Awaited<ReturnType<typeof createTransport>> | undefined
  try {
    transport = await createTransport(config)
    await transport.verify()
    return { ok: true }
  } catch (error) {
    return { ok: false, error: sanitizeMailError(error, "SMTP не отвечает") }
  } finally {
    transport?.close()
  }
}

/** Отправка одного письма. Ошибку возвращаем, а не бросаем: UI покажет как есть. */
export async function sendSmtpMail(
  config: MailSendConfig,
  message: { to: string; subject: string; text: string }
): Promise<SendResult> {
  let transport: Awaited<ReturnType<typeof createTransport>> | undefined
  try {
    transport = await createTransport(config)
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
    transport?.close()
  }
}
