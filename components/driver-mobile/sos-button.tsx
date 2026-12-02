"use client"

import { useState } from "react"
import { AlertTriangle, Loader2, Phone, X } from "lucide-react"
import { toast } from "sonner"

import { getSosQueue } from "@/lib/offline/sos-queue"

interface Props {
  orderId?: string
  /** Открыть лист SOS снаружи (например, из плитки в сетке действий) */
  open?: boolean
  onClose?: () => void
  /**
   * "floating" — круглая кнопка поверх экрана (по умолчанию),
   * "none" — только лист выбора, кнопку рисует вызывающий экран.
   */
  variant?: "floating" | "none"
}

// Типы должны совпадать с бэкендом (app/api/m/sos/route.ts)
const sosOptions = [
  {
    type: "breakdown",
    label: "Поломка",
    description: "Машина сломалась",
    color: "bg-yellow-500",
  },
  {
    type: "accident",
    label: "ДТП",
    description: "Попал в аварию",
    color: "bg-red-500",
  },
  {
    type: "cargo",
    label: "Проблема с грузом",
    description: "Повреждение, утеря",
    color: "bg-orange-500",
  },
  {
    type: "medical", // Было "health", исправлено на "medical"
    label: "Плохое самочувствие",
    description: "Нужна помощь",
    color: "bg-purple-500",
  },
  {
    type: "robbery", // Добавлено для полноты
    label: "Угроза / Ограбление",
    description: "Опасность",
    color: "bg-red-700",
  },
  {
    type: "other",
    label: "Другое",
    description: "Иная проблема",
    color: "bg-gray-500",
  },
]

/** Id события — вне компонента: клик по кнопке — не рендер, а действие */
function createSosClientId(): string {
  return `sos-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function nowMs(): number {
  return Date.now()
}

export function SosButton({ orderId, open, onClose, variant = "floating" }: Props) {
  const [internalOpen, setInternalOpen] = useState(false)
  const [isSending, setIsSending] = useState(false)

  const isControlled = open !== undefined
  const isOpen = isControlled ? Boolean(open) : internalOpen
  const setIsOpen = (next: boolean) => {
    if (isControlled) {
      if (!next) onClose?.()
      return
    }
    setInternalOpen(next)
  }

  const sendSos = async (type: string, message: string) => {
    setIsSending(true)
    // Доступен и в catch: ошибку fetch ловим там, и сигнал уходит в очередь
    const sosClientId = createSosClientId()
    // Координаты живут в области функции: catch должен видеть, доехали ли они
    let latitude: number | null = null
    let longitude: number | null = null

    try {
      try {
        const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 5000,
          })
        })
        latitude = pos.coords.latitude
        longitude = pos.coords.longitude
      } catch {
        // Игнорируем ошибку GPS в критической ситуации
      }

      // Id события переиспользуется при досылке — сервер мягко дедуплицирует
      const res = await fetch("/api/m/sos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // driverId не передаём: SOS привязывается к водителю из сессии
          orderId,
          type,
          message,
          // Схема БД требует float — при отсутствии GPS уходит 0,0 с флагом,
          // логисты не поедут к «нулевому градусу»
          latitude: latitude ?? 0,
          longitude: longitude ?? 0,
          locationUnavailable: latitude === null,
          sosClientId,
        }),
      })

      const data = await res.json()

      if (data.success) {
        if (data.duplicate) {
          toast.success("Сигнал уже был получен", {
            description: "Повторный сигнал не создаём — диспетчер видит первый",
          })
        } else {
          toast.success("SOS-сигнал отправлен!", {
            description: "Диспетчер получил ваше сообщение",
          })
        }
        setIsOpen(false)
      } else if (res.status >= 500 || res.status === 429) {
        // Сервер временно недоступен (холодный старт, перегрузка): сигнал
        // сохраняем и досылаем — иначе он потеряется так же, как при обрыве
        const queue = getSosQueue()
        try {
          await queue?.enqueue({
            id: sosClientId,
            orderId: orderId ?? null,
            type,
            message,
            latitude,
            longitude,
            locationUnavailable: latitude === null,
            attemptedAt: nowMs(),
            initialError: `сервер ответил ${res.status}`,
          })
          toast.warning("Сервер недоступен — SOS пока НЕ доставлен", {
            description:
              "Сигнал сохранён и уйдёт автоматически при восстановлении связи. Если можете говорить — звоните 112.",
            duration: 20000,
          })
          setIsOpen(false)
        } catch {
          toast.error("Сервер недоступен и сигнал не сохранился", {
            description: "Звоните 112 — это надёжнее.",
            duration: 20000,
          })
        }
      } else {
        // 4xx: повтор не поможет (неверный запрос) — честно сообщаем
        toast.error(data?.error ? `Сервер отклонил сигнал: ${data.error}` : "Ошибка отправки SOS")
      }
    } catch (error) {
      console.error("SOS error:", error)
      // Связи нет: сигнал сохраняется на телефоне и уйдёт сам при появлении
      // сети. Это НЕ доставка — водителю говорим это прямо и предлагаем 112.
      const queue = getSosQueue()
      if (queue) {
        try {
          await queue.enqueue({
            id: sosClientId,
            orderId: orderId ?? null,
            type,
            message,
            latitude,
            longitude,
            locationUnavailable: latitude === null,
          })
          toast.warning("Нет связи — SOS пока НЕ доставлен", {
            description:
              "Сигнал сохранён и уйдёт автоматически при появлении сети. Если можете говорить — звоните 112.",
            duration: 20000,
          })
          setIsOpen(false)
        } catch {
          toast.error("Нет связи и сигнал не сохранился", {
            description: "Звоните 112 — это единственный надёжный канал",
            duration: 20000,
          })
        }
      } else {
        toast.error("Нет связи", {
          description: "Сигнал не сохранён. Звоните 112 — это надёжнее.",
          duration: 20000,
        })
      }
    } finally {
      setIsSending(false)
    }
  }

  // Рендер кнопки и модалки остаётся прежним...
  // (Вставляешь сюда весь остальной JSX из оригинального файла)
  return (
    <>
      {/* Плавающая кнопка перекрывала плитки статусов и «Ожидание» — самое
          частое нажатие в смене. Основной вход в SOS теперь плитка в сетке
          действий (ActionGrid), а плавающая осталась только если её явно
          просят и не передают управляемый open. */}
      {variant === "floating" && !isControlled && (
        <button
          onClick={() => setIsOpen(true)}
          className="fixed right-4 bottom-[calc(6rem+env(safe-area-inset-bottom))] w-14 h-14 rounded-full bg-red-500 hover:bg-red-600 shadow-lg shadow-red-500/40 flex items-center justify-center transition-all active:scale-95 z-40"
        >
          <AlertTriangle className="h-6 w-6 text-white" />
        </button>
      )}

      {isOpen && (
        <div className="fixed inset-0 z-[60] bg-black/90 flex items-end animate-in fade-in slide-in-from-bottom-10">
          {/* z-[60] — выше нижней навигации (z-50): лист выбора открывается поверх
              неё, иначе nav закрывает нижние варианты и кнопку */}
          <div className="w-full max-w-md mx-auto bg-[#151518] rounded-t-3xl overflow-hidden pb-[env(safe-area-inset-bottom)]">
            <div className="p-4 border-b border-gray-800 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-500/20 flex items-center justify-center">
                  <AlertTriangle className="h-5 w-5 text-red-400" />
                </div>
                <div>
                  <h3 className="font-bold text-white">SOS</h3>
                  <p className="text-xs text-gray-500">Выберите тип проблемы</p>
                </div>
              </div>
              <button onClick={() => setIsOpen(false)} className="p-2 hover:bg-gray-800 rounded-lg">
                <X className="h-5 w-5 text-gray-400" />
              </button>
            </div>

            <div className="p-4 space-y-2 max-h-[60vh] overflow-y-auto">
              {sosOptions.map((option) => (
                <button
                  key={option.type}
                  onClick={() => sendSos(option.type, option.label)}
                  disabled={isSending}
                  className="w-full p-4 bg-[#1a1a1f] border border-gray-800 hover:border-gray-700 rounded-xl flex items-center gap-4 transition-all active:scale-[0.99] disabled:opacity-50"
                >
                  <div className={`w-12 h-12 rounded-xl ${option.color} flex items-center justify-center`}>
                    <AlertTriangle className="h-6 w-6 text-white" />
                  </div>
                  <div className="flex-1 text-left">
                    <p className="font-medium text-white">{option.label}</p>
                    <p className="text-sm text-gray-500">{option.description}</p>
                  </div>
                  {isSending && <Loader2 className="h-5 w-5 animate-spin text-gray-400" />}
                </button>
              ))}

              <a
                href="tel:112"
                className="w-full p-4 bg-red-500/20 border border-red-500/30 rounded-xl flex items-center gap-4 mt-4"
              >
                <div className="w-12 h-12 rounded-xl bg-red-500 flex items-center justify-center">
                  <Phone className="h-6 w-6 text-white" />
                </div>
                <div className="flex-1 text-left">
                  <p className="font-medium text-red-400">Экстренный вызов</p>
                  <p className="text-sm text-red-500/70">Позвонить 112</p>
                </div>
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
