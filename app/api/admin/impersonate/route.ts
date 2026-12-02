// app/api/admin/impersonate/route.ts
//
// POST /api/admin/impersonate — «войти как» (в любой аккаунт).
//
// Кому можно: только владельцу платформы (lib/auth/owner.ts). Он входит своим
// паролем, а этот адрес выпускает сессию уже для нужного аккаунта.
//
// Как это работает:
//   1. Проверяем, что запрос пришёл от владельца (проверенная сессия + email).
//   2. Если это первый «вход как» — сохраняем собственную сессию владельца
//      в отдельную httpOnly-cookie, чтобы было куда вернуться.
//   3. Выпускаем новую сессию: сотруднику — сессию сотрудника, водителю —
//      сессию водителя. Старую (свою) не отзываем: она нужна для возврата.
//   4. Пишем запись в журнал: кто, кем и когда вошёл. Действие видно в «Журнале».
//
// Тело: { userId } | { driverId }

import { NextRequest, NextResponse } from "next/server"

import { prisma } from "@/lib/prisma"
import { forbidden, issueSession, requireStaff, sessionCookie } from "@/lib/auth/session"
import { IMPERSONATION_COOKIE, DRIVER_COOKIE, STAFF_COOKIE } from "@/lib/auth/constants"
import { isOwnerEmail, OWNER_SESSION_TTL_MINUTES } from "@/lib/auth/owner"
import { logAudit } from "@/lib/audit"
import type { UserRole } from "@/lib/auth/constants"

export const dynamic = "force-dynamic"

type Body = { userId?: unknown; driverId?: unknown }

/**
 * Предупреждение, когда действие выполнено, но запись в журнал не сохранилась.
 * Молча такое действие проходить не должно: иначе оно становится
 * неконтролируемым, а про ответ никто не узнает.
 */
const AUDIT_WARNING =
  "Действие выполнено, но запись в журнал не сохранилась. Проверьте журнал позже."

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    // и61: cookie имперсации живут столько же, сколько сессия разработчика
    // (30 минут) — включая сохранённую копию его собственного токена.
    maxAge: OWNER_SESSION_TTL_MINUTES * 60,
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response

  const owner = auth.value.user
  if (!isOwnerEmail(owner.email)) {
    // Нейтральный отказ: существование «входа как» не раскрываем
    return forbidden()
  }

  // Идентификатор запроса: одна и та же операция должна быть найдена в журнале
  // по номеру, если понадобится разобрать инцидент.
  const requestId =
    request.headers.get("x-request-id") ?? request.headers.get("x-correlation-id") ?? null

  // и47: отказы «войти как» тоже пишутся в журнал. Раньше отказ (закрытая
  // учётная запись, не найден пользователь) не оставлял следа: со стороны
  // «нажал — ошибка», а в журнале — тишина, и причину приходилось угадывать.
  const logRefusal = async (reason: string, detail?: string) => {
    try {
      // org-audit: manual — консоль владельца платформы (isOwnerEmail выше): журнал без организации
      await prisma.auditLog.create({
        data: {
          actorId: owner.id,
          actorEmail: owner.email,
          action: "impersonate_refused",
          targetType: "user",
          metadata: JSON.stringify({ reason, detail: detail ?? null, requestId }),
        },
      })
    } catch {
      // журнал не имеет права мешать отказу
    }
  }

  const body = (await request.json().catch(() => null)) as Body | null
  const userId = typeof body?.userId === "string" ? body.userId : null
  const driverId = typeof body?.driverId === "string" ? body.driverId : null

  if (!userId && !driverId) {
    await logRefusal("no_target")
    return NextResponse.json(
      { success: false, error: "Укажите userId или driverId" },
      { status: 400 },
    )
  }

  // ── Находим цель ──────────────────────────────────────────────────────────
  let targetUserId: string | null = null
  let targetRole: UserRole | null = null
  let targetName = ""
  let targetEmail: string | null = null
  let targetDriverId: string | null = null
  // Компания входа — чтобы журнал владельца показывал, в какой компании вошли
  let targetOrganizationId: string | null = null
  let redirectTo = "/lm"

  if (driverId) {
    const driver = await prisma.driver.findUnique({
      where: { id: driverId },
      select: { id: true, name: true, phone: true, status: true, organizationId: true },
    })
    if (!driver) {
      await logRefusal("driver_not_found", driverId)
      return NextResponse.json({ success: false, error: "Водитель не найден" }, { status: 404 })
    }

    // Вход водителю нужен даже если у него ещё нет учётной записи: тогда
    // находим или создаём её — иначе сессию выпустить не для кого.
    // org-audit: manual — консоль владельца платформы: учётка чужая по определению (вход «как»)
    const existing = await prisma.user.findFirst({
      where: { driverId: driver.id },
      select: { id: true, status: true, email: true, suspendReason: true },
    })

    if (existing) {
      // Та же защита, что и у входа по userId: сессия закрытой учётной
      // записи отвергается на каждом запросе — владелец уехал бы в чужой
      // кабинет и сразу выпал на экран входа, не понимая почему.
      // и31: раньше эта ветка статус не проверяла — поиск на /owner
      // давал «Войти» по закрытым водителям, и симптом был именно таким.
      if (existing.status !== "active") {
        await logRefusal("driver_account_inactive", `${existing.status}: ${driver.name}`)
        return NextResponse.json(
          {
            success: false,
            error:
              existing.status === "suspended"
                ? `Доступ закрыт: ${existing.suspendReason ?? "учётная запись заблокирована"}`
                : "Учётная запись не активна — войти в неё нельзя",
            code: "target_inactive",
          },
          { status: 409 },
        )
      }
      targetUserId = existing.id
      targetEmail = existing.email
    } else {
      const created = await prisma.user.create({
        data: {
          organizationId: driver.organizationId,
          name: driver.name,
          phone: driver.phone ?? null,
          role: "driver",
          status: "active",
          driverId: driver.id,
          // Пароль владельцу не нужен: он входит через «вход как». Ставим
          // случайную строку, чтобы вход по паролю был невозможен.
          passwordHash: `impersonation-only:${driver.id}`,
          passwordSalt: "none",
        },
        select: { id: true },
      })
      targetUserId = created.id
    }

    targetRole = "driver"
    targetDriverId = driver.id
    targetOrganizationId = driver.organizationId ?? null
    targetName = driver.name
    redirectTo = "/m"
  } else if (userId) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        status: true,
        suspendReason: true,
        driverId: true,
        organizationId: true,
      },
    })
    if (!user) {
      await logRefusal("user_not_found", userId)
      return NextResponse.json({ success: false, error: "Пользователь не найден" }, { status: 404 })
    }
    if (user.role === "driver" && !user.driverId) {
      await logRefusal("driver_without_card", user.name)
      return NextResponse.json(
        { success: false, error: "У водителя нет карточки — выберите карточку в разделе «Водители»" },
        { status: 400 },
      )
    }

    // Закрытый доступ означает, что любая сессия этой учётной записи будет
    // отвергнута на каждом запросе (lib/auth/session.ts проверяет статус).
    // Выдать такую сессию «успешно» нельзя: владелец уедет в чужой кабинет и
    // сразу получит выпад на экран входа, не понимая почему.
    if (user.status !== "active") {
      await logRefusal("target_inactive", `${user.status}: ${user.name}`)
      return NextResponse.json(
        {
          success: false,
          error:
            user.status === "suspended"
              ? `Доступ закрыт: ${user.suspendReason ?? "учётная запись заблокирована"}`
              : "Учётная запись не активна — войти в неё нельзя",
          code: "target_inactive",
        },
        { status: 409 },
      )
    }

    targetUserId = user.id
    targetRole = user.role as UserRole
    targetName = user.name
    targetEmail = user.email
    targetDriverId = user.driverId
    targetOrganizationId = user.organizationId ?? null
    redirectTo = user.role === "driver" ? "/m" : "/lm"
  }

  if (!targetUserId || !targetRole) {
    await logRefusal("target_undefined")
    return NextResponse.json({ success: false, error: "Не удалось определить аккаунт" }, { status: 400 })
  }

  // ── Выпускаем сессию цели ─────────────────────────────────────────────────
  // и61: «войти как» — это разработчик в костюме другого аккаунта. Сессия
  // цели живёт столько же, сколько его собственная (30 минут): иначе доступ
  // разработчика переживал бы сам себя, живя в браузере 30 дней после
  // истечения штабной сессии. Настоящие водители входят сами (/m/login) и
  // получают обычный срок.
  const kind = targetRole === "driver" ? "driver" : "staff"
  const session = await issueSession({
    userId: targetUserId,
    role: targetRole,
    kind,
    name: targetName,
    driverId: targetDriverId,
    ttlMs: OWNER_SESSION_TTL_MINUTES * 60_000,
    request,
  })

  const payload: Record<string, unknown> = {
    success: true,
    impersonating: {
      name: targetName,
      email: targetEmail,
      role: targetRole,
      kind,
    },
    redirectTo,
  }

  // Журнал — неотъемлемая часть этого действия: без записи о том, кто кем
  // являлся, «вход как» становится неконтролируемым. Предупреждаем явно.
  const logged = await logAudit({
    organizationId: targetOrganizationId,
    actorId: owner.id,
    actorEmail: owner.email,
    action: "impersonate",
    targetId: targetUserId,
    targetType: targetDriverId ? "driver" : "user",
    targetEmail: targetEmail,
    metadata: { role: targetRole, name: targetName, driverId: targetDriverId, requestId },
    ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
  })
  if (!logged) {
    payload.warning = AUDIT_WARNING
  }

  // и35: ОДИН ответ — и тело, и cookie. Раньше cookie ставились на
  // промежуточный response, а наружу возвращался ДРУГОЙ объект
  // (NextResponse.json(payload, { headers: response.headers })) — двойная
  // сериализация заголовков. На локальном Node два Set-Cookie переносились
  // честно (E2E зелёные), но пересборка заголовков в чужом рантайме может
  // склеить обе cookie в одну строку — браузер такое отбрасывает целиком,
  // и «вход как» на проде терял бы cookie водителя. Собираем ответ один раз.
  const response = NextResponse.json(payload)

  // Свою сессию сохраняем на время просмотра чужого аккаунта — и ВСЕГДА
  // перезаписываем (и34). Раньше cookie писалась только если её не было:
  // протухший хвост от прошлых итераций (владелец перелогинился, а старый
  // токен остался) не обновлялся — и «Вернуться» бился об «Сохранённой
  // сессии владельца нет», а полоса «Вы вошли как» пропадала совсем.
  // Перезапись безопасна: успешный «вход как» возможен только из
  // собственной сессии владельца — чужую штабную cookie сервер не пропустит.
  const ownToken = request.cookies.get(STAFF_COOKIE)?.value
  if (ownToken) {
    response.cookies.set({ name: IMPERSONATION_COOKIE, value: ownToken, ...cookieOptions() })
  }

  // Сессия нужного контура: входим как сотрудник ИЛИ как водитель
  response.cookies.set({ name: session.cookieName, value: session.token, ...cookieOptions() })

  // Второй контур не должен мешать: если вошли как водитель — «своя» штабная
  // cookie остаётся (она же нужна для возврата), но вход в чужой штабной
  // аккаунт не должен оставлять старую водительскую сессию.
  if (kind === "staff" && request.cookies.get(DRIVER_COOKIE)?.value) {
    response.cookies.set({ name: DRIVER_COOKIE, value: "", ...cookieOptions(), maxAge: 0 })
  }

  // и37: серверная запись выпуска — долетела ли сессия до базы и какие
  // cookie реально уехали в ответе (по числу строк Set-Cookie видно,
  // не склеил ли их рантайм). Разбирается по журналу с прода.
  try {
    const back = await prisma.session.findUnique({
      where: { id: session.sessionId },
      select: { id: true, expiresAt: true },
    })
    await prisma.auditLog.create({
      data: {
        organizationId: targetOrganizationId,
        actorId: owner.id,
        actorEmail: owner.email,
        action: "diag_impersonate",
        targetType: "diagnostic",
        targetId: targetUserId,
        metadata: JSON.stringify({
          kind,
          target: targetName,
          sessionId: session.sessionId,
          dbReadable: Boolean(back),
          setCookies: response.headers.getSetCookie().map((value) => value.split("=")[0]),
          requestId,
        }),
      },
    })
  } catch {
    // датчик не должен ломать «вход как»
  }

  return response
}
