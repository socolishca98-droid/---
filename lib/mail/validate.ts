// lib/mail/validate.ts
//
// Проверки ввода для почтовых настроек и письма. Чистые функции без
// зависимостей — проверяются unit-тестами (tests/mail-validate.test.mjs).
//
// Почтовые реквизиты вводит человек, и почта упадёт на любой мелочи:
// лишний пробел в сервере, «https://» перед именем хоста, умный апостроф в
// пароле приложения. Проверяем до сохранения, а не после первой отправки.

/** Грубо, но надёжно: local@domain.tld, без пробелов и переносов. */
export const EMAIL_RE = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/

export function isValidEmail(value: string): boolean {
  if (!value || value.length > 320) return false
  return EMAIL_RE.test(value)
}

/**
 * Имя SMTP-хоста: smtp.yandex.ru, mail.example.com, 192.168.0.10.
 * Схему («https://») и путь не принимаем — nodemailer ждёт имя хоста,
 * и «smtps://smtp.yandex.ru» даёт непонятное «getaddrinfo ENOTFOUND».
 */
export function isValidHost(value: string): boolean {
  if (!value || value.length > 253) return false
  if (/[\s/:@]/.test(value)) return false
  // метка: буквы/цифры/дефисы, не начинается и не кончается дефисом
  const label = /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) {
    return value.split(".").every((part) => Number(part) <= 255)
  }
  return value.split(".").every((part) => label.test(part))
}

/** Только распространённые SMTP-порты: настройки не должны сканировать произвольные службы. */
export function isValidPort(value: number): boolean {
  return Number.isInteger(value) && [25, 465, 587, 2525].includes(value)
}

/**
 * Имя отправителя — попадает в заголовок From: «Имя <mail@домен>».
 * Угловые скобки, кавычки и переводы строк в имени ломали бы заголовок
 * (и позволяли бы подсунуть чужой адрес), поэтому их отсекаем.
 */
export function isValidFromName(value: string): boolean {
  if (value.length > 255) return false
  return !/[<>"\r\n]/.test(value)
}

/** Тема письма: без переводов строк (инъекция заголовков), не длиннее 200. */
export function isValidSubject(value: string): boolean {
  if (!value.trim() || value.length > 200) return false
  return !/[\r\n]/.test(value)
}

/** Тело письма: до 10 000 символов — этого хватает любому счёту или акту. */
export const MAIL_BODY_MAX = 10_000

export function isValidBody(value: string): boolean {
  return Boolean(value && value.trim()) && value.length <= MAIL_BODY_MAX
}

/**
 * Текст ошибки SMTP в одну строку и без чужих подробностей — его видят в
 * настройках и в ответе API. Сам пароль приложения ни в какую ошибку не
 * попадает: nodemailer его в текст ошибки не включает.
 */
export function sanitizeMailError(error: unknown, fallback = "ошибка SMTP"): string {
  const raw = error instanceof Error ? error.message : String(error ?? "")
  const clean = raw.replace(/\s+/g, " ").trim()
  if (!clean) return fallback
  return clean.length > 300 ? `${clean.slice(0, 300)}…` : clean
}
