/** Период разметки в единицах плоскости дороги (тот же, что у CSS-плитки). */
export const ROAD_DASH_PERIOD = 180
/** Время подъезда: синхронизировано с анимацией прозрачного пропуска. */
export const ARRIVAL_DURATION_MS = 1900
export const ROAD_SPEED = 450

/** Положительное смещение по плоскости — к камере; на границе плитки скачка нет. */
export function roadDashOffset(distance: number): number {
  return ((distance % ROAD_DASH_PERIOD) + ROAD_DASH_PERIOD) % ROAD_DASH_PERIOD
}

/** Плавный разгон и торможение перед остановкой у формы. */
export function arrivalSpeed(elapsedMs: number): number {
  const progress = Math.min(1, Math.max(0, elapsedMs / ARRIVAL_DURATION_MS))
  return ROAD_SPEED + 1700 * Math.sin(Math.PI * progress) ** 2
}
