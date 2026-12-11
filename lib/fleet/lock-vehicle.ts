import "server-only"
import type { Prisma } from "@prisma/client"
import { scopedWhere } from "@/lib/org"

/**
 * Блокирует машину до конца транзакции, не меняя время карточки. Используется
 * при записи автономных расходов и удалении/архивации. Водителей нужно
 * блокировать раньше машины: это единый порядок для обоих сценариев.
 */
export async function lockVehicle(
  tx: Pick<Prisma.TransactionClient, "vehicle">,
  organizationId: string,
  vehicleId: string,
  activeOnly: boolean
): Promise<boolean> {
  const active = activeOnly ? { archivedAt: null } : {}
  const vehicle = await tx.vehicle.findFirst({
    where: scopedWhere(organizationId, { id: vehicleId, ...active }),
    select: { updatedAt: true },
  })
  if (!vehicle) return false
  const locked = await tx.vehicle.updateMany({
    where: scopedWhere(organizationId, { id: vehicleId, ...active, updatedAt: vehicle.updatedAt }),
    data: { updatedAt: vehicle.updatedAt },
  })
  return locked.count === 1
}
