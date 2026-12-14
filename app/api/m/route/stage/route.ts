import { NextRequest, NextResponse } from "next/server"

import { prisma } from "@/lib/prisma"
import { parseClientIssuedAt } from "@/lib/http/client-time"
import { requireDriver } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { getRouteTripEta, listRouteStageIds } from "@/lib/eta/trip-repository"
import { TRIP_COMMANDS, availableTripActions, checkTripCommand, type TripCommand } from "@/lib/eta/trip-actions"
import { completeRoute } from "@/lib/routes/complete-route"
import { checkEtaRateLimit } from "@/lib/eta/rate-limit"
import {
  END_COMMANDS,
  recordForecastFact,
  applyMark,
  markDeliveredOrders,
  ensureStageRows,
  writeEvent,
} from "@/lib/routes/stage-service"

export const dynamic = "force-dynamic"

export async function POST(request: NextRequest) {
  const auth = await requireDriver(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  const driverId = auth.value.driver.id

  // Лимит частоты: каждая команда пересчитывает прогноз рейса (OSRM + геокодер)
  const rateLimit = await checkEtaRateLimit(request, "actual", org.organizationId)
  if (rateLimit.response) return rateLimit.response

  let body: {
    routeId?: string
    command?: string
    stageIndex?: number | null
    clientEventId?: string | null
    note?: string | null
    /** Момент нажатия на телефоне (ISO). Ставится только офлайн-очередью при досылке:
     *  отметки этапов и события истории получают время нажатия, а не время досылки */
    clientIssuedAt?: string | null
  } | null = null
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ success: false, error: "Ожидается JSON" }, { status: 400 })
  }

  const { routeId, command, stageIndex, clientEventId, note, clientIssuedAt } = body ?? {}
  if (!routeId || !command) {
    return NextResponse.json({ success: false, error: "routeId и command обязательны" }, { status: 400 })
  }

  if (!TRIP_COMMANDS.includes(command as TripCommand)) {
    return NextResponse.json({ success: false, error: `Неизвестная команда: ${command}` }, { status: 400 })
  }
  const typedCommand = command as TripCommand

  try {
    // Рейс должен принадлежать организации водителя
    const route = await prisma.route.findFirst({
      where: scopedWhere(org.organizationId, { id: routeId, driverId }),
      select: { id: true, status: true, startedAt: true, completedAt: true },
    })
    if (!route) {
      return NextResponse.json({ success: false, error: "Рейс не найден" }, { status: 404 })
    }

    // Защита от повторной отправки: клиент присылает свой id события, и если
    // оно уже записано — возвращаем тот же результат, ничего не меняя.
    if (clientEventId) {
      // RouteEvent.data — строка JSON со всей полезной нагрузкой, поэтому
      // ищем вхождение id в неё. Прямое сравнение data === clientEventId
      // не находило ничего: запись всегда содержит и другие поля.
      const duplicate = await prisma.routeEvent.findFirst({
        where: {
          organizationId: org.organizationId,
          routeId,
          driverId,
          type: "stage_command",
          data: { contains: clientEventId },
        },
        select: { id: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      })
      if (duplicate) {
        return NextResponse.json({
          success: true,
          duplicate: true,
          message: "Команда уже была приняна ранее",
        })
      }
    }

    const trip = await getRouteTripEta({ routeId, organizationId: org.organizationId })
    if (!trip) {
      return NextResponse.json({ success: false, error: "Рейс не найден" }, { status: 404 })
    }

    const routeStarted = Boolean(route.startedAt)
    if (
      typedCommand === "start_trip" &&
      (route.completedAt || route.status === "completed" || route.status === "cancelled")
    ) {
      return NextResponse.json({ success: false, error: "Рейс уже завершён или отменён" }, { status: 409 })
    }
    // Повтор после обрыва связи не меняет время старта и не создаёт второе событие.
    if (typedCommand === "start_trip" && routeStarted && !route.completedAt) {
      return respond(trip, new Date())
    }
    const check = checkTripCommand(trip, routeStarted, typedCommand, stageIndex ?? null)
    if (!check.ok) {
      // Отказ с причиной: водитель видит, почему кнопка не сработала
      return NextResponse.json(
        { success: false, error: check.reason ?? "Команда недопустима", code: "invalid_stage" },
        { status: 409 }
      )
    }

    // Время отметки: для живого тапа — серверное (клиент его не шлёт).
    // Офлайн-очередь досылает команду позже и передаёт момент нажатия в
    // clientIssuedAt: иначе отметка «Выгрузка завершена в 14:00», ушедшая в
    // 14:40, исказила бы факты рейса и метрики точности ETA.
    // Границы доверия: не далее 7 дней в прошлое и не более чем на 5 минут
    // в будущее (часы телефона врут чаще, чем принято думать). Всё остальное
    // молча игнорируем — команда всё равно выполняется по серверному времени.
    const clientAt = parseClientIssuedAt(clientIssuedAt)
    const now = clientAt ?? new Date()
    const stageIndexToUse = check.stageIndex ?? null
    // Сколько заказов эта команда довела до «доставлен» — для ответа водителю
    let deliveredNow = 0

    // ── start_trip: рейс запущен, этапы рейса создаются ──
    // "in_transit" — каноническое значение из ROUTE_STATUSES (lib/routes/model.ts).
    // Раньше здесь писалось "in_progress", которого в словаре нет: диспетчер
    // видел «Запланирован» на едущем рейсе, а подпись в ряде мест оказывалась
    // сырой английской строкой. Старые записи с "in_progress" продолжают
    // работать — normalizeRouteStatus приводит их к "in_transit".
    if (typedCommand === "start_trip") {
      await prisma.route.update({
        // org-audit: ok — routeId проверен scopedWhere (организация+водитель) выше
        where: { id: routeId, organizationId: org.organizationId },
        data: { startedAt: now, status: "in_transit" },
      })
      await writeEvent({
        routeId,
        driverId,
        organizationId: org.organizationId,
        command: typedCommand,
        stageIndex: null,
        at: now,
        clientEventId,
      })

      const updated = await getRouteTripEta({ routeId, organizationId: org.organizationId })
      return respond(updated, now)
    }

    // ── finish_trip: рейс завершён ──
    if (typedCommand === "finish_trip") {
      // Повторный finish_trip (двойной тап, повтор запроса после обрыва связи)
      // не должен ни двигать время завершения, ни писать второе событие, ни
      // считать ошибку прогноза второй раз. Рейс уже completed — возвращаем
      // то же состояние, ничего не пересчитывая.
      if (route.completedAt) {
        return NextResponse.json({
          success: true,
          finished: true,
          completedAt: route.completedAt.toISOString(),
          alreadyFinished: true,
          forecastFact: await recordForecastFact({
            routeId,
            organizationId: org.organizationId,
            completedAt: route.completedAt,
          }),
        })
      }

      // Завершение идёт через ту же функцию, что и у диспетчера
      // (POST /api/routes/[id]/complete).
      //
      // Раньше здесь был свой путь: только status=completed и completedAt.
      // Последствия: заказы рейса оставались in_route и не становились
      // доставленными, итоги рейса не пересчитывались, водитель не
      // освобождался, смена не закрывалась, топливо не списывалось, а рейтинг
      // водителя (считается по доставленным заказам) не рос. Диспетчер после
      // этого видел «Завершён» с недоставленными точками, и его собственное
      // complete отвечало 400 «Не все точки маршрута завершены».
      //
      // force НЕ передаётся: checkTripCommand выше уже отказал бы, если по
      // рейсу остались незакрытые этапы («Остались незавершённые этапы»).
      // Значит закрытие заказов здесь — фиксация факта, а не принуждение.
      const completion = await completeRoute({
        routeId,
        organizationId: org.organizationId,
        force: false,
        actorName: auth.value.driver.name,
      })

      if (!completion.ok) {
        // Доменные отказы (например, «Не все точки маршрута завершены»)
        // возвращаем как есть: водитель должен увидеть причину, а не 500.
        return NextResponse.json(
          {
            success: false,
            error: completion.error,
            ...(completion.pendingOrders ? { pendingOrders: completion.pendingOrders } : {}),
          },
          { status: completion.status }
        )
      }

      await writeEvent({
        routeId,
        driverId,
        organizationId: org.organizationId,
        command: typedCommand,
        stageIndex: null,
        at: now,
        clientEventId,
      })
      // Факт прибытия пишется в последнюю версию прогноза по рейсу. Исходный
      // прогноз при этом НЕ перезаписывается: recordActual трогает только
      // поля факта (actualArrivalAt, errorMinutes), а initialArrivalAt и
      // currentArrivalAt остаются как есть — иначе оценка точности потеряла
      // бы «с чем сравнивать».
      const forecastFact = await recordForecastFact({
        routeId,
        organizationId: org.organizationId,
        completedAt: now,
      })

      return NextResponse.json({
        success: true,
        finished: true,
        completedAt: now.toISOString(),
        // null — по рейсу не было сохранённого прогноза: тогда сравнивать нечего
        forecastFact,
        // Что именно сделало завершение: водитель видит, что рейс закрыт
        // целиком, а не только получил статус.
        closedOrders: completion.closedOrders ?? 0,
        stats: completion.stats,
      })
    }

    // ── report_problem: только история, прогноз не меняется ──
    if (typedCommand === "report_problem") {
      await writeEvent({
        routeId,
        driverId,
        organizationId: org.organizationId,
        command: typedCommand,
        stageIndex: stageIndexToUse,
        at: now,
        clientEventId,
        note: typeof note === "string" ? note : null,
      })
      return NextResponse.json({
        success: true,
        message: "Проблема передана логисту",
        at: now.toISOString(),
      })
    }

    // ── Остальные команды: отметка времени на этапе ──
    if (stageIndexToUse == null) {
      return NextResponse.json({ success: false, error: "Не удалось определить этап" }, { status: 400 })
    }

    const stageIds = await listRouteStageIds({ routeId, organizationId: org.organizationId })
    let stageRowId = stageIds?.[stageIndexToUse] ?? null
    if (!stageRowId) {
      // Этап не заведён строкой RouteStage — заводим. Ситуация штатная:
      // рейс могли запустить до того, как этапы синхронизировались.
      await ensureStageRows(routeId, org.organizationId)
      const retry = await listRouteStageIds({ routeId, organizationId: org.organizationId })
      stageRowId = retry?.[stageIndexToUse] ?? null
      if (!stageRowId) {
        return NextResponse.json({ success: false, error: "Этап рейса не найден" }, { status: 404 })
      }
    }
    await applyMark(stageRowId, typedCommand, now, org.organizationId)

    // Закрытая последняя точка заказа = заказ доставлен.
    //
    // Раньше этого не происходило никак: водитель закрывал выгрузку, а заказ
    // оставался in_route. Дальше по цепочке ломалось всё: рейтинг водителя
    // (считается по доставленным заказам) не рос, сводка и отчёты не видели
    // выполнение, а finish_trip отвечал 400 «Не все точки маршрута завершены»,
    // потому что completeRoute видел заказы не в статусе delivered.
    //
    // Условие намеренно строгое: доставленным заказ становится, когда закрыты
    // ВСЕ его этапы в этом рейсе. Отменённый и отклонённый заказ не трогаем —
    // обратные переходы из них запрещены бизнес-правилами.
    if (END_COMMANDS.includes(typedCommand)) {
      const closed = await markDeliveredOrders(routeId, org.organizationId, now)
      if (closed > 0) {
        deliveredNow += closed
      }
    }

    await writeEvent({
      routeId,
      driverId,
      organizationId: org.organizationId,
      command: typedCommand,
      stageIndex: stageIndexToUse,
      at: now,
      clientEventId,
    })

    const updated = await getRouteTripEta({ routeId, organizationId: org.organizationId })
    return respond(updated, now, deliveredNow)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error"
    console.error("[RouteStage API] POST error:", message, error)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}

/** Ответ с новым состоянием рейса — водитель сразу видит следующий шаг. */
function respond(
  trip: Awaited<ReturnType<typeof getRouteTripEta>>,
  now: Date,
  /** Заказы, доведённые до «доставлен» этой командой (0 — ни одного) */
  deliveredOrders = 0
) {
  if (!trip) {
    return NextResponse.json({ success: false, error: "Рейс не найден" }, { status: 404 })
  }
  const actions = availableTripActions(trip, true)
  return NextResponse.json({
    success: true,
    at: now.toISOString(),
    deliveredOrders,
    actions: actions.available,
    blocked: actions.blocked,
    currentStageIndex: actions.currentStageIndex,
    nextPoint: trip.nextPoint
      ? {
          address: trip.nextPoint.address,
          operation: trip.nextPoint.operation,
          arrivalAt: trip.nextPoint.arrivalAt.toISOString(),
        }
      : null,
    remaining: {
      drivingSec: Math.round(trip.remaining.drivingSec),
      stopsSec: Math.round(trip.remaining.stopsSec),
      restSec: Math.round(trip.remaining.restSec),
      totalSec: Math.round(trip.remaining.totalSec),
      arrivalAt: trip.remaining.arrivalAt.toISOString(),
    },
    completionAt: trip.completionAt.toISOString(),
    stages: trip.stages.map((stage) => ({
      index: stage.index,
      kind: stage.kind,
      label: stage.label,
      status: stage.status,
      address: stage.address,
      point: stage.point ?? null,
      actualStartAt: stage.actualStartAt?.toISOString() ?? null,
      actualEndAt: stage.actualEndAt?.toISOString() ?? null,
    })),
  })
}
