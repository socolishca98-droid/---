/** Known failures of the two partial unique indexes protecting open trips. */
export function routeCrewConflict(error: unknown): "driver" | "vehicle" | null {
  if (!error || typeof error !== "object") return null
  const value = error as { code?: unknown; meta?: { target?: unknown }; message?: unknown }
  if (value.code !== "P2002") return null
  const target = value.meta?.target
  const fields = Array.isArray(target) ? target.map(String).join(" ") : typeof target === "string" ? target : ""
  if (/Route_one_open_vehicle|\bvehicleId\b/i.test(fields)) return "vehicle"
  if (/Route_one_open_driver|\bdriverId\b/i.test(fields)) return "driver"
  return null
}

/** Human-readable conflict for API clients; unknown uniqueness errors remain errors. */
export function routeCrewConflictMessage(kind: "driver" | "vehicle") {
  return kind === "driver"
    ? "Водитель уже назначен на другой незавершённый рейс. Выберите другого водителя."
    : "Машина уже назначена на другой незавершённый рейс. Выберите другую машину."
}
