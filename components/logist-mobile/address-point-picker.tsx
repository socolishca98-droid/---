"use client"

import { useEffect, useRef, useState } from "react"
import L from "leaflet"
import "leaflet/dist/leaflet.css"

export type AddressPoint = { lat: number; lng: number }

/** The initial city viewport is only a hint. A pin requires an explicit tap. */
export function AddressPointPicker({
  address,
  hint,
  onConfirm,
  onCancel,
}: {
  address: string
  hint: AddressPoint | null
  onConfirm: (point: AddressPoint) => void
  onCancel: () => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const hintLat = hint?.lat
  const hintLng = hint?.lng
  const [point, setPoint] = useState<AddressPoint | null>(null)
  const [message, setMessage] = useState("Приблизьте карту и нажмите на нужное здание или въезд.")

  useEffect(() => {
    if (!container.current) return
    const map = L.map(container.current, { scrollWheelZoom: false }).setView(
      hintLat !== undefined && hintLng !== undefined ? [hintLat, hintLng] : [58, 45],
      hintLat !== undefined && hintLng !== undefined ? 12 : 4
    )
    const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map)
    let mapReady = false
    let tileFailed = false
    tiles.on("loading", () => {
      mapReady = false
      tileFailed = false
    })
    tiles.on("tileerror", () => {
      tileFailed = true
      mapReady = false
      setMessage("Не удалось загрузить карту. Проверьте подключение к интернету.")
    })
    tiles.on("load", () => {
      mapReady = !tileFailed
    })
    let marker: L.CircleMarker | null = null
    map.on("click", (event: L.LeafletMouseEvent) => {
      if (!mapReady) {
        setMessage("Карта ещё не загрузилась. Дождитесь карты перед выбором точки.")
        return
      }
      if (map.getZoom() < 16) {
        setMessage("Приблизьте карту до зданий, затем нажмите на нужную точку.")
        return
      }
      const selected = { lat: event.latlng.lat, lng: event.latlng.lng }
      if (selected.lat === 0 && selected.lng === 0) return
      if (marker) marker.setLatLng(event.latlng)
      else
        marker = L.circleMarker(event.latlng, {
          radius: 9,
          color: "#fff",
          weight: 3,
          fillColor: "#f59e0b",
          fillOpacity: 1,
        }).addTo(map)
      setPoint(selected)
      setMessage("Проверьте отметку: она будет использована для расчёта и в рейсе.")
    })
    return () => {
      map.remove()
    }
  }, [hintLat, hintLng])

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Выбор точки на карте"
      className="fixed inset-0 z-[1000] flex items-end justify-center bg-black/70 p-3 sm:items-center"
    >
      <div className="w-full max-w-xl rounded-2xl border border-border bg-background p-4 shadow-xl">
        <h2 className="text-base font-semibold">Укажите точку на карте</h2>
        <p className="mt-1 break-words text-sm text-muted-foreground">{address}</p>
        <p className="mt-2 text-xs text-muted-foreground">{message}</p>
        <div
          ref={container}
          aria-label="Карта для выбора точки"
          className="mt-3 h-[42vh] min-h-[230px] w-full overflow-hidden rounded-xl"
        />
        <p className="mt-2 text-xs text-muted-foreground">
          {point ? `Выбрано: ${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}` : "Точка ещё не выбрана"}
        </p>
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-11 flex-1 rounded-xl border border-border px-3 text-sm"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={!point}
            onClick={() => point && onConfirm(point)}
            className="min-h-11 flex-1 rounded-xl bg-amber-500 px-3 text-sm font-semibold text-black disabled:opacity-40"
          >
            Подтвердить точку
          </button>
        </div>
      </div>
    </div>
  )
}
