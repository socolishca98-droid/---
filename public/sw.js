// public/sw.js
//
// Service worker Loginex. Две роли:
//
// 1) Пуш-уведомления (как раньше): push приходит в браузер даже при закрытой
//    вкладке, отрисовать его может только worker.
//
// 2) Офлайн-доступ (новое): чтобы приложение водителя открывалось без сети.
//    Стратегия: статику Next.js (/_next/static — имена с хешем, кэшируются
//    вечно) отдаём из кэша; HTML-страницы — network-first, при обрыве сети
//    отдаём сохранённую копию; если и её нет — аккуратная страница
//    «нет связи» (/offline.html). API-запросы НЕ кэшируются: устаревшие
//    данные должны быть помечены приложением, а не подсунуты молча воркером.
//
// Версии кэшей подняли в v1: старый воркер (только push) не умел кэшировать
// ничего, поэтому конфликтов нет — при обновлении устаревшие кэши
// удаляются в activate.
//
// Отладка push сложна (нет консоли), поэтому любая неожиданная ситуация в
// push-сценарии превращается в видимое уведомление-заглушку, а не в тишину.

/// <reference lib="webworker" />

/* global self, clients, caches */

const SW = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self))

/** Заголовок по умолчанию — если payload не разобрался. */
const FALLBACK_TITLE = "Loginex"

/** Куда ведёт клик, если в сообщении нет адреса. */
const FALLBACK_URL = "/"

const STATIC_CACHE = "loginex-static-v1"
const PAGES_CACHE = "loginex-pages-v1"
const OFFLINE_PAGE = "/offline.html"

const CURRENT_CACHES = [STATIC_CACHE, PAGES_CACHE]

SW.addEventListener("install", (event) => {
  // Новый worker должен активироваться сразу, иначе пуши будет принимать старый
  event.waitUntil(
    Promise.all([SW.skipWaiting(), caches.open(PAGES_CACHE).then((cache) => cache.add(OFFLINE_PAGE)).catch(() => {
      // offline.html может отсутствовать на старых деплоях — не валим установку
    })]),
  )
})

SW.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      SW.clients.claim(),
      // Подчищаем устаревшие loginex-кэши, чтобы диск телефона не пух
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("loginex-") && !CURRENT_CACHES.includes(key))
            .map((key) => caches.delete(key)),
        ),
      ),
    ]),
  )
})

/** Статика, которую безопасно отдавать из кэша в первую очередь. */
function isStaticAsset(pathname) {
  if (pathname.startsWith("/_next/static/")) return true
  if (pathname === "/manifest.json") return true
  if (/^\/icon-[\w-]+\.(png|svg|ico)$/.test(pathname)) return true
  if (pathname === "/favicon.ico") return true
  return false
}

function cacheFirst(request) {
  return caches.open(STATIC_CACHE).then((cache) =>
    cache.match(request).then(
      (cached) =>
        cached ??
        fetch(request).then((response) => {
          if (response.ok) {
            void cache.put(request, response.clone())
          }
          return response
        }),
    ),
  )
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(PAGES_CACHE)
  try {
    const response = await fetch(request)
    if (response.ok) {
      void cache.put(request, response.clone())
    }
    return response
  } catch (error) {
    // Сети нет: отдаём копию страницы, сохранённую при прошлом визите
    const cached = await cache.match(request)
    if (cached) return cached
    const fallback = await cache.match(OFFLINE_PAGE)
    if (fallback) return fallback
    throw error
  }
}

SW.addEventListener("fetch", (event) => {
  const { request } = event
  if (request.method !== "GET") return

  const url = new URL(request.url)
  if (url.origin !== SW.location.origin) return

  // API никогда не кэшируем: устаревшие данные приложение помечает само
  if (url.pathname.startsWith("/api/")) return

  if (isStaticAsset(url.pathname)) {
    event.respondWith(cacheFirst(request))
    return
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request))
  }
})

/**
 * Разбор payload. Приходит он зашифрованным и расшифровывает его браузер,
 * поэтому здесь работаем уже с обычным объектом.
 * @param {unknown} data
 */
function readMessage(data) {
  if (!data || typeof data !== "object") return { title: FALLBACK_TITLE }
  const message = /** @type {Record<string, unknown>} */ (data)
  const title = typeof message.title === "string" && message.title.trim() ? message.title : FALLBACK_TITLE
  return {
    title,
    body: typeof message.body === "string" ? message.body : "",
    url: typeof message.url === "string" && message.url ? message.url : FALLBACK_URL,
    tag: typeof message.tag === "string" && message.tag ? message.tag : undefined,
    icon: typeof message.icon === "string" && message.icon ? message.icon : undefined,
  }
}

SW.addEventListener("push", (event) => {
  let message
  try {
    message = readMessage(event.data ? event.data.json() : null)
  } catch {
    // Битый payload: показываем хоть что-то, иначе уведомление потеряется
    message = { title: FALLBACK_TITLE, body: "Новое событие в Loginex", url: FALLBACK_URL }
  }

  const options = {
    body: message.body,
    icon: message.icon || "/icon-dark-32x32.png",
    badge: "/icon-dark-32x32.png",
    tag: message.tag,
    // requireInteraction: уведомление не должно исчезать, пока человек не увидит
    requireInteraction: true,
    data: { url: message.url },
  }

  event.waitUntil(SW.registration.showNotification(message.title, options))
})

SW.addEventListener("notificationclick", (event) => {
  event.notification.close()

  const target = (event.notification.data && event.notification.data.url) || FALLBACK_URL

  event.waitUntil(
    (async () => {
      // Уже открытая вкладка просто получает фокус — новая вкладка с тем же
      // адресом сбивала бы с толку и теряла состояние формы.
      const clientList = await SW.clients.matchAll({ type: "window", includeUncontrolled: true })
      for (const client of clientList) {
        if (new URL(client.url).origin === SW.location.origin) {
          await client.focus()
          if ("navigate" in client) {
            try {
              await client.navigate(target)
              return
            } catch {
              // Навигация не всегда доступна — тогда просто фокус
            }
          }
          return
        }
      }
      await SW.clients.openWindow(target)
    })(),
  )
})
