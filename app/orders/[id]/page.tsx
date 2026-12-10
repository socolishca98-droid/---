// app/orders/[id]/page.tsx
//
// Полная карточка заказа: этапы процесса, сводка, согласование и торг, лента
// переговоров. Тот же контент, что и в выдвижной панели песочницы
// (components/orders/order-process.tsx) — там для быстрых действий, здесь для
// глубокой работы с заказом.

"use client"

import { useEffect } from "react"
import { cn } from "@/lib/utils"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { ArrowLeft } from "lucide-react"

import { useAuth } from "@/lib/auth-context"
import { useSidebar } from "@/lib/sidebar-context"
import { Sidebar } from "@/components/sidebar"
import { Header } from "@/components/header"
import { Button } from "@/components/ui/button"
import { OrderProcess } from "@/components/orders/order-process"
import { ExperimentalLedger } from "@/components/payments/experimental-ledger"
import { TruckLoader } from "@/components/ui/truck-loader"

export default function OrderPage() {
  const { user, isLoading } = useAuth()
  const { isCollapsed } = useSidebar()
  const router = useRouter()
  const params = useParams<{ id: string }>()
  const orderId = params?.id

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace("/login")
    }
  }, [user, isLoading, router])

  if (isLoading || !user || !orderId) {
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
        <main className="p-4 lg:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Button variant="outline" size="icon" asChild>
                <Link href="/orders" aria-label="К списку заказов">
                  <ArrowLeft className="h-4 w-4" />
                </Link>
              </Button>
              <div>
                <h1 className="text-2xl font-bold">Карточка заказа</h1>
                <p className="text-muted-foreground text-sm">
                  Поиск → Согласование → Маршрут → Документы → Назначение → Контроль
                </p>
              </div>
            </div>
          </div>

          <div className="max-w-4xl">
            <OrderProcess orderId={orderId} />
            {process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_PAYMENT_LEDGER_EXPERIMENTAL === "1" && (
              <ExperimentalLedger key={orderId} orderId={orderId} />
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
