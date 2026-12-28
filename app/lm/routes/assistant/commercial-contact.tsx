"use client"

import { useEffect, useRef, useState } from "react"
import type { CommercialOpportunity } from "@/lib/routing/commercial"

type ContactState = {
  key: string
  kind: "unknown" | "loading" | "available" | "error"
  text?: string
  phone?: string
  generation?: string
}

/** One explicit request for one scoped cache record. No phone is persisted. */
export function CommercialContact({
  identity,
  accessScope,
}: {
  identity: CommercialOpportunity["identity"]
  accessScope: string
}) {
  const key = JSON.stringify([accessScope, identity.kind, identity.internalId])
  const keyRef = useRef(key)
  keyRef.current = key
  const version = useRef(0)
  const active = useRef<AbortController | null>(null)
  const [state, setState] = useState<ContactState>({ key, kind: "unknown" })
  const [retryUntil, setRetryUntil] = useState(0)
  const [clock, setClock] = useState(0)
  const visible = state.key === key ? state : { key, kind: "unknown" as const }

  const clear = () => {
    version.current++
    active.current?.abort()
    active.current = null
    setState({ key: keyRef.current, kind: "unknown" })
  }
  useEffect(() => {
    return () => {
      version.current++
      active.current?.abort()
      active.current = null
    }
  }, [key])
  useEffect(() => {
    // A previously visible number is not re-used after returning to the tab.
    const onFocus = () => clear()
    const onVisibility = () => {
      if (document.visibilityState !== "visible") clear()
    }
    window.addEventListener("focus", onFocus)
    document.addEventListener("visibilitychange", onVisibility)
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("ati-connection-change") : null
    if (channel) channel.onmessage = () => clear()
    return () => {
      window.removeEventListener("focus", onFocus)
      document.removeEventListener("visibilitychange", onVisibility)
      channel?.close()
    }
  }, [])

  useEffect(() => {
    if (visible.kind !== "available" || !visible.generation) return
    const generation = visible.generation
    const currentKey = key
    const controller = new AbortController()
    const timer = window.setInterval(() => {
      void fetch("/api/ati/connection", { credentials: "include", cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          const data: { connected?: boolean; connection?: { id?: unknown; status?: unknown } | null } =
            await response.json()
          if (
            !controller.signal.aborted &&
            keyRef.current === currentKey &&
            (!response.ok ||
              !data.connected ||
              data.connection?.id !== generation ||
              data.connection?.status === "invalid")
          )
            clear()
        })
        .catch(() => {
          if (!controller.signal.aborted && keyRef.current === currentKey) clear()
        })
    }, 15000)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [key, visible.kind, visible.generation])

  useEffect(() => {
    if (retryUntil <= Date.now()) return
    const timer = window.setTimeout(() => setClock(Date.now()), Math.min(retryUntil - Date.now(), 2147483647))
    return () => window.clearTimeout(timer)
  }, [retryUntil, clock])

  async function requestContact() {
    if (!accessScope || identity.kind !== "cache" || !identity.internalId || active.current || Date.now() < retryUntil)
      return
    const controller = new AbortController()
    active.current = controller
    const seq = ++version.current
    const requestKey = key
    const current = () => !controller.signal.aborted && version.current === seq && keyRef.current === requestKey
    setState({ key: requestKey, kind: "loading" })
    const timeout = window.setTimeout(() => {
      if (current()) {
        controller.abort()
        if (active.current === controller) active.current = null
        setState({ key: requestKey, kind: "error", text: "Время запроса истекло. Попробуйте позднее." })
      }
    }, 30000)
    try {
      const response = await fetch("/api/ati/loads/contacts", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cacheId: identity.internalId }),
        signal: controller.signal,
      })
      const data: {
        success?: boolean
        phone?: unknown
        code?: unknown
        error?: unknown
        connectionGeneration?: unknown
        retryAfterSeconds?: unknown
      } = await response.json()
      if (!current()) return
      if (
        !response.ok ||
        data.success !== true ||
        typeof data.phone !== "string" ||
        typeof data.connectionGeneration !== "string"
      ) {
        if (
          response.status === 429 &&
          typeof data.retryAfterSeconds === "number" &&
          Number.isSafeInteger(data.retryAfterSeconds) &&
          data.retryAfterSeconds > 0
        )
          setRetryUntil(Math.min(Number.MAX_SAFE_INTEGER, Date.now() + data.retryAfterSeconds * 1000))
        const message =
          response.status === 401
            ? "Требуется авторизация. Проверьте сеанс и восстановите подключение ATI."
            : response.status === 403
              ? "Доступ ограничен. Проверьте подключение и права аккаунта ATI."
              : response.status === 429
                ? `ATI ограничила частоту запросов. Подождите${typeof data.retryAfterSeconds === "number" ? ` ${data.retryAfterSeconds} сек.` : "."}`
                : data.code === "contact_id_missing" || (response.status === 422 && data.code !== "phone_unavailable")
                  ? "Недостаточно идентификаторов для получения контакта."
                  : data.code === "phone_unavailable"
                    ? "ATI не предоставила телефон указанного контакта."
                    : response.status === 409
                      ? "Подключение или груз изменились. Проверьте контакт заново."
                      : "Временная ошибка получения контакта. Попробуйте позднее."
        setState({ key: requestKey, kind: "error", text: message })
        return
      }
      // Re-read public opaque connection generation after the request; never
      // send credentials, tokens or hashes to the browser.
      const check = await fetch("/api/ati/connection", {
        credentials: "include",
        cache: "no-store",
        signal: controller.signal,
      })
      const status: { connected?: boolean; connection?: { id?: unknown; status?: unknown } | null } = await check.json()
      if (!current()) return
      if (
        !check.ok ||
        status.connected !== true ||
        status.connection?.id !== data.connectionGeneration ||
        status.connection?.status === "invalid"
      ) {
        setState({ key: requestKey, kind: "error", text: "Подключение ATI изменилось. Получите контакт заново." })
        return
      }
      setState({ key: requestKey, kind: "available", phone: data.phone, generation: data.connectionGeneration })
    } catch {
      if (current())
        setState({ key: requestKey, kind: "error", text: "Не удалось получить контакт. Попробуйте позднее." })
    } finally {
      window.clearTimeout(timeout)
      if (active.current === controller) active.current = null
    }
  }

  return (
    <div className="mt-2">
      <p>
        Контакт:{" "}
        {visible.kind === "loading"
          ? "получаем…"
          : visible.kind === "available"
            ? "получен через действующее подключение ATI"
            : visible.kind === "error"
              ? visible.text
              : identity.kind === "manual_import"
                ? "контакт для импортированной заявки не подтверждён"
                : identity.kind === "order"
                  ? "для собственного заказа используйте карточку заказа"
                  : !identity.internalId
                    ? "недостаточно идентификаторов груза"
                    : "доступность не установлена"}
        .
      </p>
      {visible.kind === "available" && visible.phone ? (
        <a href={`tel:${visible.phone.replace(/[^\d+]/g, "")}`}>{visible.phone}</a>
      ) : null}
      {identity.kind === "cache" && identity.internalId && accessScope ? (
        visible.kind === "loading" ? (
          <button type="button" onClick={clear}>
            Отменить
          </button>
        ) : visible.kind === "available" ? (
          <button type="button" onClick={clear}>
            Скрыть контакт
          </button>
        ) : (
          <button type="button" disabled={Date.now() < retryUntil} onClick={() => void requestContact()}>
            Получить контакт
          </button>
        )
      ) : null}
      <p>Контакт не подтверждает ставку или возможность погрузки.</p>
    </div>
  )
}
