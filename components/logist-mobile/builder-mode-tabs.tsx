"use client"

import Link from "next/link"
import { Sparkles, Wrench } from "lucide-react"

/** One consistent, reversible route between the two independent builders. */
export function BuilderModeTabs({
  active,
  confirmLeave = false,
}: {
  active: "manual" | "assistant"
  confirmLeave?: boolean
}) {
  if (active === "assistant") {
    return (
      <nav aria-label="Режим сборки маршрута">
        <Link
          href="/lm/routes/manual"
          onClick={(event) => {
            if (confirmLeave && !window.confirm("Перейти в другой режим? Текущий результат сборки не сохранится.")) {
              event.preventDefault()
            }
          }}
          className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-amber-400 underline"
        >
          <Wrench className="h-4 w-4" aria-hidden="true" />
          Ручная сборка
        </Link>
      </nav>
    )
  }
  const modes = [
    { id: "manual", href: "/lm/routes/manual", label: "Ручной", Icon: Wrench },
    { id: "assistant", href: "/lm/routes/assistant", label: "Авто", Icon: Sparkles },
  ] as const

  return (
    <nav aria-label="Режим сборки маршрута" className="lm-segmented grid grid-cols-2 gap-1 rounded-2xl p-1">
      {modes.map(({ id, href, label, Icon }) => (
        <Link
          key={id}
          href={href}
          aria-current={active === id ? "page" : undefined}
          onClick={(event) => {
            if (
              id !== active &&
              confirmLeave &&
              !window.confirm("Перейти в другой режим? Текущий результат сборки не сохранится.")
            ) {
              event.preventDefault()
            }
          }}
          className={`lm-builder-mode flex min-h-11 items-center justify-center gap-2 rounded-xl text-[13px] font-semibold ${
            active === id ? "lm-builder-mode-active" : "text-muted-foreground"
          }`}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
          {label}
        </Link>
      ))}
    </nav>
  )
}
