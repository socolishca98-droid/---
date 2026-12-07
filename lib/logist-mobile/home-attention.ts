import { missingForDocuments, type MissingItem } from "../documents/missing"
import { normalizeOrderStatus } from "../orders/stages"
import type { MobileRoute } from "./types"

/** Строка из API оплат: просрочка и сумма уже посчитаны на сервере. */
export interface HomePayment {
  id: string
  clientName: string
  routeFrom: string
  routeTo: string
  amount: number
  dueDate: string | null
  isPaid: boolean
  isOverdue: boolean
  overdueDays: number
  status: string | null
}

export interface RouteDocumentIssue {
  route: MobileRoute
  missing: MissingItem[]
}

/** Только рейсы с заказами. Это проверка данных, а не факт выдачи документов. */
export function routesWithDocumentIssues(routes: readonly MobileRoute[]): RouteDocumentIssue[] {
  return routes
    .filter((route) => route.status === "completed" && (route.orders?.length ?? 0) > 0)
    .map((route) => ({
      route,
      missing: missingForDocuments({
        route: {
          driverName: route.driver?.name ?? null,
          vehiclePlate: route.vehicle?.plate ?? null,
          orders: route.orders,
        },
      }).filter((item) => item.kinds.includes("invoice") || item.kinds.includes("act")),
    }))
    .filter(({ missing }) => missing.length > 0)
    .sort(
      (a, b) =>
        Number(b.missing.some((item) => item.severity === "blocker")) -
        Number(a.missing.some((item) => item.severity === "blocker"))
    )
}

/** Не считаем оплатой долги отменённых или отклонённых заказов. */
export function overdueHomePayments(rows: readonly HomePayment[]): HomePayment[] {
  return rows
    .filter((row) => {
      const status = normalizeOrderStatus(row.status)
      return (
        row.amount > 0 && !row.isPaid && row.isOverdue && !["cancelled", "rejected", "expired"].includes(status ?? "")
      )
    })
    .slice()
    .sort((a, b) => b.overdueDays - a.overdueDays)
}
