// app/orders/page.tsx

"use client"

import { Suspense, useEffect, useState } from "react"
import { cn } from "@/lib/utils"
import { useRouter, useSearchParams } from "next/navigation"
import { useAuth } from "@/lib/auth-context"
import { useSidebar } from "@/lib/sidebar-context"
import { Sidebar } from "@/components/sidebar"
import { Header } from "@/components/header"
import Link from "next/link"
import { OrdersSandbox } from "@/components/orders/orders-sandbox"
import { TextParsePanel } from "@/components/orders/text-parse-panel"
import { AtiSearchPanel } from "@/components/orders/ati-search-panel"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Package, Bot, Search, ArrowRightLeft } from "lucide-react"
import { TruckLoader } from "@/components/ui/truck-loader"

type OrdersTab = "orders" | "parser" | "birzha"

function OrdersPageInner() {
  // ?tab=birzha открывает вкладку биржи напрямую: по этой ссылке на неё
  // ведут все кнопки «Посмотреть на АТИ.СУ»
  const searchParams = useSearchParams()
  const requested = searchParams.get("tab")
  const [tab, setTab] = useState<OrdersTab>(requested === "parser" || requested === "birzha" ? requested : "orders")

  // Разбор текста положил заказ в песочницу — открываем вкладку песочницы
  useEffect(() => {
    const onTab = (event: Event) => {
      const detail = (event as CustomEvent).detail
      if (detail === "orders" || detail === "parser" || detail === "birzha") setTab(detail)
    }
    window.addEventListener("tms:orders-tab", onTab)
    return () => window.removeEventListener("tms:orders-tab", onTab)
  }, [])

  const { user, isLoading } = useAuth()
  const { isCollapsed } = useSidebar()
  const router = useRouter()

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace("/login")
    }
    // Водителей через этот логин больше нет, поэтому
    // редирект на /m тут не нужен.
  }, [user, isLoading, router])

  if (isLoading || !user) {
    // Подложка прозрачная: живой фон приложения виден и во время загрузки
    return (
      <div className="min-h-screen flex items-center justify-center bg-transparent">
        <TruckLoader className="text-primary" />
      </div>
    )
  }

  return (
    <div className="min-h-screen">
      <Sidebar />
      <div className={cn("transition-all duration-300 ease-in-out", isCollapsed ? "lg:pl-20" : "lg:pl-64")}>
        <Header />
        <main className="p-4 lg:p-6 space-y-4 lg:space-y-6">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div>
              <h1 className="text-xl font-bold lg:text-2xl">Заказы</h1>
              <p className="text-xs text-muted-foreground lg:text-sm">
                Поиск → Согласование → Маршрут → Документы → Назначение → Контроль
              </p>
            </div>
            {/* Биржа живёт на этой же странице вкладкой — отдельной
                страницы /search больше нет */}
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" asChild>
                <Link href="/lm/routes/assistant">Собрать маршрут</Link>
              </Button>
              <Button onClick={() => setTab("birzha")}>
                <Search className="h-4 w-4 mr-2" />
                Посмотреть на АТИ.СУ
              </Button>
            </div>
          </div>

          <Tabs value={tab} onValueChange={(value) => setTab(value as OrdersTab)} className="space-y-6">
            {/* grid + h-auto: на телефоне длинные подписи переносятся, а не
                обрезаются по правому краю списка вкладок */}
            <TabsList className="bg-secondary grid h-auto w-full grid-cols-3 p-1">
              <TabsTrigger value="orders" className="min-w-0 gap-2 px-2 py-2 text-xs sm:px-4 sm:text-sm">
                <Package className="h-4 w-4 shrink-0" />
                <span className="min-w-0 whitespace-normal text-left">Мои заказы (Песочница)</span>
              </TabsTrigger>

              <TabsTrigger value="parser" className="min-w-0 gap-2 px-2 py-2 text-xs sm:px-4 sm:text-sm">
                <Bot className="h-4 w-4 shrink-0" />
                <span className="min-w-0 whitespace-normal text-left">Заказ из текста</span>
              </TabsTrigger>

              <TabsTrigger value="birzha" className="min-w-0 gap-2 px-2 py-2 text-xs sm:px-4 sm:text-sm">
                <ArrowRightLeft className="h-4 w-4 shrink-0" />
                <span className="min-w-0 whitespace-normal text-left">Биржа</span>
              </TabsTrigger>
            </TabsList>

            {/* forceMount: песочница остаётся в DOM и слышит событие
                «заказ из текста», даже когда открыта вкладка разбора */}
            <TabsContent value="orders" forceMount>
              <OrdersSandbox />
            </TabsContent>

            <TabsContent value="parser">
              <TextParsePanel />
            </TabsContent>

            {/* Биржа: своя накопленная база + живой запрос на ATI.su */}
            <TabsContent value="birzha">
              <AtiSearchPanel />
            </TabsContent>
          </Tabs>
        </main>
      </div>
    </div>
  )
}

export default function OrdersPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-transparent">
          <TruckLoader className="text-primary" />
        </div>
      }
    >
      <OrdersPageInner />
    </Suspense>
  )
}
