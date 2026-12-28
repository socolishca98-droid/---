// app/api/logist/routing/plan/route.ts
//
// Расчёт маршрутов новым ядром (lib/routing) на сервере.
//
// Почему сервер, а не браузер: расчёт стал строгим (точный перебор цепочек,
// кеш расстояний, независимая проверка), и повторять его в браузере — значит
// получить два разных ответа на один вопрос. Экран только показывает то, что
// посчитано здесь.
//
// Организация берётся из проверенной сессии. В теле запроса можно попросить
// только «сколько грузов брать» и «на какой горизонт» — но не «чьи данные».
//
// Разбор тела и сборка ответа живут в `lib/routing/api.ts`: это контракт
// эндпоинта, и он проверяется тестами отдельно от ядра. Здесь — только
// авторизация, вызов расчёта и обработка ошибок.

import { NextRequest, NextResponse } from "next/server"

import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization } from "@/lib/org"
import { captureRouteError } from "@/lib/sentry"
import { IDS_MAX, parsePlanRequest, planResponse, wantsModernStrategy } from "@/lib/routing/api"
import { planForOrganisation } from "@/lib/routing/service"

export const dynamic = "force-dynamic"
// Расчёт на боевом пуле (120 грузов × весь парк) занимает 1–3 с. Запас нужен
// на догрузку координат: городов без них может быть до MAX_GEOCODE_CITIES, а
// геокодер спрашивают не чаще раза в секунду.
export const maxDuration = 60

export async function POST(request: NextRequest) {
  try {
    const auth = await requireStaffAuth(request)
    if (auth.error) return auth.error
    const org = requireStaffOrganization(auth.user)
    if (!org.ok) return org.response

    const body = await request.json().catch(() => ({}))
    // Do not infer a wider scope from an omitted or empty selection. The
    // experimental path is test-only and service checks server-side scope.
    if (
      body &&
      typeof body === "object" &&
      "candidateScope" in body &&
      body.candidateScope !== "SELECTED_ONLY" &&
      body.candidateScope !== "ORG_CACHE_DISCOVERY"
    ) {
      return NextResponse.json(
        { ok: false, code: "invalid_candidate_scope", message: "Некорректная область поиска" },
        { status: 400 }
      )
    }
    if (body?.candidateScope === "ORG_CACHE_DISCOVERY") {
      if (process.env.ROUTE_ORG_CACHE_DISCOVERY !== "1") {
        return NextResponse.json(
          { ok: false, code: "candidate_scope_disabled", message: "Расширенный поиск отключён на сервере" },
          { status: 409 }
        )
      }
      if (
        process.env.NODE_ENV !== "test" ||
        process.env.ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY !== "1" ||
        body.preliminaryMode !== true ||
        process.env.ROUTE_PRELIMINARY_MODE !== "1" ||
        process.env.ATI_BOARDS_OBSERVATIONS !== "1"
      ) {
        return NextResponse.json(
          { ok: false, code: "candidate_scope_unverified", message: "Предварительная область поиска не подтверждена" },
          { status: 409 }
        )
      }
    }
    // The legacy parser represents an omitted list as undefined, which would
    // otherwise query the unrestricted tenant pool. Public requests must
    // provide a list even when no scope field was sent by an older client.
    if (!body || typeof body !== "object" || !Object.prototype.hasOwnProperty.call(body, "selectedIds")) {
      return NextResponse.json(
        { ok: false, code: "selection_required", message: "Для выбранной области необходим список грузов" },
        { status: 400 }
      )
    }
    if (body?.preliminaryMode === true && process.env.ROUTE_PRELIMINARY_MODE !== "1") {
      return NextResponse.json({ ok: false, message: "Предварительный режим отключён на сервере" }, { status: 409 })
    }
    const input = parsePlanRequest(body)
    if (body && typeof body === "object" && "start" in body && !input.start) {
      return NextResponse.json({ ok: false, message: "Не удалось определить выбранную точку старта" }, { status: 400 })
    }
    if (body && typeof body === "object" && "destination" in body && !input.destination) {
      return NextResponse.json({ ok: false, message: "Не удалось определить точку возврата" }, { status: 400 })
    }
    if (body && typeof body === "object" && "returnBy" in body && !input.returnBy) {
      return NextResponse.json({ ok: false, message: "Некорректный срок завершения маршрута" }, { status: 400 })
    }
    if (
      body &&
      typeof body === "object" &&
      "selectedIds" in body &&
      (!Array.isArray(body.selectedIds) ||
        body.selectedIds.length > IDS_MAX ||
        !body.selectedIds.every((id: unknown) => typeof id === "string" && id.trim().length > 0))
    ) {
      return NextResponse.json({ ok: false, message: "Некорректный список грузов" }, { status: 400 })
    }

    if (
      process.env.ROUTE_LOGIST_ACTIONS === "1" &&
      body.confirmedPickupIds !== undefined &&
      (!Array.isArray(body.confirmedPickupIds) ||
        body.confirmedPickupIds.length > IDS_MAX ||
        !body.confirmedPickupIds.every((id: unknown) => typeof id === "string" && input.selectedIds?.includes(id)))
    ) {
      return NextResponse.json({ ok: false, message: "Некорректные подтверждённые грузы" }, { status: 400 })
    }
    let manualImportLoads: unknown[] = []
    if (process.env.ROUTE_MANUAL_IMPORT === "1") {
      if (
        body.manualImportLoads !== undefined &&
        (!Array.isArray(body.manualImportLoads) || body.manualImportLoads.length > 200)
      ) {
        return NextResponse.json({ ok: false, message: "Некорректный список импортированных грузов" }, { status: 400 })
      }
      const submitted: unknown[] = body.manualImportLoads ?? []
      if (
        submitted.some(
          (value) =>
            !value ||
            typeof value !== "object" ||
            (value as { organizationId?: unknown }).organizationId !== org.organizationId
        )
      ) {
        return NextResponse.json({ ok: false, code: "manual_import_forbidden" }, { status: 403 })
      }
      manualImportLoads = submitted
      if (process.env.ROUTE_MANUAL_IMPORT_STORE === "1" && input.selectedIds?.length) {
        try {
          const { prisma } = await import("@/lib/prisma")
          const rows = await prisma.manualImportedLoad.findMany({
            where: {
              organizationId: org.organizationId,
              source: "manual_import",
              loadId: { in: input.selectedIds },
              expiresAt: { gt: new Date() },
            },
            select: { loadId: true, payload: true },
            take: 200,
          })
          const stored = rows.flatMap((row: { loadId: string; payload: string }) => {
            try {
              const value: unknown = JSON.parse(row.payload)
              return value &&
                typeof value === "object" &&
                (value as { organizationId?: unknown }).organizationId === org.organizationId
                ? [value]
                : []
            } catch {
              return []
            }
          })
          const storedIds = new Set(rows.map((row: { loadId: string }) => row.loadId))
          manualImportLoads = [...stored, ...submitted.filter((value) => !storedIds.has((value as { id: string }).id))]
        } catch {
          return NextResponse.json(
            {
              ok: false,
              code: "manual_store_unavailable",
              message: "Хранение импортированных грузов недоступно: требуется обновление базы.",
            },
            { status: 503 }
          )
        }
      }
      if (manualImportLoads.length > 200)
        return NextResponse.json({ ok: false, message: "Слишком много импортированных грузов" }, { status: 400 })
    }

    const result = await planForOrganisation({
      organisationId: org.organizationId,
      candidateScope: input.candidateScope,
      poolLimit: input.poolLimit,
      horizonHours: input.horizonHours,
      returnBy: input.returnBy,
      source: input.source,
      geocodeMissing: true,
      now: input.now,
      excludeIds: input.excludeIds,
      keepIds: input.keepIds,
      agreedPrices: input.agreedPrices,
      vehicleId: input.vehicleId,
      selectedIds: input.selectedIds,
      ...(process.env.ROUTE_LOGIST_ACTIONS === "1" && Array.isArray(body.confirmedPickupIds)
        ? { confirmedPickupIds: body.confirmedPickupIds }
        : {}),
      ...(process.env.ROUTE_MANUAL_IMPORT === "1" ? { manualImportLoads } : {}),
      contactableOnly: input.contactableOnly,
      bodyOverrideIds: input.bodyOverrideIds,
      start: input.start,
      destination: input.destination,
      startRadiusKm: input.startRadiusKm,
      detourKm: input.detourKm,
      allowOneWay: input.allowOneWay,
      commercialMode:
        body?.commercialMode === true &&
        body?.preliminaryMode === true &&
        process.env.ROUTE_PRELIMINARY_MODE === "1" &&
        process.env.ROUTE_COMMERCIAL_MODE === "1",
    })

    // Нет плана — объясняем, почему. Пустой ответ без причины не отдаём.
    return NextResponse.json(
      {
        ...planResponse(result, { includeEconomicStrategy: wantsModernStrategy(body) }),
        ...(body?.preliminaryMode === true
          ? { preliminaryMode: true, preliminaryOrganizationId: org.organizationId, preliminaryUserId: org.userId }
          : {}),
      },
      { status: 200 }
    )
  } catch (error) {
    if (error instanceof Error && error.name === "ManualContactsUnavailable")
      return NextResponse.json(
        {
          ok: false,
          code: "manual_contacts_unavailable",
          message: "Ручные контакты недоступны: требуется обновление базы. Отключите функцию до обновления.",
        },
        { status: 503 }
      )
    if (error instanceof Error && error.name === "DiscoveryError")
      return NextResponse.json(
        {
          ok: false,
          code: "candidate_scope_unverified",
          message: "Расширенный поиск недоступен: область доступа не подтверждена.",
        },
        { status: 409 }
      )
    captureRouteError("logist/routing/plan", error)
    return NextResponse.json(
      { ok: false, message: "не удалось рассчитать маршрут — ошибка на сервере" },
      { status: 500 }
    )
  }
}
