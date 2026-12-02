/**
 * Сессия водителя для мобильного контура (/m/*).
 *
 * Источник правды — httpOnly-cookie + строка Session в БД.
 * localStorage больше не используется: раньше страницы читали оттуда объект
 * «driver_session» (а одна — «driverSession», а третья — «driver_id»), то есть
 * существовало три параллельных «сессии», и любую из них можно было подделать
 * в консоли браузера.
 *
 * Хук сохраняет прежний интерфейс (driver, isLoading, isAuthenticated, login,
 * logout, updateDriver, refresh), чтобы страницы не переписывать целиком.
 */
"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"

import { clearPhotoQueue } from "@/lib/offline/photo-queue"
import { clearCommandQueue } from "@/lib/offline/command-queue"
import { clearGpsQueue } from "@/lib/offline/gps-queue"
import { clearSosQueue } from "@/lib/offline/sos-queue"
import { classifySessionResponse, retryDelayMs } from "@/lib/auth/refresh-policy"
import { DRIVER_KICK_REASON_KEY } from "@/lib/auth/constants"

// ============================================
// ТИПЫ
// ============================================

/**
 * Последний известный ответ проверки сессии водителя — на время жизни вкладки.
 *
 * Проверка идёт в базу (1.4 с на тёплом сервере, до 8 с на холодном), и каждый
 * экран /m/* ждал её с пустым местом. Кэш на 60 секунд показывает экран сразу;
 * сервер всё равно проверяет сессию на каждом запросе, поэтому права не
 * расширяются — кэш влияет только на то, что видно до ответа.
 */
const SESSION_TTL_MS = 60_000
let cachedDriverSession: { at: number; driver: any; mustChange: boolean } | null = null

/**
 * Снимок последней удачной сессии водителя в localStorage — ТОЛЬКО для
 * отображения экрана при холодном старте без сети. Полномочия он не даёт:
 * все запросы данных идут с cookie, сервер её всё равно проверяет.
 * Хранится минимум полей (имя, машина): телефон личный.
 * Живёт не дольше 14 дней и стирается при выходе и при отказе сервера (401/403).
 */
const SESSION_SNAPSHOT_KEY = "loginex-driver-session-snapshot"
const SESSION_SNAPSHOT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000

function persistDriverSessionSnapshot(driver: any, mustChange: boolean): void {
  try {
    if (typeof window === "undefined" || !driver?.id) return
    // Только отображаемые поля: никаких лицензий, медкнижек и телефонов
    const slim = {
      id: driver.id,
      name: driver.name ?? "Водитель",
      vehiclePlate: driver.vehiclePlate ?? null,
      vehicleType: driver.vehicleType ?? null,
      status: driver.status ?? null,
    }
    localStorage.setItem(
      SESSION_SNAPSHOT_KEY,
      JSON.stringify({ at: Date.now(), driver: slim, mustChange: Boolean(mustChange) })
    )
  } catch {
    // приватный режим — снимок просто не сохранится
  }
}

/** Восстановление снимка: только если он свежий; иначе выбрасываем */
function restoreDriverSessionSnapshot(): { at: number; driver: any; mustChange: boolean } | null {
  try {
    if (typeof window === "undefined") return null
    const raw = localStorage.getItem(SESSION_SNAPSHOT_KEY)
    if (!raw) return null
    const saved = JSON.parse(raw)
    if (!saved?.driver?.id || typeof saved.at !== "number") return null
    if (Date.now() - saved.at > SESSION_SNAPSHOT_MAX_AGE_MS) {
      localStorage.removeItem(SESSION_SNAPSHOT_KEY)
      return null
    }
    return saved
  } catch {
    return null
  }
}

function dropDriverSessionSnapshot(): void {
  try {
    localStorage.removeItem(SESSION_SNAPSHOT_KEY)
  } catch {
    // не страшно: снимок и так ограничен по времени
  }
}

/**
 * Идущая прямо сейчас проверка сессии водителя.
 *
 * На одном экране хук вызывают несколько компонентов, и до этого кэша они
 * успевали сделать 4–6 одинаковых запросов, каждый со своим «загрузка».
 */
let inFlightDriverSession: Promise<{ driver: any; mustChange: boolean } | null> | null = null

// ============================================
// и52: пульс кабинета
// ============================================

/**
 * Пока экран водителя открыт и видим, раз в минуту он тихо спрашивает сервер
 * о сессии. Смерть сессии при открытом приложении раньше замечал только
 * следующий запрос данных — запутанной ошибкой посреди экрана. Теперь:
 *   • 200 — пульс беззвучен (журнал не засоряем, кэш сессии продлеваем);
 *   • 401/403 — полный перезапуск страницы: сервер сам решает, кого
 *     встретить (живому владельцу — панель, водителю — форму с причиной);
 *   • каждый 15-й пульс (раз в 15 минут) оставляет метку в журнале —
 *     «окаменевший» экран диагностируется по обрыву ряда меток: время
 *     обрыва = момент смерти экрана (жалобы 13–15.11 разбирались вслепую).
 * Пульс стартует только у вошедшего (на странице входа запросы раз в
 * минуту — бессмысленный шум и цикл перезагрузок).
 */
let heartbeatStarted = false
let heartbeatOnDead: (() => void) | null = null
let heartbeatBeatCount = 0

function startDriverHeartbeat(): void {
  if (heartbeatStarted) return
  heartbeatStarted = true
  const beat = (mark: boolean) => {
    if (typeof document === "undefined" || document.visibilityState !== "visible") return
    fetch(`/api/auth/session?kind=driver&beat=1${mark ? "&mark=1" : ""}`, { cache: "no-store" })
      .then(async (res) => {
        if (res.ok) {
          const data = (await res.json().catch(() => null)) as {
            session?: { driver?: any; user?: { mustChangePassword?: boolean } }
          } | null
          const d = data?.session?.driver
          if (d?.id) {
            cachedDriverSession = {
              at: Date.now(),
              driver: d,
              mustChange: Boolean(data?.session?.user?.mustChangePassword),
            }
          }
          return
        }
        if (res.status === 401 || res.status === 403) {
          const failure = (await res.json().catch(() => null)) as { reason?: string } | null
          if (failure?.reason) lastSessionFailReason = failure.reason
          heartbeatOnDead?.()
        }
      })
      .catch(() => {
        // сети нет — не повод выгонять: следующий пульс повторит
      })
  }
  // и54: удар при ВОЗВРАЩЕНИИ в приложение. Вечер 16.11: после 23:16 журнал
  // молчал до самого скриншота — было невозможно отличить «вкладка жива, но
  // молчит» от «JavaScript умер и экран показывает последний кадр». Теперь
  // каждое возвращение к видимому экрану оставляет метку в журнале: живая
  // вкладка отметится в ту же секунду, мёртвая — нет. Это диагноз одним
  // взглядом в журнал.
  const onBeatVisible = () => {
    if (document.visibilityState === "visible") beat(true)
  }
  document.addEventListener("visibilitychange", onBeatVisible)
  setInterval(() => {
    heartbeatBeatCount += 1
    beat(heartbeatBeatCount % 15 === 1)
  }, 60_000)
}

/** и39: сообщение о пароле хостинга показывается один раз за жизнь страницы. */
let protectionWarned = false

/** Сбросить кэш — после выхода водителя. */
export function resetDriverSessionCache(): void {
  cachedDriverSession = null
  inFlightDriverSession = null
}

/** Один запрос проверки сессии на всех, кому он нужен в эту секунду. */
/**
 * Почему последняя проверка сессии провалилась (reason из 401, и31).
 * Показывается на экране входа — человек (и владелец платформы при
 * разборе инцидента) видит причину, а не «просто выкинуло».
 */
let lastSessionFailReason: string | null = null

function loadDriverSession(): Promise<{ driver: any; mustChange: boolean } | null> {
  if (inFlightDriverSession) return inFlightDriverSession

  const request = (async () => {
    const res = await fetch("/api/auth/session?kind=driver", { cache: "no-store" })
    const outcome = classifySessionResponse(res)
    // Разовая ошибка сервера или лимит запросов — не повод выбрасывать
    // водителя на экран входа: наверху refresh повторит попытку с паузой
    if (outcome === "transient") {
      // и39: хостинг (Vercel Deployment Protection) перехватил запрос и
      // просит пароль защиты деплоя — системный диалог рисует браузер, до
      // приложения он не доходит. Если промолчать, это выглядит как
      // «выкинуло без причины». Называем виновника вслух — один раз.
      if (res.status === 401 && res.headers.get("www-authenticate") != null && !protectionWarned) {
        protectionWarned = true
        toast.error(
          "Сайт требует пароль хостинга (Vercel Protection) — это настройка хостинга, а не сбой входа. Отключите: Vercel → проект → Settings → Deployment Protection → Disable",
          { duration: 15000 }
        )
      }
      throw new Error(`сервер ответил ${res.status}`)
    }
    if (outcome !== "ok") {
      const failure = (await res.json().catch(() => null)) as { reason?: string } | null
      lastSessionFailReason = failure?.reason ?? null
      return null
    }

    const data = await res.json()
    const sessionDriver = data?.session?.driver as DriverSession | undefined
    if (!sessionDriver?.id) {
      // и35: этот уход на вход раньше был единственным без причины —
      // 200-й ответ без данных водителя тоже объясняем на экране входа
      lastSessionFailReason = "session_without_driver"
      return null
    }

    const mustChange = Boolean(data.session.user?.mustChangePassword)
    persistDriverSessionSnapshot(sessionDriver, mustChange)
    return { driver: sessionDriver, mustChange }
  })().finally(() => {
    inFlightDriverSession = null
  })

  inFlightDriverSession = request
  return request
}

export interface DriverSession {
  id: string
  name: string
  phone?: string
  vehicleId?: string | null
  vehiclePlate?: string
  vehicleType?: string
  status?: string
  rating?: number
  ordersCompleted?: number
  latitude?: number | null
  longitude?: number | null
  lastGpsUpdate?: string | null
  licenseNumber?: string | null
  licenseExpiry?: string | null
  medicalExpiry?: string | null
  hiredAt?: string | null
}

interface UseDriverSessionOptions {
  /** Редирект на логин, если сессии нет (по умолчанию true) */
  requireAuth?: boolean
  /** Путь для редиректа (по умолчанию /m/login) */
  loginPath?: string
}

export interface LoginDriverResult {
  ok: boolean
  error?: string
  mustChangePassword?: boolean
}

interface UseDriverSessionReturn {
  driver: DriverSession | null
  isLoading: boolean
  isAuthenticated: boolean
  mustChangePassword: boolean
  login: (phone: string, password: string) => Promise<LoginDriverResult>
  logout: () => Promise<void>
  updateDriver: (updates: Partial<DriverSession>) => void
  refresh: (attempt?: number) => Promise<void>
}

const LOGIN_PATH = "/m/login"

// ============================================
// ХУК
// ============================================

export function useDriverSession(options: UseDriverSessionOptions = {}): UseDriverSessionReturn {
  const { requireAuth = true, loginPath = LOGIN_PATH } = options

  const [driver, setDriver] = useState<DriverSession | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [mustChangePassword, setMustChangePassword] = useState(false)

  const redirectToLogin = useCallback(() => {
    if (!requireAuth) return
    // Причину смерти сессии несём на экран входа: там она превращается
    // в понятную надпись, а не исчезает вместе с редиректом.
    // Причину НЕ обнуляем после первого редиректа: на /m хук используют
    // несколько компонентов, и второй редирект (без причины) затирал
    // параметр первого — надпись так и не появлялась.
    // и36: дублируем в sessionStorage — кнопка «назад» и кэш страницы
    // возвращают URL без параметров, а заметка переживать это должна.
    if (lastSessionFailReason) {
      try {
        sessionStorage.setItem(DRIVER_KICK_REASON_KEY, lastSessionFailReason)
      } catch {}
    }
    const suffix = lastSessionFailReason ? `?reason=${encodeURIComponent(lastSessionFailReason)}` : ""
    // и50: ПОЛНАЯ загрузка вместо SPA-перехода. Смерть сессии — уже
    // аварийное состояние, и выходить из него надо с чистого листа:
    // сервер сам решает, что показать (живому владельцу — его панель,
    // водителю — форму). SPA-переход оставлял страницу собранной из
    // старого клиентского состояния — включая «окаменелую» полосу
    // «Вы вошли как» над формой входа (скриншот владельца и36/и50).
    window.location.replace(`${loginPath}${suffix}`)
  }, [requireAuth, loginPath])

  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  /**
   * Проверка сессии.
   *
   * Разовый 429/500 или обрыв сети больше не выбрасывает водителя на экран
   * входа: состояние сохраняется, запрос повторяется с паузой. Выход — только
   * когда сервер прямо сказал, что сессии нет (401/403).
   */
  const refresh = useCallback(
    async (attempt = 0): Promise<void> => {
      try {
        // Свежий кэш — показываем сразу, сеть не ждём
        if (cachedDriverSession && Date.now() - cachedDriverSession.at < SESSION_TTL_MS) {
          setDriver(cachedDriverSession.driver)
          setMustChangePassword(cachedDriverSession.mustChange)
          setIsLoading(false)
          return
        }
        const session = await loadDriverSession()

        if (!session) {
          cachedDriverSession = null
          dropDriverSessionSnapshot()
          setDriver(null)
          setMustChangePassword(false)
          redirectToLogin()
          return
        }

        cachedDriverSession = { at: Date.now(), driver: session.driver, mustChange: session.mustChange }
        setDriver(session.driver)
        setMustChangePassword(session.mustChange)
      } catch (error) {
        // Сети нет: восстановим снимок последней удачной сессии — экран
        // откроется (только чтение; данные придут, когда сеть вернётся)
        const restored = restoreDriverSessionSnapshot()
        if (restored) {
          console.warn("[useDriverSession] сети нет: показан снимок последней сессии")
          cachedDriverSession = restored
          // Не затираем полную сессию «полуживой», если она уже показана
          setDriver((prev) => (prev && prev.id ? prev : restored.driver))
          setMustChangePassword(restored.mustChange)
        } else {
          console.error("[useDriverSession] сессия не проверена, повтор:", error)
        }
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
        retryTimerRef.current = setTimeout(() => {
          void refresh(attempt + 1)
        }, retryDelayMs(attempt))
      } finally {
        setIsLoading(false)
      }
    },
    [redirectToLogin]
  )

  useEffect(() => {
    void refresh()

    // и40: телефон умеет замораживать и выбрасывать вкладку из памяти
    // (iOS под давлением памяти), а потом показывать СТАРЫЙ снимок страницы.
    // Человек видит вчерашний экран — хотя сессия жива. Оживляем вкладку:
    // возврат к ней и восстановление из кэша перепроверяют сессию; живая —
    // данные обновляются, мёртвая — честный уход на вход с причиной.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return
      // чаще раза в минуту не спрашиваем — как и обычный кэш сессии
      if (cachedDriverSession && Date.now() - cachedDriverSession.at < SESSION_TTL_MS) return
      void refresh()
    }
    const onPageShow = (event: PageTransitionEvent) => {
      // bfcache: страница вернулась из кэша целиком, со старыми данными —
      // перезагружаем; сервер сам решит, кабинет это или вход
      if (event.persisted) window.location.reload()
    }
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("pageshow", onPageShow)

    return () => {
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("pageshow", onPageShow)
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
    }
  }, [refresh])

  // и52: пульс кабинета. Стартует один раз на страницу — как только
  // появилась живая сессия; на странице входа не стартует вовсе.
  useEffect(() => {
    if (!driver?.id) return
    heartbeatOnDead = () => redirectToLogin()
    startDriverHeartbeat()
  }, [driver?.id, redirectToLogin])

  const login = useCallback(async (phone: string, password: string): Promise<LoginDriverResult> => {
    try {
      const res = await fetch("/api/m/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, password }),
      })
      const data = await res.json().catch(() => ({}))

      if (!res.ok || !data?.success) {
        return { ok: false, error: data?.error || "Не удалось войти" }
      }

      setDriver(data.driver as DriverSession)
      setMustChangePassword(Boolean(data.mustChangePassword))
      setIsLoading(false)
      return { ok: true, mustChangePassword: Boolean(data.mustChangePassword) }
    } catch (error) {
      console.error("[useDriverSession] ошибка входа:", error)
      return { ok: false, error: "Ошибка соединения. Попробуйте ещё раз" }
    }
  }, [])

  const logout = useCallback(async () => {
    try {
      // Серверный выход: отзыв сессии в БД + удаление cookie
      await fetch("/api/auth/logout", { method: "POST" })
      // Неотправленные фото не должны уходить от имени следующего пользователя
      await clearPhotoQueue()
      // Отложенные команды рейса — тоже: они ушли бы от имени следующего водителя
      await clearCommandQueue()
      // Координаты и SOS-сигналы — тоже: они о личном телефоне и личной ситуации
      await clearGpsQueue()
      await clearSosQueue()
      dropDriverSessionSnapshot()
    } catch (error) {
      console.error("[useDriverSession] ошибка выхода:", error)
    } finally {
      cachedDriverSession = null
      inFlightDriverSession = null
      setDriver(null)
      setMustChangePassword(false)
      // и50: полная загрузка — сервер после выхода сам решает, кого
      // встретить: живому владельцу — его панель, водителю — форму входа.
      window.location.assign(loginPath)
    }
  }, [loginPath])

  /** Локальное обновление данных (например, после выбора машины).
   *  Серверные данные подтягиваются через refresh(). */
  const updateDriver = useCallback((updates: Partial<DriverSession>) => {
    setDriver((prev) => (prev ? { ...prev, ...updates } : prev))
  }, [])

  const isAuthenticated = useMemo(() => Boolean(driver?.id), [driver])

  return {
    driver,
    isLoading,
    isAuthenticated,
    mustChangePassword,
    login,
    logout,
    updateDriver,
    refresh,
  }
}
