// components/logist-mobile/load-sheet.tsx
//
// Карточка объявления: только имеющиеся условия. Экономика рейса
// считается планировщиком после выбора старта, машины и возврата.

"use client"

import { ArrowRight, MapPin, Package, Route as RouteIcon, Truck, X } from "lucide-react"

import type { BuilderLoad } from "@/lib/logist-mobile/route-builder"
import { loadedDistanceKm, loadPrice } from "@/lib/logist-mobile/route-builder"
import { formatDateShort, formatMoney } from "@/lib/logist-mobile/format"

export interface LoadSheetProps {
  load: BuilderLoad
  /** Прямое расстояние от выбранного старта, если оно известно. */
  kmFromBase: number | null
  onBuildFrom: (load: BuilderLoad) => void
  onBuildOnly: (load: BuilderLoad) => void
  onClose: () => void
}

function bodyOf(load: BuilderLoad): string {
  const raw = String(load.truckType ?? "").trim()
  if (!raw) return "кузов не указан"
  // «Тент, Фургон, Контейнеровоз, Кузов #16» — логисту нужно первое слово
  return raw.split(",")[0].trim()
}

function weightOf(load: BuilderLoad): string {
  if (!load.weightKg) return "вес не указан"
  const tons = load.weightKg / 1000
  return `${tons.toFixed(tons < 10 ? 1 : 0).replace(".", ",")} т`
}

export function LoadSheet({ load, kmFromBase, onBuildFrom, onBuildOnly, onClose }: LoadSheetProps) {
  const price = loadPrice(load)
  const loadedKm = Math.round(loadedDistanceKm(load))
  const rows: Array<{ label: string; value: string }> = [
    { label: "Груз", value: load.cargoType || "не указан" },
    { label: "Вес", value: weightOf(load) },
    { label: "Кузов", value: bodyOf(load) },
    ...(load.volumeM3 ? [{ label: "Объём", value: `${load.volumeM3} м³` }] : []),
    {
      label: "Расстояние",
      value:
        loadedKm > 0
          ? `${load.distanceKm ? "" : "≈ "}${loadedKm} км${load.distanceKm ? " · ATI" : " · оценка"}`
          : "не указано",
    },
    ...(kmFromBase !== null ? [{ label: "До погрузки", value: `≈ ${Math.round(kmFromBase)} км по прямой` }] : []),
    {
      label: "Загрузка",
      value: load.loadingDate ? `с ${formatDateShort(load.loadingDate)}` : "дата не указана",
    },
    ...(load.firmName ? [{ label: "Фирма", value: load.firmName }] : []),
  ]

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center lg:items-center">
      <button
        type="button"
        aria-label="Закрыть карточку груза"
        onClick={onClose}
        className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        className="relative max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-border bg-card p-4 pb-[calc(16px+env(safe-area-inset-bottom))] shadow-2xl lg:max-w-lg lg:rounded-2xl lg:pb-4"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border lg:hidden" />

        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[15.5px] font-semibold leading-snug text-foreground">
              <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="[overflow-wrap:anywhere]">
                {load.fromCity} → {load.toCity}
              </span>
            </p>
            <p className="mt-1 text-[12.5px] text-muted-foreground">
              {price > 0 ? `${formatMoney(price)} за плечо` : "ставка не озвучена"}
              {price > 0 && loadedKm > 0
                ? ` · ${load.distanceKm ? "" : "≈ "}${Math.round(price / loadedKm)} ₽/км по грузу`
                : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground active:opacity-70"
            aria-label="Закрыть"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border border-border bg-background/40 p-3">
          {rows.map((row) => (
            <div key={row.label} className="min-w-0">
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{row.label}</p>
              <p className="text-[13px] font-medium text-foreground [overflow-wrap:anywhere]">{row.value}</p>
            </div>
          ))}
        </div>

        {price <= 0 && load.priceDisplay && !load.priceDisplay.confirmed && load.priceDisplay.hasAmount ? (
          <p className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[12px]">
            Ориентир: {load.priceDisplay.headline} — расчёт, а не согласованная ставка.
          </p>
        ) : null}
        <p className="mt-3 rounded-xl border border-border p-3 text-[12px] leading-snug text-muted-foreground">
          Пробег и расходы, включая подъезд к погрузке, рассчитаются при построении маршрута. Данные объявления и ставку
          необходимо подтвердить у фрахтователя.
        </p>

        {price <= 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Уточните ставку в разделе «Грузы без ставки» перед подбором.
          </p>
        ) : null}
        <div className="mt-3 space-y-2">
          <button
            type="button"
            onClick={() => onBuildFrom(load)}
            disabled={price <= 0}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-primary text-[14px] font-semibold text-primary-foreground active:opacity-80 disabled:opacity-40"
          >
            <RouteIcon className="h-4 w-4" />
            Собрать маршрут от этого груза
            <ArrowRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onBuildOnly(load)}
            disabled={price <= 0}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-border text-[14px] font-medium text-foreground active:opacity-70 disabled:opacity-40"
          >
            <Truck className="h-4 w-4" />
            Только этот груз
          </button>
        </div>

        <p className="mt-2.5 flex items-start gap-1.5 text-[11.5px] leading-snug text-muted-foreground">
          <Package className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Для одного груза помощник также учтёт возврат к выбранной точке, если маршрут с возвратом удастся построить.
        </p>
      </div>
    </div>
  )
}
