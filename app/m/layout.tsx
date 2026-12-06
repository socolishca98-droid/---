import type { Metadata, Viewport } from "next"
import "../lm/mobile-polish.css"
import "./driver-polish.css"

import { AmbientNetwork } from "@/components/logist-mobile/ambient-network"
import { cookies, headers } from "next/headers"

import { AccountSwitchBanner } from "@/components/account-switch-banner"
import { DRIVER_COOKIE, IMPERSONATION_COOKIE, STAFF_COOKIE } from "@/lib/auth/constants"
import { driverSessionFromCookies } from "@/lib/auth/session"

export const metadata: Metadata = {
  title: "Водитель | АИ Логистика",
  description: "Мобильное приложение водителя",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "АИ Логистика",
  },
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#09090b",
}

/**
 * и37: серверная запись состояния запроса к кабинету и входу водителя.
 * Датчик пишет, ЧТО реально прислал браузер в момент захода на /m и
 * /m/login — по этим записям причина находится без догадок.
 *
 * Записывает в лог сервера (console), а не в таблицу auditLog: каждый заход
 * водителя на эти страницы — событие на каждого пользователя в смену, и журнал
 * действий организации оно раздувало бы сотнями строк в день. Искать по метке
 * diag_m_layout в логах; аудит-таблица остаётся для действий, а не для рендеров.
 */
async function logMDiagnostic() {
  try {
    const h = await headers()
    const full = h.get("x-loginex-path") ?? ""
    const pure = full.split("?")[0]
    if (pure !== "/m" && pure !== "/m/login") return
    const store = await cookies()
    const names = [STAFF_COOKIE, IMPERSONATION_COOKIE, DRIVER_COOKIE, "loginex_csrf"].filter(
      (name) => Boolean(store.get(name)?.value),
    )
    const alive = Boolean(await driverSessionFromCookies(store))
    console.log(
      "diag_m_layout",
      JSON.stringify({
        path: full,
        cookies: names,
        driverAlive: alive,
        build: (process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || "local").slice(0, 7),
        dest: h.get("sec-fetch-dest") ?? null,
        mode: h.get("sec-fetch-mode") ?? null,
        rsc: h.get("rsc") ?? null,
        ua: (h.get("user-agent") ?? "").slice(0, 200),
        ref: h.get("referer") ?? null,
      }),
    )
  } catch {
    // датчик не имеет права ломать страницу — ни при каких условиях
  }
}

export default async function MobileLayout({
  children,
}: {
  children: React.ReactNode
}) {
  await logMDiagnostic()
  return (
    <div className="driver-workspace min-h-screen text-white flex justify-center">
      <div className="theme-canvas lm-canvas-night driver-canvas" aria-hidden="true">
        <span className="lm-ambient lm-ambient--warm" />
        <span className="lm-ambient lm-ambient--cool" />
        <span className="lm-ambient-grid" />
        <AmbientNetwork />
      </div>
      <div className="w-full max-w-md mx-auto relative driver-content">
        {/* Уведомление владельцу: он смотрит приложение водителя, а не свой кабинет */}
        <AccountSwitchBanner className="sticky top-0 z-50" sessionKind="driver" />
        {children}
      </div>
    </div>
  )
}