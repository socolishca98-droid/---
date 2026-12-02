// lib/clients/normalize.ts
//
// Приведение названий клиентов к сравнимому виду (задача 5).
//
// Главная задача — узнать одного и того же клиента, записанного по-разному:
//   «ООО "Ромашка"», «ООО Ромашка», «ромашка», «ООО  РОМАШКА  »
// При импорте базы это решает, обновлять карточку или заводить дубль.

/** Правовые формы и служебные слова, которые не отличают одного клиента от другого. */
const LEGAL_FORMS = [
  "ооо",
  "оао",
  "зао",
  "пао",
  "ао",
  "ип",
  "тоо",
  "нао",
  "гуп",
  "муп",
  "фгуп",
  "нко",
  "анпо",
  "спк",
  "кфх",
  "ltd",
  "llc",
  "inc",
  "gmbh",
]

/**
 * Ключ сравнения названий: нижний регистр, без правовой формы, кавычек и
 * лишних знаков, ё → е. Пустая строка означает, что от названия ничего не
 * осталось (например, в колонке было только «ООО»).
 */
export function clientNameKey(value: unknown): string {
  if (typeof value !== "string") return ""

  let text = value
    .toLowerCase()
    .replace(/ё/g, "е")
    // кавычки всех видов и прочая типографика
    .replace(/[«»"'`„“”‚‘’]/g, " ")
    .replace(/[.,;:()\[\]{}*]/g, " ")
    .replace(/\s+/g, " ")
    .trim()

  // правовая форма может стоять в начале или в конце («Ромашка ООО»)
  const words = text.split(" ").filter(Boolean)
  const meaningful = words.filter((word) => !LEGAL_FORMS.includes(word))

  text = meaningful.join(" ").trim()
  return text
}

/** Название так, как его показываем: одна строка, без лишних пробелов. */
export function cleanClientName(value: unknown): string {
  if (typeof value !== "string") return ""
  return value.replace(/\s+/g, " ").trim()
}

/** Телефон в одном виде: только цифры и ведущий «+», чтобы «8 900» и «+7 900» сравнились. */
export function normalizePhone(value: unknown): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (!trimmed) return null

  const digits = trimmed.replace(/[^\d]/g, "")
  if (digits.length === 0) return null

  // 8XXXXXXXXXX и 7XXXXXXXXXX — один и тот же российский номер
  if (digits.length === 11 && (digits.startsWith("8") || digits.startsWith("7"))) {
    return `+7${digits.slice(1)}`
  }
  if (digits.length === 10) return `+7${digits}`

  return trimmed.startsWith("+") ? `+${digits}` : digits
}

/**
 * Все телефоны из свободной строки. В базах бывает перечисление:
 * «+7 900 111-22-33, 8 (495) 222-33-44; 9003334455» — клиенту нужны ВСЕ номера,
 * а не один угаданный. Ищем телефонную форму (группа 3-3-2-2 с опциональным
 * кодом страны), а не «любую цепочку цифр»: иначе 12-значный ИНН склеился бы
 * с соседним номером в один «телефон». Совпадение, которому непосредственно
 * предшествует цифра, — это хвост чужого числа, а не номер.
 */
const PHONE_PATTERN = /(?:\+?7|8)?[\s\-().]*\d{3}[\s\-().]*\d{3}[\s\-().]*\d{2}[\s\-().]*\d{2}(?!\d)/g

export function extractPhones(value: unknown): string[] {
  if (typeof value !== "string") return []

  const phones: string[] = []
  const seen = new Set<string>()

  for (const match of value.matchAll(PHONE_PATTERN)) {
    const index = match.index ?? 0
    const previous = index > 0 ? value[index - 1] : ""
    // совпадение начинается внутри более длинного числа — это не телефон
    if (previous && /\d/.test(previous)) continue

    const raw = match[0]
    const digits = raw.replace(/\D/g, "")

    let normalized: string | null = null
    if (digits.length === 10) {
      // голые 10 цифр без восьмерки — похоже на мобильный; городские номера
      // без кода страны почти всегда пишут с 8/+7, а «906…» почти никогда не ИНН
      normalized = digits.startsWith("9") ? `+7${digits}` : null
    } else if (digits.length === 11 && (digits.startsWith("7") || digits.startsWith("8"))) {
      normalized = `+7${digits.slice(1)}`
    } else if (raw.trim().startsWith("+") && digits.length >= 10 && digits.length <= 15) {
      // зарубежный номер с явным плюсом
      normalized = `+${digits}`
    }
    if (!normalized || seen.has(normalized)) continue

    seen.add(normalized)
    phones.push(normalized)
  }

  return phones
}

/**
 * Имя контакта, приклеенное к телефону в скобках: «+7 922 209-23-57 (Гирева)».
 * Только В КОНЦЕ строки, без цифр и без служебных слов («(доб. 123)», «(факс)»
 * контактом не считаются). Чужая база почти везде хранит контакт так; импорт
 * вытаскивает его в свою колонку, а не теряет и не вплетает в название компании.
 */
const NOT_CONTACT_WORDS = new Set([
  "доб",
  "ext",
  "факс",
  "тел",
  "телефон",
  "моб",
  "мобильный",
  "домашний",
  "рабочий",
  "основной",
  "aux",
])
export function extractContactName(value: unknown): string | null {
  if (typeof value !== "string") return null
  const match = value.match(/\(([^()\d]{0,78}[A-Za-zА-Яа-яЁё][^()\d]{0,78})\)\s*$/)
  if (!match) return null
  const inner = cleanClientName(match[1]).toLowerCase().replace(/ё/g, "е").replace(/[.]/g, "").trim()
  if (NOT_CONTACT_WORDS.has(inner)) return null
  return cleanClientName(match[1]) || null
}

/** Первый e-mail из строки или null. */
export function extractEmail(value: unknown): string | null {
  if (typeof value !== "string") return null
  const match = value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)
  return match ? match[0] : null
}

/**
 * Контрольная сумма ИНН (10 или 12 цифр). Формат проверяет normalizeInn,
 * здесь — то, что цифры согласованы: для проданных клиенту баз это отличает
 * настоящий реквизит от «760100000000» в бланке.
 */
export function innChecksumValid(inn: string): boolean {
  const digits = inn.replace(/\D/g, "")
  if (!/^\d{10}$|^\d{12}$/.test(digits)) return false

  const nums = digits.split("").map(Number)

  if (nums.length === 10) {
    const weights = [2, 4, 10, 3, 5, 9, 4, 6, 8]
    const check = (weights.reduce((sum, weight, i) => sum + weight * nums[i], 0) % 11) % 10
    return check === nums[9]
  }

  const weights1 = [7, 2, 4, 10, 3, 5, 9, 4, 6, 8]
  let check1 = weights1.reduce((sum, weight, i) => sum + weight * nums[i], 0) % 11
  if (check1 === 10) check1 = 0
  if (check1 !== nums[10]) return false

  const weights2 = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8]
  let check2 = weights2.reduce((sum, weight, i) => sum + weight * nums[i], 0) % 11
  if (check2 === 10) check2 = 0
  return check2 === nums[11]
}

/** ИНН — только цифры; иначе null (чтобы «б/н» и прочее не попали в реквизиты). */
export function normalizeInn(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null
  const digits = String(value).replace(/[^\d]/g, "")
  if (digits.length === 10 || digits.length === 12) return digits
  return null
}

/** КПП — ровно 9 цифр, иначе null. */
export function normalizeKpp(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null
  const digits = String(value).replace(/[^\d]/g, "")
  return digits.length === 9 ? digits : null
}

/** Отсрочка в днях: «14 дней», «отсрочка 14», «14» → 14. Отрицательное и мусор — null. */
export function normalizeDeferredDays(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 && value <= 365 ? Math.round(value) : null
  }
  if (typeof value !== "string") return null

  const match = value.match(/\d+/)
  if (!match) return null

  const days = Number(match[0])
  if (!Number.isFinite(days) || days < 0 || days > 365) return null
  return days
}

/** Форма оплаты из свободного текста: «безнал», «наличные», «по счёту». */
export function normalizePaymentType(value: unknown): string | null {
  if (typeof value !== "string") return null
  const text = value.toLowerCase().replace(/ё/g, "е")

  if (/наличн|кэш|cash|(^|\s)нал(\s|$)/.test(text) && !/безнал/.test(text)) return "cash"
  if (/безнал|по\s*сч|счет|счёт|перечислен|платеж|банк|bank/.test(text)) return "bank"
  if (/карт|card/.test(text)) return "card"
  return null
}

/** НДС из свободного текста: «без НДС», «НДС 22%», «с НДС». */
export function normalizeVatType(value: unknown): string | null {
  if (typeof value !== "string") return null
  const text = value.toLowerCase().replace(/ё/g, "е")

  // Порядок важен: «НДС 22%» содержит «2%», поэтому конкретные ставки
  // проверяем раньше общего «\b…%». Плюс \b не работает с кириллицей —
  // границы слов задаём явно. Код vat20 хранится в заказах исторически:
  // с 2026 года основная ставка — 22%.
  if (/(^|\s)0\s*%|без\s*ндс|не\s*облага/.test(text)) return "none"
  if (/22\s*%/.test(text)) return "vat20"
  if (/20\s*%/.test(text)) return "vat20"
  if (/10\s*%/.test(text)) return "vat10"
  if (/(^|\s)ндс(\s|$)|с\s*ндс/.test(text)) return "included"
  return null
}
