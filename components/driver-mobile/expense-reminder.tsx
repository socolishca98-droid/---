"use client"

import Link from "next/link"
import { useEffect, useState } from "react"

const prefix = "loginex-expense-review:"
const signal = "loginex-expense-review-change"

/** Только локальная подсказка: не доказывает, что у смены были расходы. */
export function remindAboutExpenses(driverId: string) {
  try {
    localStorage.setItem(`${prefix}${driverId}`, "pending")
  } catch {
    /* доступ к хранилищу может быть отключён */
  }
  window.dispatchEvent(new CustomEvent(signal, { detail: { driverId, pending: true } }))
}

export function ExpenseReminder({ driverId }: { driverId: string }) {
  const [pending, setPending] = useState(false)
  useEffect(() => {
    const read = () => {
      try {
        setPending(localStorage.getItem(`${prefix}${driverId}`) === "pending")
      } catch {
        setPending(false)
      }
    }
    const change = (event: Event) => {
      const detail = (event as CustomEvent<{ driverId: string; pending: boolean }>).detail
      if (detail?.driverId === driverId) setPending(detail.pending)
    }
    read()
    window.addEventListener(signal, change)
    window.addEventListener("storage", read)
    return () => {
      window.removeEventListener(signal, change)
      window.removeEventListener("storage", read)
    }
  }, [driverId])
  if (!pending) return null
  function dismiss() {
    try {
      localStorage.removeItem(`${prefix}${driverId}`)
    } catch {
      /* остаётся скрыто до перезагрузки */
    }
    setPending(false)
    window.dispatchEvent(new CustomEvent(signal, { detail: { driverId, pending: false } }))
  }
  return (
    <section
      aria-label="Напоминание о расходах"
      className="space-y-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm"
    >
      <p className="font-semibold text-amber-300">Проверьте расходы за смену</p>
      <p className="text-gray-300">
        Если были траты, внесите их в рейс или в машину вне рейса. Одну покупку не записывайте дважды.
      </p>
      <div className="flex flex-wrap gap-2">
        <Link
          href="/m/vehicle-expenses"
          className="min-h-[44px] rounded-xl bg-amber-500 px-3 py-3 font-semibold text-zinc-950"
        >
          Расходы машины
        </Link>
        <Link href="/m/orders" className="min-h-[44px] rounded-xl border border-amber-500/40 px-3 py-3 text-amber-200">
          Расходы рейса
        </Link>
        <button type="button" onClick={dismiss} className="min-h-[44px] px-2 text-gray-300 underline">
          Больше не напоминать
        </button>
      </div>
      <p className="text-xs text-gray-400">Подсказка сохраняется только на этом устройстве, без push-уведомлений.</p>
    </section>
  )
}
