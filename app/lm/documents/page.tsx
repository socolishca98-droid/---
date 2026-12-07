"use client"

import { useState } from "react"
import Link from "next/link"
import { LogistHeader } from "@/components/logist-mobile/app-header"
import { ErrorState, ListSkeleton } from "@/components/logist-mobile/ui"
import { DispatchDescription } from "@/components/orders/document-dispatch-history"
import { useJsonApi } from "@/hooks/use-json-api"
import { routeTitle, shortRef } from "@/lib/logist-mobile/format"
import type { DispatchEntry } from "@/lib/documents/dispatch"

type Route = {
  id: string
  name: string | null
  completedAt: string | null
  orders: Array<{ id: string; clientName: string | null; routeFrom: string; routeTo: string; status: string }>
}
type Response = { routes: Route[]; entries: DispatchEntry[]; hasMore: boolean; limit: number; offset: number }

export default function DocumentDispatchPage() {
  const [offset, setOffset] = useState(0)
  const { data, error, loading, reload } = useJsonApi<Response>(`/api/document-dispatch?offset=${offset}`)
  return (
    <>
      <LogistHeader title="Отправка документов" subtitle="Счета и акты по завершённым рейсам" />
      <main className="space-y-3 px-4 pb-8 pt-4">
        <p className="rounded-xl border border-border bg-card p-3 text-[13px] leading-relaxed text-muted-foreground">
          Нет записи — статус неизвестен, не обязательно «не отправлено». Письма из приложения — текст по шаблону без
          файла; приём почтовым сервером не подтверждает доставку. Внешнюю отправку можно отметить в заказе.
        </p>
        {loading || (!error && data?.offset !== offset) ? (
          <ListSkeleton rows={3} />
        ) : error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data?.routes.length ? (
          <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
            Завершённых рейсов на этой странице нет.
          </p>
        ) : (
          data.routes.map((route) => (
            <section key={route.id} className="rounded-xl border border-border bg-card p-3">
              <h2 className="text-sm font-semibold">
                {route.name || `Рейс ${shortRef(route.id)}`}{" "}
                {route.completedAt ? `· ${new Date(route.completedAt).toLocaleDateString("ru-RU")}` : ""}
              </h2>
              {route.orders.length === 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">В рейсе нет заказов.</p>
              ) : (
                <div className="mt-2 space-y-2">
                  {route.orders.map((order) => {
                    const entries = data.entries.filter((entry) => entry.orderId === order.id && !entry.cancelled)
                    const latest = ["invoice", "act"].map((kind) => ({
                      kind,
                      manual: entries.find((entry) => entry.document === kind && entry.source === "manual"),
                      email: entries.find((entry) => entry.document === kind && entry.source === "smtp_template"),
                    }))
                    return (
                      <Link
                        key={order.id}
                        href={`/lm/orders/${encodeURIComponent(order.id)}#document-dispatch`}
                        className="block rounded-lg border border-border bg-background/50 p-3 active:opacity-70"
                      >
                        <div className="text-[13px] font-semibold">
                          {order.clientName || "Клиент не указан"} · {routeTitle(order.routeFrom, order.routeTo)}
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">Заказ {shortRef(order.id)}</div>
                        <div className="mt-2 space-y-2 text-xs leading-relaxed">
                          {latest.map(({ kind, manual, email }) => (
                            <div key={kind} className="space-y-1">
                              {manual && (
                                <div>
                                  <DispatchDescription entry={manual} />
                                </div>
                              )}
                              {email && (
                                <div>
                                  <DispatchDescription entry={email} />
                                </div>
                              )}
                              {!manual && !email && (
                                <div>{kind === "invoice" ? "Счёт" : "Акт"}: нет записи, статус неизвестен</div>
                              )}
                            </div>
                          ))}
                        </div>
                        <div className="mt-2 text-xs font-semibold text-amber-400">
                          Открыть историю и добавить отметку →
                        </div>
                      </Link>
                    )
                  })}
                </div>
              )}
            </section>
          ))
        )}
        {data && data.offset === offset && !error && !loading && (
          <nav aria-label="Страницы рейсов" className="flex justify-between gap-3">
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - data.limit))}
              className="min-h-[44px] rounded-lg border border-border px-4 text-sm disabled:opacity-40"
            >
              Назад
            </button>
            <button
              type="button"
              disabled={!data.hasMore}
              onClick={() => setOffset(offset + data.limit)}
              className="min-h-[44px] rounded-lg border border-border px-4 text-sm disabled:opacity-40"
            >
              Следующие рейсы
            </button>
          </nav>
        )}
      </main>
    </>
  )
}
