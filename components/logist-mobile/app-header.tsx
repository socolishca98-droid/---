// components/logist-mobile/app-header.tsx
//
// Шапка мобильных экранов логиста: назад/заголовок, колокольчик уведомлений,
// аватар-переход в профиль. Липкая — на длинных списках всегда видно, где ты.
//
// Стрелка «назад» ведёт не по истории браузера, а по дереву разделов
// (mobileParentPath): у каждого экрана один и тот же родитель, куда ни зайди
// с телефона — после перезапуска приложения или по ссылке из уведомления.

"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useRef, type ReactNode } from "react"
import { ArrowLeft, Bell, UserRound } from "lucide-react"
import { useJsonApi } from "@/hooks/use-json-api"
import { mobileParentPath } from "@/lib/logist-mobile/routing"
import { panelWidth } from "./chrome"

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2)
  return parts.map((part) => part[0]?.toUpperCase() ?? "").join("") || "?"
}

export function LogistHeader({
  title,
  subtitle,
  back = false,
  userName,
  action,
}: {
  title: string
  subtitle?: string
  back?: boolean
  userName?: string | null
  /** Кнопка действия в шапке (например «Обновить») — между заголовком и уведомлениями */
  action?: ReactNode
}) {
  const { data } = useJsonApi<{ unread: number }>("/api/notifications")
  const unread = data?.unread ?? 0
  const pathname = usePathname() ?? "/lm"
  const headerRef = useRef<HTMLElement>(null)

  // Some narrow screens wrap the title to a second line. Measure the actual
  // header (including the safe area), so sticky filters never slide under it.
  useEffect(() => {
    const header = headerRef.current
    const workspace = header?.closest<HTMLElement>(".lm-workspace")
    if (!header || !workspace) return
    const update = () => workspace.style.setProperty("--lm-header-height", `${header.offsetHeight}px`)
    update()
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update)
    observer?.observe(header)
    window.addEventListener("resize", update)
    return () => {
      observer?.disconnect()
      window.removeEventListener("resize", update)
      workspace.style.removeProperty("--lm-header-height")
    }
  }, [])

  return (
    <header
      ref={headerRef}
      className={`lm-header ${pathname?.startsWith("/lm/routes/assistant") ? "relative" : "sticky top-0 z-30"}`}
      style={{ paddingTop: "env(safe-area-inset-top)" }}
    >
      <div
        className={`mx-auto flex max-w-md items-center py-3 lg:py-3.5 ${panelWidth(pathname)} ${pathname?.startsWith("/lm/routes/assistant") ? "gap-1 px-3 lg:gap-2 lg:px-6" : "gap-2 px-4 lg:px-6 lg:pl-[calc(250px+24px)]"}`}
      >
        {back ? (
          <Link
            href={mobileParentPath(pathname)}
            aria-label="Назад"
            className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full active:opacity-70"
          >
            <ArrowLeft className="h-5 w-5 text-foreground" />
          </Link>
        ) : null}

        <div className="min-w-0 flex-1">
          <h1
            className={`line-clamp-2 break-words font-semibold leading-tight tracking-tight text-foreground ${pathname?.startsWith("/lm/routes/assistant") ? "text-[16px] lg:text-[17px]" : "text-[17px]"}`}
          >
            {title}
          </h1>
          {subtitle ? <p className="truncate text-[12px] text-muted-foreground">{subtitle}</p> : null}
        </div>

        {action ? <div className="flex shrink-0 items-center">{action}</div> : null}

        <Link
          href="/lm/notifications"
          aria-label="Уведомления"
          className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full active:opacity-70"
        >
          <Bell className="h-5 w-5 text-foreground" />
          {unread > 0 ? (
            <span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
              {unread > 99 ? "99+" : unread}
            </span>
          ) : null}
        </Link>

        <Link
          href="/lm/more"
          aria-label="Профиль"
          className="lm-avatar flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold"
        >
          {userName ? initials(userName) : <UserRound className="h-4 w-4" aria-hidden="true" />}
        </Link>
      </div>
    </header>
  )
}
