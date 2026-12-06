"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Home, ListChecks, Camera, User, MapPin } from "lucide-react"

const ITEMS = [
  { href: "/m", label: "Главная", icon: Home },
  { href: "/m/orders", label: "Рейсы", icon: ListChecks },
  { href: "/m/photo", label: "Фото", icon: Camera },
  { href: "/m/nearby", label: "Рядом", icon: MapPin },
  { href: "/m/profile", label: "Профиль", icon: User },
]

export function BottomNav() {
  const rawPathname = usePathname()
  const pathname = rawPathname ?? "/m"

  return (
    <nav
      aria-label="Основная навигация водителя"
      className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-md z-50 pb-[env(safe-area-inset-bottom)]"
    >
      <div className="driver-dock mx-3 mb-2 rounded-3xl border shadow-2xl backdrop-blur-xl">
        <div className="flex h-16 items-stretch">
          {ITEMS.map((item) => {
            const isActive = pathname === item.href || (item.href !== "/m" && pathname.startsWith(item.href))

            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className="flex min-w-0 flex-1 items-center justify-center"
              >
                <div
                  className={`driver-dock-item flex min-h-[52px] w-full flex-col items-center justify-center gap-1 rounded-2xl py-2 transition-colors ${
                    isActive ? "driver-dock-active text-[#ffe0aa]" : "text-slate-400 active:text-slate-200"
                  }`}
                >
                  <item.icon className={`h-5 w-5 ${isActive ? "text-[#ffe0aa]" : "text-slate-400"}`} />
                  <span className="text-[11px] font-medium">{item.label}</span>
                </div>
              </Link>
            )
          })}
        </div>
      </div>
    </nav>
  )
}
