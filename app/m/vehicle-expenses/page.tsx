"use client"

import Link from "next/link"
import { useDriverSession } from "@/hooks/use-driver-session"
import { VehicleExpensePanel } from "@/components/fleet/vehicle-expense-panel"
import { BottomNav } from "@/components/driver-mobile/bottom-nav"

export default function VehicleExpensesPage() {
  const { driver, isLoading } = useDriverSession()
  return (
    <div className="driver-page m-nav-pad min-h-screen text-white">
      <header className="border-b border-gray-800 px-4 py-4">
        <Link href="/m/vehicle" className="text-sm text-orange-400">
          ← Машина
        </Link>
        <h1 className="mt-2 text-lg font-bold">Расходы машины</h1>
      </header>
      <main className="p-4">
        {isLoading ? <p>Загрузка…</p> : driver ? <VehicleExpensePanel /> : <p>Войдите в кабинет водителя.</p>}
      </main>
      <BottomNav />
    </div>
  )
}
