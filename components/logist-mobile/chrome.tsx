// components/logist-mobile/chrome.tsx
//
// Оболочка мобильной панели: фон рабочего места, нижнее меню и отступ под него.
//
// Фон — тот же «живой холст», что и в компьютерной версии (компонент
// LiveBackground), только в статичной версии: градиент и сетка склада без
// анимаций, световых пятен и треков. Вид один и тот же, а батарею и трафик
// телефона это не расходует — в движении ничего не пересчитывается.
//
// Обычно меню видно всегда, но на экране переписки оно мешает: внизу поле
// ввода, и «полоса» из меню съедала место и уводила ввод вверх (пункт 1.7).

"use client"

import { useEffect, useRef } from "react"
import { usePathname } from "next/navigation"

import { AccountSwitchBanner } from "@/components/account-switch-banner"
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

  // и26: параллакс ночного холста. Сетка едет быстрее свечений —
  // фон получает глубину при прокрутке. rAF + passive: дёшево для
  // батареи; при «уменьшить движение» не включаем вовсе.
  const canvasRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return
    let raf = 0
    const apply = () => {
      raf = 0
      const y = window.scrollY
      if (canvasRef.current) {
        canvasRef.current.style.transform = `translate3d(0, ${Math.round(y * 0.16)}px, 0)`
      }
      if (gridRef.current) {
        gridRef.current.style.transform = `translate3d(0, ${Math.round(y * 0.34)}px, 0)`
      }
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(apply)
    }
    apply()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      window.removeEventListener("scroll", onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [])
  const hideNav = hidesBottomNav(pathname)

  return (
    <div className="min-h-screen text-foreground">
      {/* Статичный фон компьютерной версии: градиент + сетка, без анимаций */}
      <div ref={canvasRef} className="theme-canvas lm-canvas-night" aria-hidden>
        <div ref={gridRef} className="theme-canvas__grid" />
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.16]"
          viewBox="0 0 400 800"
          preserveAspectRatio="xMidYMid slice"
          fill="none"
        >
          <path
            d="M-20 140 C 90 110, 140 240, 240 200 S 360 90, 430 150"
            stroke="rgba(56, 189, 248, 0.55)"
            strokeWidth="1.2"
            strokeDasharray="4 6"
          />
          <path
            d="M-10 420 C 110 380, 180 510, 290 450 S 380 350, 420 410"
            stroke="rgba(52, 211, 153, 0.45)"
            strokeWidth="1.2"
            strokeDasharray="5 7"
          />
          <path
            d="M40 760 C 120 640, 210 670, 310 560 S 370 480, 410 520"
            stroke="rgba(148, 163, 184, 0.35)"
            strokeWidth="1"
            strokeDasharray="3 6"
          />
          <circle cx="95" cy="148" r="3" fill="rgba(56, 189, 248, 0.8)" />
          <circle cx="240" cy="200" r="3.5" fill="rgba(56, 189, 248, 0.9)" />
          <circle cx="165" cy="438" r="3" fill="rgba(52, 211, 153, 0.8)" />
          <circle cx="290" cy="450" r="3.5" fill="rgba(52, 211, 153, 0.9)" />
          <circle cx="310" cy="560" r="3" fill="rgba(148, 163, 184, 0.7)" />
        </svg>
      </div>

      {/* На компьютере меню переезжает влево: нижняя полоса на мониторе —
          мобильная привычка, а слева освобождается постоянное место. */}
      <LogistSideNav />

      <div className={`mx-auto max-w-md ${panelWidth(pathname)} lg:pl-[250px] lg:pr-6`}>
        {/* Полоса «Вы вошли как …» — только у владельца, когда он смотрит чужой аккаунт */}
        <AccountSwitchBanner className="sticky top-0 z-40" />
        {/* и23: main — чтобы пауза прилёта (html[data-arriving] main)
            действовала и здесь: после «ночного тоннеля» карточки
            панели встают по очереди ПОСЛЕ ухода тон-подложки */}
        <main
          className={
            hideNav
              ? "lm-deep pb-[env(safe-area-inset-bottom)]"
              : "lm-deep pb-[calc(72px+env(safe-area-inset-bottom))] lg:pb-10"
          }
        >
          {children}
        </main>
      </div>

      {hideNav ? null : <LogistBottomNav />}
    </div>
  )
}
