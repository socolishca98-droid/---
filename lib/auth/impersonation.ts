// lib/auth/impersonation.ts
//
// «Вход как»: владелец платформы открывает любой аккаунт, не зная пароля.
//
// Как это устроено:
//   1. Владелец входит своим паролем — как обычно, обычная сессия.
//   2. На странице администрирования он нажимает «Войти» у нужного аккаунта.
//   3. Сервер выпускает НОВУЮ сессию для этого аккаунта и кладёт её в обычную
//      cookie сотрудника или водителя. Свою сессию он при этом не теряет:
//      её токен сохраняется в отдельной httpOnly-cookie IMPERSONATION_COOKIE.
//   4. На экране сверху висит полоса «Вы вошли как …» с кнопкой «Вернуться» —
//      она возвращает собственную сессию владельца на место.
//
// Права: и «вход как», и «вернуться» требуют действующей сессии владельца
// (lib/auth/owner.ts). Чужой сотрудник эти адреса получить не может.

import "server-only"
import type { NextRequest } from "next/server"

import { IMPERSONATION_COOKIE } from "@/lib/auth/constants"
import { verifySessionToken } from "@/lib/auth/token"
import { isOwnerEmail } from "@/lib/auth/owner"

export interface ActingOwner {
  /** id владельца, который смотрит чужой аккаунт */
  userId: string
  /** его email — показываем в полосе «Вы вошли как» */
  email: string | null
  /** его имя */
  name: string | null
  /** его собственный токен: им же и возвращаемся */
  token: string
}

/**
 * Сессия владельца, сохранённая при входе в чужой аккаунт.
 * null — если «вход как» не выполнялся или токен уже недействителен.
 */
export async function loadActingOwner(request: NextRequest): Promise<ActingOwner | null> {
  return actingOwnerFromCookies(request.cookies)
}

/**
 * Тот же владелец, но из любого хранилища cookie — не только из запроса.
 * и33: страница входа водителя — серверный компонент, ей доступен cookies()
 * из next/headers. Когда чужая водительская сессия умерла и владелец
 * остался на входе водителя, страница показывает ему путь назад в панель.
 */
export async function actingOwnerFromCookies(
  cookies: { get(name: string): { value?: string } | undefined },
): Promise<ActingOwner | null> {
  const token = cookies.get(IMPERSONATION_COOKIE)?.value
  if (!token) return null

  const payload = await verifySessionToken(token)
  if (!payload || payload.kind !== "staff") return null

  // Токен подписан нами, но владельца всё равно проверяем по email в базе:
  // так смена OWNER_EMAIL сразу закрывает доступ прежнему владельцу.
  const { prisma } = await import("@/lib/prisma")
  const [user, sessionRow] = await Promise.all([
    // org-audit: manual — личность владельца по подписанному токену: имперсация
    //   намеренно кросс-организационная (владелец платформы)
    prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, name: true, status: true },
    }),
    prisma.session.findUnique({
      where: { id: payload.jti },
      select: { revokedAt: true, expiresAt: true },
    }),
  ])
  if (!user || user.status !== "active") return null
  if (!isOwnerEmail(user.email)) return null
  // и51: сессия владельца, чья подписанная копия едет в этой cookie, обязана
  // быть живой в базе — не отозвана и не истекла. Раньше вместо проверки
  // по базе требовалось само наличие штабной cookie: телефон мог потерять
  // её за ночь при живой сессии, и «Вернуться» из чужого кабинета
  // превращалось в тупик с единственным выходом — экран входа
  // (журнал 15.11, 06:07–06:08: вход по паролю в 06:08 при живой сессии).
  if (!sessionRow || sessionRow.revokedAt) return null
  if (sessionRow.expiresAt.getTime() <= Date.now()) return null

  return { userId: user.id, email: user.email, name: user.name, token }
}
