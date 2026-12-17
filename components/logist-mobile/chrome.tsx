// components/logist-mobile/chrome.tsx
//
// Оболочка мобильной панели: фон рабочего места, нижнее меню и отступ под него.
//
// Живой свет на фоне и мягкое появление экранов — без блокировки управления.
//
// Обычно меню видно всегда, но на экране переписки оно мешает: внизу поле
// ввода, и «полоса» из меню съедала место и уводила ввод вверх (пункт 1.7).

"use client"

import { usePathname } from "next/navigation"

import { AccountSwitchBanner } from "@/components/account-switch-banner"
import { AmbientNetwork } from "./ambient-network"
import { LogistBottomNav, LogistSideNav } from "./bottom-nav"

/**
 * Экраны, которым на компьютере нужна вся ширина.
 *
 * Помощник сборки и ручная сборка — не список карточек, а рабочие места:
 * слева итог и плечи, справа остаток биржи (помощник) либо машина и водитель
 * (ручной режим). В колонку телефона (448 px) это складывается в лестницу,
 * и на мониторе выглядит как мобильный скриншот, растянутый по центру.
 * Поэтому у них своя ширина.
 */
const WIDE_SCREENS = /^\/lm\/routes\/(assistant|manual)/

/**
 * Экраны с двумя колонками на компьютере: лента + боковая колонка.
 *
 * Дежурному нужны 340 px справа под состояние и машины, а ленте — место на две
 * карточки в ряд. В 4xl (896 px) минус боковое меню 250 px на ленту остаётся
 * 280 px, и карточки грузов становятся уже телефона. Поэтому у дежурного своя
 * ширина: 1400 − 250 (меню) − 24 = ~1130 px → лента ~790 px на две колонки.
 */
const TWO_COLUMN_SCREENS = /^\/lm\/duty/

/** Ширина сцены: узкая «читаемая» для списков, полная — для рабочих экранов. */
export function panelWidth(pathname: string): string {
  if (WIDE_SCREENS.test(pathname)) return "lg:max-w-[1500px]"
  if (TWO_COLUMN_SCREENS.test(pathname)) return "lg:max-w-[1400px]"
  return "lg:max-w-4xl"
}

/** Экраны, где нижнее меню прячем (переписка с водителем) */
export function hidesBottomNav(pathname: string): boolean {
  return /^\/lm\/chat\/[^/]+$/.test(pathname)
}

export function LogistMobileChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "/lm"

  const hideNav = hidesBottomNav(pathname)
  const isAssistant = pathname.startsWith("/lm/routes/assistant")

  return (
    <div className="lm-workspace min-h-screen text-foreground">
      <div className="theme-canvas lm-canvas-night" aria-hidden="true">
        <span className="lm-ambient lm-ambient--warm" />
        <span className="lm-ambient lm-ambient--cool" />
        {!isAssistant ? <span className="lm-ambient-grid" /> : null}
        {!isAssistant ? <AmbientNetwork /> : null}
      </div>

      {/* На компьютере меню переезжает влево: нижняя полоса на мониторе —
          мобильная привычка, а слева освобождается постоянное место. */}
      <div className="print:hidden">
        <LogistSideNav />
      </div>

      <div className={`mx-auto max-w-md ${panelWidth(pathname)} lg:pl-[250px] lg:pr-6`}>
        {/* Полоса «Вы вошли как …» — только у владельца, когда он смотрит чужой аккаунт */}
        <div className="print:hidden">
          <AccountSwitchBanner className="sticky top-0 z-40" />
        </div>
        {/* и23: main — чтобы пауза прилёта (html[data-arriving] main)
            действовала и здесь: после «ночного тоннеля» карточки
            панели встают по очереди ПОСЛЕ ухода тон-подложки */}
        <main
          key={pathname}
          className={
            hideNav || isAssistant
              ? "lm-deep lm-screen pb-[env(safe-area-inset-bottom)] print:pb-0"
              : "lm-deep lm-screen pb-[calc(80px+env(safe-area-inset-bottom))] lg:pb-10 print:pb-0"
          }
        >
          {children}
        </main>
      </div>

      {hideNav ? null : (
        <div className="print:hidden">
          <LogistBottomNav />
        </div>
      )}
    </div>
  )
}
