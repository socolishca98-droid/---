// lib/offline/snapshot-restore.ts
//
// Выбор кусков сохранённого экрана кабины, которые нужно показать при обрыве.
//
// Зачем: снимок (localStorage) хранит три независимых куска — смена, рейс, ТО.
// При частичном ответе сервера (рейс пришёл, смена — нет) только недостающий
// кусок берётся из снимка: свежие данные НИКОГДА не затираются старыми.
// Логика вынесена из компонента, чтобы её можно было протестировать
// (tests/restore-snapshot.test.mjs).

export type SnapshotPart = "shift" | "route" | "maintenance"

export type SavedSnapshot = {
  shift?: unknown
  shiftAt?: unknown
  route?: unknown
  routeAt?: unknown
  maintenance?: unknown
  maintenanceAt?: unknown
} | null

export type MissingParts = Record<SnapshotPart, boolean>

export type SnapshotRestorePlan = {
  /** Какие куски фактически восстанавливаются из снимка */
  apply: Record<SnapshotPart, boolean>
  /**
   * Моменты свежести (мс) ВОССТАНОВЛЕННЫХ кусков — для честного баннера
   * «данные на HH:MM». Пусто: либо ничего не восстанавливалось, либо возраст
   * неизвестен — тогда баннер не показываем (врать про свежесть нельзя).
   */
  stamps: number[]
}

export function planSnapshotRestore(saved: SavedSnapshot, missing: MissingParts): SnapshotRestorePlan {
  const none: Record<SnapshotPart, boolean> = { shift: false, route: false, maintenance: false }

  if (!saved || typeof saved !== "object") {
    return { apply: none, stamps: [] }
  }

  const decide = (part: SnapshotPart, stampKey: "shiftAt" | "routeAt" | "maintenanceAt") => {
    const exists = Boolean(saved[part])
    const apply = missing[part] && exists
    const stamp = saved[stampKey]
    return {
      apply,
      stamp: apply && typeof stamp === "number" && Number.isFinite(stamp) ? stamp : null,
    }
  }

  const shift = decide("shift", "shiftAt")
  const route = decide("route", "routeAt")
  const maintenance = decide("maintenance", "maintenanceAt")

  const stamps = [shift.stamp, route.stamp, maintenance.stamp].filter(
    (value): value is number => typeof value === "number"
  )

  return {
    apply: {
      shift: shift.apply,
      route: route.apply,
      maintenance: maintenance.apply,
    },
    stamps,
  }
}
