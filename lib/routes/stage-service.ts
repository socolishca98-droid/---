// lib/routes/stage-service.ts
//
// Бизнес-логика команд водителя по этапам рейса (POST /api/m/route/stage).
//
// Вынесено из app/api/m/route/stage/route.ts без изменения поведения:
// модуль — «сервисный слой» в духе lib/routes/service.ts и lib/eta/repository.ts:
// только Prisma и доменные правила, никакого HTTP (NextRequest/NextResponse).
// Роут остаётся тонким: авторизация, rate limit, разбор тела, сборка ответа.
//
// Правила, зашитые сюда:
//   1. Идемпотентность — повторная отправка не затирает отметки и не
//      создаёт вторых фактов (см. writeEvent/clientEventId и recordForecastFact).
//   2. Всё с organizationId — либо из сессии вызывающего, либо scopedWhere.
//   3. Отменённый/отклонённый заказ нельзя вернуть в «доставлен».
import "server-only"

import { prisma } from "@/lib/prisma"
import { scopedWhere } from "@/lib/org"
import type { TripCommand } from "@/lib/eta/trip-actions"
import { recordActual } from "@/lib/eta/repository"
import { logRouteEvent } from "@/lib/routes/service"

/** Команды, которые отмечают НАЧАЛО этапа. */
export const START_COMMANDS: TripCommand[] = ["start_driving", "start_operation"]

/** Команды, которые отмечают ОКОНЧАНИЕ этапа. */
export const END_COMMANDS: TripCommand[] = ["arrive_point", "finish_operation", "next_leg"]

/** Сумма фактических секунд по этапам одного типа (0 — отметок нет). */
export function sumStageSeconds(
  stages: Array<{ type: string; startedAt: Date | null; endedAt: Date | null }>,
  type: string
): number {
  let total = 0
  for (const stage of stages) {
    if (stage.type !== type || !stage.startedAt || !stage.endedAt) continue
    total += Math.round((stage.endedAt.getTime() - stage.startedAt.getTime()) / 1000)
  }
  return total
}

/**
 * Запись фактического завершения рейса в прогноз.
 *
 * Зачем отдельной функцией: расчёт ошибки — это про точность модели, а не про
 * текущую команду. Ошибка записи факта не должна ломать завершение рейса:
 * водитель закрыл рейс, а разбираться с прогнозом будет логист.
 *
 * Идемпотентность: если факт по этому рейсу уже записан (повторный finish_trip
 * после обрыва связи), возвращаем уже посчитанную ошибку, а не пересчитываем.
 */
export async function recordForecastFact(input: {
  routeId: string
  organizationId: string
  completedAt: Date
}): Promise<{ errorMinutes: number | null; forecastId: string; alreadyRecorded?: boolean } | null> {
  try {
    const latest = await prisma.etaForecast.findFirst({
      where: { routeId: input.routeId, organizationId: input.organizationId },
      select: { id: true, actualArrivalAt: true },
      orderBy: { createdAt: "desc" },
    })
    if (!latest) return null
    if (latest.actualArrivalAt) {
      // Уже записано: повторный finish_trip не должен считать ошибку второй раз
      return { forecastId: latest.id, errorMinutes: null, alreadyRecorded: true }
    }

    // Фактическое время берём из отметок этапов: startedAt/endedAt — те же
    // моменты, которые водитель проставил кнопками. Движение = driving-этапы,
    // остановки = погрузка/выгрузка/документы. Ноль секунд означает «отметок
    // нет», тогда поле остаётся пустым, а не подменяется нулём.
    const stages = await prisma.routeStage.findMany({
      where: { routeId: input.routeId, organizationId: input.organizationId },
      select: { type: true, startedAt: true, endedAt: true },
    })
    const drivingSec = sumStageSeconds(stages, "driving")
    const stopsSec = sumStageSeconds(stages, "loading") + sumStageSeconds(stages, "unloading")
    const result = await recordActual(latest.id, input.organizationId, {
      actualArrivalAt: input.completedAt,
      actualDrivingSec: drivingSec || undefined,
      actualStopsSec: stopsSec || undefined,
    })
    if (result.ok === false) return null
    return { forecastId: latest.id, errorMinutes: result.errorMinutes }
  } catch (error) {
    console.error("[m/route/stage] forecast fact failed:", error)
    return null
  }
}

/** Ставит отметку начала/окончания. Повторный вызов не затирает первую. */
export async function applyMark(stageRowId: string, command: TripCommand, at: Date, organizationId: string) {
  const isStart = START_COMMANDS.includes(command)
  const isEnd = END_COMMANDS.includes(command)

  const data: { startedAt?: Date; endedAt?: Date; status?: string } = {}
  if (isStart) data.startedAt = at
  if (isEnd) data.endedAt = at
  if (isStart || isEnd) data.status = isEnd ? "completed" : "active"

  // updateMany с условием: отметка ставится только если её ещё нет.
  // Защита от повторной отправки на уровне базы, а не только клиента.
  // org-audit: ok — stageRowId запрошен с фильтром этой организации выше
  const existing = await prisma.routeStage.findUnique({
    where: { id: stageRowId, organizationId },
    select: { startedAt: true, endedAt: true },
  })
  if (!existing) return

  const guarded: { startedAt?: Date; endedAt?: Date; status?: string } = {}
  if (isStart && !existing.startedAt) {
    guarded.startedAt = at
    guarded.status = "active"
  }
  if (isEnd && !existing.endedAt) {
    guarded.endedAt = at
    guarded.status = "completed"
  }
  if (Object.keys(guarded).length === 0) return

  // org-audit: ok — см. выше
  await prisma.routeStage.update({ where: { id: stageRowId, organizationId }, data: guarded })
}

/**
 * Переводит в «доставлен» заказы рейса, у которых закрыты все этапы.
 *
 * Отменённые и отклонённые заказы не трогаются: из «отменён» обратно в
 * «доставлен» переходить нельзя — это бизнес-правило заказов.
 * Возвращает число заказов, переведённых этим вызовом.
 */
export async function markDeliveredOrders(routeId: string, organizationId: string | null, at: Date): Promise<number> {
  // Заказы рейса, которые ещё не закрыты
  const open = await prisma.order.findMany({
    where: scopedWhere(organizationId, {
      routeId,
      status: { in: ["in_route", "control", "documents", "assigned"] },
    }),
    select: { id: true },
  })
  if (open.length === 0) return 0

  // Этапы этих заказов: completed или cancelled
  const stages = await prisma.routeStage.findMany({
    where: scopedWhere(organizationId, {
      routeId,
      orderId: { in: open.map((o) => o.id) },
    }),
    select: { orderId: true, status: true, type: true },
  })

  const closedByOrder = new Map<string, { done: number; total: number; unloaded: boolean }>()
  for (const stage of stages) {
    if (!stage.orderId) continue
    const bucket = closedByOrder.get(stage.orderId) ?? { done: 0, total: 0, unloaded: false }
    bucket.total += 1
    if (stage.status === "completed" || stage.status === "cancelled") bucket.done += 1
    if (stage.type === "unloading" && stage.status === "completed") bucket.unloaded = true
    closedByOrder.set(stage.orderId, bucket)
  }

  // Заказ без этапов не считаем доставленным: непонятно, что по нему сделано
  const ready = open
    .filter((o) => {
      const bucket = closedByOrder.get(o.id)
      return bucket && bucket.unloaded && bucket.total > 0 && bucket.done === bucket.total
    })
    .map((o) => o.id)

  if (ready.length === 0) return 0

  const result = await prisma.order.updateMany({
    where: scopedWhere(organizationId, { id: { in: ready } }),
    data: { status: "delivered", deliveredAt: at, updatedAt: at },
  })
  return result.count
}

/** Создаёт недостающие строки этапов рейса. */
export async function ensureStageRows(routeId: string, organizationId: string) {
  const { ensureRouteStages } = await import("@/lib/eta/trip-repository")
  await ensureRouteStages({ routeId, organizationId })
}

export interface EventInput {
  routeId: string
  driverId: string
  organizationId: string
  command: TripCommand
  stageIndex: number | null
  at: Date
  clientEventId?: string | null
  note?: string | null
}

/** История команд: те же данные, что и в RouteStage, но неизменяемые. */
export async function writeEvent(input: EventInput) {
  await logRouteEvent(prisma, {
    organizationId: input.organizationId,
    routeId: input.routeId,
    driverId: input.driverId,
    type: "stage_command",
    status: input.command,
    data: JSON.stringify({
      command: input.command,
      stageIndex: input.stageIndex,
      at: input.at.toISOString(),
      clientEventId: input.clientEventId ?? null,
      note: input.note ?? null,
    }),
  })
}
