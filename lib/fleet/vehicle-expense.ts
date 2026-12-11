export const VEHICLE_EXPENSE_TYPES = {
  fuel: "Топливо",
  toll: "Платные дороги и стоянки",
  repair: "Работы и ремонт",
  materials: "Запчасти и материалы",
  other: "Прочее",
} as const

export function validateVehicleExpense(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Некорректные данные" } as const
  const input = body as Record<string, unknown>
  if (Object.keys(input).some((key) => !["type", "amount", "spentAt", "note"].includes(key)))
    return { error: "Неизвестные поля расхода" } as const
  const type = input.type
  if (typeof type !== "string" || !Object.hasOwn(VEHICLE_EXPENSE_TYPES, type))
    return { error: "Выберите вид расхода" } as const
  const amount = typeof input.amount === "number" ? input.amount : Number(input.amount)
  if (!Number.isInteger(amount) || amount < 1 || amount > 10_000_000)
    return { error: "Сумма — целое число от 1 до 10 000 000 рублей" } as const
  if (typeof input.spentAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.spentAt))
    return { error: "Укажите дату расхода" } as const
  const spentAt = new Date(`${input.spentAt}T12:00:00.000Z`)
  if (Number.isNaN(spentAt.valueOf()) || spentAt.toISOString().slice(0, 10) !== input.spentAt)
    return { error: "Дата расхода указана неверно" } as const
  if (input.note != null && (typeof input.note !== "string" || input.note.length > 500))
    return { error: "Описание — не более 500 символов" } as const
  return {
    data: { type, amount, spentAt, note: typeof input.note === "string" ? input.note.trim() || null : null },
  } as const
}
