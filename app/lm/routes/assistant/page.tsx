// app/lm/routes/assistant/page.tsx — помощник сборки: МАРШРУТ из грузов биржи.
//
// Экран работает так, как работает реальный логист на бирже ATI:
//
//   1. «Куда едем» — город, где стоит машина (база). Выбираешь машину.
//   2. Жмёшь «Построить маршрут» — помощник идёт по грузам и складывает
//      цепочку: база → город → город → домой. Каждое плечо окупается,
//      убыточные маршруты он не предлагает.
//   3. «Маршрут собран» — видно все плечи, деньги и компании. Звонишь
//      фрахтователям и отмечаешь: согласовано / отказ.
//   4. Отказали — «Заменить груз» или «Убрать из маршрута», маршрут
//      пересобирается, согласованные грузы остаются.
//   5. Всё созвонил — «Отправить машину»: грузы становятся заказами,
//      создаётся рейс с машиной и водителем, водителю уходит уведомление.
//
// Всё сложное — под катом: «что осталось на бирже» и «почему так собрал».

"use client"

import "./assistant.css"

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Download,
  Home,
  Info,
  Loader2,
  MapPin,
  Package,
  Phone,
  RefreshCw,
  Route as RouteIcon,
  Search,
  Truck,
  X,
} from "lucide-react"

import dynamic from "next/dynamic"

import { LogistHeader } from "@/components/logist-mobile/app-header"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useConfirm } from "@/components/ui/confirm-dialog"
import { expectedQuote, type ExpectedQuote } from "@/lib/routing/expected-quote"
import { matchesExpectedPoints } from "@/lib/routing/expected-points"
import { BuilderModeTabs } from "@/components/logist-mobile/builder-mode-tabs"
import { LoadSheet } from "@/components/logist-mobile/load-sheet"
import { baseAreaPool, mergeLoads, mergeRecentLoads, regionRootOf } from "@/lib/logist-mobile/pool"
import { assistantDraftKey, readAssistantDraft, type AssistantDraft } from "@/lib/logist-mobile/assistant-draft"
import { DraftWriter } from "@/lib/logist-mobile/draft-writer"
import { Card, EmptyState, ErrorState, ListSkeleton } from "@/components/logist-mobile/ui"
import { apiSend, useJsonApi } from "@/hooks/use-json-api"
import type { ApiMutationResult } from "@/hooks/use-json-api"
import { useStaffSession } from "@/hooks/use-staff-session"
import { findRegionByNameLocal } from "@/lib/ati/regions"
import { fuelPriceForRegion, fuelPriceNote } from "@/lib/fleet/fuel-price"
import { requestServerPlan } from "@/lib/routing/client"
import { copyReportToClipboard, routeDiagnosticReport, type BuildDiagnostics } from "@/lib/routing/diagnostic-report"
import type { ScanSummary } from "@/lib/ati/scan-diagnostics"
import { routeFromRecalculatedPlan, type ServerPlan } from "@/lib/routing/view"
import type { CommercialReport } from "@/lib/routing/commercial"
import type { LogistAction } from "@/lib/routing/logist-actions"
import { CommercialOpportunityCard } from "./commercial-card"
import { ManualImportPanel } from "./manual-import"
import { EconomicStrategyLine } from "./economic-strategy"
import { EconomicsDetails } from "./economics-details"
import { EmptyReasonsPanel } from "./empty-reasons"
import { RecalculationPanel, useRecalculation } from "./recalculation"
import type { EmptyReasons } from "@/lib/routing/empty-reasons"
import type { ManualImportLoad } from "@/lib/import/orders-csv"
import { mergePreliminaryInputs, preliminaryEligible, preliminaryPool } from "@/lib/routing/preliminary-pool"
import {
  rememberCache,
  rememberOrder,
  inheritDiagnosticMetadata,
  diagnosticRecord,
  runAvailabilityShadow,
  isAvailabilityShadowEnabled,
} from "@/lib/routing/availability-diagnostics"
import { assistantExpectedPoints, assistantOperations } from "@/lib/routing/assistant-send"
import { mergeExtensionResults } from "@/lib/routing/extension-pool"
import { phonesForRoute } from "@/lib/routing/fresh-phones"
import { parseAddress } from "@/lib/routing/geo/address"
import { hasExplicitHouse } from "@/lib/routing/geo/house"
import {
  DEFAULT_OPERATING_COST_PER_KM,
  explainFailure,
  haversineKm,
  HOURS_STEPS,
  hoursLabel,
  hoursSpan,
  nextHoursStep,
  prevHoursStep,
  routeMapPoints,
  explainVehicleMismatch,
  isFresh as isFreshLegacy,
  loadPrice,
  suggestVehicleFor,
  loadFitsVehicle,
  bodyMismatchText,
  AVG_DEADHEAD_KMH,
  AVG_LOADED_KMH,
  handlingHours,
  DRIVE_LIMIT_HOURS,
  REST_HOURS,
  type BuilderLoad,
  type BuilderVehicle,
  type BuiltRoute,
  type Point,
  type RouteVariant,
} from "@/lib/logist-mobile/route-builder"
import { normalizeCityKey } from "@/lib/logist-mobile/city-norm"
import { type MobileDriver } from "@/lib/logist-mobile/types"
import {
  formatCount,
  formatDateShort,
  formatDateTime,
  formatMoney,
  formatWeightKg,
  shortCity,
  cityOfAddress,
  telHref,
} from "@/lib/logist-mobile/format"

/**
 * Сколько адресов просим за один запрос точек.
 *
 * Замер на живой бирже (126 адресов Новосибирской области): пачка из 12
 * адресов считалась 19–59 секунд, а пачка, которая не успела за минуту,
 * обрывалась по maxDuration роута — и все её города оставались без точек
 * (Омск, Абакан, Улан-Удэ). Шесть адресов укладываются в минуту с запасом.
 */
const POINTS_BATCH = 6
/** Сколько пачек считаем одновременно: геокодер просит не чаще запроса в секунду. */
const POINTS_PARALLEL = 2
/**
 * Сколько раз помощник может сам добрать грузы «по пути» за одну сборку.
 * Ограничение от бесконечного цикла: добрали — пересобрали — снова добрали.
 */
/**
 * Сколько ждать расчёта точек городов перед сборкой, мс.
 * Точки считаются пачками по шесть адресов: на биржевом регионе это
 * несколько минут. Дольше двух с половиной минут ждать нельзя — лучше
 * собрать маршрут по точному совпадению городов, чем не собрать вовсе.
 */
const POINTS_WAIT_MS = 150_000
const MAX_AUTO_EXTEND = 2
/**
 * Сколько страниц биржи тянем при додоборе грузов «по пути». Меньше, чем при
 * сборе региона: нужен только груз вокруг точки, а не вся область.
 */
const EXTEND_PAGES = 3

/** Статус договорённости с фрахтователем по конкретному грузу. */
type CallStatus = "pending" | "agreed" | "declined"

/** Шаги анимации построения маршрута. */
const BUILD_STEPS = [
  "Подбираем из доступных грузов…",
  "Складываем цепочку плеч…",
  "Считаем деньги по каждому плечу…",
  "Проверяем, что маршрут в плюс…",
]

/** Сколько страниц общей биржи вытягиваем за одно нажатие «Собрать регион». */
const HARVEST_PAGES = 25

/** Observation time is not a reservation or proof of current availability. */
function observedAtText(value: string | Date | null | undefined): string {
  if (!value) return "Время получения неизвестно"
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return "Время получения неизвестно"
  return `Получен ${new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)} МСК`
}

/** datetime-local is deliberately displayed in the device time zone. */
function deadlineLocalValue(iso: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ""
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

const START_CITY_KEY = "assistant-start-city"
// Build-time client opt-in; server separately verifies its own switch.
const PRELIMINARY_MODE = process.env.NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE === "1"
const COMMERCIAL_MODE = PRELIMINARY_MODE && process.env.NEXT_PUBLIC_ROUTE_COMMERCIAL_MODE === "1"
const isFreshLoad = (load: BuilderLoad, now = new Date()) =>
  PRELIMINARY_MODE ? preliminaryEligible(load, now) : isFreshLegacy(load, now)
const mergeFound = (left: BuilderLoad[], right: BuilderLoad[]): BuilderLoad[] =>
  PRELIMINARY_MODE ? [...left, ...right] : mergeRecentLoads(left, right)

type ApiLoadRow = {
  id: string
  organizationId?: string | null
  atiLoadId: string
  routeFrom: string
  routeTo: string
  distance: number | null
  weight: number | null
  volume: number | null
  cargoType: string | null
  price: number | null
  priceStatus?: BuilderLoad["priceStatus"]
  priceDisplay?: BuilderLoad["priceDisplay"]
  vatIncluded: boolean
  loadingDate: string | null
  firmName: string | null
  /** Ссылка на паспорт фирмы в ATI — там телефон фрахтователя */
  firmUrl?: string | null
  contactPhone: string | null
  scannedAt?: string | null
  expiresAt?: string | null
  status: string
  truckType?: string | null
  fromPoint: { lat: number; lng: number } | null
  toPoint: { lat: number; lng: number } | null
  /** Откуда груз: "boards" — площадка организации, "exchange" — общая биржа */
  source?: "boards" | "exchange"
}

/** Ответ /api/ati/loads: список грузов + служебные поля экрана. */
type LoadsResponse = {
  items: ApiLoadRow[]
  refreshError: string | null
  lastScanAt?: string | null
  scanDiagnostics?: { at: string; summary: ScanSummary } | null
  diagnosticsAvailable?: boolean
  scheduledBoardsAt?: string | null
  webapiEnabled?: boolean
  stale: boolean
  /** Сколько грузов всего в кэше организации — список отдаём частями */
  total: number
  /**
   * Регион базы организации — по нему отфильтровываем грузы. Считает сервер:
   * словарь городов, а если города в нём нет — геокодер. В браузере такой
   * возможности не было, и для «Тулуна», «Кировска», «Надыма» фильтр молча
   * выключался, показывая грузы со всей страны.
   */
  baseRegion?: { id: number; name: string } | null
  /**
   * Откуда берём грузы: площадки ATI организации. API ATI.SU отдаёт только
   * их — общий поиск по бирже (как на сайте loads.ati.su) через API закрыт.
   * Показываем это словами, иначе логист решает, что программа сломана.
   */
  source?: {
    boards: Array<{ id: string; name: string }>
    note: string
  }
}

export default function RouteAssistantPage() {
  const router = useRouter()
  const { user, organization } = useStaffSession()
  const [manualImports, setManualImports] = useState<ManualImportLoad[]>([])
  const preliminarySession = useMemo(() => ({}), [user?.id, organization?.id])
  const [focusOrder, setFocusOrder] = useState<{
    id: string
    routeFrom: string
    routeTo: string
    cargoType: string | null
    price: number | null
  } | null>(null)

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("orderId")
    if (!id) return
    fetch(`/api/orders/${id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const o = d?.order ?? d
        if (o?.id) setFocusOrder(o)
      })
      .catch(() => {})
  }, [])

  /**
   * База СВОЕЙ организации (FleetSettings.baseAddress) — от неё собирается
   * регион. Регион у каждой компании свой: у одной Ярославль, у другой
   * Коломна, поэтому город берём из настроек организации, а не из памяти
   * браузера и не из зашитого значения.
   */
  const [baseCity, setBaseCity] = useState("")
  /** Координаты стоянки организации — из них считаем, какие города ближе */
  const [basePoint, setBasePoint] = useState<{ lat: number; lng: number } | null>(null)

  /**
   * Корень названия региона базы: «Ярославская», «Нижегородская».
   *
   * Зачем: кэш организации копится со всей страны — свой регион и чужие.
   * Помощник обязан строить из грузов СВОЕГО региона. Живой замер: собрали
   * биржу Нижегородской и Новосибирской областей, а база осталась в
   * Ярославле — в «свежих 300» её грузов не осталось вовсе, и помощник
   * честно ответил «Маршрут не собрался». Теперь грузы просим по региону.
   *
   * Свой словарь считает регион сразу (199 городов); города вне словаря
   * («Тулун», «Кировск», «Надым») досчитывает сервер — его ответ приходит
   * в том же запросе полем baseRegion.
   */
  const regionRootFromBase = useMemo(() => {
    const text = baseCity.trim()
    if (!text) return null
    try {
      const region = findRegionByNameLocal(text)
      return region ? region.name.replace(/\s+(область|край|республика).*$/, "") : null
    } catch {
      return null
    }
  }, [baseCity])
  /** Регион, посчитанный сервером — для адреса, которого нет в словаре. */
  const [serverRegionRoot, setServerRegionRoot] = useState<string | null>(null)
  const regionRoot = serverRegionRoot ?? regionRootFromBase
  const loadsUrl = user
    ? `/api/ati/loads?status=new&limit=300${regionRoot ? `&search=${encodeURIComponent(regionRoot)}` : ""}`
    : null
  /**
   * Вторая выборка — вся биржа организации, без фильтра по региону.
   *
   * Зачем: первая выборка ищет текст «Ярославская» в адресах, то есть отдаёт
   * только грузы своего региона. Радиус при этом не работал: логист ставил
   * 500 и 1200 км, а в пуле оставались те же грузы региона — из Москвы,
   * Владимира и Костромы (они в радиусе) не приходило ничего. Живой замер:
   * у пятитонки в регионе ноль подходящих грузов, а в 300 км есть.
   */
  const wideLoadsState = useJsonApi<{ items: ApiLoadRow[] }>(user ? "/api/ati/loads?status=new&limit=300" : null)

  const loadsState = useJsonApi<LoadsResponse>(loadsUrl)
  const [freshnessMinutes, setFreshnessMinutes] = useState<number | null>(null)
  useEffect(() => {
    const update = () => {
      const timestamp = loadsState.data?.lastScanAt ? Date.parse(loadsState.data.lastScanAt) : NaN
      setFreshnessMinutes(Number.isFinite(timestamp) ? Math.max(0, Math.floor((Date.now() - timestamp) / 60000)) : null)
    }
    update()
    const timer = window.setInterval(update, 60000)
    return () => window.clearInterval(timer)
  }, [loadsState.data?.lastScanAt])
  const ownOrdersState = useJsonApi<{
    orders: Array<{
      id: string
      organizationId?: string | null
      routeFrom: string
      routeTo: string
      status: string
      routeId: string | null
      archivedAt?: string | null
      atiCacheId?: string | null
      assignedDriverId?: string | null
      assignedVehicleId?: string | null
      weight: number | null
      volume: number | null
      cargoType: string | null
      price: number | null
      agreedPrice: number | null
      priceStatus?: BuilderLoad["priceStatus"]
      updatedAt: string
      distance: number | null
      clientName: string | null
      clientContact?: string | null
      clientPhone?: string | null
    }>
  }>(user ? "/api/orders?limit=200" : null)

  const vehiclesState = useJsonApi<{ vehicles: BuilderVehicle[] }>(user ? "/api/vehicles" : null)
  const driversState = useJsonApi<{ drivers: MobileDriver[] }>(user ? "/api/drivers" : null)

  // ── Состояние помощника ──
  const [startCity, setStartCity] = useState("")
  // Empty means return to the selected start (compatible with old drafts).
  const [returnCity, setReturnCity] = useState("")
  const [returnBy, setReturnBy] = useState("")
  const [vehicleId, setVehicleId] = useState("")
  /**
   * Выбранная машина «прямо сейчас».
   *
   * `setVehicleId` не меняет замыкание текущего рендера: кнопка «Собрать на
   * <машина>» вызывала setVehicleId и тут же runBuild — сборка шла по ПРЕЖНЕЙ
   * машине, экран снова показывал провал, и нажатие выглядело сломанным.
   */
  const vehicleIdRef = useRef("")
  /** Радиус «по пути», км: груз рядом с маршрутом тоже берём */
  const [detourKm, setDetourKm] = useState(150)
  /** Радиус поиска первого груза от базы, км: порожний выезд за грузом */
  const [startRadiusKm, setStartRadiusKm] = useState(300)
  /** Длина маршрута по времени: сколько часов едем (смены/дни) */
  const [maxHours, setMaxHours] = useState(72)
  const [phase, setPhase] = useState<"setup" | "building" | "route" | "sending">("setup")
  const [buildStep, setBuildStep] = useState(0)
  /** Идёт сборка, но она ждёт расчёта точек городов — экран об этом говорит. */
  const [waitingPoints, setWaitingPoints] = useState(false)
  /**
   * Варианты одного выезда: «как выбрано», «больше денег», «быстрее домой».
   * Логист выбирает сам — помощник не решает за него.
   */
  const [variants, setVariants] = useState<RouteVariant[]>([])
  const [logistActions, setLogistActions] = useState<LogistAction[]>([])
  const [commercialResult, setCommercialResult] = useState<CommercialReport | null>(null)
  const [contactableFilter, setContactableFilter] = useState(false)
  const [emptyReasons, setEmptyReasons] = useState<EmptyReasons | null>(null)
  const [buildFailure, setBuildFailure] = useState<string | null>(null)
  const [buildDiagnostics, setBuildDiagnostics] = useState<BuildDiagnostics | null>(null)
  const [refreshMessage, setRefreshMessage] = useState<string | null>(null)
  const [refreshBusy, setRefreshBusy] = useState(false)
  const [manualReport, setManualReport] = useState<string | null>(null)
  useEffect(() => {
    setBuildDiagnostics(null)
    setRefreshMessage(null)
    setManualReport(null)
  }, [organization?.id, user?.id])
  const [variantIndex, setVariantIndex] = useState(0)
  const route = variants[variantIndex]?.route ?? null
  // Маршрут «до пересборки» — чтобы после отказа сказать, что именно поменялось
  useEffect(() => {
    if (route) routeRef.current = route
  }, [route])
  /** Договорённости по грузам: позвонил → согласовано / отказ */
  const [calls, setCalls] = useState<Record<string, CallStatus>>({})
  const callsRef = useRef<Record<string, CallStatus>>({})
  const [agreedPrices, setAgreedPrices] = useState<Record<string, number>>({})
  const agreedPricesRef = useRef<Record<string, number>>({})
  const [preparedVersions, setPreparedVersions] = useState<Record<string, string>>({})
  const [preparedCaches, setPreparedCaches] = useState<Record<string, { id: string; agreedPrice: number }>>({})
  const [rateLoadId, setRateLoadId] = useState<string | null>(null)
  const [rateInput, setRateInput] = useState("")
  const [selectedDriverId, setSelectedDriverId] = useState("")
  const confirmDispatch = useConfirm()
  /**
   * Грузы, которые логист согласился взять, хотя кузов не совпадает.
   *
   * Живой случай: Ярославль → Брянск, 3,6 т, ТНП, 90 000 ₽ — фрахтователь
   * просит рефрижератор, у нас изотерм. По весу груз проходит, и логист такой
   * берёт, уточнив по телефону. Раньше он просто исчезал из пула.
   */
  const [bodyOverrides, setBodyOverrides] = useState<string[]>([])
  /**
   * То же в ref: пересборка запускается сразу после нажатия и читает ref.
   * С состоянием она видела ПУСТОЙ список и собирала маршрут без взятого
   * груза — кнопка «Взять, уточню» выглядела сломанной.
   */
  const bodyOverridesRef = useRef<string[]>([])
  /** Согласованные звонком грузы — пересборка их сохраняет */
  const [keepIds, setKeepIds] = useState<string[]>([])
  /**
   * Пришли из дежурного по конкретному грузу (`?keep=<id>`): груз кладём в
   * «согласованные», чтобы сборка его учитывала, а не выбрасывала молча.
   * Собирать не запускаем сами — логист сначала видит, что взято в расчёт.
   */
  useEffect(() => {
    if (typeof window === "undefined") return
    const params = new URLSearchParams(window.location.search)
    const keep = params.get("keep") || params.get("load")
    if (!keep) return
    const ids = keep
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)
    if (ids.length === 0) return
    keepRef.current = ids
    setKeepIds(ids)
    toast.message("Груз из дежурного взят в расчёт", {
      description: "Нажмите «Собрать» — маршрут будет строиться вокруг него",
    })
  }, [])
  /** Грузы, которые убираем: отказались или логист исключил */
  const [excludeIds, setExcludeIds] = useState<string[]>([])
  const [discoveryEnabled, setDiscoveryEnabled] = useState(false)
  /** Телефоны фрахтователей, добытые кнопкой «Узнать телефон» */

  // Источник грузов: площадки организации (официальный API ATI), общая биржа
  // (поиск сайта loads.ati.su) или оба сразу. Источники независимы.
  const [searchSource, setSearchSource] = useState<"boards" | "exchange" | "both">("both")

  // ── Живой поиск по бирже: те же поля, что на сайте ATI ──
  // Логист на ATI ищет «откуда / куда / радиус». Раньше в программе это был
  // отдельный экран с обязательным «Откуда», а помощник читал только кэш —
  // и для города без грузов в кэше помощник был пуст.
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchFrom, setSearchFrom] = useState("")
  const [searchTo, setSearchTo] = useState("")
  const [searchRadius, setSearchRadius] = useState(300)
  const [searchBusy, setSearchBusy] = useState(false)
  const [searchResult, setSearchResult] = useState<{
    found: number
    byCity: number
    byRadius: number
    warning: string | null
    bySource?: { boards: number; exchange: number }
    totalItems?: number
  } | null>(null)
  /** Грузы, найденные живым поиском: в кэш они тоже легли, но помощник
   *  строит из них сразу — иначе он увидит только 300 свежих строк базы. */
  const [foundLoads, setFoundLoads] = useState<BuilderLoad[]>([])
  /**
   * Что стало с додобором грузов «по пути» — для экрана.
   *
   * Зачем: додобор мог не сработать (справочник ATI не узнал поселение, биржа
   * не ответила, доступ приостановлен). Без подписи помощник говорил «в
   * радиусе 150 км грузов не нашлось» — а грузы могли быть, просто мы их не
   * увидели. Живой замер: ATI отвечала 401 на поиск по бирже, и маршрут
   * оставался из одного плеча с объяснением «грузов по пути не нашлось».
   * Причина должна быть названа словом.
   */
  const [extendNote, setExtendNote] = useState<{ kind: "geo" | "exchange" | "empty"; text: string } | null>(null)
  /** Идёт живой поиск по бирже вокруг базы — по кнопке «Искать шире». */
  const [radiusBusy, setRadiusBusy] = useState(false)
  /** Что ответила биржа на расширение радиуса — словами, без «не собралось» */
  const [radiusNote, setRadiusNote] = useState<string | null>(null)
  /**
   * Те же грузы в ref — накопительно.
   *
   * Зачем: додобор срабатывает до двух раз за сборку. Второй додобор берёт
   * биржу вокруг новой точки, и его пересборка должна видеть грузы ПЕРВОГО
   * додобора. Живой замер: после второго додобора маршрут снова стал из
   * одного плеча — груз «Домодедово → Петрозаводск» пропал из пула, потому
   * что состояние foundLoads ещё не обновилось, а в пересборку уходил только
   * свежий список.
   */
  const foundLoadsRef = useRef<BuilderLoad[]>([])
  /**
   * Запреты на грузы — дублируются в ref.
   *
   * Зачем: `setExcludeIds` асинхронный. Когда логист нажимал «Отказ», обработчик
   * собирал новый список, вызывал `setExcludeIds` и сразу `runBuild`, а внутри
   * `runBuild` → `extendAlongRoute` пересборка шла по СТАРОМУ замыканию — и
   * отказанный груз возвращался в маршрут. На экране это выглядело так: тост
   * «груз убран, пересобираю», а маршрут не меняется.
   */
  /** Идёт ли мгновенная пересборка — тонкая полоса под шапкой результата. */
  const [rebuilding, setRebuilding] = useState(false)
  /** Текущий маршрут для сравнения «было → стало» после пересборки. */
  const routeRef = useRef<BuiltRoute | null>(null)
  const excludeRef = useRef<string[]>([])
  const keepRef = useRef<string[]>([])
  useEffect(() => {
    excludeRef.current = excludeIds
  }, [excludeIds])
  useEffect(() => {
    keepRef.current = keepIds
  }, [keepIds])
  useEffect(() => {
    foundLoadsRef.current = foundLoads
  }, [foundLoads])
  // A tab-local recovery copy is intentionally separate from persisted orders.
  // On recovery we re-read organisation data and require renewed confirmation.
  const [draftKey, setDraftKey] = useState<string | null>(null)
  const [draftToRestore, setDraftToRestore] = useState<AssistantDraft | null>(null)
  const [draftCorrupt, setDraftCorrupt] = useState(false)
  const [draftError, setDraftError] = useState<string | null>(null)
  const [localDraftAvailable, setLocalDraftAvailable] = useState(true)
  const [restoringDraft, setRestoringDraft] = useState(false)
  const [recoveredNotice, setRecoveredNotice] = useState(false)
  const dispatchUncertainRef = useRef(false)
  const draftDisabledRef = useRef(false)
  const [remoteCandidate, setRemoteCandidate] = useState<AssistantDraft | null>(null)
  const [remoteStatus, setRemoteStatus] = useState<"loading" | "choose" | "saving" | "saved" | "conflict" | "error">(
    "loading"
  )
  const [remoteMessage, setRemoteMessage] = useState<string | null>(null)
  const [remoteAccepted, setRemoteAccepted] = useState(false)
  const remoteRevision = useRef<string | null>(null)
  const remoteProblem = useRef<"conflict" | "error" | null>(null)
  const remoteWriter = useRef<DraftWriter<AssistantDraft> | null>(null)
  const scope = user?.id && organization?.id ? assistantDraftKey(organization.id, user.id) : null
  const routeScope = useRef(scope)
  useEffect(() => {
    if (routeScope.current !== scope) {
      routeScope.current = scope
      setVariants([])
      setVariantIndex(0)
    }
  }, [scope])
  const recalculate = useRecalculation(
    routeScope.current === scope && scope ? route?.recalculation : undefined,
    fetch,
    scope
  )
  useEffect(() => {
    setLogistActions([])
  }, [scope])
  const currentScopeRef = useRef(scope)
  currentScopeRef.current = scope

  useEffect(() => {
    if (!scope) return
    // A change of account must not copy the previous account's state into it.
    if (draftKey && draftKey !== scope) {
      setDraftError("Учётная запись изменилась. Перезагрузите страницу перед продолжением.")
      draftDisabledRef.current = true
      return
    }
    try {
      const raw = window.sessionStorage.getItem(scope)
      const draft = readAssistantDraft(raw)
      setDraftToRestore(draft)
      setDraftCorrupt(Boolean(raw && !draft))
      setDraftKey(scope)
    } catch {
      setLocalDraftAvailable(false)
      setDraftError("Браузер не позволяет сохранять локальную копию черновика.")
      setDraftKey(scope)
    }
  }, [scope, draftKey])

  function makeRemoteWriter(revision: string | null) {
    remoteWriter.current?.close()
    remoteProblem.current = null
    remoteWriter.current = new DraftWriter<AssistantDraft>(
      revision,
      async (value, currentRevision) => {
        if (value === null && currentRevision === null) return { ok: true, revision: null }
        const response =
          value === null
            ? await apiSend<{ code?: string }>(
                "/api/logist/routing/draft",
                "DELETE",
                { revision: currentRevision },
                AbortSignal.timeout(15000)
              )
            : await apiSend<{ revision?: string; code?: string }>(
                "/api/logist/routing/draft",
                "PUT",
                { revision: currentRevision, draft: value },
                AbortSignal.timeout(15000)
              )
        if (!response.ok)
          return {
            ok: false,
            conflict: response.data?.code === "draft_conflict",
            message: response.error ?? "Не удалось сохранить черновик на сервере.",
          }
        if (value === null) return { ok: true, revision: null }
        const nextRevision = (response.data as { revision?: string } | undefined)?.revision
        if (!nextRevision) return { ok: false, conflict: false, message: "Сервер не подтвердил версию черновика." }
        return { ok: true, revision: nextRevision }
      },
      (state, message) => {
        if (state === "conflict" || state === "error") remoteProblem.current = state
        setRemoteStatus(state)
        setRemoteMessage(message ?? null)
      }
    )
    setRemoteAccepted(true)
    setRemoteStatus("saved")
    setRemoteMessage(null)
  }

  useEffect(() => {
    if (!scope || draftKey !== scope) return
    let alive = true
    setRemoteStatus("loading")
    setRemoteAccepted(false)
    remoteWriter.current?.close()
    remoteWriter.current = null
    void (async () => {
      try {
        const response = await fetch("/api/logist/routing/draft", {
          credentials: "include",
          cache: "no-store",
          signal: AbortSignal.timeout(15000),
        })
        const data = await response.json()
        if (!response.ok) throw new Error(data?.error || "Серверное сохранение черновика недоступно.")
        if (!alive) return
        if (data?.draft === null && data?.revision === null) {
          remoteRevision.current = null
          setRemoteCandidate(null)
          makeRemoteWriter(null)
        } else {
          const recovered = readAssistantDraft(JSON.stringify(data?.draft))
          if (!recovered || typeof data?.revision !== "string")
            throw new Error("Не удалось прочитать серверный черновик.")
          remoteRevision.current = data.revision
          // A URL-supplied mandatory load could have been set while loading.
          // Surface its local copy too; never silently replace it.
          try {
            const local = readAssistantDraft(window.sessionStorage.getItem(scope))
            if (local) setDraftToRestore(local)
          } catch {
            /* the server copy remains recoverable */
          }
          setRemoteCandidate(recovered)
          setRemoteStatus("choose")
        }
      } catch (error) {
        if (!alive) return
        remoteProblem.current = "error"
        setRemoteStatus("error")
        setRemoteMessage(error instanceof Error ? error.message : "Серверное сохранение черновика недоступно.")
      }
    })()
    return () => {
      alive = false
      remoteWriter.current?.close()
      remoteWriter.current = null
    }
    // One load per authenticated account, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, draftKey])

  function saveDraft(uncertain = dispatchUncertainRef.current): AssistantDraft | null {
    if (
      !draftKey ||
      scope !== draftKey ||
      draftToRestore ||
      draftCorrupt ||
      remoteCandidate ||
      draftDisabledRef.current
    )
      return null
    let value: AssistantDraft | null = null
    if (keepRef.current.length || excludeRef.current.length) {
      const prices = Object.fromEntries(
        Object.entries(agreedPricesRef.current).filter(([id]) => keepRef.current.includes(id))
      )
      value = {
        version: 1,
        savedAt: new Date().toISOString(),
        startCity,
        returnCity,
        returnBy: returnBy || undefined,
        vehicleId,
        maxHours,
        detourKm,
        startRadiusKm,
        keepIds: keepRef.current,
        excludeIds: excludeRef.current,
        prices,
        dispatchUncertain: uncertain,
      }
      if (!readAssistantDraft(JSON.stringify(value))) {
        setDraftError("Не удалось сохранить черновик: слишком много грузов или некорректные данные.")
        return null
      }
    }
    try {
      if (value) window.sessionStorage.setItem(draftKey, JSON.stringify(value))
      else window.sessionStorage.removeItem(draftKey)
      setLocalDraftAvailable(true)
      setDraftError(null)
    } catch {
      setLocalDraftAvailable(false)
      setDraftError("Не удалось сохранить копию в этой вкладке. Проверьте статус серверного черновика.")
    }
    if (remoteAccepted && remoteWriter.current) void remoteWriter.current.enqueue(value)
    return value
  }

  useEffect(() => {
    if (!draftKey || draftToRestore || draftCorrupt || scope !== draftKey) return
    saveDraft()
    // The refs are updated synchronously by the same actions as these state values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    draftKey,
    scope,
    draftToRestore,
    draftCorrupt,
    startCity,
    returnCity,
    returnBy,
    vehicleId,
    maxHours,
    detourKm,
    startRadiusKm,
    keepIds,
    excludeIds,
    agreedPrices,
    remoteAccepted,
  ])

  async function restoreDraft(source: "local" | "server") {
    const draft = source === "local" ? draftToRestore : remoteCandidate
    if (!draft || restoringDraft) return
    const differentCopies = Boolean(
      draftToRestore && remoteCandidate && JSON.stringify(draftToRestore) !== JSON.stringify(remoteCandidate)
    )
    if (
      source === "local" &&
      differentCopies &&
      !window.confirm("На сервере есть другая копия. Заменить её данными этой вкладки после проверки?")
    )
      return
    if (
      source === "server" &&
      (differentCopies || draftCorrupt) &&
      !window.confirm("В этой вкладке есть другая копия. Восстановить серверную вместо неё?")
    )
      return
    if (
      draft.dispatchUncertain &&
      !window.confirm(
        "Перед продолжением проверьте список рейсов и заказов: предыдущая отправка могла завершиться. Вы уже проверили?"
      )
    )
      return
    setRestoringDraft(true)
    try {
      const ids = [...new Set([...draft.keepIds, ...draft.excludeIds])]
      if (ids.length > 200) throw new Error("В черновике слишком много грузов для проверки.")
      const response = await apiSend<{ loads: Array<BuilderLoad & { updatedAt?: string }> }>(
        "/api/logist/routing/draft-loads",
        "POST",
        { ids }
      )
      if (!response.ok || !Array.isArray(response.data?.loads))
        throw new Error(response.error || "Не удалось проверить грузы.")
      const loads = response.data.loads
      const received = new Set(loads.map((item) => item.id))
      const missing = draft.keepIds.filter((id) => !received.has(id))
      if (missing.length)
        throw new Error(
          `Не найдены или уже недоступны обязательные грузы: ${missing.join(", ")}. Черновик сохранён; проверьте заказы и грузы.`
        )
      setStartCity(draft.startCity)
      setReturnCity(draft.returnCity ?? "")
      setReturnBy(draft.returnBy ?? "")
      vehicleIdRef.current = draft.vehicleId
      setVehicleId(draft.vehicleId)
      setMaxHours(draft.maxHours)
      setDetourKm(draft.detourKm)
      setStartRadiusKm(draft.startRadiusKm)
      keepRef.current = draft.keepIds
      excludeRef.current = draft.excludeIds
      agreedPricesRef.current = draft.prices
      setKeepIds(draft.keepIds)
      setExcludeIds(draft.excludeIds)
      setAgreedPrices(draft.prices)
      // Rates are recovered as notes, not as evidence of current agreement.
      const restoredCalls = Object.fromEntries(draft.excludeIds.map((id) => [id, "declined" as const]))
      callsRef.current = restoredCalls
      setCalls(restoredCalls)
      setPreparedVersions(
        Object.fromEntries(
          loads.flatMap((load) => (load.isOwnOrder && load.updatedAt ? [[load.id, load.updatedAt]] : []))
        )
      )
      foundLoadsRef.current = mergeFound(foundLoadsRef.current, loads)
      setFoundLoads(foundLoadsRef.current)
      dispatchUncertainRef.current = false
      setDraftToRestore(null)
      setDraftCorrupt(false)
      setRemoteCandidate(null)
      if (remoteStatus !== "error" && remoteStatus !== "conflict" && !remoteWriter.current)
        makeRemoteWriter(remoteRevision.current)
      setRecoveredNotice(true)
      setDraftError(null)
    } catch (error) {
      setDraftError(error instanceof Error ? error.message : "Не удалось восстановить черновик")
    } finally {
      setRestoringDraft(false)
    }
  }

  async function discardRemoteDraft() {
    if (!remoteCandidate || !remoteRevision.current || restoringDraft) return
    if (!window.confirm("Удалить серверный черновик? Заказы и рейсы не изменятся; копия вкладки останется.")) return
    setRestoringDraft(true)
    const result = await apiSend<{ code?: string }>(
      "/api/logist/routing/draft",
      "DELETE",
      { revision: remoteRevision.current },
      AbortSignal.timeout(15000)
    )
    setRestoringDraft(false)
    if (!result.ok) {
      remoteProblem.current = result.data?.code === "draft_conflict" ? "conflict" : "error"
      setRemoteStatus(remoteProblem.current)
      setRemoteMessage(result.error ?? "Не удалось удалить серверный черновик.")
      return
    }
    remoteRevision.current = null
    setRemoteCandidate(null)
    makeRemoteWriter(null)
  }

  function discardDraft() {
    if (!draftKey || !window.confirm("Удалить черновик из этой вкладки? Сохранённые заказы и рейсы не изменятся."))
      return
    try {
      window.sessionStorage.removeItem(draftKey)
      setDraftToRestore(null)
      setDraftCorrupt(false)
      setDraftError(null)
    } catch {
      setDraftError("Не удалось удалить черновик в браузере.")
    }
  }

  /** С какой страницы общей биржи продолжать сбор региона */
  const [harvestPage, setHarvestPage] = useState(1)
  /**
   * Для какого города и радиуса собраны эти страницы. Сменили город или
   * радиус — сбор начинается заново: иначе «Собрать регион» для другого
   * города продолжал бы со страницы 21 и тихо пропускал первые 20 страниц,
   * а грузы двух регионов смешивались бы в одном маршруте.
   */
  const [harvestScope, setHarvestScope] = useState("")
  // Город старта помним: логист обычно едет из одной базы
  useEffect(() => {
    const saved = window.localStorage.getItem(START_CITY_KEY)
    if (saved) setStartCity(saved)
  }, [])

  // База организации: в настройках автопарка указан адрес стоянки. Это и есть
  // точка отсчёта для сбора региона и построения маршрутов. Если в настройках
  // базы нет, помощник работает от того города, что ввёл логист.
  useEffect(() => {
    let alive = true
    fetch("/api/fleet/settings", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const address = (data?.settings?.baseAddress ?? "").trim()
        if (alive && address) {
          setBaseCity(address)
          // Город старта не задан — подставляем базу: у другой компании база
          // будет своя, и маршрут всё равно начнётся от её стоянки.
          setStartCity((prev) => (prev.trim() ? prev : address))
        }
        // Координаты стоянки. Без них близость городов не посчитать —
        // подсказки останутся просто списком без километража.
        const cost = Number(data?.settings?.operatingCostPerKm)
        if (alive && Number.isFinite(cost) && cost >= 0) setOperatingCostPerKm(cost)
        const rawLat = data?.settings?.baseLat
        const rawLng = data?.settings?.baseLng
        const lat = Number(rawLat)
        const lng = Number(rawLng)
        if (
          alive &&
          rawLat != null &&
          rawLng != null &&
          Number.isFinite(lat) &&
          Math.abs(lat) <= 90 &&
          Number.isFinite(lng) &&
          Math.abs(lng) <= 180 &&
          (lat !== 0 || lng !== 0)
        ) {
          setBasePoint({ lat, lng })
        }
      })
      .catch(() => {
        /* настройки недоступны — работаем от города, что ввёл логист */
      })
    return () => {
      alive = false
    }
  }, [])

  // Биржа обновляется в фоне: скан ATI занимает больше минуты, и экран не
  // должен из-за него висеть. Сервер помечает кэш «stale» — дёргаем POST
  // и перечитываем список, когда он уже показан.
  const [autoRefresh, setAutoRefresh] = useState(false)
  useEffect(() => {
    if (!loadsState.data?.stale || autoRefresh) return
    setAutoRefresh(true)
    void apiSend<{ count?: number; partial?: boolean; errors?: string[] }>("/api/ati/loads", "POST").then((result) => {
      loadsState.reload()
      wideLoadsState.reload()
      if (!result.ok) toast.warning("Не удалось обновить биржу: показана сохранённая база")
      else if (result.data?.partial) toast.warning(`Сбор неполный. ${(result.data.errors ?? []).join(" ")}`)
      else toast.success("Сбор грузов завершён")
    })
  }, [loadsState.data, autoRefresh, loadsState])

  const loads = useMemo<BuilderLoad[]>(
    () => [
      ...(PRELIMINARY_MODE
        ? [...(loadsState.data?.items ?? []), ...(wideLoadsState.data?.items ?? [])]
        : mergeLoads(loadsState.data?.items ?? [], wideLoadsState.data?.items ?? [])
      )
        .filter((row) => !(ownOrdersState.data?.orders ?? []).some((order) => order.atiCacheId === row.id))
        .map((row) =>
          rememberCache(
            {
              id: row.id,
              organizationId: row.organizationId,
              loadId: row.atiLoadId,
              fromCity: row.routeFrom,
              toCity: row.routeTo,
              weightKg: row.weight,
              volumeM3: row.volume,
              cargoType: row.cargoType,
              truckType: (row as { truckType?: string | null }).truckType ?? null,
              priceRub: row.price,
              priceStatus: row.priceStatus ?? null,
              priceDisplay: row.priceDisplay ?? null,
              priceWithNds: row.vatIncluded ? row.price : null,
              distanceKm: row.distance,
              firmName: row.firmName,
              firmUrl: row.firmUrl ?? null,
              contactPhone: row.contactPhone,
              scannedAt: row.scannedAt ?? null,
              expiresAt: row.expiresAt ?? null,
              availabilityOrigin: "external" as const,
              loadingDate: row.loadingDate,
              status: row.status,
              // Точные координаты точки погрузки/выгрузки из груза ATI —
              // приоритетнее центра города из геокодера
              fromPoint: row.fromPoint ?? null,
              toPoint: row.toPoint ?? null,
              ...(PRELIMINARY_MODE ? { source: row.source } : { source: row.source ?? "boards" }),
            },
            row
          )
        ),
      ...manualImports
        .filter((load) => load.organizationId === organization?.id)
        .map((load): BuilderLoad => ({
          id: load.id,
          loadId: load.id,
          organizationId: load.organizationId,
          availabilityOrigin: "external",
          manualImport: true,
          fromCity: load.routeFrom,
          toCity: load.routeTo,
          fromPoint: load.pickup.point,
          toPoint: load.delivery.point,
          weightKg: load.weight,
          volumeM3: load.volume,
          cargoType: null,
          truckType: load.truckType,
          priceRub: load.price,
          priceStatus: load.priceStatus,
          priceWithNds: null,
          distanceKm: null,
          firmName: load.customer,
          firmUrl: null,
          contactPhone: null,
          scannedAt: load.scannedAt,
          expiresAt: load.expiresAt,
          loadingDate: load.loadingDate,
          status: "new",
          pickupWindow: { from: load.loadingDate, ...(load.loadingEnd ? { to: load.loadingEnd } : {}) },
        })),
      ...(ownOrdersState.data?.orders ?? [])
        .filter((order) => !order.routeId && !["delivered", "cancelled", "rejected", "expired"].includes(order.status))
        .map((order) =>
          rememberOrder(
            {
              id: order.id,
              organizationId: order.organizationId,
              loadId: order.id,
              fromCity: order.routeFrom,
              toCity: order.routeTo,
              weightKg: order.weight,
              volumeM3: order.volume,
              cargoType: order.cargoType,
              priceRub: order.agreedPrice ?? order.price,
              priceStatus: order.agreedPrice && order.agreedPrice > 0 ? "CONFIRMED" : (order.priceStatus ?? null),
              priceWithNds: null,
              distanceKm: order.distance,
              firmName: order.clientName,
              firmUrl: null,
              contactPhone: order.clientPhone ?? order.clientContact ?? null,
              loadingDate: null,
              status: "new",
              isOwnOrder: true,
              availabilityOrigin: "own" as const,
              ownOrderStatus: order.status,
              ownRouteId: order.routeId,
              ownArchivedAt: order.archivedAt,
              ownAtiCacheId: order.atiCacheId,
              ownAssignedDriverId: order.assignedDriverId,
              ownAssignedVehicleId: order.assignedVehicleId,
            },
            order
          )
        ),
    ],
    [loadsState.data, wideLoadsState.data, ownOrdersState.data, manualImports, organization?.id]
  )
  const vehicles = useMemo<BuilderVehicle[]>(() => {
    // У машин часто не заполнен паспортный расход — прибыль тогда нечем
    // считать. Подставляем оценку по типу кузова и честно помечаем это в
    // «Почему собрал так»: точные литры появятся, когда расход заполнят.
    const rows = vehiclesState.data?.vehicles ?? []
    return rows.map((vehicle) => {
      if (vehicle.fuelConsumptionPer100 && vehicle.fuelConsumptionPer100 > 0) return vehicle
      const type = (vehicle.type ?? "").toLowerCase()
      const estimate = /газел|малый|малотон|микро/.test(type)
        ? 18
        : /фур|полуфур|тент|рефриж|изотерм|борт/.test(type)
          ? 30
          : 24
      return { ...vehicle, fuelConsumptionPer100: estimate, fuelEstimated: true }
    })
  }, [vehiclesState.data])

  const drivers = driversState.data?.drivers ?? []

  // Вторая выборка (вся биржа) не блокирует экран: она расширяет пул, а
  // ошибку её загрузки показывать как «не удалось получить грузы» нельзя —
  // основная выборка при этом могла прийти нормально.
  const loading = loadsState.loading || vehiclesState.loading
  const error = loadsState.error || vehiclesState.error

  const freeVehicles = useMemo(() => vehicles.filter((vehicle) => vehicle.status === "available"), [vehicles])

  /**
   * Машина по умолчанию — первая свободная.
   *
   * Было: список подсвечивал первую машину как выбранную, а состояние
   * `vehicleId` оставалось пустым. Сборщик получал ВЕСЬ автопарк и брал самую
   * выгодную: логист видел «выбрана Е774ОР750 (18 т)», а в результате стоял
   * рефрижератор на 20 т. Теперь подсветка и сборка говорят об одном.
   */
  useEffect(() => {
    if (vehicleId) return
    const first = freeVehicles[0]
    if (first) pickVehicle(first.id)
  })

  /** Выбрать машину: состояние, ref (для немедленной пересборки) — вместе. */
  function pickVehicle(id: string) {
    vehicleIdRef.current = id
    setVehicleId(id)
  }

  /** Грузы, которые вообще могут поехать: свежие, со ставкой, известный маршрут. */
  /**
   * Регион базы организации — из него берём грузы.
   *
   * Зачем: в кэше копится биржа со всей страны (в моих замерах — 1290 грузов,
   * из них 105 Московской области и 58 Калужской, а Ярославской — НОЛЬ).
   * Помощник, читая кэш как есть, предлагает груз из Новосибирска компании
   * из Ярославля — «через всю страну проехать надо». Поэтому берём только
   * регион базы: у каждой компании он свой.
   */
  // Сервер считает регион для ЛЮБОГО адреса базы (словарь городов, затем
  // геокодер) — для города вне словаре грузы иначе не отфильтровать.
  useEffect(() => {
    const name = loadsState.data?.baseRegion?.name
    if (!name) return
    const root = name.replace(/\s+(область|край|республика).*$/, "")
    setServerRegionRoot((prev) => (prev === root ? prev : root))
  }, [loadsState.data])

  const baseRegionName = useMemo(() => {
    // Регион с сервера — он считается для любого адреса базы (словарь городов,
    // затем геокодер). Свой словарь в браузере остаётся запасным путём: если
    // сервер ещё не ответил, фильтр уже работает.
    const fromServer = loadsState.data?.baseRegion?.name
    if (fromServer) return fromServer
    if (!baseCity.trim()) return null
    try {
      const region = findRegionByNameLocal(baseCity)
      return region?.name ?? null
    } catch {
      return null
    }
  }, [baseCity, loadsState.data?.baseRegion?.name])

  /** Города погрузки на бирже — быстрый выбор базы, если своей нет в списке. */
  /**
   * Города погрузки, где сейчас есть грузы.
   *
   * Сортировка — ОТ БАЗЫ ОРГАНИЗАЦИИ: сначала ближние. Раньше шли по числу
   * грузов, и вверху оказывался случайный город с биржи, а не тот, куда
   * логисту реально ехать. Теперь первый чипс — ближайший к стоянке.
   */

  // ── Координаты городов биржи: нужны, чтобы брать грузы «по пути» ──
  // Без них цепочка строится только по точному совпадению городов, а на
  // бирже один город пишут по-разному и «стыков» мало — маршрут оборвётся
  // на одном плече. Точки тянем один раз на все города грузов.
  /**
   * Адреса всех грузов помощника — точки нужны каждому, не только первым.
   *
   * Собираем ПОЛНЫЕ строки биржи («Шарапово д. (Новомосковский
   * административный округ), Московская область»), а не короткие названия:
   * геокодер по полному адресу находит нужный населённый пункт, а по
   * короткому либо не находит ничего («Среднесибирский п.» — ноль ответов),
   * либо находит одноимённое село в другом крае («Шарапово д.» без области
   * уводит в Псковскую). Ключ в ответе — короткое название города.
   */

  /**
   * Контакты фрахтователей, показанные по нажатию.
   *
   * ATI.SU запрещает автоматизированный сбор контактной информации
   * (пользовательское соглашение, п. 3.2.1.7). Поэтому телефон не тянется
   * сам: диспетчер нажимает кнопку — уходит один запрос официальным методом
   * API, ровно как он сам нажимает «показать» на сайте ATI.
   */
  const [suggestedContacts, setSuggestedContacts] = useState<string[]>([])
  const [phones, setPhones] = useState<Record<string, string>>({})
  const [openedAt, setOpenedAt] = useState<Record<string, string | Date | null>>({})
  const [contactBusy, setContactBusy] = useState<string | null>(null)
  const [contactErrors, setContactErrors] = useState<Record<string, string>>({})
  const contactBusyRef = useRef(false)
  const contactScopeRef = useRef({ scope, generation: 0 })
  if (contactScopeRef.current.scope !== scope) {
    contactScopeRef.current = { scope, generation: contactScopeRef.current.generation + 1 }
  }
  useEffect(() => {
    setPhones({})
    setOpenedAt({})
    setContactErrors({})
    setContactBusy(null)
    contactBusyRef.current = false
  }, [scope])
  useEffect(() => {
    const invalidate = () => {
      contactScopeRef.current = {
        scope: contactScopeRef.current.scope,
        generation: contactScopeRef.current.generation + 1,
      }
      setPhones({})
      setOpenedAt({})
      setContactErrors({})
      setContactBusy(null)
      contactBusyRef.current = false
    }
    const onVisibility = () => {
      if (document.visibilityState !== "visible") invalidate()
    }
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("ati-connection-change") : null
    if (channel) channel.onmessage = invalidate
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      channel?.close()
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [])

  async function fetchPhone(loadId: string, manualPhone?: string) {
    if (
      manualImports.some((load) => load.id === loadId) ||
      route?.legs.some((leg) => leg.load.id === loadId && leg.load.manualImport)
    ) {
      toast.error("Контакт импортированной заявки не подтверждён")
      return
    }
    if (route?.legs.some((leg) => leg.load.id === loadId && leg.load.serverDiscovered)) {
      toast.error("Действие с найденным грузом пока недоступно")
      return
    }
    if (!scope || contactBusyRef.current) return
    const generation = contactScopeRef.current.generation
    const isCurrentContact = () => contactScopeRef.current.generation === generation
    contactBusyRef.current = true
    setContactBusy(loadId)
    setContactErrors((prev) => ({ ...prev, [loadId]: "" }))
    // Bind the explicit opening to the snapshot visible when the request starts.
    // A scan that arrives later must still be able to invalidate the number.
    const snapshot =
      loadsWithPoints.find((load) => load.id === loadId)?.scannedAt ??
      route?.legs.find((leg) => leg.load.id === loadId)?.load.scannedAt ??
      null
    try {
      const result = await apiSend<{ phone: string | null; name: string | null }>(
        "/api/ati/loads/contacts",
        "POST",
        {
          cacheId: loadId,
          ...(manualPhone !== undefined ? { manualPhone } : {}),
        },
        AbortSignal.timeout(30000)
      )
      if (!isCurrentContact()) return
      if (result.ok && result.data?.phone) {
        setPhones((prev) => ({ ...prev, [loadId]: result.data?.phone as string }))
        setOpenedAt((prev) => ({ ...prev, [loadId]: snapshot }))
        loadsState.reload()
        toast.success("Контакт фрахтователя получен")
      } else {
        const message = result.error ?? "ATI не отдала контакт. Откройте груз в ATI или введите номер вручную."
        setContactErrors((prev) => ({ ...prev, [loadId]: message }))
        toast.error(message)
      }
    } catch {
      if (!isCurrentContact()) return
      setContactErrors((prev) => ({
        ...prev,
        [loadId]: "Не удалось получить контакт. Попробуйте ещё раз или введите номер вручную.",
      }))
      toast.error("Не удалось получить контакт")
    } finally {
      if (isCurrentContact()) {
        contactBusyRef.current = false
        setContactBusy(null)
      }
    }
  }

  /**
   * Точки городов биржи — порциями.
   *
   * Зачем порциями: геокодер отдаёт не больше 12 адресов за запрос (правила
   * сервиса — не чаще одного запроса в секунду), а адресов у биржи больше
   * сотни. Раньше помощник просил точки одним списком и видел только первые
   * 60 городов, из которых геокодер успевал отсчитать 12: живой замер для
   * базы «Нижний Новгород» — у 108 грузов из 119 точек не было, грузы «по
   * пути» не работали вовсе, маршрут собирался в одно плечо. Теперь просим
   * все города пачками по 6, по две пачки за раз; постоянный кэш координат
   * делает второй и следующие заходы мгновенными.
   */
  const [cityPoints, setCityPoints] = useState<Record<string, { lat: number; lng: number } | null> | null>(null)
  const [pointsLoading, setPointsLoading] = useState(false)
  /**
   * Тот же признак в ref: сборка маршрута — обычная функция, ей нужно
   * свежее значение, а не то, что было на момент создания замыкания.
   */
  const pointsLoadingRef = useRef(false)
  useEffect(() => {
    pointsLoadingRef.current = pointsLoading
  }, [pointsLoading])

  /**
   * Точка базы для расчёта близости городов.
   *
   * Сначала координаты из настроек автопарка — там стоит сам адрес стоянки,
   * они точные. Если их нет, берём координаты города базы из геокодера:
   * лучше примерные, чем никаких — иначе подсказки останутся списком без
   * километража и пользователь не поймёт, что ближе.
   */
  const basePointForSort = useMemo<{ lat: number; lng: number } | null>(() => {
    if (basePoint) return basePoint
    const city = cityOfAddress(baseCity) || cityOfAddress(startCity)
    if (!city || !cityPoints) return null
    return cityPoints[normalizeCityKey(city)] ?? null
  }, [basePoint, baseCity, startCity, cityPoints])

  /**
   * Грузы, пригодные для цепочки: регион базы ПЛЮС радиус от базы.
   *
   * Было: только регион по названию. Ползунок «радиус первого груза» на пул
   * не влиял вообще — логист ставил 500 и 1200 км, а список грузов оставался
   * тем же, и «Искать шире» ничего не находило. Живой случай: пятитонная
   * изотерма в Ярославле — в регионе ни одного подходящего груза, а в 300 км
   * (Москва, Владимир, Кострома) они есть.
   *
   * Правило прежнее: объём сбора — регион базы и радиус вокруг неё, а не вся
   * страна. Дальние грузы (Новосибирск, Омск) по-прежнему мимо: они за
   * пределами радиуса.
   */
  const regionLoads = useMemo(() => {
    if (!baseRegionName) return loads
    // Оба конца: погрузка в районе базы — с чего начать, выгрузка в районе —
    // обратка домой. Раньше проверялась только погрузка, и все грузы «в
    // регион» отбрасывались ещё до сборщика: обратки он не видел никогда.
    const area = {
      regionRoot: regionRootOf(baseRegionName),
      basePoint: basePointForSort,
      radiusKm: startRadiusKm > 0 ? startRadiusKm : 0,
    }
    return baseAreaPool(loads, area)
  }, [loads, baseRegionName, basePointForSort, startRadiusKm])

  /**
   * Сколько грузов региона выпало из работы, потому что дата загрузки прошла.
   *
   * Зачем считать отдельно: кэш биржи копит и вчерашние грузы, и позавчерашние.
   * Раньше они оставались в пуле, показывались в списке («с 30 окт» при
   * сегодняшнем 31-м) и попадали в разбор провала строкой «42 с прошедшей
   * датой загрузки» — логист видел сломанные данные вместо причины.
   */
  const expiredLoads = useMemo(
    () => regionLoads.filter((load) => load.status === "new" && !isFreshLoad(load)).length,
    [regionLoads]
  )

  // Development-only aggregate shadow over the same `loads` entering usableLoads.
  // No result feeds the working filter, request, fallback, or React state.
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return
    try {
      if (window.sessionStorage.getItem("route-availability-shadow") !== "1") return
      const excluded = new Set(excludeIds)
      // prettier-ignore
      runAvailabilityShadow(true, loads, new Date(), (load) => {
        const record = diagnosticRecord(load) ?? { kind: "unknown" as const }
        return { ...record, guards: { access: "unknown", demo: "unknown", excludedLocally: excluded.has(load.id) ? true : "unknown", logistRejected: calls[load.id] === "declined" ? true : "unknown" } }
      }, (summary) => console.info("[route-availability-shadow]", { stage: "INITIAL_LOADS", legacyComparison: "counterfactual_same_now", workingFreshnessCheck: "initial_short_circuit", summary }))
    } catch {
      /* A failure in diagnostics must not affect the working assistant. */
    }
  }, [loads, excludeIds, calls])

  const usableLoads = useMemo(
    () =>
      PRELIMINARY_MODE
        ? preliminaryPool(
            loads.filter((load) => !!organization?.id && load.organizationId === organization.id),
            new Date(),
            new Set([...excludeIds, ...Object.keys(calls).filter((id) => calls[id] === "declined")])
          ).filter((load) => shortCity(load.fromCity) !== "—" && shortCity(load.toCity) !== "—")
        : loads.filter(
            (load) =>
              load.status === "new" &&
              isFreshLoad(load) &&
              shortCity(load.fromCity) !== "—" &&
              shortCity(load.toCity) !== "—"
          ),
    [loads, excludeIds, calls, organization?.id]
  )

  /**
   * Грузы с координатами городов — билдер умеет брать «по пути».
   *
   * Сюда же встраиваются грузы, найденные живым поиском по общей бирже:
   * помощник читает кэш списком не больше 300 строк, а общая биржа отдаёт
   * тысячи. Без слияния логист нашёл бы грузы, а сборщик их не увидел.
   */
  const loadsWithPoints = useMemo<BuilderLoad[]>(() => {
    const withPoints = (list: BuilderLoad[]): BuilderLoad[] => {
      if (!cityPoints) return list
      return list.map((load) =>
        inheritDiagnosticMetadata(load, {
          ...load,
          fromPoint:
            load.fromPoint ??
            (parseAddress(load.fromCity).street || hasExplicitHouse(load.fromCity)
              ? null
              : (cityPoints[normalizeCityKey(shortCity(load.fromCity))] ?? null)),
          toPoint:
            load.toPoint ??
            (parseAddress(load.toCity).street || hasExplicitHouse(load.toCity)
              ? null
              : (cityPoints[normalizeCityKey(shortCity(load.toCity))] ?? null)),
        })
      )
    }
    // Пул цепочки — ТОЛЬКО регион базы (плюс додобранные «по пути»).
    //
    // Живой замер: здесь стоял `loads` — все 300 грузов кэша со всей страны.
    // Для базы «Ярославль» помощник уводил машину на 275 км порожняком в
    // Домодедово и брал груз оттуда, хотя в своём регионе грузы были. Это не
    // «больше вариантов», а нарушение правила: объём сбора — регион базы из
    // настроек организации, а не вся Россия.
    if (PRELIMINARY_MODE) {
      const excluded = new Set([...excludeIds, ...Object.keys(calls).filter((id) => calls[id] === "declined")])
      const linked = new Set(
        (ownOrdersState.data?.orders ?? []).flatMap((order) => (order.atiCacheId ? [order.atiCacheId] : []))
      )
      return withPoints(
        mergePreliminaryInputs(loads, foundLoads, [], new Date(), excluded, organization?.id).filter(
          (load) => load.availabilityOrigin !== "external" || !linked.has(load.id)
        )
      )
    }
    if (foundLoads.length === 0) return withPoints(usableLoads)
    const merged = mergeRecentLoads(usableLoads, foundLoads)
    // Один и тот же груз приходит из двух мест — из кэша региона и из живой
    // выдачи биржи — с РАЗНЫМИ id. Живой замер: в блоке «Что осталось на
    // бирже» одна и та же «Ступино → Красногорск» от частника без ставки
    // светилась дважды, и логист звонил бы дважды. Склеиваем по подписи
    // груза: маршрут + ставка + пробег + фирма. Расходится хоть в одном
    // поле — считаем разными, выдумывать нельзя.
    const fingerprint = (load: BuilderLoad): string => {
      if (load.loadId && load.loadId !== "null") return `ati:${load.loadId}`
      return [
        normalizeCityKey(shortCity(load.fromCity)),
        normalizeCityKey(shortCity(load.toCity)),
        load.priceWithNds ?? load.priceRub ?? 0,
        load.distanceKm ?? 0,
        (load.firmName ?? "").trim().toLowerCase(),
      ].join("|")
    }
    const seenPrint = new Set<string>()
    const unique: BuilderLoad[] = []
    for (const load of merged) {
      const key = fingerprint(load)
      if (seenPrint.has(key)) continue
      seenPrint.add(key)
      unique.push(load)
    }
    return withPoints(unique)
  }, [usableLoads, loads, foundLoads, cityPoints, excludeIds, calls, ownOrdersState.data, organization?.id])

  // A more recent scan may have changed the firm/contact and invalidated its
  // phone. Do not keep showing the old plan's number after that observation.
  const effectivePhones = useMemo(
    () => phonesForRoute(route?.legs.map((leg) => leg.load) ?? [], loadsWithPoints, phones, openedAt),
    [route, loadsWithPoints, phones, openedAt]
  )

  /** Пул с учётом грузов, которые логист взял, несмотря на чужой кузов. */
  const loadsForScreen = useMemo<BuilderLoad[]>(
    () =>
      loadsWithPoints.map((load) =>
        bodyOverrides.includes(load.id) ? inheritDiagnosticMetadata(load, { ...load, bodyOverride: true }) : load
      ),
    [loadsWithPoints, bodyOverrides]
  )

  /**
   * Города погрузки, где сейчас есть грузы.
   *
   * Километраж считаем по грузам С ТОЧКАМИ (loadsWithPoints): у сырых грузов
   * точек нет, и живой замер показывал чипсы «Ярославль · 91 груз(а)» без
   * расстояния — сортировка по близости молча не работала.
   *
   * Сортировка — ОТ БАЗЫ ОРГАНИЗАЦИИ: сначала ближние. Раньше шли по числу
   * грузов, и вверху оказывался случайный город с биржи, а не тот, куда
   * логисту реально ехать. Теперь первый чипс — ближайший к стоянке.
   */
  /**
   * Грузы, отсортированные от базы организации: сначала ближние.
   * Показываем на первом экране — иначе пользователь видит только названия
   * городов и спрашивает «где заказы?». Это и есть заказы.
   *
   * Считаем по грузам С ТОЧКАМИ (loadsWithPoints): у сырых грузов точек нет,
   * и живой замер показывал список без километража — сортировка по близости
   * молча не работала.
   */
  const startPointForSort = resolveStartPoint(startCity)
  const nearestLoads = useMemo(() => {
    const origin = startPointForSort
    const withKm = loadsWithPoints.map((load) => {
      const point = load.fromPoint ?? null
      const km =
        origin && point && Number.isFinite(point.lat) && Number.isFinite(point.lng) ? haversineKm(origin, point) : null
      return { load, km }
    })
    withKm.sort((a, b) => {
      if (a.km !== null && b.km !== null) return a.km - b.km
      if (a.km !== null) return -1
      if (b.km !== null) return 1
      return (b.load.priceRub ?? 0) - (a.load.priceRub ?? 0)
    })
    return withKm.slice(0, 6)
  }, [loadsWithPoints, startPointForSort])

  const topFromCities = useMemo(() => {
    const origin = startPointForSort
    // Сколько грузов в каждом городе
    const counts = new Map<string, number>()
    for (const load of loadsWithPoints) {
      const city = shortCity(load.fromCity)
      if (city) counts.set(city, (counts.get(city) ?? 0) + 1)
    }
    // Километраж от базы до города погрузки
    const rows: Array<{ city: string; count: number; km: number | null }> = []
    for (const [city, count] of counts) {
      const load = loadsWithPoints.find((item) => shortCity(item.fromCity) === city)
      const point = load?.fromPoint ?? null
      const km =
        origin && point && Number.isFinite(point.lat) && Number.isFinite(point.lng)
          ? Math.round(haversineKm(origin, point))
          : null
      rows.push({ city, count, km })
    }
    rows.sort((a, b) => {
      if (a.km !== null && b.km !== null) return a.km - b.km
      if (a.km !== null) return -1
      if (b.km !== null) return 1
      return b.count - a.count
    })
    return rows.slice(0, 6)
  }, [loadsWithPoints, startPointForSort])

  /**
   * Список берём из грузов кэша и додобранных — но НЕ из loadsWithPoints.
   * Живой замер: со списком от loadsWithPoints точки не досчитывались никогда:
   * эффект точек ставил cityPoints -> пересобирался loadsWithPoints ->
   * менялся cityList -> эффект точек запускался заново. Круг.
   */
  const cityList = useMemo(() => {
    const places = new Set<string>()
    for (const load of [...usableLoads, ...foundLoads]) {
      if (load.fromCity && load.fromCity !== "—") places.add(load.fromCity)
      if (load.toCity && load.toCity !== "—") places.add(load.toCity)
    }
    return [...places]
  }, [usableLoads, foundLoads])

  useEffect(() => {
    if (!user || cityList.length === 0) {
      setCityPoints(null)
      setPointsLoading(false)
      return
    }
    let alive = true
    const controller = new AbortController()
    setPointsLoading(true)
    const batches: string[][] = []
    for (let index = 0; index < cityList.length; index += POINTS_BATCH) {
      batches.push(cityList.slice(index, index + POINTS_BATCH))
    }
    void (async () => {
      const merged: Record<string, { lat: number; lng: number } | null> = {}
      for (let index = 0; index < batches.length; index += POINTS_PARALLEL) {
        const wave = batches.slice(index, index + POINTS_PARALLEL)
        const answers = await Promise.all(
          wave.map(async (batch) => {
            try {
              const res = await fetch(`/api/ati/cities/points?places=${encodeURIComponent(batch.join("|"))}`, {
                credentials: "include",
                cache: "no-store",
                signal: controller.signal,
              })
              if (!res.ok) return {}
              const data = await res.json()
              return (data?.points ?? {}) as Record<string, { lat: number; lng: number } | null>
            } catch {
              return {}
            }
          })
        )
        for (const answer of answers) Object.assign(merged, answer)
        // Доливаем к уже посчитанным, а не заменяем: после додобора список
        // городов растёт, и прежние точки не должны пропадать из состояния.
        if (alive) setCityPoints((prev) => ({ ...(prev ?? {}), ...merged }))
      }
      if (alive) {
        setCityPoints((prev) => ({ ...(prev ?? {}), ...merged }))
        setPointsLoading(false)
      }
    })()
    return () => {
      alive = false
      controller.abort()
    }
  }, [user, cityList])

  function resolveStartPoint(value: string) {
    if (!value.trim()) return null
    const city = cityOfAddress(value)
    if (!city) return null
    if (value.trim() === baseCity.trim() && basePoint) return basePoint
    // Never turn a house address into an approximate city centre.
    if (parseAddress(value).street || hasExplicitHouse(value)) return null
    const fromGeocoder = cityPoints?.[normalizeCityKey(city)] ?? null
    if (fromGeocoder) return fromGeocoder
    return (
      loadsWithPoints.find(
        (load) =>
          load.fromPoint &&
          !parseAddress(load.fromCity).street &&
          !hasExplicitHouse(load.fromCity) &&
          normalizeCityKey(shortCity(load.fromCity)) === normalizeCityKey(city)
      )?.fromPoint ?? null
    )
  }
  const startPoint = resolveStartPoint(startCity)

  // ── Построение маршрута ──
  // Таймер анимации живёт в ref: если логист ушёл с экрана mid-анимации,
  // интервал гасится — иначе он стучится в размонтированный компонент.
  // ── Цена дизеля для расчёта ──
  // Розница по округам различается на 16 ₽/л (ЦФО 81 ₽ против ДФО 97 ₽), а в
  // расчёте была зашита одна цифра 62 ₽ — прибыль выходила выше реальной.
  // Берём цену региона базы: там машина заправляется перед выездом.
  // Работа машины, ₽/км — из настроек организации. Раньше это была константа
  // 24 ₽/км на всех: на пятитонке она завышала расходы, на 20-тоннике
  // занижала. Ставка своя у каждой организации, у машины может быть своя.
  const [operatingCostPerKm, setOperatingCostPerKm] = useState<number>(DEFAULT_OPERATING_COST_PER_KM)
  const fuelPrice = useMemo(() => fuelPriceForRegion(baseRegionName), [baseRegionName])
  const fuelNote = useMemo(() => fuelPriceNote(baseRegionName), [baseRegionName])

  const buildTimer = useRef<number | null>(null)
  // Устаревший ответ не должен перезаписывать более новый выбор логиста.
  const buildGeneration = useRef(0)
  function cancelBuild() {
    buildGeneration.current += 1
    if (buildTimer.current !== null) window.clearInterval(buildTimer.current)
    buildTimer.current = null
    setRebuilding(false)
  }
  /** Сколько раз автододобор грузов «по пути» уже срабатывал в этой сборке. */
  const autoExtendRef = useRef(0)
  useEffect(
    () => () => {
      buildGeneration.current += 1
      if (buildTimer.current !== null) window.clearInterval(buildTimer.current)
    },
    []
  )

  /**
   * Собрать варианты маршрута. `instant` — без анимации: после отказа
   * фрахтователя или при переключении варианта ждать два секунды глупо,
   * логист работает в темпе телефонных звонков.
   */
  function runBuild(
    start: string,
    keep: string[],
    exclude: string[],
    hoursLimit?: number,
    instant = false,
    /**
     * Грузы, додобранные прямо сейчас. Состояние (foundLoads) обновляется
     * асинхронно, и без явной передачи пересборка увидела бы старый список.
     */
    extraLoads: BuilderLoad[] = [],
    /**
     * Рейс в одну сторону: порог «не меньше N ₽/км» снимается, потому что
     * логист прямо просит рассмотреть рейс без обратной загрузки. Убыточный
     * рейс всё равно не покажем, а пустая дорога домой остаётся в деньгах.
     */
    oneWay = false,
    /**
     * Собрать рейс только из этого груза: логист ткнул в карточку и хочет
     * одно плечо, без цепочки «по пути». Пусто — обычная сборка.
     */
    onlyLoadId: string | null = null,
    radiusOverride?: number,
    preservePreviousOnFailure = false
  ) {
    // Своя сборка — свой счётчик додоборов: иначе одна автоматическая
    // догрузка «съедала» бы попытки всех следующих нажатий. Пересборку после
    // додобора (instant) не считаем новой сборкой — иначе счётчик обнулялся
    // бы и додобор пошёл бы по кругу.
    if (!instant) autoExtendRef.current = 0
    const buildError = (message: string) => {
      if (instant && routeRef.current) setExtendNote({ kind: "empty", text: message })
      toast.error(message)
    }
    if (!start.trim()) {
      buildError("Укажите город, откуда едете")
      return
    }
    if (returnBy && Date.parse(returnBy) <= Date.now()) {
      buildError("Указанный срок завершения уже прошёл. Измените его перед построением.")
      return
    }
    const selectedVehicleId = vehicleIdRef.current || vehicleId
    if (!selectedVehicleId || !freeVehicles.some((vehicle) => vehicle.id === selectedVehicleId)) {
      buildError("Выберите доступную машину перед построением маршрута.")
      return
    }

    cancelBuild()
    setEmptyReasons(null)
    setBuildDiagnostics(null)
    const generation = buildGeneration.current
    const isCurrent = () => buildGeneration.current === generation
    const build = async () => {
      if (!isCurrent()) return
      // Мгновенная пересборка не показывает экран «собираю», и на экране
      // ничего не происходит: логист думает, что кнопка не сработала.
      // Сборка синхронная, поэтому без короткой паузы индикатор не успевает
      // появиться в DOM ни на один кадр.
      setRebuilding(true)
      await new Promise((resolve) => window.setTimeout(resolve, 350))
      // Пока геокодер считает расстояния между городами, строить рано:
      // без точек «по пути» не считается, и маршрут выходит из одного
      // плеча. Живой прогон: нажали через 50 секунд после открытия экрана —
      // одно плечо на 706 км; через две с половиной минуты — три плеча на
      // 1344 км. Первичная сборка ждёт точки, но не бесконечно. При отказе
      // используем уже доступные: иначе пересборка может зависнуть на 150 секунд.
      const startedAt = Date.now()
      while (!instant && pointsLoadingRef.current && Date.now() - startedAt < POINTS_WAIT_MS) {
        await new Promise((resolve) => window.setTimeout(resolve, 500))
      }

      if (!isCurrent()) return
      // Сборщику отдаём ГОРОД базы, а не полный адрес. Ключ города он
      // считает через shortCity + normalizeCityKey: «Ярославль. Ул.
      // Докучалова 12» превращается в «ярославль ул докучалова 12» и не
      // совпадает ни с одним грузом «Ярославль, Ярославская область».
      // Живой замер: помощник с базой из настроек organisation отвечал
      // «грузов на бирже сейчас нет», хотя грузов из Ярославля было 92.
      // Точный адрес нужен только для координат — они приходят отдельно
      // (startPoint), а стыковка идёт по названию города.
      // Живой замер: додобор дважды отвечал 200 и по 39 грузов, а маршрут
      // оставался из одного плеча — пересборка шла по прошлому списку.
      const basePool = PRELIMINARY_MODE
        ? mergePreliminaryInputs(
            loads,
            [...foundLoadsRef.current, ...loadsWithPoints],
            extraLoads,
            new Date(),
            new Set([
              ...exclude,
              ...excludeRef.current,
              ...Object.keys(callsRef.current).filter((id) => callsRef.current[id] === "declined"),
            ]),
            organization?.id
          ).filter(
            (load) =>
              load.availabilityOrigin !== "external" ||
              !(ownOrdersState.data?.orders ?? []).some((order) => order.atiCacheId === load.id)
          )
        : mergeRecentLoads(loadsWithPoints, extraLoads)
      const overrides = bodyOverridesRef.current
      const scoped = basePool.map((load) =>
        overrides.includes(load.id) ? inheritDiagnosticMetadata(load, { ...load, bodyOverride: true }) : load
      )
      // «Только этот рейс»: в пул попадает один груз, и помощник не ищет
      // цепочку. Иначе он честно добавит грузы «по пути», и логист получит
      // не то, что просил.
      const pool = onlyLoadId ? scoped.filter((load) => load.id === onlyLoadId) : scoped
      // Запреты: из аргумента ПЛЮС актуальные из ref. Аргумент мог прийти от
      // обработчика, который ещё не дождался setExcludeIds.
      const excludeAll = Array.from(new Set([...exclude, ...excludeRef.current]))
      // Согласованные: тоже объединяем — иначе пересборка «забывала» груз,
      // по которому логист уже договорился.
      const keepAll = Array.from(new Set([...keep, ...keepRef.current]))
      // Собираем ПОД ТУ МАШИНУ, которую выбрал логист.
      //
      // Было: сборщику отдавался весь автопарк, он перебирал все машины и
      // брал самую выгодную. Логист выбирал 5-тонную — а маршрут строился на
      // 20-тонной, и в результат попадал груз на 10.8 т. На экране это
      // выглядело как «в пятитонку положили десять тонн». Проверка веса в
      // сборщике при этом работала — её просто не спрашивали.
      // Машина — из ref: он обновляется в момент нажатия, а состояние ещё
      // может не дойти до этого вызова.
      const buildVehicles = freeVehicles.filter((item) => item.id === selectedVehicleId)
      // Считает СЕРВЕР: цепочки перебираются целиком, километры и деньги —
      // по правилам организации. Экран только показывает ответ.
      //
      // Почему не в браузере: строгий перебор цепочек с проверкой на каждом
      // участке — это второй сборщик, который неизбежно разойдётся с
      // серверным. Два разных ответа на один вопрос хуже, чем один медленный.
      // При недоступном сервере возможен помеченный упрощённый расчёт.
      // Отказ по данным не обходим: экран показывает причину.
      let chosenStartPoint = resolveStartPoint(start)
      if (!chosenStartPoint && (parseAddress(start).street || hasExplicitHouse(start))) {
        try {
          const response = await fetch("/api/logist/routing/start-point", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ address: start.trim() }),
            signal: AbortSignal.timeout(30000),
          })
          const result = (await response.json()) as {
            ok?: boolean
            point?: Point
            error?: string
          }
          if (!response.ok || !result.ok || !result.point) throw new Error(result.error || "Адрес старта не найден")
          chosenStartPoint = result.point
        } catch (error) {
          if (!isCurrent()) return
          setRebuilding(false)
          if (!instant) setPhase("setup")
          buildError(error instanceof Error ? error.message : "Не удалось определить координаты адреса старта")
          return
        }
      }
      if (!chosenStartPoint && !parseAddress(start).street && !hasExplicitHouse(start)) {
        try {
          const response = await fetch(`/api/ati/cities/points?places=${encodeURIComponent(start.trim())}`, {
            credentials: "include",
            cache: "no-store",
            signal: AbortSignal.timeout(30000),
          })
          const data = await response.json()
          if (response.ok) chosenStartPoint = data?.points?.[normalizeCityKey(cityOfAddress(start))] ?? null
        } catch {
          /* the planner will report an unresolved start */
        }
      }
      if (!isCurrent()) return
      const target = returnCity.trim() || start.trim()
      let targetPoint = target === start.trim() ? chosenStartPoint : resolveStartPoint(target)
      if (!targetPoint && target !== start.trim()) {
        try {
          if (parseAddress(target).street || hasExplicitHouse(target)) {
            const response = await fetch("/api/logist/routing/start-point", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ address: target }),
              signal: AbortSignal.timeout(30000),
            })
            const data = await response.json()
            if (response.ok && data?.ok) targetPoint = data.point ?? null
          } else {
            const response = await fetch(`/api/ati/cities/points?places=${encodeURIComponent(target)}`, {
              credentials: "include",
              cache: "no-store",
              signal: AbortSignal.timeout(30000),
            })
            const data = await response.json()
            if (response.ok) targetPoint = data?.points?.[normalizeCityKey(cityOfAddress(target))] ?? null
          }
        } catch {
          /* explicit error below; never substitute the start */
        }
      }
      if (!isCurrent()) return
      if (!targetPoint) {
        setRebuilding(false)
        setBuildDiagnostics({
          cache: loadsState.data?.total ?? null,
          loaded: loads.length,
          pool: 0,
          eligible: null,
          selected: null,
          variants: 0,
          origin: "local",
          reasons: null,
          maxHours,
          radius: startRadiusKm,
          detour: detourKm,
          error: "execution",
        })
        if (!instant) setPhase("setup")
        buildError("Не удалось определить точку возврата. Проверьте город или полный адрес с номером дома.")
        return
      }
      const planOptions: Parameters<typeof requestServerPlan>[0] = {
        startCity: start.trim(),
        preliminaryMode: PRELIMINARY_MODE,
        candidateScope: PRELIMINARY_MODE && discoveryEnabled ? "ORG_CACHE_DISCOVERY" : "SELECTED_ONLY",
        commercialMode: COMMERCIAL_MODE,
        preliminaryOrganizationId: organization?.id,
        preliminaryUserId: user?.id,
        preliminarySession,
        loads: pool,
        manualImportLoads: manualImports.filter((load) => pool.some((item) => item.id === load.id)),
        // Unknown contacts are not evidence that a load is unusable.
        contactableOnly: contactableFilter && !discoveryEnabled,
        preferredIds: extraLoads.map((load) => load.id),
        vehicles: buildVehicles,
        // Цена дизеля — по региону базы: там машина заправляется перед
        // выездом. Зашитые 62 ₽ давали прибыль на 3–4 тысячи выше реальной.
        fuelPriceRubPerL: fuelPrice,
        keepIds: keepAll,
        agreedPrices: Object.fromEntries(
          Object.entries(agreedPricesRef.current).filter(([id]) => callsRef.current[id] === "agreed")
        ),
        excludeIds: excludeAll,
        detourKm,
        startRadiusKm: radiusOverride ?? startRadiusKm,
        maxHours: hoursLimit ?? maxHours,
        startPoint: chosenStartPoint,
        returnCity: target,
        returnPoint: targetPoint,
        ...(returnBy ? { returnBy } : {}),
        // Ставка работы машины из настроек организации: без неё «прибыль» на
        // экране снова станет «после одного топлива».
        operatingCostPerKmRub: operatingCostPerKm,
        allowOneWay: oneWay,
        // «Сборка под эту машину»: сервер обязан считать именно её, иначе
        // получится «в пятитонку положили десять тонн», как было раньше.
        vehicleId: selectedVehicleId,
      }
      // Observe the actual pool of this invocation, without changing it. The
      // per-load legacy result here is counterfactual, not proof of a filter.
      let selectionShadow: Parameters<typeof requestServerPlan>[2] = undefined
      try {
        if (isAvailabilityShadowEnabled()) {
          const now = new Date()
          const excluded = new Set(excludeAll)
          // prettier-ignore
          runAvailabilityShadow(true, pool, now, (load) => {
            const record = diagnosticRecord(load) ?? { kind: "unknown" as const }
            return { ...record, guards: { access: "unknown", demo: "unknown",
              excludedLocally: excluded.has(load.id) ? true : "unknown",
              logistRejected: callsRef.current[load.id] === "declined" ? true : "unknown" } }
          }, (summary) => console.info("[route-availability-shadow]", {
            stage: "BUILD_POOL", initialCount: loads.length, foundCount: foundLoads.length,
            foundRefCount: foundLoadsRef.current.length, extraCount: extraLoads.length, mergedCount: basePool.length,
            deduplicatedCount: loadsWithPoints.length, buildPoolCount: pool.length,
            legacyWouldRejectButInPool: summary.legacyRejected,
            workingFreshnessCheck: "unknown", legacyComparison: "counterfactual_same_now", summary,
          }))
          selectionShadow = {
            now,
            sink: (summary) => console.info("[route-availability-shadow]", { stage: "SERVER_SELECTION", summary }),
          }
        }
      } catch {
        /* Diagnostics must never interrupt the working request. */
      }
      const outcome = await requestServerPlan(planOptions, undefined, selectionShadow)
      if (!isCurrent()) return
      setLogistActions(outcome.actions ?? [])
      setEmptyReasons(outcome.variants.length === 0 ? (outcome.reasons ?? null) : null)
      // The entire result is a proposal until each load is agreed and has a known phone.
      // Planning itself never opens contacts.
      setSuggestedContacts([])
      // By default show a complete trip including a return to the start.
      // Open routes are only considered when the dispatcher explicitly asks.
      const built = oneWay
        ? outcome.variants
        : outcome.variants.filter((variant) => variant.route.returnToStart !== false)
      setBuildDiagnostics({
        cache: loadsState.data?.total ?? null,
        loaded: loads.length,
        pool: planOptions.loads.length,
        eligible: outcome.selection?.eligible ?? null,
        selected: outcome.selection?.selected ?? null,
        variants: built.length,
        origin: outcome.origin,
        reasons: outcome.reasons ?? null,
        maxHours: planOptions.maxHours ?? 72,
        radius: planOptions.startRadiusKm ?? 300,
        detour: planOptions.detourKm ?? 150,
      })
      const buildNote =
        built.length === 0 && outcome.variants.length > 0
          ? "Полный круг не найден. Можно отдельно рассмотреть рейс без возврата."
          : outcome.note
      setBuildFailure(built.length === 0 ? buildNote : null)
      // Кто посчитал — словами и в каждом варианте: логист должен знать,
      // серверная это цепочка или упрощённая.
      for (const variant of built) {
        if (!variant.route.reasons.includes(outcome.note)) variant.route.reasons.unshift(outcome.note)
      }
      if (built.length === 0 && instant && routeRef.current && !preservePreviousOnFailure) {
        setRebuilding(false)
        const message = excludeAll.length
          ? `Не удалось подобрать замену: ${buildNote}. Согласования сохранены; отказанный груз отправить нельзя. Попробуйте пересобрать ещё раз.`
          : "Не удалось пересобрать маршрут. Предыдущий вариант и согласования сохранены. Попробуйте ещё раз."
        setExtendNote({ kind: "empty", text: message })
        toast.error(message)
        return
      }
      if (built.length === 0 && preservePreviousOnFailure) {
        setRebuilding(false)
        setExtendNote({
          kind: "exchange",
          text: `Новые грузы не удалось включить: ${outcome.note}. Предыдущий вариант сохранён.`,
        })
        return
      }
      if (built.length > 0) {
        setExtendNote((previous) =>
          previous?.kind === "empty" && previous.text.startsWith("Не удалось") ? null : previous
        )
      }
      setCommercialResult(outcome.commercial ?? null)
      setVariants(built)
      setVariantIndex(0)
      setPhase("route")
      setRebuilding(false)
      // Что именно поменялось — словами. Без этого после отказа логист видит
      // новый маршрут и не понимает, учли ли его действие.
      if (instant) {
        const before = routeRef.current
        const after = built[0]?.route ?? null
        if (after) {
          const wasIds = before?.legs.map((leg) => leg.load.id).join(",") ?? ""
          const nowIds = after.legs.map((leg) => leg.load.id).join(",")
          if (before && wasIds !== nowIds) {
            toast.success(
              `Маршрут пересобран: ${after.legs.length} плеч${after.netProfitRub !== null ? `, остаток по расчёту ${formatMoney(after.netProfitRub)}` : ""}`
            )
          }
        }
      }
      if (built.length === 0) {
        setRebuilding(false)
        toast.error(buildNote || "Из этого города не собралось ни одного окупаемого плеча")
        return
      }
      // Цепочка оборвалась, а срок не выбран — хватаем грузы рядом с той
      // точкой, где машина стоит, и пересобираем. Без этого маршрут из
      // любого города собирался в одно плечо: в своём регионе грузов «по
      // пути» почти не бывает, зато биржа рядом с машиной их отдаёт.
      const stalled = built[0]?.route
      if (!onlyLoadId && stalled && canExtend(stalled)) void extendAlongRoute(stalled, generation)
    }

    const startBuild = () => {
      void build().catch(() => {
        if (!isCurrent()) return
        setRebuilding(false)
        if (!instant) setPhase("setup")
        buildError(
          excludeRef.current.length
            ? "Не удалось пересчитать маршрут из-за ошибки. Исключённые грузы остаются исключёнными; попробуйте ещё раз."
            : "Не удалось построить маршрут из-за ошибки. Попробуйте ещё раз."
        )
      })
    }
    if (instant) {
      startBuild()
      return
    }

    setPhase("building")
    setBuildStep(0)
    setWaitingPoints(false)

    // Анимация построения: шаги с задержкой, затем результат
    const startedAt = Date.now()
    let step = 0
    const tick = window.setInterval(() => {
      if (!isCurrent()) {
        window.clearInterval(tick)
        return
      }
      step += 1
      if (step < BUILD_STEPS.length) {
        setBuildStep(step)
        return
      }
      // Точки городов ещё считаются. Без них «по пути» не считается и
      // маршрут выйдет из одного плеча, поэтому не показываем результат
      // заранее: шаги идут по кругу, а подписью честно говорим, чего ждём.
      // Ждём не бесконечно — сборщик сам прекратит ждать через POINTS_WAIT_MS.
      if (pointsLoadingRef.current && Date.now() - startedAt < POINTS_WAIT_MS) {
        setWaitingPoints(true)
        setBuildStep(step % BUILD_STEPS.length)
        return
      }
      window.clearInterval(tick)
      buildTimer.current = null
      setWaitingPoints(false)
      startBuild()
    }, 420)
    buildTimer.current = tick
  }

  /**
   * Есть ли смысл добрать грузы: машина не дома и цепочка не уперлась в кап
   * плеч.
   *
   * Условие «осталось время» убрано намеренно. Живой замер: маршрут на трое
   * суток заканчивался в Краснодаре с 1401 км порожнего возврата, при этом
   * цепочка время под возврат зарезервировала (проверка плеча считает дорогу
   * домой). Груза домой в пуле не было — а спросить биржу «откуда стоим →
   * куда база» никто не пробовал, потому что додобор запускался только при
   * свободном времени. Когда замер поправил: обратка из Краснодара влезает в
   * зарезервированное под возврат время, и маршрут едет домой с грузом.
   */
  function lastDeliveryCity(route: BuiltRoute): string {
    const last = route.operations
      ? [...route.operations].reverse().find((operation) => operation.kind === "unload")
      : null
    return (
      (last ? route.legs.find((leg) => leg.load.id === last.loadId)?.load.toCity : route.legs.at(-1)?.load.toCity) ?? ""
    )
  }

  function canExtend(route: BuiltRoute): boolean {
    if (autoExtendRef.current >= MAX_AUTO_EXTEND) return false
    if (route.legs.length === 0 || route.legs.length >= 8) return false
    if (route.returnsHomeWithLoad) return false
    const city = shortCity(lastDeliveryCity(route))
    return Boolean(city) && city !== "—"
  }

  /** Регион из адреса груза: «Тула, Тульская область» -> «Тульская область». */
  function regionOfAddress(address: string): string | null {
    const parts = String(address ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
    return parts.find((part) => /(область|край|республика|АО|автономн)/i.test(part)) ?? null
  }

  /**
   * Город или регион в справочнике ATI. Биржа принимает в фильтре только
   * числовой id своего словаря, по названию город не резолвится.
   */
  async function lookupAtiPlace(name: string): Promise<{ id: number; name: string; fullName?: string } | null> {
    const clean = name.split(",")[0].trim()
    if (!clean) return null
    try {
      const res = await fetch(`/api/ati/geo?q=${encodeURIComponent(clean)}`, { credentials: "include" })
      const rows: Array<{ id: number; name: string; fullName: string }> = await res.json().catch(() => [])
      return rows[0] ?? null
    } catch {
      return null
    }
  }

  /**
   * Добрать грузы вокруг точки, где стоит машина, и пересобрать маршрут.
   *
   * Зачем: помощник строит цепочку из грузов СВОЕГО региона, а выгрузился
   * может быть в любом — там свои грузы, своих «по пути» в кэше нет. Живой
   * замер для базы «Новосибирск»: маршрут на трое суток = одно плечо
   * Новосибирск -> Домодедово, хотя в Домодедове биржа отдаёт грузы и
   * дальше. Поэтому спрашиваем биржу вокруг текущей точки (радиус «по
   * пути») и пересобираем, сохранив уже собранные плечи.
   */
  /** Ответ /api/ati/scan — то, что нужно додобору. */
  type ScanAnswer = {
    success?: boolean
    found?: number
    loads?: Array<Record<string, unknown>>
    error?: string
    partial?: boolean
    errors?: string[]
  }

  /** Взять груз, хотя кузов не совпадает: логист уточнит у фрахтователя. */
  function allowBodyMismatch(loadId: string) {
    if (route?.legs.some((leg) => leg.load.id === loadId && leg.load.serverDiscovered)) {
      toast.error("Действие с найденным грузом пока недоступно")
      return
    }
    if (!bodyOverridesRef.current.includes(loadId)) {
      bodyOverridesRef.current = [...bodyOverridesRef.current, loadId]
      setBodyOverrides(bodyOverridesRef.current)
    }
    toast.success("Груз добавлен в пул", {
      description: "Кузов не совпадает — уточните у фрахтователя перед отправкой",
    })
    runBuild(startCity, keepIds, excludeIds, maxHours, true)
  }

  /**
   * «Искать шире»: радиус плюс ЖИВОЙ запрос к бирже вокруг базы.
   *
   * Было: кнопка меняла число радиуса и пересобирала маршрут по тому же кэшу,
   * где лежит только свой регион. Для пятитонной машины это выглядело так:
   * нажал 500, 800, 1200 — «не собралось» каждый раз. Радиус ничего не
   * расширял, потому что спрашивать биржу было нечего.
   *
   * Теперь: кэш региона + поиск на бирже в радиусе от базы (как на сайте ATI),
   * найденное добавляется в пул и участвует в сборке.
   */
  async function widenRadius() {
    const wider = startRadiusKm >= 1200 ? 1200 : startRadiusKm + 200
    setStartRadiusKm(wider)
    setRadiusNote(null)

    const place = cityOfAddress(startCity)
    const geo =
      (place ? await lookupAtiPlace(place) : null) ?? (serverRegionRoot ? await lookupAtiPlace(serverRegionRoot) : null)
    if (!geo) {
      setRadiusNote(
        `Справочник ATI не узнал «${place || startCity}» — искать вокруг базы нечем, беру грузы вашей базы.`
      )
      runBuild(startCity, keepIds, excludeIds, maxHours, true, [], false, null, wider)
      return
    }

    setRadiusBusy(true)
    const answer = await apiSend<ScanAnswer>("/api/ati/scan", "POST", {
      manualMode: true,
      source: "exchange",
      fromGeo: { id: geo.id, name: geo.name, fullName: geo.fullName },
      fromRadius: wider,
      maxPages: EXTEND_PAGES,
      pageStart: 1,
      filters: {},
    })
    setRadiusBusy(false)

    const rows = answer.data?.loads ?? []
    const added = scanRowsToLoads(rows as Array<Record<string, any>>)
    const seen = new Set(foundLoadsRef.current.map((load) => load.id))
    const fresh = added.filter((load) => !seen.has(load.id))
    if (added.length > 0) {
      foundLoadsRef.current = mergeFound(foundLoadsRef.current, added)
      setFoundLoads(foundLoadsRef.current)
    }

    if (!answer.ok || !answer.data?.success) {
      setRadiusNote(
        `Биржа не ответила на запрос в радиусе ${wider} км: ${answer.data?.error ?? answer.error ?? "нет связи"}`
      )
    } else if (answer.data.partial) {
      setRadiusNote(
        `Поиск в радиусе ${wider} км неполный: ${(answer.data.errors ?? []).join(" ") || "ATI вернула частичный результат"}. Полученные грузы участвуют в сборке.`
      )
    } else if (fresh.length === 0) {
      setRadiusNote(
        `В радиусе ${wider} км вокруг «${geo.name}» биржа не отдала ни одного нового груза${
          rows.length > 0 ? " (всё уже в базе или без ставки)" : ""
        }.`
      )
    } else {
      setRadiusNote(
        `В радиусе ${wider} км вокруг «${geo.name}» биржа отдала ${fresh.length} новых грузов — они участвуют в сборке.`
      )
      toast(`Нашлись грузы в радиусе ${wider} км`, {
        description: `${fresh.length} новых грузов с биржи вокруг ${geo.name}`,
      })
    }

    runBuild(startCity, keepIds, excludeIds, maxHours, true, foundLoadsRef.current, false, null, wider)
  }

  /**
   * Строки ответа /api/ati/scan → грузы сборщика, с точками городов.
   *
   * Точки нужны каждому додобранному грузу: без них «по пути» от новой точки
   * не считается, и цепочка снова обрывается на одном плече.
   */
  function scanRowsToLoads(rows: Array<Record<string, any>>): BuilderLoad[] {
    return rows.map((row) => {
      const load: BuilderLoad = {
        id: String(row.id),
        organizationId: row.organizationId,
        loadId: row.atiLoadId ?? null,
        fromCity: row.routeFrom,
        toCity: row.routeTo,
        weightKg: row.weight,
        volumeM3: row.volume,
        cargoType: row.cargoType,
        truckType: row.truckType ?? null,
        priceRub: row.price,
        priceStatus: row.priceStatus ?? null,
        priceDisplay: row.priceDisplay ?? null,
        priceWithNds: row.vatIncluded ? row.price : null,
        distanceKm: row.distance,
        firmName: row.firmName,
        firmUrl: row.firmUrl ?? null,
        contactPhone: row.contactPhone,
        scannedAt: row.scannedAt ?? null,
        expiresAt: row.expiresAt ?? null,
        availabilityOrigin: "external" as const,
        loadingDate: row.loadingDate,
        status: row.status ?? (PRELIMINARY_MODE ? "unknown" : "new"),
        fromPoint: row.fromPoint ?? null,
        toPoint: row.toPoint ?? null,
      }
      return rememberCache(
        {
          ...load,
          fromPoint: load.fromPoint ?? cityPoints?.[normalizeCityKey(shortCity(load.fromCity))] ?? null,
          toPoint: load.toPoint ?? cityPoints?.[normalizeCityKey(shortCity(load.toCity))] ?? null,
        },
        row
      )
    })
  }

  async function extendAlongRoute(route: BuiltRoute, generation: number) {
    const isCurrent = () => buildGeneration.current === generation
    const place = lastDeliveryCity(route)
    const city = shortCity(place)
    if (!city || city === "—") return
    autoExtendRef.current += 1

    // Справочник ATI знает не все поселения: «Шелангер п. (Звениговский р-н)»
    // он не находит, зато находит «Республику Марий Эл» — а она написана в
    // том же адресе груза. Живой замер для базы «Нижний Новгород»: маршрут
    // кончался в Шелангере и обрывался, потому что город не резолвился.
    // Поэтому пробуем город, затем регион из того же адреса, и напоследок —
    // регион базы: машина обычно ещё в своих краях («Среднесибирский п.» не
    // знает никто, а Новосибирская область — в справочнике).
    const region = regionOfAddress(place)
    const geo =
      (await lookupAtiPlace(city)) ??
      (region ? await lookupAtiPlace(region) : null) ??
      (serverRegionRoot ? await lookupAtiPlace(serverRegionRoot) : null)
    if (!isCurrent()) return
    if (!geo) {
      setExtendNote({
        kind: "geo",
        text: `Справочник ATI не узнал «${city}» — грузы рядом добрать нечем. Маршрут собран из грузов вашей базы.`,
      })
      return
    }

    // Search return cargo toward the destination used by this exact plan.
    const homeGeo = await lookupAtiPlace(route.returnCity ?? route.startCity)

    if (!isCurrent()) return
    // Два поиска вокруг точки, где стоит машина.
    //
    // 1) Все грузы nearby — цепочка может продолжаться дальше.
    // 2) Грузы, которые везут В РЕГИОН БАЗИ — обратка. Этого поиска не было
    //    вовсе, и маршрут регулярно заканчивался порожним пробегом домой:
    //    живой замер давал 151–1401 км порожняком. Причина не в бирже — в
    //    нашем вопросе. Пул помощника фильтруется по РЕГИОНУ БАЗЫ и смотрит
    //    на город ПОГРУЗКИ, поэтому груз «Серпухов → Ярославль» в пул не
    //    попадает никогда: он из чужого региона. А биржа по такому условию
    //    отдаёт десятки грузов — «Московская область → Ярославская область»
    //    ответила 39 грузами, из них Серпухов → Ярославль за 60 000 ₽.
    // Радиус «откуда» у поиска обратки — максимум из детура, радиуса первого
    // плеча и дороги домой. Три причины:
    //   * справочник ATI знает не все поселения и отдаёт регион
    //     («Среднесибирский п.» → «Новосибирская область») — при радиусе 150
    //     от областного центр груз «Барнаул → Новосибирск» не находится;
    //   * машина и так поедет домой пустой, поэтому груз по дороге домой
    //     берём даже дальше детура: 559 км порожняка vs 559 км с грузом.
    const homeKm = Math.round(route.returnDeadheadKm ?? 0)
    const fromRadius = Math.max(detourKm, startRadiusKm, homeKm)
    const scanBody = (extra: Record<string, unknown>) => ({
      manualMode: true,
      source: "exchange",
      fromGeo: { id: geo.id, name: geo.name, fullName: geo.fullName },
      fromRadius,
      maxPages: EXTEND_PAGES,
      pageStart: 1,
      filters: {},
      ...extra,
    })

    const homeScan: Promise<ApiMutationResult<ScanAnswer>> = homeGeo
      ? apiSend<ScanAnswer>(
          "/api/ati/scan",
          "POST",
          scanBody({
            toGeo: { id: homeGeo.id, name: homeGeo.name },
            toRadius: startRadiusKm,
          })
        )
      : Promise.resolve({ ok: false, error: "Регион базы не определён" })
    const [nearby, home] = await Promise.all([apiSend<ScanAnswer>("/api/ati/scan", "POST", scanBody({})), homeScan])

    if (!isCurrent()) return
    const nearbyOk = Boolean(nearby.ok && nearby.data?.success)
    const homeOk = Boolean(home.ok && home.data?.success)
    const warnings = [nearby, home].flatMap((item) => {
      if (!item.ok || !item.data?.success) return [item.data?.error ?? item.error ?? "нет связи"]
      return item.data.partial ? (item.data.errors?.length ? item.data.errors : ["частичный ответ ATI"]) : []
    })
    const warning = warnings.length
      ? `Не все поиски ATI выполнены: ${warnings.join("; ")}. Использованы доступные результаты.`
      : null
    if (warning) setExtendNote({ kind: "exchange", text: warning })
    if (!nearbyOk && !homeOk) return

    const nearbyRows = nearbyOk ? (nearby.data?.loads ?? []) : []
    const homeRows = homeOk ? (home.data?.loads ?? []) : []
    const rowsFound = [...homeRows, ...nearbyRows]
    const added = mergeExtensionResults(
      { ok: nearbyOk, rows: scanRowsToLoads(nearbyRows) },
      { ok: homeOk, rows: scanRowsToLoads(homeRows) },
      foundLoadsRef.current.map((load) => load.id)
    )
    const observed = scanRowsToLoads([...homeRows, ...nearbyRows])
    const previousById = new Map(foundLoadsRef.current.map((load) => [load.id, load]))
    const mergedObserved = mergeFound(foundLoadsRef.current, observed)
    const changed = mergedObserved.some((load) => {
      const previous = previousById.get(load.id)
      if (!previous || previous === load) return false
      const { scannedAt: _previousTime, ...oldData } = previous
      const { scannedAt: _currentTime, ...newData } = load
      return JSON.stringify(oldData) !== JSON.stringify(newData)
    })
    foundLoadsRef.current = mergedObserved
    setFoundLoads(foundLoadsRef.current)
    if (added.length === 0 && !changed) {
      if (!warning) setExtendNote({ kind: "empty", text: `Новых грузов рядом с ${geo.name} не найдено.` })
      return
    }
    if (!warning) setExtendNote(null)
    toast(`Данные рядом с «${geo.name}» обновились — пересобираю маршрут`, {
      description:
        homeRows.length > 0
          ? `Биржа отдала ${rowsFound.length} грузов вокруг точки, где стоит машина, из них ${homeRows.length} везут в ${homeGeo?.name ?? "регион базы"}`
          : `Биржа отдала ${rowsFound.length} грузов вокруг точки, где стоит машина`,
    })
    // Фиксируем только согласованные грузы: предварительное предложение
    // можно улучшить, а согласованные обязательны при пересборке.
    runBuild(
      startCity,
      keepRef.current,
      excludeIds,
      route.maxHours,
      true,
      foundLoadsRef.current,
      route.returnToStart === false,
      null,
      undefined,
      true
    )
  }

  /**
   * «Собрать регион»: вытянуть грузы общей биржи вокруг базы к себе в базу.
   *
   * Общая биржа отдаёт страницами по ~12 грузов, поэтому одно нажатие —
   * это пачка страниц. Следующее нажатие идёт глубже (harvestPage), так
   * база постепенно наполняется, а помощник строит из накопленного.
   */
  async function runHarvest() {
    // Откуда собирать регион: поле поиска → база организации → город старта.
    // База организации главнее памяти браузера: у каждой компании свой
    // регион, и собрать надо вокруг её стоянки.
    const from = searchFrom.trim() || startCity.trim() || baseCity.trim()
    if (!from) {
      toast.error("Укажите город базы — от него и собираем регион")
      return
    }

    // Другой город или радиус — начинаем сбор с первой страницы и очищаем
    // набранное: грузы прошлого региона в этом маршруте не нужны (в кэше они
    // остаются, ничего не теряется).
    const scope = `${from}|${searchRadius}`
    const freshStart = scope !== harvestScope
    if (freshStart) {
      setHarvestScope(scope)
      setHarvestPage(1)
      foundLoadsRef.current = []
      setFoundLoads([])
    }
    const startPage = freshStart ? 1 : harvestPage

    setSearchBusy(true)
    try {
      const res = await fetch(`/api/ati/geo?q=${encodeURIComponent(from.split(",")[0].trim())}`, {
        credentials: "include",
      })
      const rows: Array<{ id: number; name: string; fullName: string }> = await res.json().catch(() => [])
      const geo = rows[0]
      if (!geo) {
        // ATI принимает в фильтре только числовой id своего словаря
        // населённых пунктов и по названию город не резолвится. Поэтому
        // «ничего не собрано» было бы неправдой — говорим, в чём дело.
        toast.error(
          `Город «${from}» не найден в справочнике ATI — биржа ищет только по id своего словаря. Укажите крупный город рядом: из него регион соберётся так же.`
        )
        return
      }

      const result = await apiSend<{
        success?: boolean
        found?: number
        loads?: Array<Record<string, unknown>>
        totalItems?: number
        nextPageStart?: number
        coverageLimited?: boolean
        error?: string
        partial?: boolean
        errors?: string[]
      }>("/api/ati/scan", "POST", {
        manualMode: true,
        source: "exchange",
        fromGeo: { id: geo.id, name: geo.name, fullName: geo.fullName },
        fromRadius: searchRadius,
        maxPages: HARVEST_PAGES,
        pageStart: startPage,
        filters: {},
      })

      if (!result.ok || !result.data?.success) {
        toast.error(result.data?.error || result.error || "Не удалось собрать регион")
        return
      }

      const collected = result.data.found ?? 0
      if (result.data.nextPageStart) setHarvestPage(result.data.nextPageStart)
      else setHarvestPage(startPage + 1)

      // Собранное сразу отдаём сборщику — он строит из накопленного
      const rowsFound = result.data.loads ?? []
      if (rowsFound.length > 0) {
        const mapped: BuilderLoad[] = rowsFound.map((row: any) =>
          rememberCache(
            {
              id: String(row.id),
              organizationId: row.organizationId,
              loadId: row.atiLoadId ?? null,
              fromCity: row.routeFrom,
              toCity: row.routeTo,
              weightKg: row.weight,
              volumeM3: row.volume,
              cargoType: row.cargoType,
              truckType: row.truckType ?? null,
              priceRub: row.price,
              priceStatus: row.priceStatus ?? null,
              priceDisplay: row.priceDisplay ?? null,
              priceWithNds: row.vatIncluded ? row.price : null,
              distanceKm: row.distance,
              firmName: row.firmName,
              firmUrl: row.firmUrl ?? null,
              contactPhone: row.contactPhone,
              scannedAt: row.scannedAt ?? null,
              expiresAt: row.expiresAt ?? null,
              availabilityOrigin: "external" as const,
              loadingDate: row.loadingDate,
              status: row.status ?? (PRELIMINARY_MODE ? "unknown" : "new"),
              fromPoint: row.fromPoint ?? null,
              toPoint: row.toPoint ?? null,
              source: PRELIMINARY_MODE ? row.source : row.source === "exchange" ? "exchange" : "boards",
            },
            row
          )
        )
        foundLoadsRef.current = mergeFound(foundLoadsRef.current, mapped)
        setFoundLoads(foundLoadsRef.current)
      }

      const total = result.data.totalItems ?? 0
      setSearchResult({
        found: collected,
        byCity: 0,
        byRadius: 0,
        warning: null,
        totalItems: total,
      })
      const inBuilder = freshStart ? collected : foundLoads.length + collected
      if (result.data.partial)
        toast.warning(`Сбор неполный. ${(result.data.errors ?? []).join(" ") || "ATI вернула частичный результат."}`)
      else if (result.data.coverageLimited)
        toast.warning(`Собрано грузов: ${collected}. Достигнут лимит страниц приложения; полнота неизвестна.`)
      else
        toast.success(
          collected > 0
            ? `Собрано грузов: ${collected}. Помощнику доступно ${inBuilder}.`
            : freshStart
              ? "По этому городу биржа грузов не отдала — попробуйте увеличить радиус"
              : "На этой странице биржи новых грузов нет — нажмите ещё раз"
        )
      loadsState.reload()
    } finally {
      setSearchBusy(false)
    }
  }

  /**
   * Живой поиск по бирже — те же поля, что на сайте ATI: Откуда, Куда, радиус.
   *
   * Найденные грузы скан кладёт в кэш организации, поэтому после поиска
   * перечитываем биржу: помощник строит из того же списка, что и на экране
   * «биржа». Оба поля необязательны — можно искать только «Куда».
   */
  async function runLiveSearch() {
    const from = searchFrom.trim()
    const to = searchTo.trim()
    if (!from && !to) {
      toast.error("Укажите «Откуда» или «Куда» — как на сайте ATI")
      return
    }

    setSearchBusy(true)
    // Город → id ATI: общей бирже нужен идентификатор, а не название.
    // Подсказка берёт id из того же справочника, что использует сайт.
    const resolveCity = async (name: string) => {
      try {
        const res = await fetch(`/api/ati/geo?q=${encodeURIComponent(name.split(",")[0].trim())}`, {
          credentials: "include",
        })
        const rows: Array<{ id: number; name: string; fullName: string; region: string }> = await res
          .json()
          .catch(() => [])
        const hit = rows[0]
        return hit ? { id: hit.id, name: hit.name, fullName: hit.fullName, region: hit.region } : null
      } catch {
        return null
      }
    }
    const [fromGeo, toGeo] = await Promise.all([
      from ? resolveCity(from) : Promise.resolve(null),
      to ? resolveCity(to) : Promise.resolve(null),
    ])

    const result = await apiSend<{
      success?: boolean
      found?: number
      loads?: Array<Record<string, unknown>>
      matched?: { byCity?: number; byRadius?: number }
      bySource?: { boards: number; exchange: number }
      totalItems?: number
      geoWarning?: string | null
      coverageLimited?: boolean
      /** Ошибки отдельных источников: в режиме «Всё» один может не ответить */
      errors?: string[]
      error?: string
    }>("/api/ati/scan", "POST", {
      manualMode: true,
      source: searchSource,
      fromGeo: from ? (fromGeo ?? { name: from, fullName: from }) : null,
      toGeo: to ? (toGeo ?? { name: to, fullName: to }) : null,
      fromRadius: searchRadius,
      toRadius: searchRadius,
      filters: {},
    })
    setSearchBusy(false)

    if (!result.ok || !result.data?.success) {
      toast.error(result.data?.error || result.error || "Поиск не удался")
      return
    }

    const foundCount = result.data.found ?? 0
    // В режиме «Всё» источники независимы: если общая биржа не ответила,
    // молча показать только число с площадок — обмануть диспетчера. Он
    // должен знать, что второй источник не сработал.
    const sourceErrors = (result.data.errors ?? []).filter(Boolean)
    setSearchResult({
      found: foundCount,
      byCity: result.data.matched?.byCity ?? 0,
      byRadius: result.data.matched?.byRadius ?? 0,
      warning:
        [
          result.data.geoWarning,
          ...sourceErrors,
          result.data.coverageLimited ? "Достигнут лимит страниц приложения; полнота неизвестна." : null,
        ]
          .filter(Boolean)
          .join(" ") || null,
      bySource: result.data.bySource,
      totalItems: result.data.totalItems,
    })

    // Найденные грузы отдаём сборщику сразу: кэш помощник показывает
    // списком до 300 строк, а общая биржа отдаёт тысячи.
    const foundRows = result.data.loads ?? []
    if (foundRows.length > 0) {
      const mapped: BuilderLoad[] = foundRows.map((row: any) =>
        rememberCache(
          {
            id: String(row.id),
            organizationId: row.organizationId,
            loadId: row.atiLoadId ?? null,
            fromCity: row.routeFrom,
            toCity: row.routeTo,
            weightKg: row.weight,
            volumeM3: row.volume,
            cargoType: row.cargoType,
            truckType: row.truckType ?? null,
            priceRub: row.price,
            priceStatus: row.priceStatus ?? null,
            priceDisplay: row.priceDisplay ?? null,
            priceWithNds: row.vatIncluded ? row.price : null,
            distanceKm: row.distance,
            firmName: row.firmName,
            firmUrl: row.firmUrl ?? null,
            contactPhone: row.contactPhone,
            scannedAt: row.scannedAt ?? null,
            expiresAt: row.expiresAt ?? null,
            availabilityOrigin: "external" as const,
            loadingDate: row.loadingDate,
            status: row.status ?? (PRELIMINARY_MODE ? "unknown" : "new"),
            fromPoint: row.fromPoint ?? null,
            toPoint: row.toPoint ?? null,
            source: PRELIMINARY_MODE ? row.source : row.source === "exchange" ? "exchange" : "boards",
          },
          row
        )
      )
      foundLoadsRef.current = mergeFound(foundLoadsRef.current, mapped)
      setFoundLoads(foundLoadsRef.current)
    }

    toast.success(
      foundCount > 0 ? `Найдено грузов: ${foundCount}. Они уже в бирже помощника.` : "По этому фильтру грузов нет"
    )
    // Найденные грузы легли в кэш — перечитываем биржу, чтобы помощник
    // строил маршрут из них, а не из устаревшего списка.
    loadsState.reload()
  }

  /** Переключение варианта: тот же выезд, другой лимит часов — пересборка. */
  function selectVariant(index: number) {
    const variant = variants[index]
    if (!variant) return
    if (excludeRef.current.some((id) => variant.route.legs.some((leg) => leg.load.id === id))) {
      toast.error("В этом варианте есть исключённый груз — пересоберите маршрут")
      return
    }
    if (keepRef.current.some((id) => !variant.route.legs.some((leg) => leg.load.id === id))) {
      toast.error("В этом варианте нет согласованного груза — пересоберите маршрут")
      return
    }
    cancelBuild()
    setVariantIndex(index)
  }

  async function refreshLoadsNow() {
    if (refreshBusy) return
    setRefreshBusy(true)
    setRefreshMessage("Обновляем грузы…")
    const response = await apiSend<{
      found?: number
      count?: number
      updated?: number
      partial?: boolean
      errors?: string[]
      diagnosticsSaved?: boolean
      funnel?: { boardsReceived?: number; exchangeMapped?: number }
    }>("/api/ati/loads", "POST")
    if (!response.ok) setRefreshMessage(`Обновление не выполнено: ${response.error ?? "неизвестная ошибка"}`)
    else {
      const d = response.data
      const number = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? String(x) : "нет сведений")
      setRefreshMessage(
        `${d?.partial ? "Сбор неполный." : "Сбор завершён."} Площадки: ${number(d?.funnel?.boardsReceived)}; поиск сайта: ${number(d?.funnel?.exchangeMapped)}; отобрано: ${number(d?.found)}; добавлено: ${number(d?.count)}; обновлено: ${number(d?.updated)}.${d?.errors?.length ? ` ${d.errors.join(" ")}` : ""}${d?.diagnosticsSaved === false ? " Историю обновления сохранить не удалось." : ""}`
      )
    }
    loadsState.reload()
    wideLoadsState.reload()
    setRefreshBusy(false)
  }

  async function copyDiagnostics() {
    const text = routeDiagnosticReport({
      buildHash: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ?? "",
      scan: loadsState.data?.scanDiagnostics ?? null,
      build: buildDiagnostics,
    })
    // Invoke writeText before yielding to retain the mobile Safari gesture.
    if (await copyReportToClipboard(text, navigator.clipboard)) {
      setManualReport(null)
      toast.success("Отчёт скопирован без контактов и названий клиентов")
    } else {
      setManualReport(text)
      toast.message("Не удалось скопировать. Выделите текст отчёта вручную ниже.")
    }
  }

  function refreshAll() {
    // These reload the organisation's saved lists; they do not query ATI.
    // Never rebuild on a timer: the responses can still be in flight.
    loadsState.reload()
    wideLoadsState.reload()
    ownOrdersState.reload()
    vehiclesState.reload()
    driversState.reload()
    toast.message(
      route
        ? "Обновляем сохранённые данные. После загрузки пересоберите маршрут."
        : "Обновляем сохранённые данные. Для новых грузов используйте поиск ATI."
    )
  }

  /** Отказ фрахтователя: убираем груз и пересобираем, согласованные остаются. */
  function declineLoad(loadId: string) {
    cancelBuild()
    setExtendNote(null)
    callsRef.current = { ...callsRef.current, [loadId]: "declined" }
    setCalls(callsRef.current)
    // ref пишем ДО сборки: иначе auto-додобор внутри runBuild пересоберёт
    // маршрут по старому списку запретов, и отказанный груз вернётся.
    const keep = keepRef.current.filter((id) => id !== loadId)
    const exclude = Array.from(new Set([...excludeRef.current, loadId]))
    keepRef.current = keep
    excludeRef.current = exclude
    setKeepIds(keep)
    setExcludeIds(exclude)
    toast("Груз убран — пересобираю маршрут")
    runBuild(startCity, keep, exclude, route?.maxHours ?? maxHours, true, [], route?.returnToStart === false)
  }

  /** Убрать груз из маршрута без статуса отказа. */
  function removeLoad(loadId: string) {
    cancelBuild()
    setExtendNote(null)
    const prices = { ...agreedPricesRef.current }
    delete prices[loadId]
    agreedPricesRef.current = prices
    setAgreedPrices(prices)
    const keep = keepRef.current.filter((id) => id !== loadId)
    const exclude = Array.from(new Set([...excludeRef.current, loadId]))
    keepRef.current = keep
    excludeRef.current = exclude
    setKeepIds(keep)
    setExcludeIds(exclude)
    const nextCalls = { ...callsRef.current }
    delete nextCalls[loadId]
    callsRef.current = nextCalls
    setCalls(nextCalls)
    runBuild(startCity, keep, exclude, route?.maxHours ?? maxHours, true, [], route?.returnToStart === false)
  }

  function markCall(loadId: string, status: CallStatus) {
    if (status !== "declined" && route?.legs.some((leg) => leg.load.id === loadId && leg.load.serverDiscovered)) {
      toast.error("Согласование найденного груза пока недоступно")
      return
    }
    if (status === "agreed") {
      setRateLoadId(loadId)
      setRateInput(agreedPrices[loadId] !== undefined ? String(agreedPrices[loadId]) : "")
      return
    }
    if (status === "declined") {
      const prices = { ...agreedPricesRef.current }
      delete prices[loadId]
      agreedPricesRef.current = prices
      setAgreedPrices(prices)
      declineLoad(loadId)
    }
  }

  function confirmRate() {
    if (!rateLoadId || !loadsForScreen.some((load) => load.id === rateLoadId)) return
    const raw = rateInput.trim().replace(/\s/g, "")
    const rate = Number(raw)
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(rate) || rate <= 0 || rate > 2147483647) {
      toast.error("Укажите согласованную ставку в рублях целым положительным числом")
      return
    }
    cancelBuild()
    const prices = { ...agreedPricesRef.current, [rateLoadId]: rate }
    agreedPricesRef.current = prices
    setAgreedPrices(prices)
    callsRef.current = { ...callsRef.current, [rateLoadId]: "agreed" }
    setCalls(callsRef.current)
    // Если после неудачной замены логист снова договорился по прежнему грузу,
    // явное согласование снимает его прошлый отказ и не создаёт противоречие
    // между обязательными и исключёнными грузами при следующей пересборке.
    const exclude = excludeRef.current.filter((id) => id !== rateLoadId)
    excludeRef.current = exclude
    setExcludeIds(exclude)
    const keep = Array.from(new Set([...keepRef.current, rateLoadId]))
    keepRef.current = keep
    setKeepIds(keep)
    setRateLoadId(null)
  }

  /** Отправить машину: грузы → заказы → рейс с экипажем. */
  async function sendRoute() {
    if (!route) return
    if (route.preliminary || PRELIMINARY_MODE) {
      toast.error(
        "Предварительный маршрут: необходимо подтвердить возможность погрузки. Подготовка заказов и отправка пока недоступны."
      )
      return
    }
    if (rebuilding || route.legs.some((leg) => excludeRef.current.includes(leg.load.id))) {
      toast.error("Маршрут содержит исключённый груз или ещё пересчитывается")
      return
    }
    if (route.legs.some((leg) => !telHref(effectivePhones[leg.load.id] ?? leg.load.contactPhone))) {
      toast.error("Сначала проверьте телефон для каждого груза")
      return
    }
    if (!route.startPoint || !route.vehicle?.id) {
      toast.error("Для создания рейса нужны выбранная машина и координаты точки старта")
      return
    }
    if (
      !assistantOperations(
        route,
        route.legs.map((leg) => leg.load.id)
      )
    ) {
      toast.error("Порядок погрузок и выгрузок повреждён — пересоберите маршрут")
      return
    }
    if (
      !assistantExpectedPoints(
        route,
        route.legs.map((leg) => leg.load.id)
      )
    ) {
      toast.error("В маршруте не хватает координат погрузки или выгрузки — пересоберите маршрут")
      return
    }
    // В рейс идут только согласованные заказы — это правило сервера (409
    // orders_not_agreed). Проверяем то же условие ДО запроса и говорим, что
    // именно нажать: иначе кнопка «Отправить машину» отдавала техническую
    // ошибку, и было непонятно, что делать дальше.
    const notAgreed = route.legs.filter((leg) => calls[leg.load.id] !== "agreed")
    if (notAgreed.length > 0) {
      toast.error(
        notAgreed.length === route.legs.length
          ? "Сначала согласуйте груз: нажмите ✓ у плеча — и отправляйте"
          : `Не согласовано ${notAgreed.length} из ${route.legs.length}: нажмите ✓ у этих плеч`,
        { duration: 7000 }
      )
      return
    }
    if (route.legs.some((leg) => !Number.isSafeInteger(agreedPrices[leg.load.id]) || agreedPrices[leg.load.id] <= 0)) {
      toast.error("Для каждого груза укажите фактически согласованную ставку")
      return
    }
    if (route.returnBy && Date.parse(route.returnBy) <= Date.now()) {
      toast.error("Срок завершения уже прошёл. Измените его и пересоберите маршрут; заказы не изменены.")
      return
    }
    const chosenDriver = drivers.find((item) => item.id === selectedDriverId)
    if (
      !chosenDriver ||
      chosenDriver.status !== "available" ||
      (chosenDriver.vehicleId && chosenDriver.vehicleId !== route.vehicle.id)
    ) {
      toast.error("Выберите доступного водителя для рейса")
      return
    }
    cancelBuild()
    setPhase("sending")
    let preparationStarted = false
    try {
      const vehicle = vehicles.find((item) => item.id === route.vehicle?.id) ?? null
      if (!vehicle) {
        toast.error("Машина маршрута недоступна — пересоберите маршрут")
        setPhase("route")
        return
      }
      const driver = chosenDriver
      // Заказы сохраняются пакетом до расчёта, но отдельно от отправки рейса.
      // При последующей отмене подготовленные данные остаются.
      const prepare = await confirmDispatch({
        title: "Подготовить заказы к расчёту?",
        description:
          "Будут созданы недостающие заказы и сохранены введённые согласованные ставки, в том числе изменены ставки существующих заказов. Весь пакет сохраняется одной операцией. При отмене последующей отправки подготовленные заказы и ставки останутся. Рейс и назначение водителя пока не создаются.",
        confirmLabel: "Сохранить и рассчитать",
        cancelLabel: "Назад без сохранения",
      })
      if (!prepare) {
        setPhase("route")
        return
      }
      // Persist the uncertain marker before any server-side mutation.
      dispatchUncertainRef.current = true
      const snapshot = saveDraft(true)
      const synced = snapshot && remoteWriter.current ? await remoteWriter.current.enqueue(snapshot) : false
      if (!synced) {
        if (remoteProblem.current === "conflict") {
          toast.error(
            "Черновик изменился в другом окне. Обновите страницу и выберите нужную копию; заказы не менялись.",
            { duration: 9000 }
          )
          setPhase("route")
          return
        }
        const proceed = await confirmDispatch({
          title: "Черновик не сохранён на сервере",
          description:
            "Продолжить без серверной копии? При обрыве проверьте заказы и рейсы перед повтором на любом устройстве. Локальная копия может исчезнуть при закрытии вкладки.",
          confirmLabel: "Продолжить без копии",
          cancelLabel: "Вернуться",
        })
        if (!proceed) {
          setPhase("route")
          return
        }
      }
      if (!scope || currentScopeRef.current !== scope || draftDisabledRef.current) {
        toast.error("Учётная запись изменилась. Обновите страницу перед отправкой.")
        setPhase("route")
        return
      }
      if (route.returnBy && Date.parse(route.returnBy) <= Date.now()) {
        toast.error("Срок завершения уже прошёл. Измените его и пересоберите маршрут; заказы не изменены.")
        setPhase("route")
        return
      }
      preparationStarted = true

      const items = route.legs.map((leg) => {
        if (!leg.load.isOwnOrder) {
          const previous = preparedCaches[leg.load.id]
          return {
            source: "cache" as const,
            id: leg.load.id,
            agreedPrice: agreedPrices[leg.load.id],
            expectedCargo: {
              routeFrom: leg.load.fromCity,
              routeTo: leg.load.toCity,
              weight: leg.load.weightKg,
              volume: leg.load.volumeM3,
              truckType: leg.load.truckType ?? null,
              loadingDate: leg.load.loadingDate,
            },
            ...(previous ? { expectedOrderId: previous.id, previousAgreedPrice: previous.agreedPrice } : {}),
          }
        }
        const previous = ownOrdersState.data?.orders.find((order) => order.id === leg.load.id)
        return {
          source: "order" as const,
          id: leg.load.id,
          agreedPrice: agreedPrices[leg.load.id],
          expectedUpdatedAt: preparedVersions[leg.load.id] ?? previous?.updatedAt,
        }
      })
      if (items.some((item) => item.source === "order" && !item.expectedUpdatedAt)) {
        toast.error("Не удалось проверить версию заказа. Обновите список и пересоберите маршрут.")
        setPhase("route")
        return
      }
      const prepared = await apiSend<{
        success: boolean
        orders: Array<{ id: string; updatedAt: string }>
        warning?: string
      }>("/api/routes/prepare", "POST", { items })
      if (!prepared.ok || !prepared.data?.success || prepared.data.orders.length !== items.length) {
        toast.error(
          `${prepared.error ?? "Не удалось подготовить заказы"}. Проверьте заказы перед повтором; рейс пока не создан.`,
          { duration: 10000 }
        )
        setPhase("route")
        return
      }
      if (prepared.data.warning) toast.warning(prepared.data.warning)
      const orderIds = prepared.data.orders.map((order) => order.id)
      setPreparedCaches((previous) => ({
        ...previous,
        ...Object.fromEntries(
          items.flatMap((item, index) =>
            item.source === "cache"
              ? [[item.id, { id: prepared.data!.orders[index].id, agreedPrice: item.agreedPrice }]]
              : []
          )
        ),
      }))
      setPreparedVersions((previous) => ({
        ...previous,
        ...Object.fromEntries(
          items.flatMap((item, index) =>
            item.source === "order" ? [[item.id, prepared.data!.orders[index].updatedAt]] : []
          )
        ),
      }))

      const operations = assistantOperations(route, orderIds)
      if (!operations) {
        toast.error("Не удалось сопоставить грузы и порядок операций — рейс не создан")
        setPhase("route")
        return
      }
      const expectedPoints = assistantExpectedPoints(route, orderIds)
      if (!expectedPoints) {
        toast.error("В маршруте не хватает координат погрузки или выгрузки — пересоберите маршрут")
        setPhase("route")
        return
      }
      // Показываем новую оценку ПОСЛЕ ввода фактических ставок: она может
      // отличаться от первоначального предложения помощника.
      const quoteResult = await apiSend<{
        success?: boolean
        ok?: boolean
        error?: string
        plan?: { economics: ExpectedQuote; warnings: string[] }
        orderPlaces?: Record<string, { fromPoint: Point; toPoint: Point }>
      }>("/api/routes/estimate", "POST", {
        orderIds,
        vehicleId: vehicle.id,
        driverId: driver.id,
        operations,
        returnToBase: route.returnToStart ?? true,
        maxHours: route.maxHours,
        ...(route.returnBy ? { returnBy: route.returnBy } : {}),
        start: { label: route.startCity, point: route.startPoint },
        ...(route.returnPoint
          ? { destination: { label: route.returnCity ?? route.startCity, point: route.returnPoint } }
          : {}),
      })
      const quoteData = quoteResult.data
      if (!quoteResult.ok || !quoteData?.success || !quoteData.plan || !quoteData.orderPlaces) {
        toast.error(
          `${quoteResult.error ?? quoteData?.error ?? "Не удалось пересчитать рейс по согласованным ставкам"}. Заказы и ставки сохранены, рейс не создан.`,
          { duration: 10000 }
        )
        setPhase("route")
        return
      }
      if (!matchesExpectedPoints(expectedPoints, operations, quoteData.orderPlaces)) {
        toast.error(
          "Координаты точек изменились — пересоберите маршрут и проверьте адреса. Заказы и ставки сохранены, рейс не создан.",
          { duration: 10000 }
        )
        setPhase("route")
        return
      }
      const quote = expectedQuote(quoteData.plan.economics)
      const decision = await confirmDispatch({
        title: "Подтвердите отправку машины",
        description: `Водитель: ${driver.name}. Машина: ${vehicle.plate}. Доход ${formatMoney(quote.revenue)}, известные расходы ${formatMoney(quote.knownCostRub)}, остаток с учётом возврата ${formatMoney(quote.netCommittedRub)}. Расчёт: ${quote.status === "complete" ? "полный" : "предварительный или неполный"}. Ограничения дорог для грузовика и фактическое время отдыха водителя не проверены — проверьте отдельно. ${quoteData.plan.warnings.join(" ")}`,
        confirmLabel: "Создать и отправить рейс",
        cancelLabel: "Проверить ещё раз",
      })
      if (!decision) {
        toast.info("Рейс не создан. Подготовленные заказы и согласованные ставки сохранены.", { duration: 7000 })
        setPhase("route")
        return
      }
      // Сервер перепроверит условия и подтверждённые суммы перед созданием.
      if (!scope || currentScopeRef.current !== scope || draftDisabledRef.current) {
        toast.error("Учётная запись изменилась. Заказы могли сохраниться; проверьте их перед продолжением.", {
          duration: 10000,
        })
        setPhase("route")
        return
      }

      const created = await apiSend<{ route: { id: string } }>("/api/routes", "POST", {
        orderIds,
        vehicleId: vehicle?.id ?? null,
        driverId: driver?.id ?? null,
        name: `Маршрут: ${route.path.join(" → ")}`,
        manualRoute: {
          operations,
          expectedPoints,
          expectedQuote: quote,
          expectedWarnings: quoteData.plan.warnings,
          returnToBase: route.returnToStart ?? true,
          maxHours: route.maxHours,
          ...(route.returnBy ? { returnBy: route.returnBy } : {}),
          start: { label: route.startCity, point: route.startPoint },
          ...(route.returnPoint
            ? { destination: { label: route.returnCity ?? route.startCity, point: route.returnPoint } }
            : {}),
        },
      })
      if (created.ok && created.data?.route) {
        // Keep the local uncertain marker if server cleanup is not confirmed.
        // A stale server copy must never be mistaken for an uncreated trip.
        draftDisabledRef.current = true
        const cleared = remoteWriter.current ? await remoteWriter.current.enqueue(null) : false
        if (cleared) {
          try {
            if (draftKey) window.sessionStorage.removeItem(draftKey)
          } catch {
            /* uncertain copy is safe to retain */
          }
        } else {
          toast.warning(
            "Рейс создан, но очистка серверного черновика не подтверждена. При восстановлении проверьте список рейсов.",
            { duration: 12000 }
          )
        }
        toast.success("Рейс создан и отправлен выбранному водителю")
        router.push(`/lm/routes/${created.data.route.id}`)
      } else {
        toast.error(
          `${created.error ?? "Не удалось создать рейс"}. Заказы и ставки сохранены; проверьте список рейсов перед повтором.`,
          { duration: 10000 }
        )
        setPhase("route")
      }
    } catch {
      toast.error(
        preparationStarted
          ? "Операция прервана. Часть заказов или ставок могла сохраниться, а рейс мог быть создан. Проверьте заказы и список рейсов перед повтором."
          : "Не удалось подготовить отправку. Заказы не изменены.",
        { duration: 10000 }
      )
      setPhase("route")
    }
  }

  const unpricedBlock =
    !error &&
    !loading &&
    !draftToRestore &&
    !draftCorrupt &&
    !remoteCandidate &&
    phase !== "building" &&
    phase !== "sending" ? (
      <UnpricedLoads
        loads={loadsForScreen.filter(
          (load) => load.status === "new" && isFreshLoad(load) && loadPrice(load) <= 0 && !excludeIds.includes(load.id)
        )}
        agreedPrices={agreedPrices}
        calls={calls}
        phones={phones}
        contactBusy={contactBusy}
        onFetchPhone={(id) => void fetchPhone(id)}
        onSavePhone={(id, phone) => void fetchPhone(id, phone)}
        onAgree={(id) => markCall(id, "agreed")}
        onBuild={() => runBuild(startCity, keepRef.current, excludeRef.current, maxHours, true)}
      />
    ) : null

  function acceptRecalculatedPlan(plan: ServerPlan): boolean {
    if (!route) return false
    const next = routeFromRecalculatedPlan(plan, route, loadsForScreen)
    if (!next) return false
    setVariants((current) =>
      current.map((variant, index) =>
        index === variantIndex ? { ...variant, route: next, label: "Пересчитанный маршрут" } : variant
      )
    )
    setLogistActions([])
    return true
  }

  // ═══════════════ Экран ═══════════════
  return (
    <>
      <LogistHeader
        title="Сборка маршрута"
        subtitle="Грузы биржи → маршрут"
        back
        userName={user?.name}
        action={
          <button
            type="button"
            onClick={refreshAll}
            aria-label="Обновить"
            className="flex h-10 w-10 items-center justify-center rounded-full text-foreground/80 active:bg-secondary/60 disabled:opacity-50"
          >
            <RefreshCw className="h-5 w-5" />
          </button>
        }
      />
      <ManualImportPanel
        scope={user?.id && organization?.id ? `${user.id}:${organization.id}` : ""}
        onChange={setManualImports}
      />
      {!discoveryEnabled &&
        // prettier-ignore
        <label className="m-3 block text-sm"><input type="checkbox" checked={contactableFilter} onChange={event=>{cancelBuild();setEmptyReasons(null);setContactableFilter(event.target.checked)}} /> Только грузы с подтверждённым доступным контактом</label>}
      {emptyReasons && (
        <EmptyReasonsPanel
          reasons={emptyReasons}
          contactFilter={contactableFilter && !discoveryEnabled}
          onClear={() => {
            cancelBuild()
            setContactableFilter(false)
            setEmptyReasons(null)
          }}
        />
      )}
      {route && logistActions.some((action) => action.planId === route.id) && (
        <section className="m-3 rounded-lg border p-3" aria-label="Действия логиста">
          <h2 className="font-semibold">Действия логиста</h2>
          <ol>
            {logistActions
              .filter((action) => action.planId === route.id)
              .map((action, index) => (
                <li key={`${action.kind}:${action.orderId}:${index}`} className="mt-2 text-sm">
                  {action.what}
                  {action.orderId ? ` · ${action.orderId}` : ""}. Остаток:{" "}
                  {action.netIfDone === null ? "неизвестен" : `${action.netIfDone} ₽`}; при отказе:{" "}
                  {action.netIfRefused === null ? "альтернатива не найдена" : `${action.netIfRefused} ₽`}.
                  {action.alternativeOrderIds.length > 0 ? ` Замена: ${action.alternativeOrderIds.join(", ")}.` : ""}
                  {action.confirmedLegsRemaining.length > 0
                    ? ` Сохраняются подтверждённые плечи: ${action.confirmedLegsRemaining.join(", ")}.`
                    : ""}
                  {action.states.length > 0
                    ? ` Состояния: ${action.states.map((state) => ({ economic: "экономически интересный", contactable: "контактный", agreed: "согласованный", pickup_confirmed: "подтверждённый погрузкой" })[state]).join(", ")}.`
                    : ""}
                </li>
              ))}
          </ol>
          <p className="text-xs">Сравнение только уже построенных вариантов, не прогноз сделки.</p>
          <RecalculationPanel
            control={recalculate}
            onAccept={acceptRecalculatedPlan}
            title="Пересчёт в действиях логиста"
          />
        </section>
      )}
      {PRELIMINARY_MODE && process.env.NEXT_PUBLIC_ROUTE_ORG_CACHE_DISCOVERY === "1" && (
        <label className="block p-3">
          <input
            type="checkbox"
            checked={discoveryEnabled}
            onChange={(event) => setDiscoveryEnabled(event.target.checked)}
          />{" "}
          Искать продолжение среди подтверждённых наблюдений организации (только тестовая среда)
        </label>
      )}
      {PRELIMINARY_MODE && (
        <div role="status" className="p-3 bg-amber-100 text-amber-950">
          Предварительный маршрут. Необходимо подтвердить возможность погрузки. Для грузов с истёкшим или неизвестным
          TTL требуется обновление данных. Отправка недоступна.
        </div>
      )}
      <Dialog
        open={rateLoadId !== null}
        onOpenChange={(open) => {
          if (!open) setRateLoadId(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Согласованная ставка</DialogTitle>
            <DialogDescription>
              Введите сумму, которую подтвердил фрахтователь. Расчётная цена объявления не считается договорённостью.
            </DialogDescription>
          </DialogHeader>
          <label htmlFor="agreed-rate" className="text-sm font-medium">
            Сумма за рейс, ₽
          </label>
          <input
            id="agreed-rate"
            inputMode="numeric"
            type="text"
            value={rateInput}
            onChange={(event) => setRateInput(event.target.value)}
            className="min-h-[48px] w-full rounded-lg border border-border bg-background px-3 text-foreground"
            placeholder="Например, 120000"
          />
          <button
            type="button"
            onClick={confirmRate}
            className="min-h-[48px] rounded-lg bg-amber-500 px-4 font-semibold text-zinc-950"
          >
            Подтвердить договорённость
          </button>
        </DialogContent>
      </Dialog>

      <div className="lm-builder px-4 pt-4 pb-8 lg:px-6 lg:pt-5">
        <div className="mb-4">
          <BuilderModeTabs active="assistant" confirmLeave={phase !== "setup"} />
        </div>
        {phase === "setup" ? (
          <div className="assistant-intro">
            <p className="assistant-step-label">ПОМОЩНИК ПОДБОРА</p>
            <h2>Соберите рейс под вашу машину</h2>
            <p>Задайте точку старта, машину и срок. Затем проверьте предложенные грузы и согласуйте ставки.</p>
          </div>
        ) : phase === "route" && route ? (
          <div className="assistant-intro assistant-intro--result">
            <p className="assistant-step-label">РЕЗУЛЬТАТ ПОДБОРА</p>
            <h2>Проверьте маршрут</h2>
            <p>Это предварительный план: условия каждого груза нужно подтвердить.</p>
          </div>
        ) : null}
        {draftError ? (
          <p role="alert" className="mb-3 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm">
            {draftError}
          </p>
        ) : null}
        {remoteStatus === "error" || remoteStatus === "conflict" ? (
          <div role="alert" className="mb-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <p>
              {remoteMessage ?? "Серверный черновик недоступен."} Локальная копия, если доступна, остаётся в этой
              вкладке.
            </p>
            <button
              type="button"
              className="mt-2 min-h-[40px] underline"
              onClick={() => {
                if (
                  window.confirm(
                    "Обновить страницу? Убедитесь, что локальная копия доступна; если браузер запретил её сохранение, текущие изменения могут потеряться."
                  )
                )
                  window.location.reload()
              }}
            >
              Повторить проверку серверной копии
            </button>
          </div>
        ) : null}
        {remoteCandidate ? (
          <div
            className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
            role="region"
            aria-label="Серверный черновик"
          >
            <p className="font-semibold">Найден черновик на сервере</p>
            <p className="mt-1">
              Грузов в подборе: {remoteCandidate.keepIds.length}. Проверьте заказы и рейсы, затем пересоберите маршрут и
              подтвердите ставки заново. Это не бронь.
            </p>
            <p className="mt-1 text-xs">
              {observedAtText(remoteCandidate.savedAt).replace("Получен", "Черновик сохранён")}
            </p>
            {remoteCandidate.dispatchUncertain ? (
              <p className="mt-2 font-semibold">
                Предыдущая подготовка или отправка могла завершиться. Сначала проверьте заказы и список рейсов.
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={restoringDraft}
                onClick={() => void restoreDraft("server")}
                className="min-h-[44px] rounded-lg bg-amber-500 px-3 font-semibold text-zinc-950"
              >
                Восстановить с сервера
              </button>
              <button
                type="button"
                disabled={restoringDraft}
                onClick={() => void discardRemoteDraft()}
                className="min-h-[44px] rounded-lg border border-border px-3"
              >
                Удалить серверный черновик
              </button>
            </div>
          </div>
        ) : null}
        {draftToRestore || draftCorrupt ? (
          <div
            className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
            role="region"
            aria-label="Восстановление черновика"
          >
            <p className="font-semibold">
              {draftCorrupt ? "Черновик вкладки не удалось прочитать" : "Найден черновик этой вкладки"}
            </p>
            <p className="mt-1">
              {draftCorrupt
                ? "Он не будет перезаписан автоматически. Удалите его, если восстановить данные не требуется."
                : `Грузов в подборе: ${draftToRestore?.keepIds.length ?? 0}. Это не бронь и не сохранённые заказы. После восстановления постройте маршрут заново и проверьте договорённости.`}
            </p>
            {draftToRestore ? (
              <p className="mt-1 text-xs">
                {observedAtText(draftToRestore.savedAt).replace("Получен", "Черновик сохранён")}
              </p>
            ) : null}
            {draftToRestore?.dispatchUncertain ? (
              <p className="mt-2 font-semibold">
                Предыдущая подготовка или отправка могла завершиться. Сначала проверьте заказы и список рейсов.
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
              {draftToRestore ? (
                <button
                  type="button"
                  disabled={restoringDraft || remoteStatus === "loading"}
                  onClick={() => void restoreDraft("local")}
                  className="min-h-[44px] rounded-lg bg-amber-500 px-3 font-semibold text-zinc-950"
                >
                  {restoringDraft ? "Проверяем…" : "Восстановить черновик"}
                </button>
              ) : null}
              <button
                type="button"
                disabled={restoringDraft}
                onClick={discardDraft}
                className="min-h-[44px] rounded-lg border border-border px-3"
              >
                Удалить черновик вкладки
              </button>
            </div>
          </div>
        ) : null}
        {recoveredNotice ? (
          <p className="mb-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            Черновик восстановлен. Пересоберите маршрут, проверьте наличие грузов и заново подтвердите каждую ставку;
            старые отметки не считаются подтверждением.
          </p>
        ) : null}
        {!draftToRestore && !remoteCandidate && draftKey && (keepIds.length > 0 || excludeIds.length > 0) ? (
          <p className="mb-3 text-xs text-muted-foreground">
            {remoteStatus === "saved"
              ? localDraftAvailable
                ? "Черновик сохранён на сервере и в этой вкладке; это не сохранённые заказы."
                : "Черновик сохранён на сервере, локальная копия недоступна; это не сохранённые заказы."
              : remoteStatus === "saving"
                ? "Сохраняем черновик на сервере…"
                : "Серверная копия не подтверждена; проверьте сообщение выше."}
          </p>
        ) : null}
        {scope && draftKey && scope !== draftKey ? null : remoteStatus === "loading" && scope ? (
          <ListSkeleton rows={3} />
        ) : draftToRestore || draftCorrupt || remoteCandidate ? null : error ? (
          <ErrorState
            message={error}
            onRetry={() => {
              loadsState.reload()
              wideLoadsState.reload()
              vehiclesState.reload()
            }}
          />
        ) : loading ? (
          <ListSkeleton rows={3} />
        ) : phase === "setup" ? (
          <SetupPhase
            startCity={startCity}
            setStartCity={(value) => {
              setStartCity(value)
              window.localStorage.setItem(START_CITY_KEY, value)
            }}
            returnCity={returnCity}
            setReturnCity={setReturnCity}
            returnBy={returnBy}
            setReturnBy={setReturnBy}
            topFromCities={topFromCities}
            nearestLoads={nearestLoads}
            baseCity={baseCity}
            baseRegionName={baseRegionName}
            regionEmpty={baseRegionName !== null && regionLoads.length === 0}
            onHarvestRegion={() => void runHarvest()}
            harvestBusy={searchBusy}
            vehicles={freeVehicles}
            allVehiclesBusy={freeVehicles.length === 0 && vehicles.length > 0}
            vehicleId={vehicleId}
            // Через pickVehicle: ref выбирает машину сразу, и первая сборка
            // идёт по ней, а не по пустому значению
            setVehicleId={(id) => pickVehicle(id)}
            drivers={drivers}
            usableLoadsCount={usableLoads.length}
            fitLoads={loadsWithPoints.length > 0 ? loadsWithPoints : loads}
            detourKm={detourKm}
            setDetourKm={setDetourKm}
            startRadiusKm={startRadiusKm}
            setStartRadiusKm={setStartRadiusKm}
            maxHours={maxHours}
            setMaxHours={setMaxHours}
            pointsLoading={pointsLoading}
            noStartPoint={cityPoints !== null && startCity.trim().length > 0 && !startPoint}
            onBuild={() => runBuild(startCity, keepIds, excludeIds, maxHours)}
            onBuildFrom={(load) => runBuild(startCity, [load.id], excludeIds, maxHours, true)}
            onBuildOnly={(load) => runBuild(startCity, [load.id], excludeIds, maxHours, true, [], false, load.id)}
            sourceNote={loadsState.data?.source?.note ?? null}
            unpricedBlock={unpricedBlock}
            searchProps={{
              from: searchFrom,
              setFrom: setSearchFrom,
              to: searchTo,
              setTo: setSearchTo,
              radius: searchRadius,
              setRadius: setSearchRadius,
              busy: searchBusy,
              result: searchResult,
              onSearch: () => void runLiveSearch(),
              source: searchSource,
              setSource: setSearchSource,
              onHarvest: () => void runHarvest(),
              baseCity,
            }}
          />
        ) : phase === "building" ? (
          <BuildingPhase step={buildStep} waitingPoints={waitingPoints} />
        ) : variants.length > 0 && route ? (
          <>
            {rebuilding ? (
              <div className="mb-3 flex items-center gap-2 rounded-xl border border-border bg-card/60 px-3 py-2 text-[12.5px] text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Пересобираю маршрут…
              </div>
            ) : null}
            <RecalculationPanel control={recalculate} onAccept={acceptRecalculatedPlan} title="Пересчёт маршрута" />
            <RoutePhase
              key={`${user?.id ?? ""}:${organization?.id ?? ""}`}
              accessScope={scope ?? ""}
              route={route}
              unpricedBlock={unpricedBlock}
              calls={calls}
              agreedPrices={agreedPrices}
              drivers={drivers}
              selectedDriverId={selectedDriverId}
              onSelectDriver={setSelectedDriverId}
              phones={effectivePhones}
              contactBusy={contactBusy}
              contactErrors={contactErrors}
              rebuilding={rebuilding}
              onFetchPhone={(loadId) => void fetchPhone(loadId)}
              onSavePhone={(loadId, phone) => void fetchPhone(loadId, phone)}
              keepIds={keepIds}
              onCall={markCall}
              onRemove={removeLoad}
              onRebuild={() => {
                runBuild(
                  startCity,
                  keepRef.current,
                  excludeRef.current,
                  route?.maxHours ?? maxHours,
                  true,
                  [],
                  route?.returnToStart === false
                )
              }}
              onBack={() => {
                cancelBuild()
                setPhase("setup")
              }}
              onSend={() => void sendRoute()}
              sending={phase === "sending"}
              variants={variants}
              activeVariant={variantIndex}
              onSelectVariant={selectVariant}
              contactCandidates={loadsForScreen.filter((load) => !excludeIds.includes(load.id))}
              loadsScanned={loads.length}
              loadsTotal={loadsState.data?.total ?? loads.length}
              extendNote={extendNote}
              fuelNote={fuelNote}
              onMoreHours={(hours) => {
                setMaxHours(hours)
                runBuild(startCity, keepIds, excludeIds, hours, true, [], route.returnToStart === false)
              }}
            />
          </>
        ) : (
          <FailedPhase
            failure={buildFailure}
            suggestedContacts={suggestedContacts}
            phones={phones}
            contactBusy={contactBusy}
            onFetchPhone={(id) => void fetchPhone(id)}
            onSavePhone={(id, phone) => void fetchPhone(id, phone)}
            onRetry={() => runBuild(startCity, keepRef.current, excludeRef.current, maxHours, true)}
            startCity={cityOfAddress(startCity) || startCity}
            loads={loadsForScreen}
            // Только свободные: предлагать «собрать на А421ВС750», которая уже
            // в рейсе, — совет, который нельзя выполнить
            vehicles={freeVehicles}
            startRadiusKm={startRadiusKm}
            startPoint={startPoint}
            maxHours={maxHours}
            sourceNote={loadsState.data?.source?.note ?? null}
            fuelPrice={fuelPrice}
            operatingCostPerKm={operatingCostPerKm}
            onMoreHours={() => {
              const longer = nextHoursStep(maxHours)
              setMaxHours(longer)
              runBuild(startCity, keepIds, excludeIds, longer, true)
            }}
            onOneWay={() => runBuild(startCity, keepIds, excludeIds, maxHours, true, [], true)}
            onWiderRadius={() => void widenRadius()}
            radiusBusy={radiusBusy}
            radiusNote={radiusNote}
            onPickCity={(city) => {
              setStartCity(city)
              window.localStorage.setItem(START_CITY_KEY, city)
              runBuild(city, keepIds, excludeIds, maxHours, true)
            }}
            onOtherCity={() => {
              cancelBuild()
              setPhase("setup")
            }}
            onRefresh={() => void refreshLoadsNow()}
            expiredCount={expiredLoads}
            onAllowBody={allowBodyMismatch}
            vehicleId={vehicleId}
            onPickVehicle={(id) => {
              pickVehicle(id)
              runBuild(startCity, keepIds, excludeIds, maxHours, true)
            }}
          />
        )}
        {!route && phase === "route" && commercialResult ? (
          <Card className="mt-3 p-4 text-sm">
            <p className="font-semibold">Возможности улучшить маршрут</p>
            <p>{commercialResult.reason ?? "Нет допустимого базового варианта для сравнения."}</p>
            {commercialResult.available.map((item) => (
              <p key={`${item.identity.kind}:${item.identity.internalId}`}>
                {item.from} → {item.to}: ставка требует уточнения.
              </p>
            ))}
            {commercialResult.incomplete ? <p>Проверка неполная: оставшиеся грузы не оценены.</p> : null}
          </Card>
        ) : null}
        {!route && phase === "route" ? unpricedBlock : null}
        <section aria-label="Обновление и диагностика грузов" className="m-3 rounded-lg border p-3 text-sm">
          <p>
            {freshnessMinutes === null ? "Время обновления неизвестно" : `Обновлено ${freshnessMinutes} мин. назад`}
            {" · "}
            <button type="button" className="underline" disabled={refreshBusy} onClick={() => void refreshLoadsNow()}>
              {refreshBusy ? "Обновляем…" : "Обновить"}
            </button>
          </p>
          <details className="mt-2">
            <summary className="cursor-pointer font-semibold">Служебное</summary>
            {loadsState.data?.scanDiagnostics ? (
              <p>
                Последняя попытка: {new Date(loadsState.data.scanDiagnostics.at).toLocaleString("ru-RU")} —{" "}
                {
                  { complete: "завершена", partial: "неполная", failed: "ошибка" }[
                    loadsState.data.scanDiagnostics.summary.status
                  ]
                }
                . Площадки: {loadsState.data.scanDiagnostics.summary.boards ?? "нет сведений"} (
                {
                  {
                    responded: "ответили",
                    unavailable: "недоступны",
                    not_checked: "не опрашивались",
                    unknown: "нет сведений",
                  }[loadsState.data.scanDiagnostics.summary.boardsState]
                }
                ); поиск сайта: {loadsState.data.scanDiagnostics.summary.exchange ?? "нет сведений"} (
                {
                  {
                    responded: "ответил",
                    unavailable: "недоступен",
                    not_checked: "не опрашивался",
                    unknown: "нет сведений",
                  }[loadsState.data.scanDiagnostics.summary.exchangeState]
                }
                ); добавлено: {loadsState.data.scanDiagnostics.summary.added ?? "нет сведений"}; обновлено:{" "}
                {loadsState.data.scanDiagnostics.summary.updated ?? "нет сведений"}.
                {loadsState.data.scanDiagnostics.summary.reason &&
                  ` Причина: ${{ auth: "доступ отклонён", rate: "ограничение запросов", captcha: "требуется проверка", disabled: "источник отключён", other: "ошибка сбора" }[loadsState.data.scanDiagnostics.summary.reason]}.`}
              </p>
            ) : (
              <p>
                {loadsState.data?.diagnosticsAvailable === false
                  ? "История обновления недоступна."
                  : "Истории обновлений пока нет."}
              </p>
            )}
            {loadsState.data?.scanDiagnostics?.summary.sourceStats && (
              <div>
                {(
                  [
                    ["Площадки", loadsState.data.scanDiagnostics.summary.sourceStats.boards],
                    ["Поиск сайта", loadsState.data.scanDiagnostics.summary.sourceStats.exchange],
                  ] as const
                ).map(([label, stat]) => (
                  <p key={label}>
                    {label}: вызовов {stat.calls ?? "неизвестно"}; получено после разбора{" "}
                    {stat.received ?? "неизвестно"}; вне региона {stat.outsideRegion ?? "неизвестно"}; без ID{" "}
                    {stat.missingIdentity ?? "неизвестно"}; повторы {stat.repeatedIdentity ?? "неизвестно"}; фильтр{" "}
                    {stat.filtered ?? "неизвестно"}; записано {stat.written ?? "неизвестно"}; ошибка{" "}
                    {stat.errorCode ?? "не указана"}.
                  </p>
                ))}
                <p className="text-xs">
                  Вызовы площадок показаны без внутренних повторов. Поиск сайта — после разбора страниц; неизвестные
                  значения не равны нулю.
                </p>
              </div>
            )}
            <p>
              {loadsState.data?.scheduledBoardsAt
                ? `Последний подтверждённый плановый сбор площадок: ${new Date(loadsState.data.scheduledBoardsAt).toLocaleString("ru-RU")}. Будущие запуски не подтверждены.`
                : "Нет подтверждения планового сбора: он мог ещё не запускаться или быть не настроен."}
            </p>
            {loadsState.data?.webapiEnabled === false && (
              <p>Поиск сайта ATI отключён; официальные площадки доступны отдельно.</p>
            )}
            <p className="text-xs">
              Поиск сайта ATI не имеет подтверждённого ATI статуса доступа. Источники могут отвечать неполно.
            </p>
            <button
              type="button"
              className="mr-3 underline"
              disabled={refreshBusy}
              onClick={() => void refreshLoadsNow()}
            >
              {refreshBusy ? "Обновляем…" : "Обновить грузы"}
            </button>
            <button type="button" className="underline" onClick={() => void copyDiagnostics()}>
              Скопировать отчёт
            </button>
            {manualReport !== null && (
              <label className="block mt-2">
                Отчёт для ручного выделения
                <textarea
                  aria-label="Текст отчёта для ручного копирования"
                  className="w-full border p-2"
                  rows={8}
                  readOnly
                  value={manualReport}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
            )}
            {refreshMessage && <p role="status">{refreshMessage}</p>}
            {buildDiagnostics && (
              <p>
                Последняя сборка: в кеше {buildDiagnostics.cache ?? "неизвестно"}, загружено {buildDiagnostics.loaded},
                пул {buildDiagnostics.pool}, отправлено {buildDiagnostics.selected ?? "неизвестно"}, вариантов{" "}
                {buildDiagnostics.variants}. Причины ниже могут быть неполными.
              </p>
            )}
          </details>
        </section>
      </div>
    </>
  )
}

/** Грузы без ставки доступны для звонка до построения маршрута. */
function UnpricedLoads({
  loads,
  agreedPrices,
  calls,
  phones,
  contactBusy,
  onFetchPhone,
  onSavePhone,
  onAgree,
  onBuild,
}: {
  loads: BuilderLoad[]
  agreedPrices: Record<string, number>
  calls: Record<string, CallStatus>
  phones: Record<string, string>
  contactBusy: string | null
  onFetchPhone: (id: string) => void
  onSavePhone: (id: string, phone: string) => void
  onAgree: (id: string) => void
  onBuild: () => void
}) {
  const [visible, setVisible] = useState(6)
  const [manualPhones, setManualPhones] = useState<Record<string, string>>({})
  if (loads.length === 0) return null
  const agreed = loads.some((load) => calls[load.id] === "agreed" && agreedPrices[load.id] > 0)
  return (
    <details className="mb-4 rounded-xl border border-amber-500/35 bg-card">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Грузы без ставки · {loads.length}</summary>
      <div className="space-y-2 border-t border-border p-3">
        <p className="text-sm text-muted-foreground">
          Без согласованной цены груз не участвует в расчёте. Уточните сумму у фрахтователя, затем пересоберите маршрут.
          Подходящая машина и сроки проверяются при сборке.
        </p>
        {loads.slice(0, visible).map((load) => {
          const phone = telHref(phones[load.id] ?? load.contactPhone)
          return (
            <div key={load.id} className="min-w-0 rounded-lg border border-border p-3 text-sm [overflow-wrap:anywhere]">
              <p className="font-medium">
                {shortCity(load.fromCity)} → {shortCity(load.toCity)} {load.manualImport && <span>· Свой заказ</span>}
              </p>
              <p className="mt-1 text-muted-foreground">
                {load.firmName || "Фрахтователь не указан"}
                {load.loadingDate ? ` · загрузка ${formatDateShort(String(load.loadingDate))}` : ""} ·{" "}
                {agreedPrices[load.id] > 0
                  ? `${calls[load.id] === "agreed" ? "согласовано" : "сохранено, уточните"} ${formatMoney(agreedPrices[load.id])}`
                  : load.priceStatus === "ESTIMATED"
                    ? "ставка оценочная — нужно согласовать"
                    : "ставка не указана"}
              </p>
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
                {[
                  ["Груз", load.cargoType || "не указан"],
                  ["Вес", load.weightKg ? formatWeightKg(load.weightKg) : "не указан"],
                  ["Объём", load.volumeM3 ? `${load.volumeM3} м³` : "не указан"],
                  ["Кузов", load.truckType || "не указан"],
                  ["Расстояние ATI", load.distanceKm ? `${load.distanceKm} км` : "не указано"],
                  ["Загрузка", load.loadingDate ? formatDateShort(String(load.loadingDate)) : "не указана"],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-xs text-muted-foreground">
                {observedAtText(load.scannedAt)} · наличие и условия уточните у фрахтователя.
              </p>
              <div className="mt-2 rounded-lg bg-amber-500/10 p-2 text-xs">
                {load.priceDisplay && !load.priceDisplay.confirmed && load.priceDisplay.hasAmount ? (
                  <>
                    <p className="font-semibold">Ориентир: {load.priceDisplay.headline} — не подтверждён</p>
                    <p>{load.priceDisplay.statusLabel}</p>
                    <details className="mt-1">
                      <summary className="cursor-pointer underline">Основание оценки</summary>
                      <ul className="mt-1 list-disc pl-4">
                        {load.priceDisplay.details.map((detail, index) => (
                          <li key={index}>{detail}</li>
                        ))}
                      </ul>
                    </details>
                  </>
                ) : (
                  <p>Ориентир не получен: оценка недоступна или данных недостаточно.</p>
                )}
                <p className="mt-1">Оценка не входит в подтверждённую выручку. Ставку согласуйте отдельно.</p>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {load.manualImport ? null : phone ? (
                  <a
                    href={phone}
                    className="inline-flex min-h-[40px] items-center rounded-lg border border-border px-3"
                  >
                    Позвонить
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => onFetchPhone(load.id)}
                    disabled={contactBusy !== null}
                    className="min-h-[40px] rounded-lg border border-border px-3 disabled:opacity-50"
                  >
                    {contactBusy === load.id ? "Получаем…" : "Контакты"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onAgree(load.id)}
                  className="min-h-[40px] rounded-lg border border-border px-3"
                >
                  Ввести согласованную ставку
                </button>
              </div>
              {load.firmUrl ? (
                <a
                  href={load.firmUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-block underline"
                >
                  Открыть фирму в ATI
                </a>
              ) : null}
              {!load.manualImport && !phone ? (
                <details className="mt-2">
                  <summary className="cursor-pointer text-muted-foreground underline">Ввести телефон вручную</summary>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <input
                      aria-label={`Телефон ${load.firmName || "фрахтователя"}`}
                      type="tel"
                      value={manualPhones[load.id] ?? ""}
                      onChange={(event) => setManualPhones((prev) => ({ ...prev, [load.id]: event.target.value }))}
                      placeholder="+7 900 000-00-00"
                      className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-border bg-background px-3"
                    />
                    <button
                      type="button"
                      onClick={() => onSavePhone(load.id, manualPhones[load.id] ?? "")}
                      disabled={contactBusy !== null}
                      className="min-h-[40px] rounded-lg border border-border px-3 disabled:opacity-50"
                    >
                      Сохранить
                    </button>
                  </div>
                </details>
              ) : null}
            </div>
          )
        })}
        {visible < loads.length ? (
          <button
            type="button"
            onClick={() => setVisible((count) => count + 6)}
            className="min-h-[40px] rounded-lg border border-border px-3 text-sm"
          >
            Показать ещё
          </button>
        ) : null}
        {agreed ? (
          <button
            type="button"
            onClick={onBuild}
            className="min-h-[44px] rounded-lg bg-amber-500 px-4 text-sm font-semibold text-zinc-950"
          >
            Построить с согласованными ставками
          </button>
        ) : null}
      </div>
    </details>
  )
}

// ---------------------------------------------------------------------------
// Шаг 1. Куда едем
// ---------------------------------------------------------------------------

/**
 * Откуда берём грузы — честная подпись.
 *
 * Логист сравнивает программу с сайтом ATI, где видны все грузы биржи.
 * API ATI.SU отдаёт только грузы площадок организации, и это не наша
 * прихоть — молчать об этом нельзя, иначе «программа не работает».
 */
function SourceNoteCard({ note, loadsCount }: { note: string | null; loadsCount: number }) {
  if (!note) return null
  return (
    <Card>
      <div className="flex items-start gap-2">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-foreground">Откуда берём грузы</p>
          <p className="mt-1 text-[12px] leading-snug text-muted-foreground">{note}</p>
          <p className="mt-1.5 text-[12px] text-muted-foreground">
            Доступно в загруженном списке помощника: {loadsCount} грузов. Это не все грузы ATI.
          </p>
        </div>
      </div>
    </Card>
  )
}

/**
 * Живой поиск по бирже — те же поля, что на сайте ATI.
 *
 * Помощник строит маршрут из накопленной биржи, но если грузов из твоего
 * города в ней нет, тупик недопустим: здесь можно спросить биржу прямо
 * сейчас — «Откуда», «Куда», радиус. Найденные грузы ложатся в кэш, и
 * помощник сразу строит из них.
 */
function LiveSearchCard({
  from,
  setFrom,
  to,
  setTo,
  radius,
  setRadius,
  busy,
  result,
  onSearch,
  defaultFrom,
  source,
  setSource,
  onHarvest,
  baseCity,
}: {
  from: string
  setFrom: (value: string) => void
  to: string
  setTo: (value: string) => void
  radius: number
  setRadius: (value: number) => void
  busy: boolean
  result: {
    found: number
    byCity: number
    byRadius: number
    warning: string | null
    bySource?: { boards: number; exchange: number }
    totalItems?: number
  } | null
  onSearch: () => void
  defaultFrom: string
  /** Где искать: площадки организации, общая биржа или оба источника */
  source: "boards" | "exchange" | "both"
  setSource: (value: "boards" | "exchange" | "both") => void
  /** Вытянуть биржу региона к себе в базу (общая биржа, несколько страниц) */
  onHarvest: () => void
  /** База своей организации: от неё собирается регион */
  baseCity: string
}) {
  // Свёрнуто по умолчанию: помощник — про сборку маршрута, а поиск нужен,
  // когда грузов из своего города в бирже не нашлось.
  const [open, setOpen] = useState(false)

  return (
    <Card>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-[40px] w-full items-center justify-between gap-2 text-left active:opacity-70"
      >
        <span className="flex min-w-0 flex-1 items-start gap-2">
          <Search className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium text-foreground">Поиск на бирже ATI</span>
            <span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground">
              Как на сайте: город и радиус. Оба поля необязательны — можно искать только «Куда».
            </span>
          </span>
        </span>
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
      </button>

      {open ? (
        <div className="mt-3 space-y-2.5 border-t border-border pt-3">
          <label className="block">
            <span className="text-[12px] text-muted-foreground">Откуда (по умолчанию — ваша база)</span>
            <div className="mt-1 flex items-center gap-2 rounded-xl border border-border bg-background px-3">
              <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
              <input
                value={from}
                onChange={(event) => setFrom(event.target.value)}
                placeholder="Город или адрес базы"
                className="h-11 min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground/70"
              />
            </div>
          </label>

          <label className="block">
            <span className="text-[12px] text-muted-foreground">Куда</span>
            <div className="mt-1 flex items-center gap-2 rounded-xl border border-border bg-background px-3">
              <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
              <input
                value={to}
                onChange={(event) => setTo(event.target.value)}
                placeholder="Город, откуда едем"
                className="h-11 min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground/70"
              />
            </div>
          </label>

          <div>
            <span className="text-[12px] text-muted-foreground">Радиус, км</span>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {[50, 100, 200, 300, 500].map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setRadius(value)}
                  className={`min-h-[34px] rounded-md border px-3 text-[12.5px] active:opacity-70 ${
                    radius === value
                      ? "border-primary/40 bg-primary/15 text-amber-400"
                      : "border-border text-foreground/90"
                  }`}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="text-[12px] text-muted-foreground">Где искать</span>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {(
                [
                  ["both", "Всё"],
                  ["boards", "Площадки"],
                  ["exchange", "Общая биржа"],
                ] as Array<["boards" | "exchange" | "both", string]>
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setSource(value)}
                  className={`min-h-[34px] rounded-md border px-3 text-[12.5px] active:opacity-70 ${
                    source === value
                      ? "border-primary/40 bg-primary/15 text-amber-400"
                      : "border-border text-foreground/90"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11.5px] leading-snug text-muted-foreground">
              «Площадки» — официальный API ATI: грузы организаций, где мы участник. «Общая биржа» — поиск сайта
              loads.ati.su; доступ и полнота результатов не гарантированы. «Всё» — оба источника.
            </p>
          </div>

          <p className="mt-2 text-[11.5px] leading-snug text-muted-foreground">
            Сбор региона ищет вокруг {from.trim() || defaultFrom.trim() || baseCity.trim() || "указанной точки старта"}.
            Это запрос страниц общей биржи, а не подтверждение, что найденные грузы свободны.
          </p>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onSearch}
              disabled={busy}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 text-[14px] font-medium text-zinc-950 active:opacity-80 disabled:opacity-50"
            >
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Ищу…
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" />
                  Искать
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onHarvest}
              disabled={busy}
              title="Вытянуть грузы общей биржи вокруг вашей базы к себе в базу"
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border px-3 text-[13px] text-foreground active:opacity-70 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              Собрать регион
            </button>
          </div>

          {result ? (
            <div className="rounded-xl border border-border bg-secondary/30 px-3 py-2.5">
              {result.found > 0 ? (
                <>
                  <p className="text-[12.5px] leading-snug text-foreground">
                    Найдено грузов: <b>{result.found}</b>. Они уже в бирже помощника — стройте маршрут.
                  </p>
                  {result.bySource ? (
                    <p className="mt-1 text-[12px] leading-snug text-muted-foreground">
                      С площадок: {result.bySource.boards} · с общей биржи: {result.bySource.exchange}
                      {result.totalItems ? ` · всего по фильтру биржа обещает ${result.totalItems}` : ""}
                    </p>
                  ) : (
                    <p className="mt-1 text-[12px] leading-snug text-muted-foreground">
                      По городу: {result.byCity} · по радиусу: {result.byRadius}
                      {result.totalItems ? ` · всего по фильтру ${result.totalItems}` : ""}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-[12.5px] leading-snug text-foreground">
                  На площадках организации таких грузов нет. Попробуйте увеличить радиус или убрать один из городов.
                </p>
              )}
              {result.warning ? (
                <p className="mt-1 text-[12px] leading-snug text-muted-foreground">{result.warning}</p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </Card>
  )
}

function SetupPhase({
  startCity,
  setStartCity,
  returnCity,
  setReturnCity,
  returnBy,
  setReturnBy,
  topFromCities,
  nearestLoads,
  baseCity,
  baseRegionName,
  regionEmpty,
  onHarvestRegion,
  harvestBusy,
  vehicles,
  allVehiclesBusy,
  vehicleId,
  setVehicleId,
  drivers,
  usableLoadsCount,
  fitLoads,
  detourKm,
  setDetourKm,
  startRadiusKm,
  setStartRadiusKm,
  maxHours,
  setMaxHours,
  pointsLoading,
  noStartPoint,
  onBuild,
  onBuildFrom,
  onBuildOnly,
  sourceNote,
  unpricedBlock,
  searchProps,
}: {
  startCity: string
  setStartCity: (value: string) => void
  returnCity: string
  setReturnCity: (value: string) => void
  returnBy: string
  setReturnBy: (value: string) => void
  topFromCities: Array<{ city: string; count: number; km: number | null }>
  /** Ближайшие к базе грузы — «заказы», которые видит пользователь */
  nearestLoads: Array<{ load: BuilderLoad; km: number | null }>
  /** База своей организации из настроек автопарка */
  baseCity: string
  /** Регион базы — из него берём грузы */
  baseRegionName: string | null
  /** В своём регионе грузов нет — надо собрать */
  regionEmpty: boolean
  /** Собрать биржу региона к себе в базу */
  onHarvestRegion: () => void
  harvestBusy: boolean
  vehicles: BuilderVehicle[]
  allVehiclesBusy: boolean
  vehicleId: string
  setVehicleId: (value: string) => void
  drivers: MobileDriver[]
  usableLoadsCount: number
  /** Пул грузов «как есть» — по нему считаем, что влезет в выбранную машину */
  fitLoads: BuilderLoad[]
  detourKm: number
  setDetourKm: (value: number) => void
  /** Радиус поиска первого груза от базы, км */
  startRadiusKm: number
  setStartRadiusKm: (value: number) => void
  /** Длина маршрута по времени: лимит часов в пути */
  maxHours: number
  setMaxHours: (value: number) => void
  /** Точки городов ещё считаются — «по пути» пока не работает */
  pointsLoading: boolean
  /** Для выбранного города нет координат — только точное совпадение городов */
  noStartPoint: boolean
  onBuild: () => void
  /** Собрать маршрут, поставив этот груз первым */
  onBuildFrom: (load: BuilderLoad) => void
  /** Собрать один рейс из этого груза, без цепочки и без обратки */
  onBuildOnly: (load: BuilderLoad) => void
  /** Честная подпись об источнике грузов (площадки ATI организации) */
  sourceNote: string | null
  unpricedBlock: ReactNode
  /** Живой поиск по бирже — те же поля, что на сайте ATI */
  searchProps: {
    from: string
    setFrom: (value: string) => void
    to: string
    setTo: (value: string) => void
    radius: number
    setRadius: (value: number) => void
    busy: boolean
    result: {
      found: number
      byCity: number
      byRadius: number
      warning: string | null
      bySource?: { boards: number; exchange: number }
      totalItems?: number
    } | null
    onSearch: () => void
    /** Где искать: площадки организации, общая биржа или оба источника */
    source: "boards" | "exchange" | "both"
    setSource: (value: "boards" | "exchange" | "both") => void
    /** Вытянуть биржу региона к себе в базу */
    onHarvest: () => void
    /** База своей организации: от неё собирается регион */
    baseCity: string
  }
}) {
  const selected = vehicleId ? (vehicles.find((vehicle) => vehicle.id === vehicleId) ?? null) : (vehicles[0] ?? null)
  // Какой груз открыт в карточке: нажатие на строку в списке биржи.
  const [sheetLoad, setSheetLoad] = useState<{ load: BuilderLoad; km: number | null } | null>(null)
  const driver = selected ? (drivers.find((item) => item.vehicleId === selected.id) ?? null) : null
  // Радиусы — редкость: свёрнуты, чтобы первый экран был «город → машина → ехать»
  const [advancedOpen, setAdvancedOpen] = useState(false)

  const body = (
    <div className="assistant-setup">
      <div className="assistant-setup-main">
        {/* Откуда едем */}
        <Card className="assistant-panel assistant-setup-route">
          <div className="mb-5 flex items-start gap-3">
            <span className="assistant-section-icon">
              <MapPin className="h-4 w-4" />
            </span>
            <div>
              <p className="assistant-step-label">01 / ТОЧКИ</p>
              <h2 className="assistant-section-title">Откуда и куда</h2>
              <p className="assistant-section-subtitle">Укажите, где машина начнёт и закончит рейс</p>
            </div>
          </div>
          <label htmlFor="route-start-city" className="block text-[13px] font-medium text-foreground">
            Адрес или город старта
          </label>
          <div className="mt-2 flex items-center gap-2 rounded-xl border border-border bg-background px-3">
            <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
            <input
              id="route-start-city"
              value={startCity}
              onChange={(event) => setStartCity(event.target.value)}
              placeholder="Город, откуда едем"
              className="h-12 min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground/70"
            />
          </div>

          {/* База СВОЕЙ организации. У каждой компании адрес свой, и маршрут
            обязан начинаться от её стоянки, а не от города по умолчанию. */}
          {baseCity.trim() ? (
            <p className="mt-2 flex items-start gap-1.5 text-[12px] leading-snug text-muted-foreground">
              <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                База из настроек: <span className="text-foreground">{baseCity.trim()}</span>
              </span>
            </p>
          ) : (
            <p className="mt-2 text-[12px] leading-snug text-muted-foreground">
              Адрес базы не указан в настройках автопарка — помощник строит от введённого города.
            </p>
          )}

          {baseCity.trim() && startCity.trim() !== baseCity.trim() ? (
            <button
              type="button"
              onClick={() => setStartCity(baseCity)}
              className="mt-2 min-h-[40px] text-sm underline"
            >
              Стартовать с базы
            </button>
          ) : null}
          <details className="mt-2 text-[12px] leading-snug text-muted-foreground">
            <summary className="cursor-pointer underline">Старт от водителя или после выгрузки</summary>
            <p className="mt-2">
              Укажите проверенный адрес вручную: GPS может устареть, а будущая выгрузка — измениться. Автоматически
              положение и будущее место освобождения не подставляются.
            </p>
          </details>
          <label className="mt-4 block text-[13px] font-medium text-foreground" htmlFor="route-return-city">
            Куда вернуть машину
          </label>
          <input
            id="route-return-city"
            maxLength={200}
            value={returnCity}
            onChange={(event) => setReturnCity(event.target.value)}
            placeholder={startCity.trim() ? `Как старт: ${startCity}` : "Как точка старта"}
            className="mt-2 h-12 w-full rounded-xl border border-border bg-background px-3 text-[15px]"
          />
          <p className="mt-1 text-[12px] text-muted-foreground">
            Пустое поле означает возврат к старту. Время и расходы учитываются.
          </p>
          {baseCity.trim() &&
          (startCity.trim() !== baseCity.trim() || returnCity.trim()) &&
          returnCity.trim() !== baseCity.trim() ? (
            <button
              type="button"
              onClick={() => setReturnCity(baseCity)}
              className="mt-2 min-h-[40px] text-sm underline"
            >
              Вернуть на базу: {baseCity}
            </button>
          ) : null}

          {pointsLoading ? (
            <p className="mt-2 text-[12px] text-muted-foreground">Считаю расстояния между городами биржи…</p>
          ) : noStartPoint ? (
            <p className="mt-2 text-[12px] leading-snug text-muted-foreground">
              Нет координат выбранной точки старта. Укажите город из справочника или полный адрес с номером дома —
              помощник попробует определить его координаты при построении.
            </p>
          ) : null}

          {topFromCities.length > 0 ? (
            <details className="mt-4 border-t border-border/70 pt-3">
              <summary className="cursor-pointer text-[12px] text-muted-foreground">Города с грузами рядом</summary>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {topFromCities.map((row) => (
                  <button
                    key={row.city}
                    type="button"
                    onClick={() => setStartCity(row.city)}
                    className={`min-h-[34px] rounded-md border px-3 text-[12.5px] active:opacity-70 ${
                      startCity === row.city
                        ? "border-primary/40 bg-primary/15 text-amber-400"
                        : "border-border text-foreground/90"
                    }`}
                  >
                    {row.city}
                    {row.km !== null ? ` · ${row.km} км` : ` · ${row.count} груз(а)`}
                  </button>
                ))}
              </div>
            </details>
          ) : null}
        </Card>

        {/* Машина */}
        <Card className="assistant-panel assistant-setup-vehicle">
          <div className="mb-4 flex items-start gap-3">
            <span className="assistant-section-icon">
              <Truck className="h-4 w-4" />
            </span>
            <div>
              <p className="assistant-step-label">02 / ТРАНСПОРТ</p>
              <h2 className="assistant-section-title">Выберите машину</h2>
              <p className="assistant-section-subtitle">Подбор с учётом вместимости</p>
            </div>
          </div>
          {vehicles.length === 0 ? (
            <p className="mt-2 text-[12.5px] leading-snug text-muted-foreground">
              {allVehiclesBusy
                ? "Все машины заняты или на ТО. Проверьте доступность в автопарке."
                : "Нет свободной машины для подбора. Проверьте автопарк."}
            </p>
          ) : (
            <div className="mt-2 space-y-1.5">
              {vehicles.map((vehicle) => {
                const active = (vehicleId || vehicles[0]?.id) === vehicle.id
                const vehicleDriver = drivers.find((item) => item.vehicleId === vehicle.id) ?? null
                // Сколько грузов пула влезает именно в эту машину — ДО нажатия.
                // Иначе логист выбирает пятитонку вслепую и упирается в провал.
                const fitsCount = fitLoads.filter((load) => loadFitsVehicle(load, vehicle)).length
                return (
                  <button
                    key={vehicle.id}
                    type="button"
                    onClick={() => setVehicleId(vehicle.id)}
                    aria-pressed={active}
                    className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2.5 text-left active:opacity-70 ${
                      active ? "border-primary/40 bg-primary/10" : "border-border"
                    }`}
                  >
                    <Truck className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-medium text-foreground">{vehicle.plate}</span>
                      <span className="mt-0.5 block text-[12px] text-muted-foreground">
                        {vehicle.type ?? "машина"}
                        {vehicle.capacity ? ` · ${formatWeightKg(vehicle.capacity)}` : ""}
                        {vehicleDriver ? ` · ${vehicleDriver.name}` : " · водитель не закреплён"}
                      </span>
                      {fitsCount === 0 ? (
                        <span className="mt-0.5 block text-[11.5px] text-warning">
                          Ни один груз из пула не подходит
                        </span>
                      ) : null}
                    </span>
                    {active ? <Check className="h-4 w-4 shrink-0 text-amber-400" /> : null}
                  </button>
                )
              })}
            </div>
          )}
          {vehicleId && !selected ? (
            <p role="alert" className="mt-2 text-[12px] leading-snug text-amber-500">
              Ранее выбранная машина больше недоступна. Выберите другую.
            </p>
          ) : null}
          {selected && !driver ? (
            <p className="mt-2 text-[12px] leading-snug text-muted-foreground">
              За {selected.plate} не закреплён водитель — при отправке назначим свободного.
            </p>
          ) : null}
          {selected ? <VehicleFitNote vehicle={selected} loads={fitLoads} /> : null}
        </Card>

        {/* Насколько едем — главный рычаг, он на виду */}
        <Card className="assistant-panel assistant-setup-time">
          <div className="mb-4 flex items-start gap-3">
            <span className="assistant-section-icon">
              <Clock className="h-4 w-4" />
            </span>
            <div>
              <p className="assistant-step-label">03 / СРОКИ</p>
              <h2 className="assistant-section-title">Время в рейсе</h2>
              <p className="assistant-section-subtitle">Лимит с учётом дороги, операций и возврата</p>
            </div>
          </div>
          <label htmlFor="route-deadline" className="mt-3 block text-[13px] font-medium">
            Вернуть машину не позднее (необязательно)
          </label>
          <input
            id="route-deadline"
            type="datetime-local"
            value={deadlineLocalValue(returnBy)}
            onChange={(event) => {
              const value = event.target.value
              if (!value) {
                setReturnBy("")
                return
              }
              const date = new Date(value)
              if (!Number.isFinite(date.getTime()) || deadlineLocalValue(date.toISOString()) !== value) {
                toast.error("Проверьте дату и время с учётом часового пояса устройства.")
                return
              }
              setReturnBy(date.toISOString())
            }}
            className="mt-2 h-12 w-full rounded-xl border border-border bg-background px-3 text-[15px]"
          />
          <p className="mt-1.5 text-[12px] leading-snug text-muted-foreground">
            Время устройства. Для открытого рейса срок относится к его завершению, без возврата.
          </p>
          <p className="mt-4 text-[13px] font-medium text-foreground">Максимальная продолжительность</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {HOURS_STEPS.map((hours) => (
              <button
                key={hours}
                type="button"
                onClick={() => setMaxHours(hours)}
                aria-pressed={maxHours === hours}
                className={`min-h-[38px] rounded-md border px-3 text-[13px] active:opacity-70 ${
                  maxHours === hours
                    ? "border-primary/40 bg-primary/15 text-amber-400"
                    : "border-border text-foreground/90"
                }`}
              >
                {hoursLabel(hours)}
              </button>
            ))}
          </div>
          <details className="mt-3 text-[12px] leading-relaxed text-muted-foreground">
            <summary className="cursor-pointer text-foreground/80">Как считается время</summary>
            <p className="mt-2">
              Учитываются около 55 км/ч с грузом, погрузка и выгрузка, расчётный отдых и ожидание. Действуют и выбранный
              лимит, и срок возврата; фактическое прибытие может отличаться.
            </p>
          </details>
        </Card>
      </div>
      <aside className="assistant-setup-aside">
        {/* Действие доступно сразу после основных настроек. */}
        <Card className="assistant-action-panel assistant-setup-action">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="assistant-step-label">ПОДБОР</p>
              <h2 className="assistant-section-title">Найти подходящий маршрут</h2>
              <p className="assistant-section-subtitle">По сохранённым грузам и выбранным параметрам</p>
            </div>
            <span className="assistant-count">{formatCount(usableLoadsCount, ["груз", "груза", "грузов"])}</span>
          </div>
          <button
            type="button"
            onClick={onBuild}
            disabled={usableLoadsCount === 0 || !selected}
            className="mt-3 flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 text-[16px] font-semibold text-zinc-950 active:opacity-70 disabled:opacity-40"
          >
            <RouteIcon className="h-5 w-5" />
            Собрать маршрут
          </button>
          {usableLoadsCount === 0 ? (
            <p className="mt-2 text-[12.5px] leading-snug text-muted-foreground">
              Нет свежих грузов со ставкой. Обновите сохранённые данные или воспользуйтесь поиском ATI.
            </p>
          ) : null}
          <Link
            href="/lm/search"
            className="mt-3 flex min-h-[40px] items-center justify-center gap-1.5 text-[13px] font-medium text-amber-400 active:opacity-70"
          >
            <Package className="h-4 w-4" />
            Открыть биржу грузов
          </Link>
        </Card>
        <details className="assistant-setup-extra">
          <summary>Дополнительно</summary>
          {/* Тонкая настройка: логист заходит сюда редко, поэтому свёрнуто */}
          <Card className="assistant-setup-advanced">
            <button
              type="button"
              onClick={() => setAdvancedOpen((value) => !value)}
              className="flex min-h-[40px] w-full items-center justify-between gap-2 text-left active:opacity-70"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium text-foreground">Тонкая настройка</span>
                <span className="mt-0.5 block text-[12px] text-muted-foreground">
                  радиус первого груза {startRadiusKm} км · грузы «по пути» {detourKm} км
                </span>
              </span>
              {advancedOpen ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
              )}
            </button>

            {advancedOpen ? (
              <div className="mt-3 space-y-4 border-t border-border pt-3">
                <div>
                  <p className="text-[13px] font-medium text-foreground">Радиус поиска от старта</p>
                  <p className="mt-1 text-[12px] leading-snug text-muted-foreground">
                    Насколько километров от начала маршрута ищем первый груз. Грузов из вашего города нет — помощник
                    возьмёт ближайший в этом радиусе. Порожний выезд уже учтён в прибыли.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {[100, 200, 300, 500, 800, 1200].map((value) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setStartRadiusKm(value)}
                        className={`min-h-[34px] rounded-md border px-3 text-[12.5px] active:opacity-70 ${
                          startRadiusKm === value
                            ? "border-primary/40 bg-primary/15 text-amber-400"
                            : "border-border text-foreground/90"
                        }`}
                      >
                        {value} км
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-[13px] font-medium text-foreground">Грузы «по пути»</p>
                  <p className="mt-1 text-[12px] leading-snug text-muted-foreground">
                    Насколько в стороне от маршрута берём следующие грузы — так цепочка не обрывается на одном плече.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {[50, 100, 150, 300].map((value) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setDetourKm(value)}
                        className={`min-h-[34px] rounded-md border px-3 text-[12.5px] active:opacity-70 ${
                          detourKm === value
                            ? "border-primary/40 bg-primary/15 text-amber-400"
                            : "border-border text-foreground/90"
                        }`}
                      >
                        {value} км
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}
          </Card>
          <div className="assistant-setup-unpriced">{unpricedBlock}</div>
          {/* Грузы на бирже — те самые «заказы». Без этого списка пользователь
          видит только названия городов и спрашивает «где заказы?». */}
          {nearestLoads.length > 0 ? (
            <Card className="assistant-setup-loads">
              <p className="text-[13px] font-medium text-foreground">Грузы рядом со стартом</p>
              <div className="mt-2 divide-y divide-border">
                {/* Строка груза — нажимаемая. Логист видел «Ярославль →
                Санкт-Петербург, 59 266 ₽» и не мог узнать, что внутри: ни
                объёма, ни кузова, ни даты, ни денег после топлива. И не мог
                ничего сделать сам — только попросить помощника собрать всё
                сразу. Теперь нажатие открывает карточку груза. */}
                {nearestLoads.map(({ load, km }) => (
                  <button
                    key={load.id}
                    type="button"
                    onClick={() => setSheetLoad({ load, km })}
                    className="-mx-1 flex w-full items-center gap-2 rounded-lg px-1 py-2 text-left transition-colors active:bg-secondary/60"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-foreground">
                        {shortCity(load.fromCity)} → {shortCity(load.toCity)}
                      </p>
                      <p className="truncate text-[11.5px] text-muted-foreground">
                        {[
                          km !== null ? `≈ ${Math.round(km)} км от старта по прямой` : null,
                          load.weightKg ? `${Math.round(load.weightKg / 1000)} т` : null,
                          load.loadingDate ? `с ${formatDateShort(load.loadingDate)}` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <p className="shrink-0 text-[13px] font-semibold text-success">
                      {loadPrice(load) > 0 ? formatMoney(loadPrice(load)) : "ставка не указана"}
                    </p>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11.5px] leading-snug text-muted-foreground">
                Откройте груз, чтобы посмотреть его условия или начать подбор с него.
              </p>
            </Card>
          ) : null}

          {/* В своём регионе грузов нет — не тупик, а кнопка «собрать регион» */}
          {regionEmpty ? (
            <Card className="assistant-setup-region border-amber-500/25 bg-amber-500/[0.07]">
              <p className="text-[13px] font-medium text-foreground">
                В {baseRegionName ?? "вашем регионе"} грузов в базе пока нет
              </p>
              <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">
                В сохранённых данных региона базы грузов не найдено. Можно запросить биржу вокруг указанного места
                машины.
              </p>
              <button
                type="button"
                onClick={onHarvestRegion}
                disabled={harvestBusy}
                className="mt-2.5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 text-[14px] font-semibold text-zinc-950 active:opacity-70 disabled:opacity-50"
              >
                {harvestBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Package className="h-4 w-4" />}
                {harvestBusy ? "Собираю биржу региона…" : "Собрать биржу вокруг машины"}
              </button>
            </Card>
          ) : null}

          {/* Откуда берём грузы — честно, без преувеличений */}
          <div className="assistant-setup-source">
            <SourceNoteCard note={sourceNote} loadsCount={usableLoadsCount} />
          </div>

          {/* Живой поиск по бирже: когда из своего города грузов нет */}
          <div className="assistant-setup-search">
            <LiveSearchCard
              from={searchProps.from}
              setFrom={searchProps.setFrom}
              to={searchProps.to}
              setTo={searchProps.setTo}
              radius={searchProps.radius}
              setRadius={searchProps.setRadius}
              busy={searchProps.busy}
              result={searchProps.result}
              onSearch={searchProps.onSearch}
              defaultFrom={startCity}
              source={searchProps.source}
              setSource={searchProps.setSource}
              onHarvest={searchProps.onHarvest}
              baseCity={searchProps.baseCity}
            />
          </div>
        </details>
      </aside>
    </div>
  )

  return (
    <>
      {body}
      {sheetLoad ? (
        <LoadSheet
          load={sheetLoad.load}
          kmFromBase={sheetLoad.km}
          onBuildFrom={(load) => {
            setSheetLoad(null)
            onBuildFrom(load)
          }}
          onBuildOnly={(load) => {
            setSheetLoad(null)
            onBuildOnly(load)
          }}
          onClose={() => setSheetLoad(null)}
        />
      ) : null}
    </>
  )
}

// ---------------------------------------------------------------------------
// Шаг 2. Анимация построения
// ---------------------------------------------------------------------------

function BuildingPhase({ step, waitingPoints }: { step: number; waitingPoints?: boolean }) {
  return (
    <div className="pt-10">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-primary/15">
        <RouteIcon className="h-8 w-8 animate-pulse text-amber-400" />
      </div>
      <p className="mt-4 text-center text-[16px] font-semibold text-foreground">Строим маршрут</p>
      {waitingPoints ? (
        <p className="mx-auto mt-2 max-w-[280px] text-center text-[12.5px] leading-snug text-muted-foreground">
          Считаю расстояния между городами биржи — без них не видно грузы «по пути», а маршрут вышел бы из одного плеча.
        </p>
      ) : null}
      <ul className="mx-auto mt-5 max-w-[280px] space-y-2.5">
        {BUILD_STEPS.map((text, index) => {
          const done = index < step
          const active = index === step
          return (
            <li
              key={text}
              className={`flex items-center gap-2.5 text-[13.5px] ${
                done ? "text-foreground/70" : active ? "text-foreground" : "text-muted-foreground/50"
              }`}
            >
              {done ? (
                <Check className="h-4 w-4 shrink-0 text-amber-400" />
              ) : active ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
              ) : (
                <span className="h-4 w-4 shrink-0 rounded-full border border-border" />
              )}
              {text}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Провал: объясняем причину и показываем, откуда можно строить
// ---------------------------------------------------------------------------

/** Contacts are fetched only when the dispatcher explicitly selects one firm. */
function ContactLookup({
  loads,
  suggestedContacts = [],
  phones,
  contactBusy,
  onFetchPhone,
  onSavePhone,
  onRetry,
  routeContacts = false,
}: {
  loads: BuilderLoad[]
  suggestedContacts?: string[]
  phones: Record<string, string>
  contactBusy: string | null
  onFetchPhone: (id: string) => void
  onSavePhone: (id: string, phone: string) => void
  onRetry?: () => void
  routeContacts?: boolean
}) {
  const [manualPhones, setManualPhones] = useState<Record<string, string>>({})
  const [visibleCount, setVisibleCount] = useState(6)
  const candidates = loads.filter(
    (load) =>
      !load.isOwnOrder && load.status === "new" && isFreshLoad(load) && !telHref(phones[load.id] ?? load.contactPhone)
  )
  if (candidates.length === 0 && !onRetry) return null
  return (
    <details
      className="group rounded-xl border border-amber-500/35 bg-card text-foreground"
      open={onRetry || routeContacts ? true : undefined}
    >
      <summary className="flex min-h-[48px] cursor-pointer list-none items-center gap-2 px-4 py-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <Phone aria-hidden="true" className="h-4 w-4 shrink-0 text-amber-500" />
        <span className="flex-1">
          {onRetry
            ? "Нет доступных телефонов для подбора"
            : routeContacts
              ? `Проверить контакты цепочки · ${candidates.length}`
              : `Открыть контакты других грузов · ${candidates.length}`}
        </span>
        {!onRetry ? (
          <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
        ) : null}
      </summary>
      <div className="border-t border-border px-4 py-3">
        <p className="text-sm text-muted-foreground">
          {suggestedContacts.length > 0
            ? "Для предварительного круга сначала откройте контакты отмеченных грузов. Это ещё не готовый маршрут: после открытия телефонов повторите подбор."
            : "Выберите груз и откройте его контакт. Автоматически контакты не запрашиваются."}
        </p>
        <div className="mt-3 space-y-2">
          {candidates.slice(0, visibleCount).map((load) => (
            <div key={load.id} className="rounded-lg border border-border p-3 text-sm">
              <p className="font-medium text-foreground">
                {load.firmName || "Фрахтователь"} · {shortCity(load.fromCity)} → {shortCity(load.toCity)}
                {suggestedContacts.includes(load.id) ? " · предварительный круг" : ""}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onFetchPhone(load.id)}
                  disabled={contactBusy !== null}
                  className="min-h-[40px] rounded-lg border border-border px-3 text-foreground disabled:opacity-50"
                >
                  {contactBusy === load.id ? "Получаем…" : "Показать контакт"}
                </button>
                {load.firmUrl ? (
                  <a
                    href={load.firmUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-foreground underline"
                  >
                    Открыть фирму в ATI
                  </a>
                ) : null}
              </div>
              <details className="mt-2">
                <summary className="cursor-pointer text-sm text-muted-foreground underline">
                  Ввести номер вручную
                </summary>
                <div className="mt-2 flex flex-wrap gap-2">
                  <input
                    aria-label={`Телефон ${load.firmName || "фрахтователя"}`}
                    type="tel"
                    value={manualPhones[load.id] ?? ""}
                    onChange={(event) => setManualPhones((prev) => ({ ...prev, [load.id]: event.target.value }))}
                    placeholder="+7 900 000-00-00"
                    className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-border bg-background px-3"
                  />
                  <button
                    type="button"
                    disabled={contactBusy !== null}
                    onClick={() => onSavePhone(load.id, manualPhones[load.id] ?? "")}
                    className="min-h-[40px] rounded-lg border border-border px-3 disabled:opacity-50"
                  >
                    Сохранить
                  </button>
                </div>
              </details>
            </div>
          ))}
        </div>
        {visibleCount < candidates.length ? (
          <button
            type="button"
            onClick={() => setVisibleCount((count) => count + 6)}
            className="mt-3 min-h-[40px] rounded-lg border border-border px-3 text-sm"
          >
            Показать ещё грузы
          </button>
        ) : null}
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 min-h-[44px] rounded-xl bg-amber-500 px-4 font-semibold text-zinc-950"
          >
            Попробовать собрать снова
          </button>
        ) : routeContacts ? (
          <p className="mt-3 text-sm text-muted-foreground">Телефон появится в цепочке без пересборки.</p>
        ) : null}
      </div>
    </details>
  )
}

function FailedPhase({
  failure,
  suggestedContacts,
  phones,
  contactBusy,
  onFetchPhone,
  onSavePhone,
  onRetry,
  startCity,
  loads,
  vehicles,
  startRadiusKm,
  startPoint,
  onWiderRadius,
  radiusBusy,
  radiusNote,
  onPickCity,
  onOtherCity,
  onRefresh,
  maxHours,
  onMoreHours,
  onOneWay,
  sourceNote,
  fuelPrice,
  operatingCostPerKm,
  vehicleId,
  onPickVehicle,
  expiredCount,
  onAllowBody,
}: {
  failure: string | null
  suggestedContacts: string[]
  phones: Record<string, string>
  contactBusy: string | null
  onFetchPhone: (id: string) => void
  onSavePhone: (id: string, phone: string) => void
  onRetry: () => void
  startCity: string
  loads: BuilderLoad[]
  vehicles: BuilderVehicle[]
  /** Выбранная машина — по ней считаем, что вообще влезает */
  vehicleId: string
  /** Пересобрать на другой машине — кнопкой, а не советом */
  onPickVehicle: (id: string) => void
  /** Сколько грузов региона выкинуто из работы из-за прошедшей даты */
  expiredCount: number
  /** Взять груз, хотя кузов не совпадает (логист уточнит у фрахтователя) */
  onAllowBody: (loadId: string) => void
  startRadiusKm: number
  /** Точка базы — без неё «рядом» считается только по городу */
  startPoint: Point | null
  maxHours: number
  onWiderRadius: () => void
  /** Идёт запрос к бирже по кнопке «Искать шире» */
  radiusBusy: boolean
  /** Что ответила биржа: нашлись грузы, нет новых или связи нет */
  radiusNote: string | null
  onPickCity: (city: string) => void
  onOtherCity: () => void
  onRefresh: () => void
  onMoreHours: () => void
  /**
   * Собрать рейс в одну сторону: обратного груза нет, но ехать надо.
   * Порог ₽/км снимается, пустая дорога домой остаётся в деньгах.
   */
  onOneWay: () => void
  /** Честная подпись об источнике грузов — чтобы провал не выглядел поломкой */
  sourceNote: string | null
  /** Цена дизеля для расчёта — по региону базы, а не константа */
  fuelPrice: number
  /** Работа машины, ₽/км — из настроек организации */
  operatingCostPerKm: number
}) {
  const selected = vehicles.find((vehicle) => vehicle.id === vehicleId) ?? vehicles[0] ?? null

  // Причина провала — из тех же данных, что и сборка
  const reason = useMemo(
    () =>
      explainFailure({
        preliminaryMode: PRELIMINARY_MODE,
        startCity,
        // Пул отдаём ТОТ ЖЕ, что и сборщику: без грузов с прошедшей датой и
        // без чужих регионов. Иначе экран считает причины по данным, которые
        // в маршрут всё равно не пойдут.
        loads,
        vehicles,
        fuelPriceRubPerL: fuelPrice,
        // Та же ставка работы машины, что у сборщика: иначе причины считаются
        // по одним деньгам, а маршрут — по другим.
        operatingCostPerKmRub: operatingCostPerKm,
        maxHours,
        startRadiusKm,
        startPoint,
      }),
    [startCity, loads, vehicles, fuelPrice, operatingCostPerKm, maxHours, startRadiusKm, startPoint]
  )

  /**
   * Ближайший к базе груз со ставкой — из него строим, когда из самого
   * города пусто. База «Москва», а грузы стоят в Ступино и Раменском:
   * объяснять «грузов нет» — тупик, логист едет за ближайшим.
   */
  const nearestLoad = useMemo(() => {
    if (!startPoint) return null
    let best: { city: string; km: number } | null = null
    for (const load of loads) {
      if (load.status !== "new") continue
      if ((load.priceWithNds ?? load.priceRub ?? 0) <= 0) continue
      if (!load.fromPoint) continue
      const km = haversineKm(startPoint, load.fromPoint)
      if (!best || km < best.km) best = { city: shortCity(load.fromCity), km }
    }
    return best
  }, [loads, startPoint])

  // Города, из которых маршрут СТРОИТСЯ прямо сейчас — первыми кандидатами
  /**
   * Города, откуда маршрут реально соберётся — под ВЫБРАННУЮ машину.
   *
   * Было: считали все грузы со ставкой. Логист выбирал пятитонку, нажимал
   * город из подсказки — и снова получал «не собралось», потому что грузы
   * там были 20-тонные. Подсказка обязана вести туда, где есть что взять.
   */
  const workingCities = useMemo(() => {
    const counts = new Map<string, number>()
    for (const load of loads) {
      if (load.status !== "new") continue
      if (!isFreshLoad(load)) continue
      if ((load.priceWithNds ?? load.priceRub ?? 0) <= 0) continue
      if (selected && !loadFitsVehicle(load, selected)) continue
      const city = shortCity(load.fromCity)
      counts.set(city, (counts.get(city) ?? 0) + 1)
    }
    return [...counts.entries()]
      .filter(([city]) => city !== cityOfAddress(startCity))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
  }, [loads, startCity, selected])

  /**
   * Машина, под которую влезает больше всего грузов пула.
   *
   * Пятитонка в Ярославле не берёт ничего (единственный груз — ТНП на 82 м³
   * при кузове 32 м³), и экран обязан предложить выход кнопкой: «собрать на
   * этой машине», а не советом выбрать другую.
   */
  /**
   * Что именно мешает выбранной машине — по причинам, для экрана.
   * Считаем по тем же грузам, что видит логист: со ставкой и свежим сроком.
   */
  const mismatch = useMemo(() => {
    if (!selected) return null
    const priced = loads.filter(
      (load) => load.status === "new" && isFreshLoad(load) && (load.priceWithNds ?? load.priceRub ?? 0) > 0
    )
    return explainVehicleMismatch(priced, selected)
  }, [loads, selected])

  /**
   * Грузы, которые ВЛЕЗАЮТ в выбранную машину: свежие, со ставкой.
   *
   * Зачем отдельно: «грузов нет» и «груз есть, но загружается позже» — разные
   * вещи с разными действиями. Живой случай: пятитонка, в пуле два реф-груза
   * (3,6 т на 4 ноября и 5 т на 5 ноября), а экран писал «грузов такого
   * размера нет». Логист шёл расширять радиус, хотя помочь могло только
   * «ехать дольше».
   */
  const fittingLoads = useMemo(() => {
    if (!selected) return []
    return loads
      .filter(
        (load) =>
          load.status === "new" &&
          isFreshLoad(load) &&
          (load.priceWithNds ?? load.priceRub ?? 0) > 0 &&
          loadFitsVehicle(load, selected)
      )
      .sort((a, b) => (a.loadingDate ?? "").localeCompare(b.loadingDate ?? ""))
  }, [loads, selected])

  /** Радиус уже на максимуме — советовать «расширьте» бессмысленно. */
  const radiusIsMax = startRadiusKm >= 1200

  const betterVehicle = useMemo(() => {
    if (!selected) return null
    const priced = loads.filter(
      (load) => load.status === "new" && isFreshLoad(load) && (load.priceWithNds ?? load.priceRub ?? 0) > 0
    )
    const current = priced.filter((load) => loadFitsVehicle(load, selected)).length
    if (current > 0) return null
    const suggestion = suggestVehicleFor(priced, vehicles)
    if (!suggestion || suggestion.vehicle.id === selected.id) return null
    return suggestion
  }, [loads, vehicles, selected])

  /**
   * Самый лёгкий груз со ставкой в пуле.
   *
   * Зачем: на вопрос «а что, под 5 тонн совсем нет?» экран должен отвечать
   * фактом, а не молчанием. Живой замер: в радиусе 500 км от Ярославля
   * самый лёгкий груз со ставкой — 13 т, а грузы до 5 т есть, но без ставки.
   */
  const lightestPriced = useMemo(() => {
    const priced = loads.filter(
      (load) =>
        load.status === "new" &&
        isFreshLoad(load) &&
        (load.priceWithNds ?? load.priceRub ?? 0) > 0 &&
        load.weightKg != null
    )
    if (priced.length === 0) return null
    return priced.reduce((min, load) => ((load.weightKg ?? 0) < (min.weightKg ?? 0) ? load : min), priced[0])
  }, [loads])

  /**
   * Почему самый лёгкий груз со ставкой не влезает в выбранную машину.
   *
   * Без этой строки экран выглядел глупо: «самый лёгкий — 3,6 т», а выше
   * сказано «ни один груз не влезает». Причина в объёме, и её надо назвать.
   */
  const lightestWhy = useMemo(() => {
    if (!lightestPriced || !selected) return null
    if (loadFitsVehicle(lightestPriced, selected)) return null
    const weight = lightestPriced.weightKg ?? 0
    const cubic = lightestPriced.volumeM3 ?? 0
    const capacity = selected.capacity ?? 0
    const body = selected.volume ?? 0
    if (capacity > 0 && weight > capacity) return "тяжелее машины"
    if (body > 0 && cubic > body) return `объём ${cubic} м³ больше кузова ${body} м³`
    return bodyMismatchText(lightestPriced, selected) ?? "не встаёт в кузов"
  }, [lightestPriced, selected])

  /**
   * Грузы, которые проходят по весу и объёму, но фрахтователь просит другой
   * кузов. Показываем списком: такой груз берут, уточнив по телефону, —
   * выбрасывать его молча нельзя.
   */
  const bodyMismatched = useMemo(() => {
    if (!selected) return []
    return loads
      .filter((load) => load.status === "new" && isFreshLoad(load))
      .filter((load) => (load.priceWithNds ?? load.priceRub ?? 0) > 0)
      .filter((load) => {
        const capacity = selected.capacity ?? 0
        const body = selected.volume ?? 0
        if (capacity > 0 && (load.weightKg ?? 0) > capacity) return false
        if (body > 0 && (load.volumeM3 ?? 0) > body) return false
        return bodyMismatchText(load, selected) !== null
      })
      .slice(0, 5)
  }, [loads, selected])

  /** Сколько грузов подходят по размеру, но без озвученной ставки. */
  const fitWithoutPrice = useMemo(() => {
    if (!selected) return 0
    return loads.filter(
      (load) =>
        load.status === "new" &&
        isFreshLoad(load) &&
        (load.priceWithNds ?? load.priceRub ?? 0) <= 0 &&
        loadFitsVehicle(load, selected)
    ).length
  }, [loads, selected])

  return (
    <div className="space-y-4 lg:mx-auto lg:max-w-3xl">
      {/* Сначала честно — откуда грузы: провал не должен выглядеть поломкой */}
      <SourceNoteCard note={sourceNote} loadsCount={loads.length} />

      {failure?.includes("телефон") ? (
        <ContactLookup
          loads={[...loads].sort((a, b) => {
            const rank = (id: string) => {
              const index = suggestedContacts.indexOf(id)
              return index < 0 ? Number.MAX_SAFE_INTEGER : index
            }
            return rank(a.id) - rank(b.id)
          })}
          suggestedContacts={suggestedContacts}
          onSavePhone={onSavePhone}
          phones={phones}
          contactBusy={contactBusy}
          onFetchPhone={onFetchPhone}
          onRetry={onRetry}
        />
      ) : null}

      <Card className="border-warning/30 bg-warning/[0.06]">
        <p className="text-[16px] font-semibold text-foreground">Маршрут не собрался</p>
        <p className="mt-1 text-[13.5px] leading-snug text-foreground/90">{failure ?? reason?.headline}</p>
        {reason && reason.loadsFromCity > 0 ? (
          <ul className="mt-2.5 space-y-1">
            {reason.tooHeavy > 0 ? (
              <li className="text-[12.5px] text-muted-foreground">
                · {loadsPhrase(reason.tooHeavy, "тяжелее ваших машин", "тяжелее ваших машин")}
              </li>
            ) : null}
            {reason.tooVolumetric > 0 ? (
              <li className="text-[12.5px] text-muted-foreground">
                · {loadsPhrase(reason.tooVolumetric, "не влезает по объёму", "не влезают по объёму")} — кузов меньше
                груза
              </li>
            ) : null}
            {reason.tooBody > 0 ? (
              <li className="text-[12.5px] text-muted-foreground">
                · {loadsPhrase(reason.tooBody, "не встанет в ваш кузов", "не встанут в ваш кузов")} (нужен тент или реф)
              </li>
            ) : null}
            {reason.noPrice > 0 ? (
              <li className="text-[12.5px] text-muted-foreground">
                · {loadsPhrase(reason.noPrice, "без озвученной ставки", "без озвученной ставки")}
              </li>
            ) : null}
            {expiredCount > 0 ? (
              <li className="text-[12.5px] text-muted-foreground">
                ·{" "}
                {loadsPhrase(
                  expiredCount,
                  PRELIMINARY_MODE
                    ? "требует обновления данных или исключён"
                    : "со статусом «новый» в регионе базы не прошёл проверку даты начала загрузки (старше 12 часов)",
                  PRELIMINARY_MODE
                    ? "требуют обновления данных или исключены"
                    : "со статусом «новый» в регионе базы не прошли проверку даты начала загрузки (старше 12 часов)"
                )}
              </li>
            ) : null}
            {reason.unprofitable > 0 ? (
              <li className="text-[12.5px] text-muted-foreground">
                · {loadsPhrase(reason.unprofitable, "не окупается после топлива", "не окупаются после топлива")}
              </li>
            ) : null}
            {reason.waitingLate > 0 ? (
              <li className="text-[12.5px] text-muted-foreground">
                ·{" "}
                {loadsPhrase(
                  reason.waitingLate,
                  "загружается позже выбранного срока — увеличьте время маршрута",
                  "загружаются позже выбранного срока — увеличьте время маршрута"
                )}
              </li>
            ) : null}
            {reason.tooLong > 0 ? (
              <li className="text-[12.5px] text-muted-foreground">
                · {loadsPhrase(reason.tooLong, "едет дольше выбранного срока", "едут дольше выбранного срока")}
              </li>
            ) : null}
          </ul>
        ) : null}

        {/* Выход кнопкой: под выбранную машину не влезает ничего, зато под
            другую — влезает. Совет «выберите машину побольше» логист уже
            прочитал в подсказке под списком машин и всё равно упёрся. */}
        {betterVehicle ? (
          <div className="mt-3 border-t border-warning/30 pt-3">
            <p className="text-[12.5px] leading-snug text-foreground/90">
              Под {selected ? `${selected.plate} (${formatWeightKg(selected.capacity ?? 0)})` : "эту машину"} не влезает
              ни один груз. Под {betterVehicle.vehicle.plate} ({formatWeightKg(betterVehicle.vehicle.capacity ?? 0)}) —
              влезает {betterVehicle.fits} из {betterVehicle.total}.
            </p>
            <button
              type="button"
              onClick={() => onPickVehicle(betterVehicle.vehicle.id)}
              className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 text-[14px] font-semibold text-zinc-950 active:opacity-70"
            >
              <Truck className="h-4 w-4" />
              Собрать на {betterVehicle.vehicle.plate}
            </button>
          </div>
        ) : null}
      </Card>

      {/* Из своего города пусто, но рядом грузы — ведём строить от ближайшего */}
      {reason && reason.loadsFromCity === 0 && reason.loadsNearbyPriced > 0 ? (
        <Card className="border-amber-500/25 bg-amber-500/[0.07]">
          <p className="text-[13px] font-medium text-foreground">Рядом с базой есть грузы</p>
          <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">
            В радиусе {startRadiusKm} км — {reason.loadsNearbyPriced} со озвученной ставкой.
            {nearestLoad ? ` Ближайший — ${nearestLoad.city}, ≈ ${Math.round(nearestLoad.km)} км от базы.` : ""}
          </p>
          {nearestLoad ? (
            <button
              type="button"
              onClick={() => onPickCity(nearestLoad.city)}
              className="mt-2.5 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 text-[14px] font-semibold text-zinc-950 active:opacity-70"
            >
              <MapPin className="h-4 w-4" />
              Строить от {nearestLoad.city}
            </button>
          ) : null}
        </Card>
      ) : null}

      {/* Подходят по весу и объёму, но кузов другой: не выбрасываем молча */}
      {bodyMismatched.length > 0 ? (
        <Card className="border-amber-500/25 bg-amber-500/[0.07]">
          <p className="text-[13px] font-medium text-foreground">
            {loadsPhrase(
              bodyMismatched.length,
              "подходит по весу, но фрахтователь просит другой кузов",
              "подходят по весу, но фрахтователь просит другой кузов"
            )}
          </p>
          <p className="mt-1 text-[12px] leading-snug text-muted-foreground">
            Такие грузы берут, уточнив по телефону: биржа часто пишет «рефрижератор» для обычного сухого груза. Нажмите
            — груз пойдёт в сборку.
          </p>
          <div className="mt-2 space-y-1.5">
            {bodyMismatched.map((load) => (
              <div key={load.id} className="flex items-center gap-2 rounded-xl border border-border px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-foreground">
                    {shortCity(load.fromCity)} → {shortCity(load.toCity)} · {formatWeightKg(load.weightKg ?? 0)}
                  </span>
                  <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">
                    {bodyMismatchText(load, selected as BuilderVehicle)}
                    {load.priceRub ? ` · ${formatMoney(load.priceRub)}` : ""}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => onAllowBody(load.id)}
                  className="shrink-0 rounded-lg border border-primary/40 bg-primary/15 px-3 py-1.5 text-[12px] font-medium text-amber-400 active:opacity-70"
                >
                  Взять, уточню
                </button>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {/* Ответ биржи на расширение радиуса: что реально нашлось */}
      {radiusNote ? (
        <Card className="border-border">
          <p className="text-[12.5px] leading-snug text-muted-foreground">{radiusNote}</p>
        </Card>
      ) : null}

      {/* Под эту машину есть грузы, но они не влезают в выбранный срок —
          говорим прямо и называем их, а не «расширьте радиус» */}
      {fittingLoads.length > 0 ? (
        <Card>
          <p className="text-[13px] font-medium text-foreground">
            {`${loadsPhrase(fittingLoads.length, "подходит", "подходят")} под ${
              selected?.plate ?? "эту машину"
            }, но ${fittingLoads.length === 1 ? "загружается" : "загружаются"} позже выбранного срока`}
          </p>
          <ul className="mt-1.5 space-y-1">
            {fittingLoads.slice(0, 3).map((load) => (
              <li key={load.id} className="text-[12.5px] leading-snug text-muted-foreground">
                · {shortCity(load.fromCity)} → {shortCity(load.toCity)} · {formatWeightKg(load.weightKg ?? 0)}
                {load.volumeM3 ? ` · ${load.volumeM3} м³` : ""} ·{" "}
                {loadPrice(load) > 0 ? formatMoney(loadPrice(load)) : "ставка не указана"}
                {load.loadingDate ? ` · с ${formatDateShort(load.loadingDate)}` : ""}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-[12.5px] leading-snug text-muted-foreground">
            Увеличьте время маршрута — и они встанут в сборку.
          </p>
          <button
            type="button"
            onClick={onMoreHours}
            className="mt-2.5 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 text-[14px] font-medium text-zinc-950 active:opacity-70"
          >
            Ехать дольше ({hoursLabel(nextHoursStep(maxHours))})
          </button>
        </Card>
      ) : null}

      {/* Под выбранную машину грузов нет ни в одном городе — говорим прямо */}
      {workingCities.length === 0 && fittingLoads.length === 0 ? (
        <Card>
          <p className="text-[13px] font-medium text-foreground">Под эту машину грузов сейчас нет</p>
          <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">
            {selected ? (
              <>
                {`${selected.plate} берёт до ${formatWeightKg(selected.capacity ?? 0)}${
                  selected.volume ? ` и ${selected.volume} м³` : ""
                }. `}
                {/* Раньше здесь всегда стояло «расширьте радиус». Когда радиус
                    уже максимальный или мешает вес с объёмом, а не расстояние,
                    это совет, который нельзя выполнить: логист жмёт 500, 800,
                    1200 — и получает тот же экран. Называем, что именно мешает. */}
                {mismatch && mismatch.total > 0
                  ? `Грузов со ставкой в пуле ${mismatch.total}, и ни один не влезает: `
                  : "Грузов такого размера на бирже сейчас нет."}
                {mismatch && mismatch.total > 0 ? (
                  <>
                    {mismatch.overweight > 0 ? `${mismatch.overweight} тяжелее машины` : ""}
                    {mismatch.overweight > 0 && (mismatch.oversize > 0 || mismatch.body > 0) ? ", " : ""}
                    {mismatch.oversize > 0 ? `${mismatch.oversize} больше по объёму — это грузы под фуру` : ""}
                    {mismatch.oversize > 0 && mismatch.body > 0 ? ", " : ""}
                    {mismatch.body > 0 ? `${mismatch.body} просят другой кузов` : ""}
                    {". "}
                    {radiusIsMax ? "Радиус уже максимальный — дальше искать некуда." : "Можно расширить радиус поиска."}
                  </>
                ) : null}
              </>
            ) : (
              "Свободных машин нет — назначьте машину и вернитесь к сборке."
            )}
          </p>
          {selected && lightestPriced ? (
            <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">
              Самый лёгкий груз со ставкой в пуле — {formatWeightKg(lightestPriced.weightKg ?? 0)} (
              {shortCity(lightestPriced.fromCity)} → {shortCity(lightestPriced.toCity)})
              {lightestWhy ? `, но ${lightestWhy}` : ""}.
            </p>
          ) : null}
          {fitWithoutPrice > 0 ? (
            <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">
              {loadsPhrase(
                fitWithoutPrice,
                "подходит по размеру, но ставка не озвучена",
                "подходят по размеру, но ставка не озвучена"
              )}{" "}
              — цену узнают звонком, в сборку такие не идут.
            </p>
          ) : null}
          <button
            type="button"
            onClick={onRefresh}
            className="mt-2.5 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border px-4 text-[14px] font-medium text-foreground active:opacity-70"
          >
            <RefreshCw className="h-4 w-4" /> Обновить биржу
          </button>
        </Card>
      ) : null}

      {/* Откуда можно строить — один тап и маршрут строится оттуда */}
      {workingCities.length > 0 ? (
        <Card>
          <p className="text-[13px] font-medium text-foreground">Откуда сейчас можно строить</p>
          <p className="mt-1 text-[12px] leading-snug text-muted-foreground">
            Города погрузки на биржи. Нажмите — помощник построит маршрут оттуда.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {workingCities.map(([city, count]) => (
              <button
                key={city}
                type="button"
                onClick={() => onPickCity(city)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 px-3 text-[13px] font-medium text-amber-400 active:opacity-70"
              >
                <MapPin className="h-3.5 w-3.5" />
                {city} · {count}
              </button>
            ))}
          </div>
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onOtherCity}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 text-[14px] font-semibold text-zinc-950 active:opacity-70"
        >
          <MapPin className="h-4 w-4" />
          Другой город
        </button>
        {/* Тупик «нет обратки» — не тупик: рейс в одну сторону существует.
            Перевозчик часто едет, зная, что обратная загрузка появится к
            выгрузке. Раньше помощник такой рейс не показывал вовсе. */}
        <button
          type="button"
          onClick={onOneWay}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 text-[14px] font-semibold text-zinc-950 active:opacity-70"
        >
          <Truck className="h-4 w-4" />
          Рассмотреть рейс без возврата
        </button>
        {maxHours < 168 ? (
          <button
            type="button"
            onClick={onMoreHours}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-secondary px-4 text-[14px] font-medium text-foreground active:opacity-70"
          >
            <Clock className="h-4 w-4" />
            Ехать дольше ({hoursLabel(nextHoursStep(maxHours))})
          </button>
        ) : null}
        <button
          type="button"
          onClick={onWiderRadius}
          disabled={radiusBusy || startRadiusKm >= 1200}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-secondary px-4 text-[14px] font-medium text-foreground active:opacity-70 disabled:opacity-50"
        >
          {radiusBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RouteIcon className="h-4 w-4" />}
          {radiusBusy
            ? "Ищу на бирже вокруг базы…"
            : startRadiusKm >= 1200
              ? "Радиус 1200 км — максимум"
              : `Искать шире (${Math.min(startRadiusKm + 200, 1200)} км)`}
        </button>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-secondary px-4 text-[14px] font-medium text-foreground active:opacity-70"
        >
          <RefreshCw className="h-4 w-4" />
          Обновить биржу
        </button>
        <Link
          href="/lm/search"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-secondary px-4 text-[14px] font-medium text-foreground active:opacity-70"
        >
          <Package className="h-4 w-4" />
          Биржа
        </Link>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Шаг 3. Маршрут собран
// ---------------------------------------------------------------------------

function CommercialOpportunities({ report, accessScope }: { report: CommercialReport; accessScope: string }) {
  return (
    <Card className="p-4">
      <p className="font-semibold">Возможности улучшить маршрут</p>
      <p className="text-sm">
        Кандидатов {report.candidates}, отобрано {report.shortlisted}, проверено {report.checked}; вставок:{" "}
        {report.attempts}. Базовый расчёт: {report.baseElapsedMs ?? "—"} мс, дополнительная проверка: {report.elapsedMs}{" "}
        мс. Выбран вариант с минимальным пробегом среди проверенных, не глобальный оптимум.
      </p>
      {report.clientSelection ? (
        <p className="text-sm">
          В клиентском пуле допущено {report.clientSelection.eligible}, предварительно без подтверждённой ставки{" "}
          {report.clientSelection.unpriced}; передано {report.clientSelection.selected}, из них без подтверждённой
          ставки {report.clientSelection.selectedUnpriced}. Не вошли в переданный набор:{" "}
          {report.clientSelection.unpriced - report.clientSelection.selectedUnpriced}; из серверных кандидатов физически
          не проверено: {Math.max(0, report.candidates - report.checked)}.
        </p>
      ) : null}
      {report.reason ? <p className="text-sm">{report.reason}</p> : null}
      {report.incomplete ? (
        <p className="text-sm">Проверка неполная: непроверенные грузы не считаются невыгодными.</p>
      ) : null}
      {report.opportunities.map((item) => (
        <CommercialOpportunityCard key={JSON.stringify(item)} opportunity={item} accessScope={accessScope} />
      ))}
    </Card>
  )
}

function RoutePhase({
  accessScope,
  route,
  unpricedBlock,
  calls,
  agreedPrices,
  drivers,
  selectedDriverId,
  onSelectDriver,
  phones,
  contactBusy,
  contactErrors,
  rebuilding,
  onFetchPhone,
  onSavePhone,
  keepIds,
  onCall,
  onRemove,
  onRebuild,
  onBack,
  onSend,
  sending,
  variants,
  activeVariant,
  onSelectVariant,
  loadsScanned,
  loadsTotal,
  contactCandidates,
  extendNote,
  onMoreHours,
  fuelNote,
}: {
  accessScope: string
  route: BuiltRoute
  unpricedBlock: ReactNode
  calls: Record<string, CallStatus>
  agreedPrices: Record<string, number>
  drivers: MobileDriver[]
  selectedDriverId: string
  onSelectDriver: (id: string) => void
  keepIds: string[]
  onCall: (loadId: string, status: CallStatus) => void
  onRemove: (loadId: string) => void
  onRebuild: () => void
  onBack: () => void
  onSend: () => void
  sending: boolean
  variants: RouteVariant[]
  activeVariant: number
  onSelectVariant: (index: number) => void
  /** Сколько грузов биржи осмотрел помощник и сколько их всего в кэше */
  loadsScanned: number
  loadsTotal: number
  contactCandidates: BuilderLoad[]
  /** Пересобрать маршрут с бóльшим лимитом времени */
  onMoreHours: (hours: number) => void
  /** Что стало с додобором грузов «по пути» — показываем, если он не сработал */
  extendNote: { kind: "geo" | "exchange" | "empty"; text: string } | null
  /** Откуда взята цена дизеля: «81 ₽/л · ЦФО · Росстат, 5 октября 2026» */
  fuelNote: string
  /** Контакты фрахтователей, показанные по нажатию диспетчера */
  phones: Record<string, string>
  contactBusy: string | null
  contactErrors: Record<string, string>
  rebuilding: boolean
  onFetchPhone: (loadId: string) => void
  onSavePhone: (loadId: string, phone: string) => void
}) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [whyOpen, setWhyOpen] = useState(false)

  const agreedCount = route.legs.filter((leg) => calls[leg.load.id] === "agreed").length
  const declinedCount = route.legs.filter((leg) => calls[leg.load.id] === "declined").length
  const pricesChanged = route.legs.some(
    (leg) => calls[leg.load.id] === "agreed" && agreedPrices[leg.load.id] !== leg.revenue
  )
  const mapPoints = useMemo(() => routeMapPoints(route), [route])
  const incompleteCosts =
    route.profitStatus === "insufficient" || route.operatingCostRub === null || route.totalFuelCostRub === null

  return (
    // На компьютере результат раскладывается в две колонки: слева итог, карта,
    // звонки и плечи — то, по чему принимают решение; справа остаток биржи и
    // объяснение — то, куда смотрят, если решение не нравится. В одну колонку
    // это девять блоков подряд, и на мониторе они уходят за экран.
    <div className="assistant-result">
      <div className="assistant-result-main">
        {route.warnings && route.warnings.length > 0 ? (
          <details className="assistant-result-warning group rounded-xl border border-amber-500/35 bg-card text-foreground">
            <summary className="flex min-h-[48px] cursor-pointer list-none items-center gap-2 px-4 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
              <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0 text-amber-500" />
              <span className="flex-1">Что проверить · {route.warnings.length}</span>
              <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
            </summary>
            <ul className="max-h-64 list-disc space-y-2 overflow-y-auto border-t border-border px-4 py-3 pl-9 text-sm leading-snug [overflow-wrap:anywhere]">
              {route.warnings.map((warning, index) => (
                <li key={`${index}-${warning}`}>{warning}</li>
              ))}
            </ul>
          </details>
        ) : null}
        {route.commercial ? (
          <CommercialOpportunities report={route.commercial} accessScope={accessScope} key={route.id} />
        ) : null}
        {/* Итог: деньги — главное */}
        <Card className="assistant-result-summary">
          <p className="assistant-eyebrow">Предварительная цепочка</p>
          <p className="mt-1.5 text-[17px] font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">
            {formatCount(route.legs.length, ["груз", "груза", "грузов"])} ·{" "}
            {route.returnToStart === false ? "открытый маршрут" : "маршрут с возвратом"}
            {route.vehicle?.plate ? ` · ${route.vehicle.plate}` : ""}
          </p>
          <p className="mt-1 text-[12px] text-muted-foreground [overflow-wrap:anywhere]">
            Старт: {route.startCity} ·{" "}
            {route.returnToStart === false ? "без возврата" : `возврат: ${route.returnCity ?? route.startCity}`}
          </p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            Проверьте условия и согласуйте грузы. Телефоны указаны:{" "}
            {route.legs.filter((leg) => telHref(phones[leg.load.id] ?? leg.load.contactPhone)).length} из{" "}
            {route.legs.length}; неизвестный телефон не означает, что он недоступен.
          </p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            Ограничения дорог для грузовика и фактическое время отдыха водителя не проверены — проверьте отдельно.
          </p>
          {/* Рейс в одну сторону: обратного груза на бирже нет, и это сказано
            вслух, а не спрятано в «почему собрал так». Логист имеет право
            уехать — но должен видеть, за сколько километров пустого хода. */}
          {route.returnToStart === false ? (
            <p className="mt-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[12px] leading-snug text-amber-700 dark:text-amber-300">
              Открытый рейс: возврат машины не включён в маршрут и срок его завершения. Организуйте возврат отдельно.
            </p>
          ) : route.oneWay && route.emptyReturnKm > 0 ? (
            <p className="mt-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[12px] leading-snug text-amber-700 dark:text-amber-300">
              В этом варианте обратный груз не найден: {route.emptyReturnKm} км возврата рассчитаны порожними. Наличие
              других грузов и фактические расходы нужно проверить отдельно.
            </p>
          ) : null}
          {/* Что за машина: логист должен видеть, под что собрано — иначе
            «пятитонка с грузом на десять тонн» выглядит как ошибка сборщика. */}
          {route.vehicle ? (
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              {[
                route.vehicle.type,
                route.vehicle.capacity ? formatWeightKg(route.vehicle.capacity) : null,
                route.vehicle.volume ? `${route.vehicle.volume} м³` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : null}
          {pricesChanged ? (
            <p
              role="status"
              className="mt-2 rounded-lg bg-amber-500/15 px-3 py-2 text-sm font-medium text-amber-700 dark:text-amber-300"
            >
              Согласованные ставки изменились: цифры ниже пока по старому расчёту. Пересоберите маршрут или проверьте
              итог перед отправкой.
            </p>
          ) : null}
          {/* Главная цифра — то, что РЕАЛЬНО остаётся: выручка минус топливо и
            работа машины (водитель, износ, ТО, платные дороги). Раньше здесь
            стояла выручка минус топливо, и на рейсе «Ярославль → Казань» экран
            показывал +99 715 ₽ прибыли, хотя после водителя и износа остаётся
            ~58 500 ₽ — завышение на 37%. */}
          {/* Неполный расчёт нельзя называть прибылью: если часть расходов
            неизвестна, над цифрой стоит честная пометка, а причина — под ней.
            Раньше неизвестная статья молча равнялась нулю, и «прибыль»
            оказывалась больше, чем есть. */}
          {incompleteCosts ? (
            <p className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-1 text-[11.5px] font-medium text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-3.5 w-3.5" />
              расчёт неполный — это пока не прибыль
            </p>
          ) : null}
          <p className="mt-3 text-xs font-medium text-muted-foreground">Остаток после известных расходов, не прибыль</p>
          <p className="mt-1 text-[clamp(1.5rem,7vw,2.25rem)] font-bold leading-tight tracking-tight text-foreground [overflow-wrap:anywhere]">
            {route.netProfitRub !== null ? (
              <>
                {route.netProfitRub < 0 ? "−" : "+"}
                {formatMoney(Math.abs(route.netProfitRub))}
              </>
            ) : (
              "Результат не посчитан"
            )}
          </p>
          {incompleteCosts ? (
            <p className="mt-1 text-[12px] leading-snug text-muted-foreground">
              Это не итоговая прибыль: часть расходов или расстояний неизвестна, сумма может измениться.
              {route.revenueEstimated ? " Часть ставок оценочная и не подтверждена заказчиком." : ""}
              {(route.profitGaps ?? [])
                .filter((gap) => !gap.inNet)
                .slice(0, 2)
                .map((gap) => ` ${gap.article}: ${gap.reason}.`)}
            </p>
          ) : route.netProfitRub !== null ? (
            <p className="mt-1 text-[11.5px] leading-snug text-muted-foreground">
              {route.operatingCostRub === null ? "после топлива и известных расходов" : "после топлива и работы машины"}{" "}
              {route.returnToStart === false ? "без возврата" : `с возвратом в ${route.returnCity ?? route.startCity}`}
              {route.operatingCostRub !== null
                ? ` (${route.operatingCostPerKm} ₽/км: водитель, износ, ТО, платные дороги)`
                : ""}
              {route.totalProfitRub !== null
                ? ` · расчёт без обязательства возврата ${formatMoney(route.totalProfitRub)}`
                : ""}
            </p>
          ) : (
            <p className="mt-1 text-[12px] text-muted-foreground">
              У машины не заполнен расход топлива — прибыль нечем оценить
            </p>
          )}
          <div className="assistant-metrics mt-4 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-primary/15 pt-4 sm:grid-cols-3">
            <SummaryCell label="Ставки грузов" value={formatMoney(route.totalRevenue)} />
            <SummaryCell
              label="Топливо"
              value={route.totalFuelCostRub !== null ? `≈ ${formatMoney(route.totalFuelCostRub)}` : "—"}
            />
            <SummaryCell
              label="Работа машины"
              value={route.operatingCostRub !== null ? `≈ ${formatMoney(route.operatingCostRub)}` : "не определена"}
            />
            <SummaryCell label="Плеч" value={String(route.legs.length)} />
            <SummaryCell label="Расстояние" value={route.totalDistanceKm > 0 ? `≈ ${route.totalDistanceKm} км` : "—"} />
            <SummaryCell label="В пути" value={`${routeTimeText(route)} из ${route.maxHours} ч`} />
          </div>
          {typeof route.estimatedKm === "number" && route.estimatedKm > 0 ? (
            <p className="mt-3 text-[12px] leading-snug text-muted-foreground">
              Часть пробега оценена приблизительно — подробности в расчёте.
            </p>
          ) : null}

          {route.economicStrategy && <EconomicStrategyLine strategy={route.economicStrategy} />}
          <EconomicsDetails route={route} />
          <details className="assistant-breakdown mt-4">
            <summary>
              Доход, расходы и точность расчёта <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />
            </summary>
            <div className="pb-3">
              <div className="grid grid-cols-2 gap-4 pb-2">
                <SummaryCell
                  label="На км"
                  value={!incompleteCosts && route.profitPerKm !== null ? formatMoney(route.profitPerKm) : "—"}
                />
                <SummaryCell
                  label="В час"
                  value={!incompleteCosts && route.profitPerHour !== null ? formatMoney(route.profitPerHour) : "—"}
                />
              </div>
              <p className="mt-1 text-[12px] leading-snug text-muted-foreground">
                Топливо:{" "}
                {route.economicsDetails?.economics.fuelPricePerL != null
                  ? `${route.economicsDetails.economics.fuelPricePerL} ₽/л (сервер)`
                  : fuelNote}
                .{" "}
                {route.operatingCostRub === null
                  ? "Полная стоимость работы машины не определена."
                  : `Работа машины: ${route.operatingCostPerKm} ₽/км на весь пробег (водитель, износ, ТО, шины и платные дороги).`}
              </p>
              {/*
          Доход раздельно — требование ТЗ §8. Одно число «выручка» скрывало
          главное: часть денег подтверждена заказчиком, а часть — расчёт
          Loginex по аналогам. Пока цена не подтверждена, нижняя цифра — это
          финансовый результат расчёта, а не заработанные деньги.
        */}
              {typeof route.revenueConfirmed === "number" &&
              typeof route.revenueEstimated === "number" &&
              (route.revenueConfirmed > 0 || route.revenueEstimated > 0) ? (
                <div className="mt-2 rounded-lg border border-border bg-card px-2.5 py-2">
                  <p className="text-[11.5px] leading-snug text-muted-foreground">
                    доход: ставки из объявлений и согласованные {formatMoney(route.revenueConfirmed)}
                    {route.revenueEstimated > 0 ? ` · расчёт Loginex ${formatMoney(route.revenueEstimated)}` : ""}
                    {route.revenueEstimated === 0 ? " · условия объявлений требуют проверки" : ""}
                  </p>
                  <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">
                    расходы: известно{" "}
                    {route.operatingCostRub !== null && route.totalFuelCostRub !== null
                      ? formatMoney(route.operatingCostRub + route.totalFuelCostRub)
                      : "—"}
                    {(route.profitGaps ?? []).length > 0
                      ? ` · неизвестно статей: ${(route.profitGaps ?? []).length}`
                      : " · отдельные неучтённые расходы могут быть неизвестны"}
                  </p>
                  {route.profitDependsOnEstimate ? (
                    <p className="mt-1 flex items-start gap-1.5 text-[11.5px] font-medium leading-snug text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      прибыль зависит от неподтверждённой цены — это расчёт, а не заработанные деньги. Позвоните
                      перевозчику и внесите фактическую стоимость
                    </p>
                  ) : null}
                </div>
              ) : null}
              {/* Откуда километры. Замер этапа 6: оценка «прямая × 1,2» ошибается до
            −32 % на горных и объездных участках, а экономика рейса считается по
            километрам. Поэтому источник виден рядом с цифрами, а не в логах. */}
              {typeof route.measuredKm === "number" && typeof route.estimatedKm === "number" ? (
                <p className="mt-1 text-[11.5px] leading-snug text-muted-foreground">
                  километры: дорожные {new Intl.NumberFormat("ru-RU").format(route.measuredKm)} км
                  {route.estimatedKm > 0
                    ? `, оценено ${new Intl.NumberFormat("ru-RU").format(route.estimatedKm)} км — на этом участке возможна ошибка`
                    : ""}
                  {route.distanceProviders && route.distanceProviders.length > 0
                    ? ` (${route.distanceProviders.join(", ")})`
                    : ""}
                </p>
              ) : null}
              {(route.profitGaps ?? []).length > 0 ? (
                <ul className="mt-1.5 space-y-0.5 text-[11.5px] leading-snug text-amber-600 dark:text-amber-400">
                  {(route.profitGaps ?? []).map((gap, index) => (
                    <li key={index}>
                      · {gap.article}: {gap.reason}
                      {gap.estimateRub !== null
                        ? ` (не более ${formatMoney(gap.estimateRub)}${gap.inNet ? ", уже вычтено" : ""})`
                        : ""}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </details>

          {/* Когда выезжаем и когда дома — план поездки, а не только деньги */}
          <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted-foreground">
            <span>Выезд ≈ {formatDateTime(route.departAt.toISOString())}</span>
            <ArrowRight className="h-3 w-3 shrink-0" />
            <span>
              {route.returnToStart === false ? "Завершение рейса" : `Возврат в ${route.returnCity ?? route.startCity}`}{" "}
              ≈ {formatDateTime(route.homeAt.toISOString())}
            </span>
            {route.lateRiskLegs > 0 ? (
              <span className="inline-flex items-center gap-1 font-medium text-amber-600">
                <AlertTriangle className="h-3 w-3" />
                {formatCount(route.lateRiskLegs, ["плечо", "плеча", "плеч"])} с риском по дате
              </span>
            ) : null}
          </p>
          {route.returnBy ? (
            <p className="mt-1 text-[12px] font-medium text-amber-600">
              Завершить не позднее {formatDateTime(route.returnBy)} (время устройства).
            </p>
          ) : null}
          <p className="mt-1 text-[11px] text-muted-foreground">
            Время приблизительное, показано по часовому поясу вашего устройства.
          </p>

          {/* Варианты: логист выбирает, а не программа за него */}
          {variants.length > 1 ? (
            <div className="mt-3 border-t border-primary/15 pt-3">
              <p className="text-[12.5px] font-medium text-foreground">Другие варианты этого выезда</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {variants.map((variant, index) => (
                  <button
                    key={`${index}-${variant.route.id}`}
                    type="button"
                    onClick={() => onSelectVariant(index)}
                    className={`min-h-[38px] rounded-lg border px-3 text-left active:opacity-70 ${
                      index === activeVariant
                        ? "border-primary/40 bg-primary/15 text-amber-400"
                        : "border-border text-foreground/90"
                    }`}
                  >
                    <span className="block text-[13px] font-medium">{variant.label}</span>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {variant.hint} ·{" "}
                      {variant.route.netProfitRub === null ||
                      variant.route.profitStatus === "insufficient" ||
                      variant.route.operatingCostRub === null ||
                      variant.route.totalFuelCostRub === null
                        ? "расчёт расходов неполный"
                        : `предв. остаток ${formatMoney(variant.route.netProfitRub)}`}
                      {" · "}телефонов{" "}
                      {variant.route.legs.filter((leg) => telHref(phones[leg.load.id] ?? leg.load.contactPhone)).length}
                      /{variant.route.legs.length}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* Круг «база → база»: логист должен видеть, чем именно заканчивается
            рейс. Раньше строка появлялась только для порожнего возврата, и
            закрытый с грузом круг выглядел так же, как незакрытый. */}
          {route.returnToStart === false ? (
            <p className="mt-2 text-[12px] leading-snug text-amber-600">
              Это открытый рейс: возвращение к выбранной точке в маршрут не входит. Проверьте расходы на обратную
              дорогу.
            </p>
          ) : route.returnsHomeWithLoad && route.returnDeadheadKm === 0 ? (
            <p className="mt-2 text-[12px] leading-snug text-emerald-600">
              Машина возвращается в {route.returnCity ?? route.path[route.path.length - 1]} с грузом — порожнего
              возврата нет.
            </p>
          ) : route.returnDeadheadKm > 0 ? (
            <p className="mt-2 text-[12px] leading-snug text-muted-foreground">
              Возврат учтён{route.returnsHomeWithLoad ? " с грузом" : ""}, но последние ≈ {route.returnDeadheadKm} км
              {/* Часы — только когда они осмысленны: «≈ 1 ч» на 8 км читается как ошибка */}
              {route.returnDeadheadKm >= 30
                ? ` (≈ ${Math.round(route.returnDeadheadKm / AVG_DEADHEAD_KMH)} ч в пути)`
                : ""}{" "}
              до точки возврата ({route.returnCity ?? route.path[0]}) — порожняком; топливо и часы на них уже учтены в
              расчёте и в сроке.
            </p>
          ) : (
            <p className="mt-2 text-[12px] leading-snug text-muted-foreground">
              Возврат в {route.returnCity ?? route.startCity} учтён в расчёте маршрута.
            </p>
          )}

          {/* Длина рейса днями: логист планирует не километры, а смены */}
          <p className="mt-2 text-[12.5px] leading-snug text-muted-foreground">
            В пути {routeTimeText(route)} из лимита {route.maxHours} ч — с учётом дороги, погрузок, выгрузок, ожидания
            дат{route.returnToStart === false ? "" : " и возврата"}
            {routeRestHours(route) > 0 ? `, осталось ${hoursSpan(routeRestHours(route))}` : ", лимит выбран полностью"}
          </p>

          {/* Честная подпись о додоборе: почему цепочка не выросла */}
          {extendNote ? (
            <p className="mt-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-3 py-2 text-[12.5px] leading-snug text-foreground/90">
              {extendNote.text}
            </p>
          ) : null}

          {/* Что сделать, чтобы маршрут стал длиннее — по факту причины */}
          {/* Если додобор упал (справочник или биржа), совет «увеличьте радиус»
            врёт: радиус ни при чём, мы просто не увидели грузы. */}
          {route.growthHint && extendNote?.kind !== "exchange" && extendNote?.kind !== "geo" ? (
            <div className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2.5">
              <p className="text-[12.5px] leading-snug text-foreground/90">{route.growthHint}</p>
              {route.growthHours ? (
                <button
                  type="button"
                  onClick={() => onMoreHours(route.growthHours as number)}
                  className="mt-2 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-amber-500 px-3 text-[13px] font-medium text-zinc-950 active:opacity-70"
                >
                  <Clock className="h-4 w-4" />
                  Пересобрать на {hoursLabel(route.growthHours)}
                </button>
              ) : null}
            </div>
          ) : null}

          {route.unprofitable ? (
            <p className="mt-3 flex items-start gap-1.5 rounded-lg bg-destructive/10 px-2.5 py-2 text-[12.5px] leading-snug text-destructive">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Маршрут в убыток — отправлять невыгодно. Уберите груз или пересоберите.
            </p>
          ) : null}
          {route.needsFuelSetup ? (
            <p className="mt-2 text-[12px] leading-snug text-muted-foreground">
              Заполните расход топлива у машины, чтобы получить расчёт расходов.
            </p>
          ) : null}
        </Card>

        {/* Плечи: цепочка городов */}
        <section className="assistant-result-legs">
          <h2 className="mb-2 px-1 text-[14px] font-semibold text-foreground">Маршрут по плечам</h2>
          <div className="space-y-3">
            {route.legs.map((leg, index) => {
              const status = calls[leg.load.id] ?? "pending"
              const phone = telHref(phones[leg.load.id] ?? leg.load.contactPhone)
              return (
                <Card key={leg.load.id}>
                  <div className="flex items-start gap-3">
                    {/* Точка маршрута */}
                    <div className="flex flex-col items-center pt-1">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/15 text-[12px] font-semibold text-amber-400">
                        {index + 1}
                      </span>
                      {index < route.legs.length - 1 ? (
                        <span className="mt-1 w-px flex-1 bg-border" aria-hidden />
                      ) : null}
                    </div>

                    <div className="min-w-0 flex-1">
                      {/* Направление */}
                      <p className="flex flex-wrap items-center gap-1.5 text-[15px] font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">
                        <span>{shortCity(leg.load.fromCity)}</span>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span>{shortCity(leg.load.toCity)}</span>
                        {leg.load.manualImport && <span>· Свой заказ</span>}
                      </p>

                      {/* Обратка: груз везёт машину домой — порожнего возврата нет */}
                      {leg.returnsHome ? (
                        <p className="mt-1 inline-flex items-center gap-1 rounded-md bg-primary/12 px-1.5 py-0.5 text-[11.5px] font-medium text-amber-400">
                          <Home className="h-3 w-3" />
                          Обратка домой
                        </p>
                      ) : null}

                      {/* Компания и груз — отдельными строками, без склеек */}
                      <p className="mt-1 text-[13px] text-foreground/90 [overflow-wrap:anywhere]">
                        {leg.load.firmName?.trim() || "Фрахтователь не указан"}
                        {leg.load.cargoType ? ` · ${leg.load.cargoType}` : ""}
                      </p>
                      {/* Километры, вес и время — отдельными кусками с отступом,
                        а не одной строкой через «·». Иначе на узком экране
                        хвост «· 600 кг» уезжает на новую строку с точкой
                        впереди — логист читает это как обрыв вёрстки. */}
                      <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[12.5px] text-muted-foreground">
                        <span className="whitespace-nowrap">
                          {leg.loadedKm > 0 ? `≈ ${leg.loadedKm} км` : "расстояние неизвестно"}
                        </span>
                        {leg.load.weightKg ? (
                          <span className="whitespace-nowrap">{formatWeightKg(leg.load.weightKg)}</span>
                        ) : null}
                        {/* Часы в leg.hours — это дорога, погрузка с выгрузкой и,
                          если вождение упирается в суточную норму, отдых.
                          Писать «80 км · 6 ч в пути» нельзя: логист читает это
                          как «машина ползёт 6 часов». Поэтому составляющие —
                          раздельно, и отдых назван отдыхом. */}
                        {leg.hours > 0 ? (
                          <span>
                            {Math.max(1, Math.round(leg.deadheadKm / AVG_DEADHEAD_KMH + leg.loadedKm / AVG_LOADED_KMH))}{" "}
                            ч в пути + {handlingHours(leg.load.weightKg)} ч на погрузку/выгрузку
                            {Math.round(leg.deadheadKm / AVG_DEADHEAD_KMH + leg.loadedKm / AVG_LOADED_KMH) >
                            DRIVE_LIMIT_HOURS
                              ? ` + отдых ${REST_HOURS} ч (норма вождения ${DRIVE_LIMIT_HOURS} ч в сутки)`
                              : ""}
                          </span>
                        ) : null}
                      </p>

                      {!leg.load.isOwnOrder ? (
                        <p className="mt-1 text-[12px] text-muted-foreground">
                          {observedAtText(leg.load.scannedAt)} · наличие груза нужно подтвердить у заказчика
                        </p>
                      ) : null}

                      {/* Дата загрузки: по ней логист понимает, успевает ли цепочка */}
                      <p
                        className={`mt-0.5 flex items-center gap-1 text-[12.5px] ${
                          leg.lateRisk ? "font-medium text-amber-600" : "text-muted-foreground"
                        }`}
                      >
                        {leg.lateRisk ? <AlertTriangle className="h-3 w-3 shrink-0" /> : null}
                        {leg.loadsAt
                          ? `Загрузка ${formatDateShort(leg.loadsAt.toISOString())}`
                          : "Дата загрузки не названа"}
                        {leg.loadsAt ? ` · приедем ≈ ${formatDateShort(leg.etaAt.toISOString())}` : ""}
                      </p>
                      {leg.waitHours >= 1 ? (
                        <p className="mt-0.5 text-[12px] text-muted-foreground">
                          Ждём загрузки ≈ {Math.round(leg.waitHours)} ч — это время тоже в маршруте
                        </p>
                      ) : null}

                      {/* Деньги плеча */}
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="text-[14px] font-semibold tabular-nums text-foreground">
                          {formatMoney(leg.revenue)}
                        </span>
                        {leg.profitRub !== null ? (
                          <span
                            className={`text-[12.5px] font-medium tabular-nums ${
                              leg.profitRub >= 0 ? "text-amber-400" : "text-destructive"
                            }`}
                          >
                            прибыль {leg.profitRub >= 0 ? "+" : "−"}
                            {formatMoney(Math.abs(leg.profitRub))}
                          </span>
                        ) : null}
                      </div>

                      {leg.deadheadKm > 0 ? (
                        <p className="mt-1 text-[12px] text-muted-foreground">
                          +≈ {leg.deadheadKm} км подъезда к погрузке — учтено в расчёте плеча
                        </p>
                      ) : null}

                      {/* Звонок и статус */}
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {leg.load.manualImport ? null : phone ? (
                          <a
                            href={phone}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#1f6f3f] px-3 text-[13px] font-medium text-white active:opacity-70"
                          >
                            <Phone className="h-3.5 w-3.5" />
                            {phone.slice(4)}
                          </a>
                        ) : leg.load.isOwnOrder ? (
                          <Link
                            href={`/lm/orders/${encodeURIComponent(leg.load.id)}`}
                            className="inline-flex min-h-[38px] items-center rounded-lg border border-border px-3 text-[13px] underline"
                          >
                            Указать телефон в заказе
                          </Link>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onFetchPhone(leg.load.id)}
                            disabled={contactBusy !== null}
                            title="Показать контакт фрахтователя — один запрос в ATI по вашему нажатию"
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#1f6f3f] px-3 text-[13px] font-medium text-white active:opacity-70 disabled:opacity-50"
                          >
                            {contactBusy === leg.load.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Phone className="h-3.5 w-3.5" />
                            )}
                            Контакты
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onCall(leg.load.id, "agreed")}
                          className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg border px-2.5 text-[12.5px] active:opacity-70 ${
                            status === "agreed"
                              ? "border-primary/40 bg-primary/15 text-amber-400"
                              : "border-border text-foreground/90"
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" />
                          Договорились
                        </button>
                        <button
                          type="button"
                          onClick={() => onCall(leg.load.id, "declined")}
                          disabled={rebuilding || status === "declined"}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-border px-2.5 text-[12.5px] text-foreground/90 active:opacity-70"
                        >
                          <X className="h-3.5 w-3.5" />
                          Отказ
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemove(leg.load.id)}
                          className="inline-flex min-h-[38px] items-center rounded-lg px-2 text-[12.5px] text-muted-foreground active:opacity-70"
                        >
                          Убрать
                        </button>
                      </div>

                      {status === "declined" ? (
                        <p role="status" className="mt-2 text-xs text-amber-600 dark:text-amber-400">
                          {rebuilding
                            ? "Отказ отмечен. Ищем замену…"
                            : extendNote?.kind === "empty"
                              ? extendNote.text
                              : "Отказ отмечен. Груз исключён из пересчёта и не может быть отправлен."}
                        </p>
                      ) : null}
                      {contactErrors[leg.load.id] ? (
                        <p role="alert" className="mt-2 text-xs text-destructive">
                          {contactErrors[leg.load.id]} Номер можно ввести вручную в блоке «Проверить контакты цепочки».
                        </p>
                      ) : null}
                      {status === "agreed" ? (
                        <p className="mt-1.5 text-[12px] font-medium text-amber-400">
                          Согласовано: {formatMoney(agreedPrices[leg.load.id])} — груз останется при пересборке
                        </p>
                      ) : null}
                    </div>
                  </div>
                </Card>
              )
            })}
          </div>
        </section>

        {/* Договорённости: сколько созвонили */}
        {agreedCount + declinedCount > 0 ? (
          <p className="assistant-result-progress px-1 text-[12.5px] text-muted-foreground">
            Созвонились: {agreedCount} из {route.legs.length} договорились, {declinedCount} отказали
          </p>
        ) : null}

        <div className="assistant-result-contacts">
          <ContactLookup
            loads={route.legs.map((leg) => leg.load)}
            phones={phones}
            contactBusy={contactBusy}
            onFetchPhone={onFetchPhone}
            onSavePhone={onSavePhone}
            routeContacts
          />
        </div>
        <div className="assistant-result-other-contacts">
          <ContactLookup
            loads={contactCandidates.filter((load) => !route.legs.some((leg) => leg.load.id === load.id))}
            onSavePhone={onSavePhone}
            phones={phones}
            contactBusy={contactBusy}
            onFetchPhone={onFetchPhone}
          />
        </div>

        {/* Отправка машины */}
        <Card className="assistant-action-panel assistant-result-dispatch">
          <p className="assistant-eyebrow mb-2">Следующий шаг</p>
          <label htmlFor="dispatch-driver" className="mb-2 block text-sm font-medium">
            Водитель рейса
          </label>
          <select
            id="dispatch-driver"
            value={selectedDriverId}
            onChange={(event) => onSelectDriver(event.target.value)}
            className="mb-3 min-h-[48px] w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground"
          >
            <option value="">Выберите водителя</option>
            {drivers
              .filter(
                (driver) =>
                  driver.status === "available" && (!driver.vehicleId || driver.vehicleId === route.vehicle?.id)
              )
              .map((driver) => (
                <option key={driver.id} value={driver.id}>
                  {driver.name}
                  {driver.vehicleId === route.vehicle?.id ? " · закреплён за машиной" : ""}
                </option>
              ))}
          </select>
          <p className="text-[12.5px] leading-snug text-muted-foreground">
            {agreedCount === route.legs.length &&
            route.legs.length > 0 &&
            route.legs.every((leg) => telHref(phones[leg.load.id] ?? leg.load.contactPhone))
              ? "Все грузы согласованы, телефоны указаны. Проверьте расчёт перед отправкой."
              : "Для отправки согласуйте каждый груз и укажите телефон."}
          </p>
          <button
            type="button"
            onClick={onSend}
            disabled={sending}
            className="mt-3 flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 text-[16px] font-semibold text-zinc-950 active:opacity-70 disabled:opacity-40"
          >
            {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Truck className="h-5 w-5" />}
            {sending ? "Отправляю машину…" : "Отправить машину"}
          </button>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1">
            <button
              type="button"
              onClick={onRebuild}
              className="inline-flex min-h-[40px] items-center gap-1.5 text-[13px] font-medium text-foreground/80 active:opacity-70"
            >
              <RefreshCw className="h-4 w-4" />
              Пересобрать маршрут
            </button>
            <button
              type="button"
              onClick={onBack}
              className="inline-flex min-h-[40px] items-center gap-1.5 text-[13px] font-medium text-foreground/80 active:opacity-70"
            >
              <MapPin className="h-4 w-4" />
              Другой город
            </button>
          </div>
        </Card>
      </div>

      <aside className="assistant-result-aside">
        {/* Полный порядок операций виден даже при отсутствии координат для карты. */}
        <section className="assistant-result-map">
          <h2 className="mb-2 px-1 text-[14px] font-semibold text-foreground">Как едем</h2>
          <Card>
            <div className="assistant-map-layout">
              <ol className="assistant-itinerary" aria-label="Последовательность маршрута">
                <li>
                  <span className="assistant-itinerary-dot assistant-itinerary-dot--start" />{" "}
                  <span>
                    <b>Старт</b>
                    <br />
                    {route.startCity}
                  </span>
                </li>
                {route.operations
                  ? route.operations.map((operation, index) => {
                      const load = route.legs.find((leg) => leg.load.id === operation.loadId)?.load
                      const place =
                        operation.label ||
                        (operation.kind === "load" ? load?.fromCity : load?.toCity) ||
                        "место не указано"
                      return (
                        <li key={`${index}-${operation.loadId}`}>
                          <span className="assistant-itinerary-dot">{index + 1}</span>
                          <span>
                            <b>{operation.kind === "load" ? "Погрузка" : "Выгрузка"}</b>
                            <br />
                            {place}
                          </span>
                        </li>
                      )
                    })
                  : route.legs.flatMap((leg, index) => [
                      <li key={`${index}-load`}>
                        <span className="assistant-itinerary-dot">{index * 2 + 1}</span>
                        <span>
                          <b>Погрузка</b>
                          <br />
                          {leg.load.fromCity}
                        </span>
                      </li>,
                      <li key={`${index}-unload`}>
                        <span className="assistant-itinerary-dot">{index * 2 + 2}</span>
                        <span>
                          <b>Выгрузка</b>
                          <br />
                          {leg.load.toCity}
                        </span>
                      </li>,
                    ])}
                {route.returnToStart !== false ? (
                  <li>
                    <span className="assistant-itinerary-dot assistant-itinerary-dot--start" />
                    <span>
                      <b>Возврат</b>
                      <br />
                      {route.returnCity ?? route.startCity}
                    </span>
                  </li>
                ) : null}
              </ol>
              <div className="assistant-map-visual">
                {mapPoints.length > 1 ? (
                  <RouteChainMapLazy points={mapPoints} />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Карта недоступна: координаты одной или нескольких точек не определены.
                  </p>
                )}
              </div>
            </div>
          </Card>
        </section>

        {/* Кому позвонить: рабочий список в порядке плеч */}
        <div className="assistant-result-calls">
          <CallSheet
            route={route}
            variants={variants}
            calls={calls}
            phones={phones}
            contactBusy={contactBusy}
            contactErrors={contactErrors}
            rebuilding={rebuilding}
            rebuildMessage={extendNote?.kind === "empty" ? extendNote.text : null}
            onFetchPhone={onFetchPhone}
            onCall={onCall}
          />
        </div>

        <div className="assistant-result-unpriced">{unpricedBlock}</div>

        {/* Подробности: что осталось на бирже */}
        <section className="assistant-result-leftover">
          <button
            type="button"
            onClick={() => setDetailsOpen((value) => !value)}
            className="flex min-h-[40px] w-full items-center justify-between rounded-xl px-1 text-[13px] font-medium text-foreground/80 active:opacity-70"
          >
            Что осталось на бирже ({route.leftover.usable})
            {detailsOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {detailsOpen ? (
            <div className="mt-2 space-y-1.5">
              {/* Сколько чего: «осталось 99» — полуправда, если почти все без ставки */}
              <p className="px-1 text-[12.5px] leading-snug text-muted-foreground">
                {route.leftover.usable > 0
                  ? `${formatCount(route.leftover.usable, ["груз", "груза", "грузов"])} подошли бы под машину, со ставкой и датой, но в цепочку не встали`
                  : "Грузов, которые подошли бы под машину и дату, не осталось"}
                {/* Причины из другой выборки: это грузы, отсеянные ещё до цепочки */}
                {[route.leftover.noRate, route.leftover.pastDate, route.leftover.notFit].some((value) => value > 0)
                  ? ` · ещё в регионе: ${[
                      route.leftover.noRate > 0 ? `${route.leftover.noRate} без озвученной ставки` : null,
                      route.leftover.pastDate > 0 ? `${route.leftover.pastDate} с прошедшей датой загрузки` : null,
                      route.leftover.notFit > 0 ? `${route.leftover.notFit} не влезает в эту машину` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}`
                  : ""}
              </p>
              {/* Счётчик выше — про осмотренные грузы, а не про всю биржу */}
              {loadsScanned < loadsTotal ? (
                <p className="px-1 text-[12.5px] leading-snug text-muted-foreground">
                  В расчёте — {loadsScanned} груза из {loadsTotal} вашего региона: помощник смотрит свежие записи кэша.
                </p>
              ) : null}
              {route.excluded.length === 0 ? (
                <p className="px-1 text-[12.5px] text-muted-foreground">Все грузы биржи уже в маршруте.</p>
              ) : (
                route.excluded.slice(0, 20).map(({ load, reason }) => (
                  <div key={load.id} className="flex items-start gap-2 rounded-xl border border-border px-3 py-2">
                    <Package className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] text-foreground">
                        {shortCity(load.fromCity)} → {shortCity(load.toCity)}
                      </p>
                      <p className="mt-0.5 text-[12px] text-muted-foreground">
                        {load.firmName?.trim() || "фрахтователь не указан"} · {reason}
                        {/* Дата загрузки: на одном маршруте у перевозчика бывает
                          несколько грузов под разные числа, и без даты в списке
                          это выглядит как один и тот же груз, повторённый дважды.
                          Живой замер: «Ростов-на-Дону → Ярославль» от частника
                          светилась пятью одинаковыми строками — с датами видно,
                          что это пять разных грузов. Если причина уже говорит,
                          что дата прошла, вторым разом её не повторяем. */}
                        {load.loadingDate && !/дата загрузки прошла/.test(reason)
                          ? ` · загрузка ${formatDateShort(String(load.loadingDate))}`
                          : ""}
                      </p>
                    </div>
                    {load.priceRub ? (
                      <span className="shrink-0 text-[12.5px] tabular-nums text-foreground/90">
                        {formatMoney(load.priceRub)}
                      </span>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          ) : null}
        </section>

        {/* Подробности: почему так собрал */}
        <section className="assistant-result-why">
          <button
            type="button"
            onClick={() => setWhyOpen((value) => !value)}
            className="flex min-h-[40px] w-full items-center justify-between rounded-xl px-1 text-[13px] font-medium text-foreground/80 active:opacity-70"
          >
            Почему собрал так
            {whyOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {whyOpen ? (
            <ul className="mt-2 space-y-1.5 px-1">
              {route.reasons.map((reason) => (
                <li key={reason} className="text-[12.5px] leading-snug text-muted-foreground">
                  · {reason}
                </li>
              ))}
              {keepIds.length > 0 ? (
                <li className="text-[12.5px] leading-snug text-muted-foreground">
                  · Согласованные вами грузы: {keepIds.length}
                </li>
              ) : null}
              {/* Правило выбора сказано вслух. Логист имеет право знать, что
                именно оптимизирует помощник: срок — жёсткий, деньги — внутри
                него. Иначе «почему не взял этот груз» остаётся догадкой. */}
              <li className="text-[12.5px] leading-snug text-muted-foreground">
                · Расчёт ограничен {route.maxHours} ч{route.returnBy ? " и выбранной датой завершения" : ""}.
                Рекомендация сравнивает расчётный остаток за рейс с учётом возврата; показатель в час показан отдельно.
                Фактическое время и затраты могут отличаться, а не все грузы обязательно попали в поиск.
              </li>
            </ul>
          ) : null}
        </section>
      </aside>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Карта цепочки и список звонков
// ---------------------------------------------------------------------------

/** Leaflet тянет window при загрузке — на сервере упал бы при пререндере. */
const RouteChainMapLazy = dynamic(
  () => import("@/components/logist-mobile/route-chain-map").then((module) => module.RouteChainMap),
  { ssr: false }
)

/**
 * Список звонков — рабочее окно логиста.
 *
 * Плечи ниже показывают деньги и детали, но звонить нужно быстро и по
 * порядку: фрахтователей пять, и лезть за каждым в карточку с расчётами
 * неудобно. Поэтому сверху — плоский список «компания → позвонить →
 * договорились / отказ», а статус один на всё: он же виден в плечах.
 */
function CallSheet({
  route,
  variants,
  calls,
  phones,
  contactBusy,
  contactErrors,
  rebuilding,
  rebuildMessage,
  onFetchPhone,
  onCall,
}: {
  route: BuiltRoute
  variants: RouteVariant[]
  calls: Record<string, CallStatus>
  onCall: (loadId: string, status: CallStatus) => void
  /** Контакты фрахтователей, показанные по нажатию диспетчера */
  phones: Record<string, string>
  contactBusy: string | null
  contactErrors: Record<string, string>
  rebuilding: boolean
  rebuildMessage: string | null
  onFetchPhone: (loadId: string) => void
}) {
  const agreed = route.legs.filter((leg) => calls[leg.load.id] === "agreed").length
  const prioritized = route.legs
    .map((leg, index) => ({
      leg,
      index,
      shared: variants.filter((variant) => variant.route.legs.some((item) => item.load.id === leg.load.id)).length,
    }))
    .sort(
      (a, b) =>
        Number(calls[a.leg.load.id] === "agreed") - Number(calls[b.leg.load.id] === "agreed") ||
        b.shared - a.shared ||
        Number(b.leg.returnsHome) - Number(a.leg.returnsHome) ||
        a.index - b.index
    )
  return (
    <Card>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[13px] font-medium text-foreground">Кому позвонить</p>
        <p className="text-[12px] text-muted-foreground">
          договорились {agreed} из {route.legs.length}
        </p>
      </div>
      <p className="mt-1 text-[12px] leading-snug text-muted-foreground">
        Сначала общие для вариантов грузы и обратка. Согласованные грузы обязательны при пересчёте; подходящий круг не
        гарантирован.
      </p>
      <div className="mt-2.5 space-y-1.5">
        {prioritized.map(({ leg, index }) => {
          const status = calls[leg.load.id] ?? "pending"
          const phone = telHref(phones[leg.load.id] ?? leg.load.contactPhone)
          return (
            <div
              key={leg.load.id}
              className={`flex flex-wrap items-center gap-2 rounded-xl border px-2.5 py-2 ${
                status === "agreed"
                  ? "border-primary/30 bg-primary/[0.06]"
                  : status === "declined"
                    ? "border-amber-500/40 bg-amber-500/5"
                    : "border-border"
              }`}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-secondary text-[12px] font-semibold text-foreground/80">
                {index + 1}
              </span>
              <div className="min-w-[160px] flex-1">
                <p className="truncate text-[13px] font-medium text-foreground">
                  {leg.load.firmName?.trim() || "Фрахтователь не указан"}
                </p>
                <p className="truncate text-[12px] text-muted-foreground">
                  {shortCity(leg.load.fromCity)} → {shortCity(leg.load.toCity)}
                  {leg.loadsAt ? ` · ${formatDateShort(leg.loadsAt.toISOString())}` : " · дата не названа"}
                </p>
              </div>
              {phone ? (
                <a
                  href={phone}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg bg-[#1f6f3f] px-2.5 text-[12.5px] font-medium text-white active:opacity-70"
                >
                  <Phone className="h-3.5 w-3.5" />
                  {phone.slice(4)}
                </a>
              ) : !leg.load.isOwnOrder ? (
                <button
                  type="button"
                  onClick={() => onFetchPhone(leg.load.id)}
                  disabled={contactBusy !== null}
                  title="Показать контакт фрахтователя — один запрос в ATI по вашему нажатию"
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg bg-[#1f6f3f] px-2.5 text-[12.5px] font-medium text-white active:opacity-70 disabled:opacity-50"
                >
                  {contactBusy === leg.load.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Phone className="h-3.5 w-3.5" />
                  )}
                  Контакты
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => onCall(leg.load.id, "agreed")}
                aria-label="Договорились"
                className={`inline-flex min-h-9 shrink-0 items-center justify-center gap-1 rounded-lg border px-2 text-xs active:opacity-70 ${
                  status === "agreed"
                    ? "border-primary/40 bg-primary/15 text-amber-400"
                    : "border-border text-foreground/80"
                }`}
              >
                <Check className="h-4 w-4" />
                Согласовать
              </button>
              <button
                type="button"
                disabled={rebuilding || status === "declined"}
                onClick={() => onCall(leg.load.id, "declined")}
                aria-label="Отказ"
                className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1 rounded-lg border border-border px-2 text-xs text-foreground/80 active:opacity-70"
              >
                <X className="h-4 w-4" />
                Отказ
              </button>
              {status === "declined" ? (
                <p role="status" className="w-full text-xs text-amber-600 dark:text-amber-400">
                  {rebuilding
                    ? "Отказ отмечен. Ищем замену…"
                    : (rebuildMessage ?? "Отказ отмечен. Груз исключён из пересчёта и не может быть отправлен.")}
                </p>
              ) : null}
              {contactErrors[leg.load.id] ? (
                <p role="alert" className="w-full text-xs text-destructive">
                  {contactErrors[leg.load.id]} Номер можно ввести вручную в блоке «Проверить контакты цепочки».
                </p>
              ) : null}
            </div>
          )
        })}
      </div>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Мелочи
// ---------------------------------------------------------------------------

/**
 * Сколько времени займёт маршрут — по часам, как его и планирует логист:
 * дорога (~55 км/ч с грузом) + погрузка-выгрузка по весу груза + отдых
 * водителя (11 ч после 9 ч за рулём) + возврат.
 * Ориентир для планировщика, а не обещание: точное время — после согласования.
 */
/**
 * «1 груз тяжелее» против «3 груза тяжелее»: без этого на экране стояло
 * «1 груз(ов) тяжелее ваших машин» — машинный текст в живом приложении.
 */
function loadsPhrase(count: number, one: string, many: string): string {
  const n = Math.abs(count) % 100
  const tail = n % 10
  const word = n > 10 && n < 20 ? "грузов" : tail === 1 ? "груз" : tail > 1 && tail < 5 ? "груза" : "грузов"
  return `${count} ${word} ${count === 1 ? one : many}`
}

/** Сколько часов лимита осталось незанятыми — для честной строки про срок. */
function routeRestHours(route: BuiltRoute): number {
  return Math.round((route.maxHours - route.totalHours) * 10) / 10
}

function routeTimeText(route: BuiltRoute): string {
  const hours = route.totalHours
  if (!hours || hours <= 0) return "—"
  if (hours < 24) return `${Math.round(hours)} ч`
  const days = Math.round((hours / 24) * 10) / 10
  if (days === 1) return `1 день (${Math.round(hours)} ч)`
  if (days < 5) return `${days} дня (${Math.round(hours)} ч)`
  return `${days} дней (${Math.round(hours)} ч)`
}

/**
 * Сколько грузов подходит под выбранную машину — и почему остальные нет.
 *
 * Зачем на экране выбора: логист выбирает машину до сборки и должен видеть,
 * что она возьмёт. Иначе получается разговор «я выбрал пятитонку, а в неё
 * положили десять тонн» — а причина в том, что вес и кузов никто не сверял.
 */
function VehicleFitNote({ vehicle, loads }: { vehicle: BuilderVehicle; loads: BuilderLoad[] }) {
  const fit = explainVehicleMismatch(loads, vehicle)
  if (fit.total === 0) return null
  const reasons: string[] = []
  if (fit.overweight > 0) reasons.push(`${fit.overweight} тяжелее ${formatWeightKg(vehicle.capacity ?? 0)}`)
  if (fit.oversize > 0) reasons.push(`${fit.oversize} больше ${vehicle.volume ?? 0} м³`)
  if (fit.body > 0) reasons.push(`${fit.body} не встанут в ${vehicle.type ?? "этот кузов"}`)
  const tone =
    fit.fits === 0
      ? "border-warning/30 bg-warning/[0.06] text-foreground/90"
      : "border-border bg-secondary/40 text-muted-foreground"
  return (
    <div className={`mt-2 rounded-xl border px-3 py-2 text-[12px] leading-snug ${tone}`}>
      {fit.fits === 0 ? (
        <p>
          Под эту машину не подходит ни один груз из пула: {reasons.join(", ")}. Выберите машину побольше или сузьте
          груз по весу на бирже.
        </p>
      ) : (
        <p>
          Подходит {fit.fits} из {fit.total} грузов пула
          {reasons.length > 0 ? `: не берём ${reasons.join(", ")}` : ""}.
        </p>
      )}
    </div>
  )
}

function SummaryCell({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  /** Откуда цифра — мелким шрифтом под значением (цена топлива, регион, дата) */
  hint?: string
}) {
  return (
    <div>
      <p className="text-[11.5px] text-muted-foreground">{label}</p>
      <p className="text-[14px] font-semibold tabular-nums text-foreground">{value}</p>
      {hint ? <p className="text-[11px] leading-tight text-muted-foreground/80">{hint}</p> : null}
    </div>
  )
}
