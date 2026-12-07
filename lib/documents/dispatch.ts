/** Запись об отправке: письмо по шаблону не является файлом документа. */
export const DISPATCH_KIND = "document_dispatch"
export const DISPATCH_CANCEL_KIND = "document_dispatch_cancel"
export type DispatchDocument = "invoice" | "act"
export type DispatchChannel = "email" | "messenger" | "paper" | "other"
export type DispatchSource = "smtp_template" | "manual"
export type DispatchPayload = {
  version: 1
  document: DispatchDocument
  source: DispatchSource
  channel: DispatchChannel
  recipient: string
}
export type DispatchEntry = DispatchPayload & {
  id: string
  orderId: string
  authorName: string | null
  createdAt: string
  cancelled?: { authorName: string | null; createdAt: string }
}

export function parseDispatchPayload(text: string | null): DispatchPayload | null {
  if (!text) return null
  try {
    const v: unknown = JSON.parse(text)
    if (!v || typeof v !== "object") return null
    const p = v as Record<string, unknown>
    if (p.version !== 1 || (p.document !== "invoice" && p.document !== "act")) return null
    if (p.source !== "smtp_template" && p.source !== "manual") return null
    if (!["email", "messenger", "paper", "other"].includes(String(p.channel))) return null
    if (p.source === "smtp_template" && p.channel !== "email") return null
    if (typeof p.recipient !== "string" || !p.recipient.trim() || p.recipient.length > 320) return null
    return p as DispatchPayload
  } catch {
    return null
  }
}

export function describeDispatch(row: {
  id: string
  orderId: string
  text: string | null
  authorName: string | null
  createdAt: Date
}): DispatchEntry | null {
  const payload = parseDispatchPayload(row.text)
  return payload
    ? {
        ...payload,
        id: row.id,
        orderId: row.orderId,
        authorName: row.authorName,
        createdAt: row.createdAt.toISOString(),
      }
    : null
}

/** Отмена — отдельное событие, исходную отметку не удаляем из истории. */
export function dispatchHistory(
  rows: Array<{
    id: string
    orderId: string
    kind: string
    text: string | null
    authorName: string | null
    createdAt: Date
  }>
): DispatchEntry[] {
  const cancellations = new Map<string, { authorName: string | null; createdAt: string }>()
  for (const row of rows) {
    if (row.kind !== DISPATCH_CANCEL_KIND || !row.text) continue
    try {
      const data: unknown = JSON.parse(row.text)
      if (!data || typeof data !== "object") continue
      const item = data as Record<string, unknown>
      if (item.version !== 1 || typeof item.target !== "string") continue
      const key = `${row.orderId}:${item.target}`
      if (!cancellations.has(key))
        cancellations.set(key, { authorName: row.authorName, createdAt: row.createdAt.toISOString() })
    } catch {
      /* неизвестное событие игнорируем */
    }
  }
  return rows
    .filter((row) => row.kind === DISPATCH_KIND)
    .map((row) => {
      const entry = describeDispatch(row)
      if (!entry) return null
      const cancelled = cancellations.get(`${entry.orderId}:${entry.id}`)
      return cancelled && entry.source === "manual" ? { ...entry, cancelled } : entry
    })
    .filter((entry): entry is DispatchEntry => entry !== null)
}
