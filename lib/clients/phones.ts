// lib/clients/phones.ts
//
// Все телефоны клиента. В базе клиент — это зачастую «Иванов, 900 111-22-33,
// 900 222-33-44 (бухгалтерия)», поэтому карточка хранит список номеров в
// JSON-колонке phones. Первый номер продублирован в поле phone: туда смотрят
// старые места — tel:-ссылки, списки, поиск, — а полный список читается здесь.

/** JSON-массив телефонов → список. Держится возле импорта: записи приходят оттуда. */
export function parsePhonesJson(raw: string | null | undefined, fallbackPhone?: string | null): string[] {
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        const list = dedupePhones(parsed.filter((item): item is string => typeof item === "string"))
        if (list.length > 0) return list
      }
    } catch {
      // битый JSON — молча откатываемся на phone, а не роняем список клиентов
    }
  }

  const fallback = fallbackPhone?.trim()
  return fallback ? [fallback] : []
}

/** Список → JSON-массив или null, если номеров нет (колонку не заполняем пустышкой). */
export function serializePhones(phones: string[]): string | null {
  const list = dedupePhones(phones.map((phone) => phone.trim()).filter(Boolean))
  return list.length > 0 ? JSON.stringify(list) : null
}

/** Не больше 10 номеров на карточку и без повторов — файл может содержать мусор. */
export function dedupePhones(phones: string[]): string[] {
  const seen = new Set<string>()
  const list: string[] = []

  for (const phone of phones) {
    if (seen.has(phone)) continue
    seen.add(phone)
    list.push(phone)
    if (list.length >= 10) break
  }

  return list
}

/**
 * Телефоны из карточки так, как их видно в интерфейсе: всегда минимум список
 * (возможно пустой), первый — основной.
 */
export function clientPhones(client: { phones?: string | null; phone?: string | null }): string[] {
  return parsePhonesJson(client.phones, client.phone)
}
