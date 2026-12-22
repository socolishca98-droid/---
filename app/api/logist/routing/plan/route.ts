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
import { IDS_MAX, parsePlanRequest, planResponse } from "@/lib/routing/api"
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
    if (body && typeof body === "object" && "candidateScope" in body &&
      body.candidateScope !== "SELECTED_ONLY" && body.candidateScope !== "ORG_CACHE_DISCOVERY") {
      return NextResponse.json({ ok: false, code: "invalid_candidate_scope", message: "Некорректная область поиска" }, { status: 400 })
    }
    if (body?.candidateScope === "ORG_CACHE_DISCOVERY") {
      if (process.env.ROUTE_ORG_CACHE_DISCOVERY !== "1") {
        return NextResponse.json({ ok: false, code: "candidate_scope_disabled", message: "Расширенный поиск отключён на сервере" }, { status: 409 })
      }
      if (process.env.NODE_ENV !== "test" || process.env.ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY !== "1" || body.preliminaryMode !== true || process.env.ROUTE_PRELIMINARY_MODE !== "1" || process.env.ATI_BOARDS_OBSERVATIONS !== "1") {
        return NextResponse.json({ ok: false, code: "candidate_scope_unverified", message: "Предварительная область поиска не подтверждена" }, { status: 409 })
      }
    }
    // The legacy parser represents an omitted list as undefined, which would
    // otherwise query the unrestricted tenant pool. Public requests must
    // provide a list even when no scope field was sent by an older client.
    if (!body || typeof body !== "object" || !Object.prototype.hasOwnProperty.call(body, "selectedIds")) {
      return NextResponse.json({ ok: false, code: "selection_required", message: "Для выбранной области необходим список грузов" }, { status: 400 })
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
    if (body && typeof body === "object" && "selectedIds" in body && (
      !Array.isArray(body.selectedIds) ||
      body.selectedIds.length > IDS_MAX ||
      !body.selectedIds.every((id: unknown) => typeof id === "string" && id.trim().length > 0)
    )) {
      return NextResponse.json({ ok: false, message: "Некорректный список грузов" }, { status: 400 })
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
      contactableOnly: input.contactableOnly,
      bodyOverrideIds: input.bodyOverrideIds,
      start: input.start,
      destination: input.destination,
      startRadiusKm: input.startRadiusKm,
      detourKm: input.detourKm,
      allowOneWay: input.allowOneWay,
      commercialMode: body?.commercialMode === true && body?.preliminaryMode === true &&
        process.env.ROUTE_PRELIMINARY_MODE === "1" && process.env.ROUTE_COMMERCIAL_MODE === "1",
    })

    // Нет плана — объясняем, почему. Пустой ответ без причины не отдаём.
    return NextResponse.json({ ...planResponse(result), ...(body?.preliminaryMode === true ? { preliminaryMode: true, preliminaryOrganizationId: org.organizationId, preliminaryUserId: org.userId } : {}) }, { status: 200 })
  } catch (error) {
    if (error instanceof Error && error.name === "DiscoveryError") return NextResponse.json({ ok: false, code: "candidate_scope_unverified", message: "Расширенный поиск недоступен: область доступа не подтверждена." }, { status: 409 })
    captureRouteError("logist/routing/plan", error)
    return NextResponse.json(
      { ok: false, message: "не удалось рассчитать маршрут — ошибка на сервере" },
      { status: 500 }
    )
  }
}
