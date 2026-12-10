/** Читает рубли с копейками без операций с плавающей точкой. */
export function parseLedgerRubles(value: string): string | null {
  const m = /^(\d{1,14})(?:[.,](\d{1,2}))?$/.exec(value.trim())
  if (!m) return null
  const amount = BigInt(m[1]) * BigInt(100) + BigInt((m[2] ?? "").padEnd(2, "0") || "0")
  return amount > BigInt(0) && amount <= BigInt("9007199254740991") ? amount.toString() : null
}

export function formatLedgerKopecks(value: string | null): string {
  if (value === null || !/^\d+$/.test(value)) return "неизвестно"
  const amount = BigInt(value)
  return `${(amount / BigInt(100)).toLocaleString("ru-RU")},${(amount % BigInt(100)).toString().padStart(2, "0")} ₽`
}
