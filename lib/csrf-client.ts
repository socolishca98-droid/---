/** Токен отправляется только своему серверу и только для изменяющих API-запросов. */
export function shouldAddCsrf(url: string, method: string, origin: string): boolean {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(method.toUpperCase())) return false
  try {
    const target = new URL(url, origin)
    if (target.origin !== origin || !target.pathname.startsWith("/api/")) return false
    if (target.pathname === "/api/auth/csrf" || target.pathname === "/api/ati/cron") return false
    return true
  } catch {
    return false
  }
}
