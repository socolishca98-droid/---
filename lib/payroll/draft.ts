/** Черновой ручной расчёт. Никаких записей или фактических выплат не создаёт. */
export type PayDraftKind = "fixed" | "km" | "hour" | "shift" | "trip" | "percent" | "deduction"
export type PayDraftLine = { kind: PayDraftKind; amount: string; quantity: string }
export type PayDraftResult = {
  accrualKopecks: bigint
  deductionKopecks: bigint
  netKopecks: bigint
  lineKopecks: bigint[]
}

const MAX_LINES = 20
const MAX_MONEY = BigInt("100000000000") // 1 млрд рублей на строку
const MAX_QUANTITY = BigInt("1000000000") // 1 млн единиц с тремя знаками после запятой

/** Строгое чтение десятичного числа без floating point и скрытого округления. */
function decimal(value: string, scale: number): bigint | null {
  const match = /^(\d{1,12})(?:[.,](\d+))?$/.exec(value.trim())
  if (!match || (match[2]?.length ?? 0) > scale) return null
  return BigInt(match[1]) * BigInt(10 ** scale) + BigInt((match[2] ?? "").padEnd(scale, "0") || "0")
}

export function calculatePayDraft(lines: readonly PayDraftLine[]): {
  result: PayDraftResult | null
  error: string | null
} {
  if (!lines.length || lines.length > MAX_LINES) return { result: null, error: "Добавьте от 1 до 20 строк." }
  let accrual = BigInt("0")
  let deduction = BigInt("0")
  const amounts: bigint[] = []
  for (const [index, line] of lines.entries()) {
    const fail = (message: string) => ({ result: null, error: `Строка ${index + 1}: ${message}` })
    if (!["fixed", "km", "hour", "shift", "trip", "percent", "deduction"].includes(line.kind))
      return fail("неизвестный вид расчёта.")
    const money = decimal(line.amount, 2)
    if (money === null || money <= BigInt("0") || money > MAX_MONEY)
      return fail("укажите положительную сумму или ставку до 1 млрд ₽, не более двух знаков после запятой.")
    let value = money
    if (line.kind !== "fixed" && line.kind !== "deduction") {
      const quantity = decimal(line.quantity, 3)
      if (quantity === null || quantity <= BigInt("0") || quantity > MAX_QUANTITY)
        return fail("укажите положительное количество, не более трёх знаков после запятой.")
      if (line.kind === "percent" && quantity > BigInt("100000")) return fail("процент не может быть больше 100.")
      // half-up до копейки для каждой строки; проценты делятся ещё на 100.
      const divisor = line.kind === "percent" ? BigInt("100000") : BigInt("1000")
      value = (money * quantity + divisor / BigInt("2")) / divisor
      if (value === BigInt("0") || value > MAX_MONEY) return fail("результат должен быть от 1 копейки до 1 млрд ₽.")
    }
    amounts.push(value)
    if (line.kind === "deduction") deduction += value
    else accrual += value
  }
  return {
    result: {
      accrualKopecks: accrual,
      deductionKopecks: deduction,
      netKopecks: accrual - deduction,
      lineKopecks: amounts,
    },
    error: null,
  }
}

export function formatPayKopecks(value: bigint): string {
  const sign = value < BigInt("0") ? "−" : ""
  const abs = value < BigInt("0") ? -value : value
  return `${sign}${(abs / BigInt("100")).toLocaleString("ru-RU")},${String(abs % BigInt("100")).padStart(2, "0")} ₽`
}
