// lib/mail/connection.ts
//
// Почта организации: у каждой СВОЯ SMTP-настройка (Яндекс 360, Mail.ru для
// бизнеса или любой другой SMTP). Отдельная запись на организацию, пароль
// приложения хранится зашифрованным (как ATI-токен) и никогда не возвращается
// в ответах API.
//
// Зачем своя почта, а не общая рассылка: письма клиентам (счёт, акт) должны
// уходить от имени организации — с её ящика, её подписью и в её переписку,
// чтобы ответы клиента попадали в тот же ящик, а не в наш общий.

import { prisma } from "@/lib/prisma"
import { scopedWhere } from "@/lib/org"
import { decryptSecret, encryptSecret } from "@/lib/ati/secrets"
import { verifySmtp, type MailSendConfig } from "@/lib/mail/send"
import { isValidEmail, isValidFromName, isValidHost, isValidPort } from "@/lib/mail/validate"

export type MailConnectionResult =
  | { ok: true; config: MailSendConfig; connectionId: string }
  | { ok: false; code: "mail_not_connected" | "invalid"; error: string }

const NOT_CONNECTED: MailConnectionResult & { ok: false } = {
  ok: false,
  code: "mail_not_connected",
  error:
    "Почта организации не подключена. Подключите ящик в разделе «Организация» — письма клиентам будут уходить с него.",
}

const INVALID: MailConnectionResult & { ok: false } = {
  ok: false,
  code: "invalid",
  error: "Пароль приложения не читается. Сохраните почтовые настройки заново в разделе «Организация».",
}

export interface SaveMailInput {
  host: string
  port: number
  secure: boolean
  username: string
  fromName: string | null
  fromEmail: string
  /** Пустой/отсутствующий — оставить прежний пароль (при правке без смены пароля). */
  password?: string | null
}

export type SaveMailResult = { ok: true; id: string } | { ok: false; error: string }

/** Проверка полей; возвращает текст ошибки или null, если всё хорошо. */
export function validateMailInput(input: {
  host: string
  port: number
  secure: boolean
  username: string
  fromName: string | null
  fromEmail: string
  password: string | null | undefined
  hasExisting: boolean
}): string | null {
  const host = input.host.trim()
  if (!isValidHost(host)) {
    return "Укажите имя SMTP-сервера без «https://» и пути, например smtp.yandex.ru"
  }
  if (!isValidPort(input.port)) return "Разрешены только SMTP-порты 25, 465, 587 и 2525"
  if (typeof input.secure !== "boolean") return "Не указано, нужен ли SSL/TLS (secure)"
  const username = input.username.trim()
  if (!username || username.length > 255) return "Укажите логин (обычно адрес ящика)"
  const fromEmail = input.fromEmail.trim()
  if (!isValidEmail(fromEmail)) return "Укажите корректный адрес отправителя (от кого уходят письма)"
  const fromName = input.fromName?.trim() || null
  if (fromName && !isValidFromName(fromName)) {
    return "Имя отправителя не должно содержать <, >, кавычки и переводы строк"
  }
  const password = input.password?.trim() ?? null
  if (!input.hasExisting && !password) {
    return "Укажите пароль приложения (не пароль от ящика, а отдельный пароль приложения)"
  }
  if (password !== null && password.length > 512) {
    return "Пароль слишком длинный (максимум 512 символов)"
  }
  return null
}

/** Создать или обновить подключение организации. Пароль шифруется. */
export async function saveMailConnection(organizationId: string, input: SaveMailInput): Promise<SaveMailResult> {
  const existing = await prisma.mailConnection.findFirst({
    where: scopedWhere(organizationId, {}),
    select: { id: true },
  })

  const validationError = validateMailInput({
    host: input.host,
    port: input.port,
    secure: input.secure,
    username: input.username,
    fromName: input.fromName,
    fromEmail: input.fromEmail,
    password: input.password,
    hasExisting: Boolean(existing),
  })
  if (validationError) return { ok: false, error: validationError }

  const password = input.password?.trim() || null
  /** Явный тип: со сгенерированным клиентом Prisma спред Record<string, unknown> не проходил бы по типам. */
  const data: {
    host: string
    port: number
    secure: boolean
    username: string
    fromName: string | null
    fromEmail: string
    status: string
    lastError: null
    passwordEncrypted?: string
  } = {
    host: input.host.trim(),
    port: input.port,
    secure: input.secure,
    username: input.username.trim(),
    fromName: input.fromName?.trim() || null,
    fromEmail: input.fromEmail.trim(),
    // статус сбрасываем: настройки новые, их надо проверить
    status: "unverified",
    lastError: null,
  }
  if (password) data.passwordEncrypted = encryptSecret(password)

  if (existing) {
    // org-audit: ok — подключение загружено scopedWhere этой организации выше
    await prisma.mailConnection.update({ where: { id: existing.id, organizationId }, data })
    return { ok: true, id: existing.id }
  }
  const created = await prisma.mailConnection.create({
    data: { ...data, organizationId, passwordEncrypted: encryptSecret(password!) },
  })
  return { ok: true, id: created.id }
}

/** Настройки для отправки: расшифрованный пароль — только внутрь, не наружу. */
export async function getMailSendConfig(organizationId: string): Promise<MailConnectionResult> {
  const connection = await prisma.mailConnection.findFirst({
    where: scopedWhere(organizationId, {}),
  })
  if (!connection) return NOT_CONNECTED

  const password = decryptSecret(connection.passwordEncrypted)
  if (!password) return INVALID

  return {
    ok: true,
    connectionId: connection.id,
    config: {
      host: connection.host,
      port: connection.port,
      secure: connection.secure,
      username: connection.username,
      password,
      fromName: connection.fromName ?? null,
      fromEmail: connection.fromEmail,
    },
  }
}

/** Проверка подключения: SMTP логинится, статус пишется в запись. */
export async function verifyMailConnection(organizationId: string) {
  const loaded = await getMailSendConfig(organizationId)
  if (!loaded.ok) return loaded

  const result = await verifySmtp(loaded.config)
  const connection = await prisma.mailConnection.findFirst({
    where: scopedWhere(organizationId, {}),
    select: { id: true },
  })
  if (!connection) return NOT_CONNECTED

  // org-audit: ok — подключение загружено scopedWhere этой организации выше
  await prisma.mailConnection.update({
    where: { id: connection.id, organizationId },
    data: result.ok
      ? { status: "active", lastError: null, lastCheckAt: new Date() }
      : {
          status: "invalid",
          lastError: result.error ?? "SMTP не отвечает",
          lastCheckAt: new Date(),
        },
  })
  return result.ok ? { ok: true as const } : { ok: false as const, error: result.error ?? "SMTP не отвечает" }
}

/** Отключить почту организации (пароль удаляется безвозвратно). */
export async function disconnectMail(organizationId: string) {
  await prisma.mailConnection.deleteMany({ where: scopedWhere(organizationId, {}) })
}

/** Состояние подключения для UI — БЕЗ пароля, только метаданные. */
export async function mailConnectionStatus(organizationId: string) {
  const connection = await prisma.mailConnection.findFirst({
    where: scopedWhere(organizationId, {}),
    select: {
      id: true,
      host: true,
      port: true,
      secure: true,
      username: true,
      fromName: true,
      fromEmail: true,
      status: true,
      lastCheckAt: true,
      lastError: true,
    },
  })
  return {
    connected: Boolean(connection),
    connection: connection
      ? {
          ...connection,
          lastCheckAt: connection.lastCheckAt?.toISOString() ?? null,
        }
      : null,
  }
}
