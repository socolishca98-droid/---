import "server-only"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { scopedWhere } from "@/lib/org"
import { validateVehicleExpense } from "@/lib/fleet/vehicle-expense"
import { EXPENSE_FIELDS } from "@/lib/fleet/expense-receipt"
import { lockVehicle } from "@/lib/fleet/lock-vehicle"

type Values = NonNullable<ReturnType<typeof validateVehicleExpense>["data"]>
type ExpenseDb = Pick<Prisma.TransactionClient, "vehicleExpense">

/** Повтор запроса с тем же ключом не должен записать расход дважды. */
export async function saveVehicleExpense(params: {
  organizationId: string
  vehicleId: string
  userId: string
  clientId: string
  values: Values
  receipt: { bytes: Buffer; mime: string; hash: string } | null
  /** Для водителя проверка закрепления и запись выполняются в одной транзакции. */
  driverId?: string
}) {
  async function previous(db: ExpenseDb) {
    const item = await db.vehicleExpense.findFirst({
      where: scopedWhere(params.organizationId, { clientId: params.clientId }),
      select: EXPENSE_FIELDS,
    })
    if (!item) return null
    const same =
      !item.voidedAt &&
      item.vehicleId === params.vehicleId &&
      item.createdById === params.userId &&
      item.type === params.values.type &&
      item.amount === params.values.amount &&
      item.spentAt.getTime() === params.values.spentAt.getTime() &&
      item.note === params.values.note &&
      (item.receiptHash ?? null) === (params.receipt?.hash ?? null)
    return same
      ? ({ expense: item, conflict: false, vehicleChanged: false } as const)
      : ({ expense: null, conflict: true, vehicleChanged: false } as const)
  }
  async function create(db: ExpenseDb) {
    const found = await previous(db)
    if (found) return found
    const expense = await db.vehicleExpense.create({
      data: {
        type: params.values.type,
        amount: params.values.amount,
        spentAt: params.values.spentAt,
        note: params.values.note,
        organizationId: params.organizationId,
        vehicleId: params.vehicleId,
        createdById: params.userId,
        clientId: params.clientId,
        receiptBytes: params.receipt?.bytes ?? null,
        receiptMime: params.receipt?.mime ?? null,
        receiptHash: params.receipt?.hash ?? null,
      },
      select: EXPENSE_FIELDS,
    })
    return { expense, conflict: false, vehicleChanged: false } as const
  }
  try {
    const driverId = params.driverId
    return await prisma.$transaction(async (tx) => {
      const changed = { expense: null, conflict: false, vehicleChanged: true } as const
      if (driverId) {
        const driver = await tx.driver.findFirst({
          where: scopedWhere(params.organizationId, { id: driverId, vehicleId: params.vehicleId, archivedAt: null }),
          select: { updatedAt: true },
        })
        if (!driver) return changed
        // Условное обновление теми же значениями блокирует строку до конца транзакции.
        // Сохраняем updatedAt и проверяем его, чтобы не перезаписать параллельное изменение.
        // Переназначение также обновляет эту строку и не может пройти между проверкой и записью.
        const locked = await tx.driver.updateMany({
          where: scopedWhere(params.organizationId, {
            id: driverId,
            vehicleId: params.vehicleId,
            archivedAt: null,
            updatedAt: driver.updatedAt,
          }),
          data: { vehicleId: params.vehicleId, updatedAt: driver.updatedAt },
        })
        if (locked.count !== 1) return changed
      }
      if (!(await lockVehicle(tx, params.organizationId, params.vehicleId, true))) return changed
      return create(tx)
    })
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      // PostgreSQL откатывает транзакцию при нарушении уникальности: читать нужно уже вне неё.
      const raced = await previous(prisma)
      if (raced) return raced
    }
    throw error
  }
}

export function parseExpenseRequest(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Некорректные данные" } as const
  const { clientId, receipt, ...values } = body as Record<string, unknown>
  if (
    typeof clientId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientId)
  )
    return { error: "Не удалось определить запись. Обновите страницу." } as const
  const validated = validateVehicleExpense(values)
  return validated.error
    ? ({ error: validated.error } as const)
    : ({ clientId, data: validated.data, receipt } as const)
}
