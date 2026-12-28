// lib/logist-mobile/route-builder.ts
//
// Сборщик МАРШРУТА из грузов биржи ATI — «сердце» помощника.
//
// Зачем отдельно от route-assistant: помощник сборки заказов решал другую
// задачу — раскладывать СВОИ заказы по направлениям. Здесь логика другая,
// ровно как работает реальный логист на бирже:
//
//   1. есть точка старта — база или город, где стоит машина;
//   2. из неё берём груз (из того же города или «по пути» — в пределах
//      радиуса, если известны координаты) и едем в его город выгрузки;
//   3. оттуда — следующий груз, и так складывается цепочка А → Б → В;
//   4. на каждом плече машина едет гружёной; прибыль = ставка − топливо
//      на гружёный путь и на подъезд к погрузке;
//   5. убыточные плечи не берём — маршрут должен окупаться на каждом шаге;
//   6. в конце цепочки считаем дорогу домой: если обратного груза нет,
//       порожний пробег входит в расходы, и прибыль это учитывает.
//
// Модуль чистый (без Next, Prisma, React) — его проверяет юнит-тест
// tests/logist-mobile-route-builder.test.mjs.

import type { Economics, ReturnOption, RoutePlan } from "../routing/types"
import type { CommercialReport } from "../routing/commercial"
import { preliminaryPool } from "../routing/preliminary-pool"
import { estimateFuelL } from "../fleet/fuel"
import { cityGenitive } from "./city-case"
import { normalizeCityKey, samePlace } from "./city-norm"
import { formatCount, formatDateShort, formatMoney, plural, shortCity } from "./format"

// ---------------------------------------------------------------------------
// Вход
// ---------------------------------------------------------------------------

/** Точка на карте. */
export interface Point {
  lat: number
  lng: number
}

/** Груз биржи, каким его отдаёт /api/ati/loads (строка AtiCache). */
export interface BuilderLoad {
  /** id строки в нашей базе — по нему потом «берём в работу» */
  id: string
  loadId: string
  fromCity: string
  toCity: string
  weightKg: number | null
  volumeM3: number | null
  cargoType: string | null
  /**
   * Какие кузова допускает фрахтователь — строкой из биржи:
   * «Тент, Фургон, Контейнеровоз, Кузов #16». Пусто — не назвал.
   * По этому полю проверяем, что груз вообще можно ставить в нашу машину.
   */
  truckType?: string | null
  /** Ставка фрахтователя, ₽ */
  priceRub: number | null
  /** Ставка с НДС, если включена */
  priceWithNds: number | null
  /** Статус исходной ставки; оценка не является выручкой. */
  priceStatus?: "CONFIRMED" | "ESTIMATED" | "NEGOTIATION_REQUIRED" | "UNKNOWN" | null
  /** Только для отображения: ориентир никогда не является ставкой. */
  priceDisplay?: import("../pricing/format").PriceDisplay | null
  /** Километры гружёного плеча по данным ATI */
  distanceKm: number | null
  firmName: string | null
  /**
   * Ссылка на «Паспорт фирмы» в ATI — там телефон фрахтователя виден.
   * ATI API контакты не отдаёт (все пути 404) и ругает за их автоматический
   * сбор, поэтому телефон смотрят на самом ATI.
   */
  firmUrl: string | null
  /** Телефон фрахтователя — если логист уже вписал его вручную */
  contactPhone: string | null
  /** Когда это объявление в последний раз было в полученной выборке. */
  scannedAt?: string | Date | null
  /** Technical cache retention, not proof that the offer remains available. */
  expiresAt?: string | Date | null
  /** Origin is explicit; an omitted value is not proof of an external load. */
  organizationId?: string | null
  availabilityOrigin?: "external" | "own"
  ownOrderStatus?: string
  ownRouteId?: string | null
  ownArchivedAt?: string | null
  ownAtiCacheId?: string | null
  ownAssignedDriverId?: string | null
  ownAssignedVehicleId?: string | null
  /** Only independently established instant boundaries belong here. */
  pickupWindow?: { from?: string | null; to?: string | null }
  /** Дата загрузки (ISO) — просроченные грузы не берём */
  loadingDate: string | null
  status: string
  /** Координаты города погрузки — если геокодер знает город */
  fromPoint?: Point | null
  /** Координаты города выгрузки */
  toPoint?: Point | null
  /**
   * Логист решил взять груз, хотя кузов не совпадает («фрахтователь просит
   * рефрижератор, у нас изотерм — уточню по телефону»).
   *
   * Зачем: биржа часто пишет «Рефрижератор» для обычного ТНП, и жёсткий
   * фильтр выбрасывал такие грузы молча. Теперь они видны списком, и логист
   * может взять их осознанно — но по умолчанию в маршрут не идут.
   */
  bodyOverride?: boolean
  /** Собственный заказ компании (не с биржи ATI). */
  isOwnOrder?: boolean
  serverDiscovered?: boolean
  /** Independent customer import, never an ATI contact. */
  manualImport?: boolean
}

/** Машина автопарка, какая нужна билдеру. */
export interface BuilderVehicle {
  id: string
  plate: string
  type?: string | null
  /** Грузоподъёмность, кг */
  capacity?: number | null
  /** Объём, м³ */
  volume?: number | null
  /**
   * Особенности из карточки машины: строка JSON (`["Гидроборт"]`), массив или
   * запись через запятую. Логист отмечает там «Рефрижератор» или «Изотерм» —
   * это его заявка, какие грузы машина возит, и подбор обязан её учитывать.
   */
  features?: unknown
  status?: string | null
  /** Паспортный расход, л/100 км */
  fuelConsumptionPer100?: number | null
  /**
   * Работа ЭТОЙ машины, ₽/км (водитель, износ, ТО, шины, платные дороги,
   * стоянки). Пусто — берётся ставка организации из настроек.
   */
  operatingCostPerKm?: number | null
  /**
   * Расход не заполнен в карточке машины — стоит оценка по типу кузова.
   * Экран честно пишет об этом: прибыль примерная, точные литры появятся,
   * когда расход заполнят.
   */
  fuelEstimated?: boolean
}

export interface BuildRouteOptions {
  /** Explicit opt-in: proposals only, never execution authorization. */
  preliminaryMode?: boolean
  manualImportLoads?: readonly import("../import/orders-csv").ManualImportLoad[]
  confirmedPickupIds?: readonly string[]
  candidateScope?: "SELECTED_ONLY" | "ORG_CACHE_DISCOVERY"
  commercialMode?: boolean
  preliminaryOrganizationId?: string
  preliminaryUserId?: string
  /** In-memory identity for the currently mounted authenticated session. */
  preliminarySession?: object
  /** Служебное: не проверять подсказку «поставьте срок N» повторной сборкой */
  skipGrowthCheck?: boolean
  /** Newly fetched loads, to retain them when the server pool is capped. */
  preferredIds?: readonly string[]
  /** Предлагать только грузы с известным телефоном. */
  contactableOnly?: boolean
  /** Ставки, согласованные логистом в текущем подборе, только для keepIds. */
  agreedPrices?: Readonly<Record<string, number>>
  /**
   * Стоимость работы машины без топлива, ₽/км: водитель, износ, ТО, шины,
   * платные дороги, стоянки. По умолчанию — DEFAULT_OPERATING_COST_PER_KM.
   * 0 отключает вычет: тогда «прибыль» снова станет «после топлива».
   */
  operatingCostPerKmRub?: number
  /** Искать варианты цепочки (луч), а не только жадно. По умолчанию — да. */
  variantSearch?: boolean
  /** Настройки луча (для аудита и тестов); по умолчанию — из констант. */
  beam?: { width: number; branch: number; chains: number }
  /** Город, где стоит машина (база). Пусто — начнём от самого выгодного груза */
  startCity: string
  /** Грузы биржи */
  loads: BuilderLoad[]
  /** Автопарк */
  vehicles: BuilderVehicle[]
  /** Цена литра топлива для оценки себестоимости; null — нечем считать */
  fuelPriceRubPerL: number | null
  /**
   * Сколько времени максимум длится маршрут, часы. Логист планирует
   * сменами, а не плечами: «рейс на 2 дня» — понятная задача, «4 плеча» —
   * нет. Время плеча = гружёный путь + подъезд + погрузка/выгрузка.
   * По умолчанию 72 часа (3 смены).
   */
  maxHours?: number
  /**
   * Минимальная прибыльность плеча, ₽/км. Ниже — плечо не берём: логист
   * не поедет за копейки. По умолчанию 25 ₽/км.
   */
  minProfitPerKm?: number
  /**
   * Радиус «по пути», км: груз можно взять, если его город погрузки
   * не дальше этого от текущей точки маршрута. Ноль — только точное
   * совпадение города. По умолчанию 150 км.
   */
  detourKm?: number
  /**
   * Радиус поиска ПЕРВОГО груза от базы, км. Порожний выезд за грузом —
   * обычное дело: логист готов проехать 300–500 км, если ставка это
   * покрывает. Поэтому первый груз ищем шире, чем «по пути». Ноль —
   * только точное совпадение города. По умолчанию 300 км.
   */
  startRadiusKm?: number
  /** Координаты города старта — для радиуса «по пути» и возврата домой */
  startPoint?: Point | null
  returnCity?: string
  returnPoint?: Point | null
  returnBy?: string
  /**
   * Грузы, которые обязательно оставляем в маршруте: уже согласованы
   * звонком. Пересборка «заменить отказавшего» не должна выкидывать их.
   */
  keepIds?: readonly string[]
  /**
   * Разрешить рейс в одну сторону — без груза обратно.
   *
   * Зачем: логист знает больше машины. Бывает, что обратки на бирже нет
   * СЕЙЧАС, но перевозчик всё равно едет: обратный груз появится к моменту
   * выгрузки, либо машина нужна в том регионе. Раньше такой рейс не
   * собирался вовсе — порог «не меньше 12 ₽/км» отбрасывал его молча, и
   * экран говорил «тупик». Это была неправда: рейс существует, просто
   * зарабатывает меньше.
   *
   * При включении порог ₽/км снимается, но убыточный рейс по-прежнему не
   * показывается, а возврат домой порожним считается в деньгах как обычно —
   * мы не делаем рейс выгоднее, чем он есть.
   */
  allowOneWay?: boolean
  /** Грузы, которые не берём: отказались, уже в работе, скрыты логистом */
  excludeIds?: readonly string[]
  now?: Date
}

// ---------------------------------------------------------------------------
// Выход
// ---------------------------------------------------------------------------

/** Одно плечо маршрута: один груз от текущей точки до города выгрузки. */
export interface RouteLeg {
  load: BuilderLoad
  /** Порожний пробег до погрузки, км (0 — груз из города, где стоим) */
  deadheadKm: number
  /** Гружёное плечо, км */
  loadedKm: number
  /** Время плеча в часах: путь + погрузка/выгрузка */
  hours: number
  /**
   * Сколько часов стоим и ждём даты загрузки: фрахтователь назвал число
   * позже нашего приезда. Это тоже время маршрута — логист планирует
   * «сколько едем», а не «сколько крутим руль».
   */
  waitHours: number
  revenue: number
  fuelLiters: number | null
  fuelCostRub: number | null
  profitRub: number | null
  profitPerKm: number | null
  /** Груз везёт машину домой — обратное плечо уже занято */
  returnsHome: boolean
  /** Груз «по пути»: город погрузки не совпал, но рядом с маршрутом */
  byTheWay: boolean
  /**
   * Плечо закрывает выезд — обратка. Отличается от «по пути»: машина всё
   * равно едет домой, поэтому забирать груз можно и дальше детура. На экране
   * такое плечо подписано «по дороге домой», а не «по пути».
   */
  homeLeg?: boolean
  /**
   * Когда машина по расчёту доедет до погрузки. Ориентир: выезд сейчас,
   * ~60 км/ч порожним и ~55 км/ч с грузом.
   */
  etaAt: Date
  /** Дата загрузки, которую назвал фрахтователь (если озвучена) */
  loadsAt: Date | null
  /**
   * По расчёту мы приезжаем позже даты загрузки — груз могут отдать другому.
   * Не приговор, а флаг «уточните дату при звонке».
   */
  lateRisk: boolean
  /**
   * Часы вождения с последнего отдыха ПОСЛЕ этого плеча.
   *
   * Зачем: дорога домой тоже требует отдыха. Без этого поля возврат считался
   * как «километры / 60», без 11 часов отдыха — и маршрут на 53 ч проходил
   * проверку «не больше 48 ч».
   */
  driveAfterRest?: number
}

/** Груз, который не попал в маршрут, и почему. */
export interface ExcludedLoad {
  load: BuilderLoad
  reason: string
}

export interface BuiltRoute {
  /** Server-provided ID/timing claims; timestamps are comparison-only. */
  recalculation?: {
    planStartAt: string
    planOptions?: Record<string, unknown>
    keepIds?: string[]
    agreedPrices?: Array<{ id: string; amount: number }>
    vehicleId: string
    selectedIds: string[]
    includeReturn: boolean
    operations: Array<{ kind: "load" | "unload"; orderId: string; startAt: string; endAt: string }>
  }
  economicStrategy?: import("../routing/economic-strategy").EconomicStrategy
  /** Read-only opportunities for this exact server plan, never a dispatchable plan. */
  commercial?: CommercialReport
  /** Серверная детализация; отсутствует у локальной упрощённой модели. */
  economicsDetails?: {
    economics: Omit<Economics, "fixedContributionRub"> & { fixedContributionRub?: number }
    drivingHours?: number
    waitingHours?: number
    restHours?: number
    loadingHours: number | null
    unloadingHours: number | null
    returned: ReturnOption
    segments: Array<{
      from: string
      to: string
      km: number
      kind: "loaded" | "deadhead"
      source: string
      weightKg?: number | null
      fuelLiters?: number
    }>
    orderRevenues: NonNullable<RoutePlan["orderRevenues"]>
  }
  /** A proposal, not permission to prepare or dispatch orders. */
  preliminary?: boolean
  /** Стабильный ключ для React и кэша */
  id: string
  startCity: string
  /** Точка базы — с неё начинаем и на карте, и в расчёте возврата */
  startPoint: Point | null
  returnCity?: string
  returnPoint?: Point | null
  returnBy?: string
  /** Города по порядку: старт → точки выгрузки */
  path: string[]
  legs: RouteLeg[]
  /** Ordered operations, with UI load ids (not ATI external ids). */
  operations?: Array<{ kind: "load" | "unload"; loadId: string; point?: Point; label?: string }>
  /** Whether the calculation includes returning to the selected start. */
  returnToStart?: boolean
  vehicle: BuilderVehicle | null
  /** Дорога домой в конце маршрута, км. 0 — вернулись с грузом */
  returnDeadheadKm: number
  /** Последнее плечо — домой с грузом */
  returnsHomeWithLoad: boolean
  totalDistanceKm: number
  /** Сколько километров измерено дорогой (OSRM / биржа), а сколько оценено */
  measuredKm?: number
  estimatedKm?: number
  /** Кто дал измеренные километры: osrm-own, osrm-public, exchange */
  distanceProviders?: string[]
  /** Вся поездка в часах, включая возврат и погрузки/выгрузки */
  totalHours: number
  /** Лимит времени, на который собирали маршрут, часы */
  maxHours: number
  /** Когда машина выезжает по расчёту (сейчас + сборы) */
  departAt: Date
  /** Когда машина дома по расчёту — с учётом ожидания дат загрузки */
  homeAt: Date
  /** Сколько плеч с риском «не успеваем к дате загрузки» */
  lateRiskLegs: number
  /** Важные предупреждения серверного расчёта: окна, вместимость и прочее. */
  warnings?: string[]
  totalRevenue: number
  /**
   * Из выручки — подтверждённая часть (ставка из источника или согласованная
   * цена). Остальное (`revenueEstimated`) — расчёт Loginex.
   */
  revenueConfirmed?: number
  /** Расчётная часть выручки: не деньги, а ожидание */
  revenueEstimated?: number
  /** confirmed | partly-estimated | unconfirmed */
  revenueStatus?: "confirmed" | "partly-estimated" | "unconfirmed"
  /** Прибыль держится на неподтверждённой цене — так и подписываем */
  profitDependsOnEstimate?: boolean
  totalFuelCostRub: number | null
  totalProfitRub: number | null
  /**
   * Прибыль после топлива — НЕ прибыль: не вычтена работа машины.
   * Оставлено для расчётов отбора плеч и для честного сравнения «сколько
   * остаётся на топливо и работу».
   */
  profitPerKm: number | null
  /** Стоимость работы машины за рейс, ₽ (водитель, износ, ТО, платные дороги) */
  operatingCostRub: number | null
  /** Сколько ₽/км заложено в работу машины */
  operatingCostPerKm: number
  /**
   * Что реально остаётся: выручка − известные статьи − обязательство вернуться
   * на базу. Это же число сервер использует для выбора рекомендации.
   */
  netProfitRub: number | null
  /**
   * Полнота денежного расчёта:
   * complete — все статьи известны, netProfitRub можно называть прибылью;
   * preliminary — есть неизвестное, но с оценкой, и оценка уже вычтена;
   * insufficient — часть расходов неизвестна и в остатке отсутствует.
   */
  profitStatus?: "complete" | "preliminary" | "insufficient"
  /** Что именно не посчитано — словами, чтобы это не спряталось в «прибыли» */
  profitGaps?: Array<{ article: string; reason: string; estimateRub: number | null; inNet: boolean }>
  /** Прибыль на километр после работы машины */
  netProfitPerKm: number | null
  /** И то же на час времени машины */
  netProfitPerHour: number | null
  /**
   * Прибыль на ЧАС всего маршрута — главный показатель выбора машины.
   *
   * Поездка ограничена временем («сколько едем»), поэтому актив диспетчера —
   * часы машины, а не километры. Живой замер на Новосибирске: помощник
   * выбирал 10-тонную фуру с одним плечом 317 км и прибылью 18 872 ₽
   * (59 ₽/км) вместо 20-тонной с двумя плечами 3118 км и 152 888 ₽
   * (49 ₽/км). По деньгам за час — 1 054 против ~3 000 ₽/ч: выбор был
   * заведомо худшим, просто «₽/км» сравнивает короткий и длинный рейс
   * как равные.
   */
  profitPerHour: number | null
  /** Прибыль нечем посчитать: у машины не заполнен расход топлива */
  needsFuelSetup: boolean
  /** Маршрут в убыток — отправлять только осознанно */
  unprofitable: boolean
  /**
   * Рейс в одну сторону: домой машина вернётся порожней, обратного груза на
   * бирже не нашлось. Считается по явному требованию логиста.
   */
  oneWay: boolean
  /** Сколько километров машина проедет порожней — цена «поехать всё равно» */
  emptyReturnKm: number
  /** Не влезло/не подошло — с причинами, ничего не пропадает молча */
  excluded: ExcludedLoad[]
  /**
   * Что осталось на бирже — честный подсчёт.
   *
   * Зачем: счётчик «осталось 99» поверх 185 грузов — полуправда: почти все
   * из них без ставки или с прошедшей датой. Логисту важно другое —
   * сколько грузов реально могли бы взять, но не взяли.
   */
  leftover: LeftoverCounts
  /** Почему собрали именно так — для экрана */
  reasons: string[]
  /** Что изменить, чтобы маршрут стал длиннее (иначе null) */
  growthHint: string | null
  /** На сколько часов поднять лимит, чтобы в цепочку встал следующий груз */
  growthHours: number | null
  /**
   * Груз, который подсказка обещает добрать на большем сроке.
   *
   * Нужен, чтобы обещание можно было ПРОВЕРИТЬ, а не просто написать:
   * живой замер на бирже показал, что все пять подсказок «поставьте срок N —
   * помощник доберёт его в цепочку» были ложью — на большем сроке сборщик
   * выбирал другую цепочку, и обещанного груза в ней не было.
   */
  growthLoadId: string | null
}

/** Разбор «что осталось на бирже» по причинам — без двойного счёта. */
export interface LeftoverCounts {
  /** Подходят под машину и дату, но в маршрут не попали */
  usable: number
  /** Ставка не озвучена — нечем мерить выгоду */
  noRate: number
  /** Дата загрузки уже прошла */
  pastDate: number
  /** Не влезает в выбранную машину */
  notFit: number
  /** Уже не в бирже / исключены вами / маршрут неизвестен */
  other: number
}

// ---------------------------------------------------------------------------
// Помощники
// ---------------------------------------------------------------------------

/** Цена груза: с НДС важнее без. */
export function loadPrice(load: BuilderLoad): number {
  if (load.priceStatus && load.priceStatus !== "CONFIRMED") return 0
  return Math.max(0, load.priceWithNds ?? load.priceRub ?? 0)
}

/** Груз ещё актуален: дата загрузки не в прошлом (сегодня — ещё можно). */
export function isFresh(load: BuilderLoad, now: Date = new Date()): boolean {
  if (!load.loadingDate) return true
  const date = new Date(load.loadingDate)
  if (Number.isNaN(date.getTime())) return true
  return date.getTime() > now.getTime() - 12 * 60 * 60 * 1000
}

/** Машины, которые вообще можно ставить (не на ТО). */
function usableVehicles(vehicles: BuilderVehicle[]): BuilderVehicle[] {
  return vehicles.filter((vehicle) => vehicle.status !== "maintenance")
}

/** Влезает ли груз в машину по весу и объёму. */
/**
 * Класс кузова: что машина физически может взять.
 *
 * Биржа перечисляет допустимые кузова строкой — «Тент, Фургон, Контейнеровоз,
 * Кузов #16, Кузов #64». Наши машины подписаны по-своему: «Тент», «Фура»,
 * «Изотерм», «Рефрижератор», «Бортовая», «Газель». Сравнивать строки как есть
 * нельзя — «Фура» не совпадёт ни с чем.
 *
 * Практика диспетчера: изотермический фургон спокойно берёт сухой груз,
 * рефрижератор — тоже (агрегат выключается), а тентованный не берёт груз,
 * которому нужна температура. Поэтому у машины набор классов, а у груза —
 * требования, и требования должны вкладываться в набор.
 */
type BodyClass = "reefer" | "insulated" | "dry"

const BODY_MATCHERS: Array<{ cls: BodyClass; re: RegExp }> = [
  { cls: "reefer", re: /рефриж|refrigerator/i },
  { cls: "insulated", re: /изотерм/i },
  { cls: "dry", re: /тент|фургон|борт|площадк|открыт|контейнеровоз|фура|полуприцеп|цельнометалл|промтоварн/i },
]

function bodyClasses(text: string | null | undefined): Set<BodyClass> {
  const out = new Set<BodyClass>()
  const value = String(text ?? "")
  if (!value.trim()) return out
  for (const matcher of BODY_MATCHERS) {
    if (matcher.re.test(value)) out.add(matcher.cls)
  }
  return out
}

/**
 * Что машина может взять по типу кузова.
 *
 * Пустое значение типа у машины — «не знаем»: тогда не ограничиваем, иначе
 * помощник молча перестанет строить маршруты у организаций, где тип не
 * заполнен.
 */
/**
 * Особенности машины одной строкой — чтобы применить к ним те же правила
 * распознавания кузова, что и к типу.
 *
 * Зачем: логист меняет карточку («это тент, но реф-грузы тоже берём»), ставит
 * галочки, а подбор смотрел только на поле «Тип ТС» — и галочка не значила
 * ничего. Человек видел в карточке «Рефрижератор» и не понимал, почему
 * реф-груз по-прежнему «не встаёт в кузов».
 */
function vehicleFeaturesText(features: unknown): string {
  if (features == null) return ""
  if (Array.isArray(features)) return features.map((item) => String(item ?? "")).join(" ")
  const text = String(features).trim()
  if (!text) return ""
  try {
    const parsed = JSON.parse(text)
    if (Array.isArray(parsed)) return parsed.map((item) => String(item ?? "")).join(" ")
  } catch {
    // не JSON — читаем как есть, через запятую
  }
  return text
}

function vehicleBodyClasses(vehicle: BuilderVehicle): Set<BodyClass> {
  // Тип из карточки плюс отмеченные особенности: «Рефрижератор», «Изотерм»,
  // «Тент» — любой из них делает кузов пригодным для такого груза.
  const own = bodyClasses(`${vehicle.type ?? " "} ${vehicleFeaturesText(vehicle.features)}`.trim())
  if (own.size === 0) return new Set<BodyClass>(["reefer", "insulated", "dry"])
  // Рефрижератор берёт и изотермический, и сухой груз.
  if (own.has("reefer")) return new Set<BodyClass>(["reefer", "insulated", "dry"])
  // Изотерм — сухой тоже (но не груз, которому нужен рефрижератор).
  if (own.has("insulated")) return new Set<BodyClass>(["insulated", "dry"])
  return new Set<BodyClass>(["dry"])
}

/**
 * Можно ли ставить этот груз в эту машину по типу кузова.
 *
 * Если биржа тип не назвала (или назвала только незнакомыми кодами вроде
 * «Кузов #16») — не мешаем: молча выкидывать груз из-за неизвестного поля
 * хуже, чем взять его и показать логисту.
 */
export function truckTypeMatches(load: BuilderLoad, vehicle: BuilderVehicle): boolean {
  const required = bodyClasses(load.truckType)
  if (required.size === 0) return true
  const allowed = vehicleBodyClasses(vehicle)
  for (const need of required) {
    if (allowed.has(need)) return true
  }
  return false
}

/**
 * Есть ли у груза ход: разные города и ненулевой километраж.
 *
 * Живой замер биржи (600 грузов с прода): семь объявлений «Раменское →
 * Раменское», у двух из них distance = 0 и вес 2,24 т. Сборщик принимал такое
 * за плечо и показывал маршрут «Раменское → Раменское, 0 км» с прибылью
 * 14 923 ₽: машина никуда не едет, а деньги нарисованы. Это опечатка
 * фрахтователя, а не груз, — в маршрут он попадать не должен ни при каких
 * настройках, поэтому проверка стоит на входе в сборку.
 */
export function loadHasRoute(load: BuilderLoad): boolean {
  const from = normalizeCityKey(load.fromCity)
  const to = normalizeCityKey(load.toCity)
  if (from.length === 0 || to.length === 0) return false
  if (from === to) return false
  if (load.distanceKm != null && load.distanceKm <= 0) return false
  return true
}

export function loadFitsVehicle(load: BuilderLoad, vehicle: BuilderVehicle): boolean {
  if (load.weightKg != null) {
    const capacity = vehicle.capacity ?? 0
    if (capacity > 0 && load.weightKg > capacity) return false
  }
  if (load.volumeM3 != null) {
    const volume = vehicle.volume ?? 0
    if (volume > 0 && load.volumeM3 > volume) return false
  }
  if (!load.bodyOverride && !truckTypeMatches(load, vehicle)) return false
  return true
}

/**
 * Почему кузов не подходит — словами для экрана.
 *
 * Было: «не встаёт в кузов». Логист видел груз 3,6 т при машине 5 т и не
 * понимал, что мешает: дело в том, что фрахтователь просит рефрижератор, а у
 * нас изотерм. Это не приговор — такой груз берут, уточнив по телефону.
 */
export function bodyMismatchText(load: BuilderLoad, vehicle: BuilderVehicle): string | null {
  if (load.bodyOverride) return null
  if (truckTypeMatches(load, vehicle)) return null
  const required = bodyClasses(load.truckType)
  const own = vehicleBodyClasses(vehicle)
  const нуженРеф = required.has("reefer") && !own.has("reefer")
  if (нуженРеф) {
    return `фрахтователь просит рефрижератор, у нас ${vehicle.type ?? "другой кузов"}`
  }
  if (required.has("insulated") && !own.has("insulated") && !own.has("reefer")) {
    return `фрахтователь просит изотермический кузов, у нас ${vehicle.type ?? "другой кузов"}`
  }
  return `груз не встаёт в ${vehicle.type ?? "наш кузов"} (просят: ${load.truckType ?? "—"})`
}

/**
 * Почему грузы не подходят под машину — по причинам, для экрана.
 *
 * Живой случай: логист выбрал 5-тонную машину, а помощник показывал маршрут с
 * грузом на 10.8 т. Причина была не в проверке веса (она есть), а в том, что
 * выбранную машину никто не спрашивал: сборщик перебирал весь автопарк и
 * брал самую выгодную. Теперь машина одна — и надо честно сказать, если под
 * неё грузов нет.
 */
export function explainVehicleMismatch(
  loads: readonly BuilderLoad[],
  vehicle: BuilderVehicle
): { total: number; fits: number; overweight: number; oversize: number; body: number } {
  let fits = 0
  let overweight = 0
  let oversize = 0
  let body = 0
  for (const load of loads) {
    if (loadFitsVehicle(load, vehicle)) {
      fits += 1
      continue
    }
    const capacity = vehicle.capacity ?? 0
    const volume = vehicle.volume ?? 0
    if (capacity > 0 && load.weightKg != null && load.weightKg > capacity) overweight += 1
    else if (volume > 0 && load.volumeM3 != null && load.volumeM3 > volume) oversize += 1
    else body += 1
  }
  return { total: loads.length, fits, overweight, oversize, body }
}

/** Ставка за километр гружёного плеча — быстрая оценка выгоды. */
export function loadRatePerKm(load: BuilderLoad): number | null {
  if (!load.distanceKm || load.distanceKm <= 0) return null
  const price = loadPrice(load)
  if (price <= 0) return null
  return price / load.distanceKm
}

/**
 * Расстояние между двумя точками по дуге, км (формула гаверсинуса).
 * Точность на сотнях километров — с ошибкой меньше километра, для
 * решения «взять или нет» этого хватает.
 */
export function haversineKm(a: Point, b: Point): number {
  const R = 6371
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLng = ((b.lng - a.lng) * Math.PI) / 180
  const lat1 = (a.lat * Math.PI) / 180
  const lat2 = (b.lat * Math.PI) / 180
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return Math.round(2 * R * Math.asin(Math.sqrt(h)))
}

/**
 * Километраж груза.
 *
 * У груза АТИ приходит дорожный километраж — берём его. Если фрахтователь
 * километраж не указал, а точки городов известны, считаем сами: прямая ×
 * коэффициент дороги. Раньше такой груз получал 0 км и молча выпадал из
 * сборки — «груз есть, но его не видно».
 */
export function loadedDistanceKm(load: BuilderLoad): number {
  if (load.distanceKm && load.distanceKm > 0) return load.distanceKm
  if (load.fromPoint && load.toPoint) return roadKm(load.fromPoint, load.toPoint)
  return 0
}

/**
 * Коэффициент «прямая → дорога».
 *
 * Живой замер: Ярославль → Брянск по прямой 601 км, а по дороге (данные АТИ по
 * этому же грузу) — 661 км, то есть на 10% больше. На коротких подъездах
 * расхождение такое же, а иногда и больше: через реку или объездом.
 *
 * Зачем это здесь: загруженные плечи считаются по километражу АТИ (это дорога),
 * а подъезды и порожний возврат считались по прямой. Два разных масштаба в
 * одном маршруте: подъезд «35 км» на деле 42, часы и топливо занижены, прибыль
 * завышена. Теперь всё, что считается по координатам, переводится в дорожные
 * километры этим коэффициентом. 1,2 — осторожная оценка из практики
 * (извилистость + объезды); для радиуса поиска грузов коэффициент НЕ
 * применяется: радиус логиста — географический.
 */
/**
 * Работа машины: всё, что стоит денег КРОМЕ топлива, — на километр.
 *
 * Зачем: экран называл «прибылью» выручку минус топливо. Живой замер
 * (Е774ОР750, 72 ч, «Ярославль → Казань»): 1494 км, выручка 135 000 ₽,
 * топливо 35 285 ₽, экран показывал «+99 715 ₽ прибыли» — а водителю за две
 * смены, износ, ТО, шины, платные дороги и стоянки стоят ещё ~36 800 ₽.
 * Реально остаётся 62 870 ₽, то есть экран завышал на 37%.
 *
 * Ставка — ориентир для 18-тонника: водитель ~10 ₽/км (6 500 ₽ за смену при
 * 650 км в сутки), износ и ТО ~9, шины ~2,5, платные дороги и Платон ~1,5,
 * страховка/налоги/стоянки ~2. Меняется опцией `operatingCostPerKmRub`.
 */
export const DEFAULT_OPERATING_COST_PER_KM = 24

export const ROAD_FACTOR = 1.2

/** Дорожные километры между точками: прямая × коэффициент дороги. */
export function roadKm(a: Point, b: Point): number {
  return Math.round(haversineKm(a, b) * ROAD_FACTOR)
}

/**
 * Оценка времени плеча: гружёный путь ~55 км/ч, подъезд ~60 км/ч,
 * погрузка + выгрузка — по весу груза. Ориентир для планирования смен — не
 * обещание: точное время известно после согласования с фрахтователем.
 *
 * Почему погрузка не константа: 4 часа — это фура на 20 т с боковой
 * загрузкой. Для 600 кг в газели те же 4 часа завышают рейс вдвое и съедают
 * лимит, который логист выставил. Живой случай: маршрут на 5-тонной машине
 * с грузом 600 кг показывал 20 ч вместо 12.
 */
export const AVG_LOADED_KMH = 55
export const AVG_DEADHEAD_KMH = 60
/** Значение по умолчанию — когда вес груза не назван: фура, погрузка + выгрузка */
export const LOAD_UNLOAD_HOURS = 4

/**
 * Часы на погрузку и выгрузку по весу груза.
 *
 * Мелкий груз выгружают вручную за час-два, 20 тонн — за смену: погрузка
 * борта, крепление, документы, выгрузка. Это не «придирки», а разница в
 * лимите: на четырёх плечах по 600 кг константа съедала 16 часов из 72.
 */
export function handlingHours(weightKg?: number | null): number {
  if (weightKg == null || weightKg <= 0) return LOAD_UNLOAD_HOURS
  if (weightKg <= 1500) return 2
  if (weightKg <= 5000) return 3
  if (weightKg <= 10000) return 4
  return 5
}

/**
 * Режим труда и отдыха: сколько часов машина реально едет в сутки.
 *
 * До этой правки маршрут считался непрерывным: 68 часов в пути при лимите 72
 * выглядели как «успеваем», хотя водитель физически не может ехать 68 часов.
 * По нормам (Положение № 4244, ч. 2 ст. 28 ФЗ-196) вождение — не больше 9
 * часов между отдыхами, отдых — не меньше 11 часов. Поэтому в часы рейса
 * добавляется отдых: без него любая цифра «успеем или нет» остаётся
 * приблизительной, а график — невыполнимым.
 */
export const DRIVE_LIMIT_HOURS = 9
export const REST_HOURS = 11

/** Часы вождения на отрезке: подъезд и гружёный путь с разными скоростями. */
export function driveHours(deadheadKm: number, loadedKm: number): number {
  return Math.max(0, deadheadKm) / AVG_DEADHEAD_KMH + Math.max(0, loadedKm) / AVG_LOADED_KMH
}

/**
 * Сколько отдыха придётся взять на отрезке, если ехать его сейчас.
 *
 * `sinceRest` — сколько часов вождения уже накопилось с последнего отдыха.
 * Возвращает и часы отдыха, и остаток вождения после отрезка — счётчик нужен
 * следующему плечу.
 */
export function restForSegment(
  sinceRest: number,
  segmentDriveHours: number
): { restHours: number; driveAfter: number } {
  let rest = 0
  let driven = Math.max(0, sinceRest)
  let left = Math.max(0, segmentDriveHours)
  while (driven + left > DRIVE_LIMIT_HOURS + 1e-9) {
    left -= DRIVE_LIMIT_HOURS - driven
    rest += REST_HOURS
    driven = 0
    // Страховка от бесконечного цикла на мусорных числах
    if (rest > REST_HOURS * 14) break
  }
  return { restHours: rest, driveAfter: driven + left }
}

/** Полночь даты в UTC — сравниваем календарные дни, а не часы. */
function dayStart(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
}

/** Дата загрузки груза, если она озвучена и её можно прочитать. */
function loadDate(load: BuilderLoad, preliminaryMode = false): Date | null {
  const candidates = [load.loadingDate, ...(preliminaryMode ? [load.pickupWindow?.from] : [])].flatMap((value) => {
    if (!value) return []
    const date = new Date(value)
    return Number.isFinite(date.getTime()) ? [date] : []
  })
  return candidates.length ? new Date(Math.max(...candidates.map((date) => date.getTime()))) : null
}

/** An unknown start remains unknown; it is not a synthetic epoch. */
function loadMoment(load: BuilderLoad, preliminaryMode = false): Date | null {
  return loadDate(load, preliminaryMode)
}

/**
 * Когда машина реально выедет: сборы и документы — пара часов. Если уже
 * вечер, логист утром: узлы в пути лучше не планировать.
 */
export function departTime(now: Date): Date {
  if (now.getHours() >= 18) {
    const morning = new Date(now)
    morning.setDate(morning.getDate() + 1)
    morning.setHours(8, 0, 0, 0)
    return morning
  }
  return new Date(now.getTime() + 2 * 3600000)
}

/** Часы между двумя датами. */
function hoursBetween(from: Date, to: Date): number {
  return (to.getTime() - from.getTime()) / 3600000
}

/**
 * Часы плеча: подъезд + гружёный путь + погрузка/выгрузка (+ отдых, если
 * вождение упирается в суточную норму).
 *
 * `weightKg` не назван — считаем как фуру (4 часа на погрузку и выгрузку):
 * это безопаснее, чем занизить и потом не успеть.
 */
export function legHours(deadheadKm: number, loadedKm: number, weightKg?: number | null, sinceRest = 0): number {
  const drive = driveHours(deadheadKm, loadedKm)
  const rest = sinceRest >= 0 ? restForSegment(sinceRest, drive).restHours : 0
  // Порожний ход (например возврат домой) не грузят и не выгружают: часы на
  // погрузку в нём — выдумка, которая съедает лимит.
  const handling = loadedKm > 0 ? handlingHours(weightKg) : 0
  const hours = drive + handling + rest
  // Точность до десятой часа: логист планирует смены, а не минуты
  return Math.round(hours * 10) / 10
}

/** Деньги плеча: выручка минус топливо на пробег. */
function legMoney(
  load: BuilderLoad,
  distanceKm: number,
  vehicle: BuilderVehicle,
  fuelPrice: number | null
): { revenue: number; fuelLiters: number | null; fuelCostRub: number | null; profitRub: number | null } {
  const revenue = loadPrice(load)
  const fuelLiters = distanceKm > 0 ? estimateFuelL(vehicle, distanceKm, load.weightKg ?? 0) : null
  const fuelCostRub =
    fuelLiters !== null && fuelPrice !== null && fuelPrice > 0 ? Math.round(fuelLiters * fuelPrice) : null
  const profitRub = fuelCostRub !== null ? revenue - fuelCostRub : null
  return { revenue, fuelLiters, fuelCostRub, profitRub }
}

/**
 * Радиус «дома» для обратки: сколько километров от базы считается возвращением.
 *
 * Почему не радиус поиска первого груза: при радиусе 1200 км «домом» формально
 * становился любой город в радиусе. Живой замер (А421ВС750, лимит 168 ч):
 * обраткой считался груз «Ярославль → Брянск» — машина уезжала ИЗ базы в
 * 600 км и бросала настоящую обратку «Брянск → Ярославль» за 78 000 ₽ на
 * бирже, а маршрут заканчивался порожним возвратом в 600 км.
 *
 * Дом — это база и её окрестности: не дальше детура логиста (и не меньше
 * 150 км, чтобы «свой регион» оставался домом), и не дальше радиуса старта.
 */
export function homeRadiusKmFor(startRadiusKm: number, detourKm: number): number {
  const detour = Math.max(detourKm, 0)
  const base = Math.max(detour, 150)
  return startRadiusKm > 0 ? Math.min(startRadiusKm, base) : base
}

/**
 * Обратный груз домой — последнее плечо цепочки.
 *
 * Зачем: логист не возит пустую машину. Если на бирже есть груз из
 * конечного города маршрута на базу (или в её округ), он и закрывает
 * выезд — и прибыль выше на весь порожний возврат. Без обратки маршрут
 * честно платит за возврат, но логист должен видеть, что обратка была
 * возможна.
 *
 * Условия те же, что у любого плеча: влезает в машину, ставка озвучена,
 * окупает пробег и укладывается в лимит времени. Возврат дома при этом
 * нулевой — плечо заканчивается на базе.
 */
function findBackHomeLeg(input: {
  legs: RouteLeg[]
  pool: BuilderLoad[]
  vehicle: BuilderVehicle
  fuelPrice: number | null
  /** База маршрута — цель обратки */
  startCity: string
  /** Город, где стоит машина сейчас — оттуда ищем обратку */
  currentCity: string
  currentPoint: Point | null
  /** Точка базы и радиус «дома»: обраткой считается и груз в свой регион */
  startPoint: Point | null
  homeRadiusKm: number
  maxHours: number
  minProfitPerKm: number
  detourKm: number
  keepIds: readonly string[]
  /** Часы, уже занятые цепочкой */
  clock: number
  /** Часы вождения с последнего отдыха к моменту поиска обратки */
  driveAfterRest?: number
  departAt: Date
  preliminaryMode?: boolean
}): RouteLeg | null {
  const {
    legs,
    pool,
    vehicle,
    fuelPrice,
    startCity,
    currentCity,
    currentPoint,
    startPoint,
    homeRadiusKm,
    maxHours,
    minProfitPerKm,
    detourKm,
    keepIds,
    clock,
    departAt,
  } = input
  if (legs.length === 0) return null

  const currentKey = normalizeCityKey(currentCity)
  const used = new Set(legs.map((leg) => leg.load.id))
  const usedFrom = new Set(legs.map((leg) => normalizeCityKey(leg.load.fromCity)))
  // Дорога домой от точки, где стоит машина. Она всё равно будет — значит,
  // груз можно забирать и дальше детура, лишь бы он был ПО ПУТИ домой.
  // Живой замер: маршрут заканчивался в Липецке с 559 км порожняка, а груз
  // «Липецк → Ярославль» не брался, потому что детур 150 км. Машина проедет
  // эти 559 км в любом случае — question только в том, с грузом или пустой.
  const homeKm = startPoint && currentPoint ? roadKm(startPoint, currentPoint) : 0
  const pickupRadiusKm = Math.max(detourKm, homeKm)

  const candidates = pool.filter((load) => {
    if (used.has(load.id)) return false
    if (!loadFitsVehicle(load, vehicle)) return false
    if (loadPrice(load) <= 0) return false
    if (usedFrom.has(normalizeCityKey(load.fromCity))) return false
    // Обратка = груз, который везёт домой: в город базы, в её городской округ
    // или хотя бы в её регион. Живой замер: груза точно «в город базы» рядом
    // с точкой почти не бывает — пул помощника фильтруется по городу
    // ПОГРУЗКИ, поэтому «домой» везут из чужих регионов и часто не в сам
    // город, а в его область. Требовать только точный город — значит ехать
    // порожняком: маршруты заканчивались на 151–1401 км пустого пробега.
    if (!samePlace(load.toCity, startCity)) {
      if (homeRadiusKm <= 0 || !startPoint || !load.toPoint) return false
      if (haversineKm(startPoint, load.toPoint) > homeRadiusKm) return false
    }
    // Забираем там, где стоим: тот же город, рядом (детур) или по дороге домой
    if (normalizeCityKey(load.fromCity) === currentKey) return true
    if (pickupRadiusKm > 0 && currentPoint && load.fromPoint) {
      // По дорогам: иначе «по пути» на экране было 150 км, а подъезд — 166.
      return roadKm(currentPoint, load.fromPoint) <= pickupRadiusKm
    }
    return false
  })

  // Сначала согласованные, потом самые денежные. Сортируем по ПРИБЫЛИ, а не
  // по ₽/км: на дороге домой важен итог, а не удельная ставка. Живой замер:
  // «Брянск → Ярославль» 24 000 ₽ на 661 км (36 ₽/км) даёт 10 100 ₽ прибыли,
  // а «Брянск → Бегоулево» 26 000 ₽ на 671 км — 11 700 ₽; по ₽/км они почти
  // равны, по деньгам — нет.
  const profitOf = (load: BuilderLoad): number =>
    legMoney(load, loadedDistanceKm(load), vehicle, fuelPrice).profitRub ?? 0
  const ordered = [...candidates].sort((a, b) => {
    const aKeep = keepIds.includes(a.id) ? 0 : 1
    const bKeep = keepIds.includes(b.id) ? 0 : 1
    if (aKeep !== bKeep) return aKeep - bKeep
    return profitOf(b) - profitOf(a)
  })

  const last = legs[legs.length - 1]
  const lastPoint = last.load.toPoint ?? null

  for (const load of ordered.slice(0, CANDIDATE_SCAN)) {
    const sameCity = normalizeCityKey(load.fromCity) === currentKey
    const deadheadKm =
      sameCity || !currentPoint || !lastPoint || !load.fromPoint ? 0 : roadKm(currentPoint, load.fromPoint)
    const loadedKm = loadedDistanceKm(load)
    const totalKm = deadheadKm + loadedKm
    if (totalKm <= 0) continue
    // Обратка тоже идёт по нормам: после длинной цепочки вождение упирается
    // в суточный лимит, значит отдых — часть этой дороги.
    const sinceRest = input.driveAfterRest ?? 0
    const hours = legHours(deadheadKm, loadedKm, load.weightKg, sinceRest)
    // Дорога домой от точки выгрузки. Груз в САМ город базы — возврата нет,
    // но груз «в свой регион» его не отменяет: до базы ещё доехать. Живой
    // замер: без этого маршрут на сутки выходил на 24.6 ч при лимите 24 —
    // плечо взяли «домой», а 15 км до базы в бюджет не положили.
    const backHome = samePlace(load.toCity, startCity)
    const backHours =
      backHome || !startPoint || !load.toPoint ? 0 : legHours(roadKm(startPoint, load.toPoint), 0, null, sinceRest)
    if (clock + hours + backHours > maxHours) continue
    const money = legMoney(load, totalKm, vehicle, fuelPrice)
    if (money.revenue <= 0) continue
    if (money.profitRub !== null && money.profitRub <= 0) continue
    // Порог ₽/км к обратке НЕ применяем. Альтернатива обратке — порожний
    // пробег до базы: он не приносит ничего, а топливо жжёт. Живой замер
    // (Е774ОР750, лимит 120 ч): маршрут кончался в Брянске, оттуда стоял
    // груз «Брянск → Ярославль» за 24 000 ₽ — 36 ₽ на километр при пороге
    // 25, и сборщик его выбросил. Машина ехала 600 км пустой: −13 900 ₽
    // топлива вместо +10 100 ₽ прибыли. Порог нужен там, где альтернатива —
    // стоять на месте, а не возвращаться домой.
    const perKm = (money.profitRub ?? money.revenue) / totalKm

    const arriveHours = clock + deadheadKm / AVG_DEADHEAD_KMH
    const etaAt = new Date(departAt.getTime() + arriveHours * 3600000)
    const loadsAt = loadDate(load, input.preliminaryMode)
    const lateRisk = !input.preliminaryMode && loadsAt ? dayStart(etaAt) > dayStart(loadsAt) : false
    // Опоздавшую обратку не берём: уехавший груз не купить никакой ставкой.
    // У обычных плеч эта проверка есть в цепочке, а обратка шла мимо неё —
    // живой замер (К215СТ790, лимит 120 ч): вторым плечом вставал
    // «Брянск → Бегоулево» с датой загрузки 2 ноября, хотя машина приезжает
    // в Брянск 5-го (сначала ждёт загрузку первого груза до 4-го). На экране
    // это выглядело как нормальный маршрут, а на деле — 74 часа опоздания.
    // Согласованный звонком груз (keepIds) не выбрасываем: логист уже
    // договорился и, возможно, предупредил фрахтователя.
    if (lateRisk && !keepIds.includes(load.id)) continue
    // Ждать дату загрузки обратки — такое же время маршрута
    const waitHours = loadsAt ? Math.max(0, hoursBetween(etaAt, loadsAt)) : 0
    if (clock + waitHours + hours + backHours > maxHours) continue

    return {
      load,
      deadheadKm,
      loadedKm,
      profitPerKm: perKm,
      byTheWay: !sameCity,
      homeLeg: true,
      hours,
      driveAfterRest: driveAfterRestFor(sinceRest, deadheadKm, loadedKm, waitHours),
      waitHours,
      loadsAt,
      etaAt,
      lateRisk,
      fuelLiters: money.fuelLiters,
      fuelCostRub: money.fuelCostRub,
      revenue: money.revenue,
      profitRub: money.profitRub,
      // «Везёт домой» честно: только если конечный город — сама база или её
      // округ. Груз в свой регион закрывает выезд, но последние километры
      // до базы машина ещё проедет — это видно в возврате маршрута.
      returnsHome: samePlace(load.toCity, startCity),
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Почему цепочка остановилась
// ---------------------------------------------------------------------------

/**
 * Точная причина, почему цепочка перестала расти.
 *
 * Зачем: экран «Почему собрал так» обязан говорить правду. Фраза «дальше
 * грузы были, но маршрут не влезал в лимит времени» при маршруте на 11 ч
 * из 48 ч — ложь: по ней логист не поймёт, что менять. Поэтому причина
 * собирается по факту — не хватило часов, груз готов позже срока, ставка
 * не окупает пробег, рядом ничего нет или из этих городов уже брали.
 */
export type ChainStopKind =
  /** Не хватило часов лимита: дорога или ожидание даты загрузки */
  | "hours"
  /** Ставка не покрывает пробег и топливо */
  | "profit"
  /** Рядом грузы есть, но только из городов, где мы уже брали */
  | "used-city"
  /** В радиусе «по пути» грузов нет */
  | "none"
  /** Упёрлись в предел плеч на один выезд */
  | "legs"
  /** Машина вернулась на базу — выезд закончен, дальше начинается другой рейс */
  | "home"
  /**
   * Груз уже загружается раньше, чем машина до него доедет.
   *
   * Отдельно от «hours»: увеличение срока тут не помогает — поезд уже ушёл.
   * Живой экран (К215СТ790, лимит 120 ч): под маршрутом «Ярославль → Брянск»
   * стояло «Следующий груз (готов 2 ноя) … поставьте срок 7 дней — помощник
   * доберёт его в цепочку». Логист поставил бы 7 дней и получил тот же
   * маршрут: машина приезжает в Брянск 5-го, а груз грузился 2-го.
   */
  | "late"

export interface ChainStop {
  kind: ChainStopKind
  /** Груз, из-за которого встали — если он был */
  load: BuilderLoad | null
  /** Часы ожидания даты загрузки у этого груза */
  waitHours: number
  /** Часы дороги: подъезд к погрузке + само плечо */
  hours: number
}

const EMPTY_STOP: ChainStop = { kind: "none", load: null, waitHours: 0, hours: 0 }

/** Сколько кандидатов перебираем на шаг: биржа большая, хвост не важен. */
const CANDIDATE_SCAN = 60

/**
 * Насколько далеко от машины до погрузки. Два разных радиуса — нарочно:
 * радиус от базы логист понимает «по карте» (300 км — это 300 км по прямой),
 * а подъезд к грузу по пути считается по дорогам.
 */
function reachKm(from: Point, to: Point, atStart: boolean): number {
  return atStart ? haversineKm(from, to) : roadKm(from, to)
}

/**
 * Сколько часов вождения останется к концу плеча: ночная норма 9 ч, отдых
 * 11 ч. Считает так же, как жадная цепочка, чтобы луч и готовый маршрут жили
 * в одном времени.
 */
function driveAfterRestFor(sinceRest: number, deadheadKm: number, loadedKm: number, waitHours: number): number {
  const drive = driveHours(deadheadKm, loadedKm)
  if (waitHours >= 8) return drive
  return restForSegment(sinceRest, drive).driveAfter
}

/** Ширина луча: сколько состояний тянем на каждом шаге. */
const BEAM_WIDTH = 12
/** Сколько кандидатов пробуем из каждого состояния. */
const BEAM_BRANCH = 8
/** Сколько готовых цепочек доводим до маршрута и сравниваем по деньгам. */
const BEAM_CHAINS = 6

/**
 * Поиск цепочки «лучом» вместо жадного обхода.
 *
 * Жадный обход берёт первый выгодный груз, и этот выбор закрывает дорогу к
 * более выгодной связке: сверка с полным перебором показала недобор до 30%.
 * Луч держит несколько состояний сразу (цепочка + где машина + сколько часов
 * занято) и на каждом шаге расширяет их несколькими кандидатами.
 *
 * Главное для «точности»: состояние ранжируется по деньгам ЗА ВЫЧЕТОМ дороги
 * домой. Уехать далеко и вернуться пустым — дорого; такой вариант проигрывает
 * ещё на этапе поиска, а не после того, как логист увидел 700 км порожняка.
 */
function beamChains(
  startCity: string,
  startPoint: Point | null,
  pool: BuilderLoad[],
  vehicle: BuilderVehicle,
  fuelPrice: number | null,
  maxLegs: number,
  minProfitPerKm: number,
  detourKm: number,
  startRadiusKm: number,
  maxHours: number,
  keepIds: readonly string[],
  departAt: Date,
  freshAt: Date,
  options: { width: number; branch: number; chains: number; operatingCostPerKm: number; preliminaryMode?: boolean }
): RouteLeg[][] {
  const startKey = normalizeCityKey(startCity)
  const opRate = options.operatingCostPerKm

  interface State {
    legs: RouteLeg[]
    currentPoint: Point | null
    currentKey: string
    clock: number
    driveSinceRest: number
    used: Set<string>
    usedFrom: Set<string>
    /** Сумма «заработал на плечах» */
    gainSum: number
    /** То же минус порожний возврат домой — по этому и ранжируем */
    score: number
    keepHits: number
  }

  /** Сколько стоит проехать километры: топливо + работа машины. */
  const costOf = (km: number, weightKg: number | null): number => {
    const fuel = estimateFuelL(vehicle, km, weightKg ?? 0)
    const fuelRub = fuel === null || fuelPrice === null ? 0 : fuel * fuelPrice
    return fuelRub + opRate * km
  }

  /** Сколько стоит уехать домой порожнем из точки. */
  const homeReturnCost = (point: Point | null): number => {
    if (!point || !startPoint) return 0
    return costOf(roadKm(startPoint, point), 0)
  }

  interface Cand {
    load: BuilderLoad
    deadheadKm: number
    loadedKm: number
    hours: number
    waitHours: number
    etaAt: Date
    loadsAt: Date | null
    lateRisk: boolean
    driveAfterRest: number
    revenue: number
    fuelLiters: number | null
    fuelCostRub: number | null
    profitRub: number | null
    gain: number
    keep: boolean
  }

  const candidatesOf = (st: State): Cand[] => {
    const list: Cand[] = []
    const radius = st.legs.length === 0 ? startRadiusKm : detourKm
    for (const load of pool) {
      if (st.used.has(load.id)) continue
      if (!loadFitsVehicle(load, vehicle)) continue
      if (loadPrice(load) <= 0) continue
      if (!options.preliminaryMode && !isFresh(load, freshAt)) continue
      if (st.usedFrom.has(normalizeCityKey(load.fromCity))) continue
      const sameCity = normalizeCityKey(load.fromCity) === st.currentKey
      if (!sameCity) {
        if (!(radius > 0 && st.currentPoint && load.fromPoint)) continue
        if (reachKm(st.currentPoint, load.fromPoint, st.legs.length === 0) > radius) continue
      }
      const deadheadKm = sameCity || !st.currentPoint || !load.fromPoint ? 0 : roadKm(st.currentPoint, load.fromPoint)
      const loadedKm = loadedDistanceKm(load)
      if (deadheadKm + loadedKm <= 0) continue
      const hours = legHours(deadheadKm, loadedKm, load.weightKg, st.driveSinceRest)
      const arriveHours = st.clock + deadheadKm / AVG_DEADHEAD_KMH
      const etaAt = new Date(departAt.getTime() + arriveHours * 3600000)
      const loadsAt = loadDate(load, options.preliminaryMode)
      const lateRisk = !options.preliminaryMode && loadsAt ? dayStart(etaAt) > dayStart(loadsAt) : false
      if (st.legs.length > 0 && !keepIds.includes(load.id) && lateRisk) continue
      const waitHours = loadsAt ? Math.max(0, hoursBetween(etaAt, loadsAt)) : 0
      const home = samePlace(load.toCity, startCity)
      const backHours =
        home || !startPoint || !load.toPoint
          ? 0
          : legHours(roadKm(startPoint, load.toPoint), 0, null, st.driveSinceRest)
      if (st.clock + waitHours + hours + backHours > maxHours) continue
      const money = legMoney(load, deadheadKm + loadedKm, vehicle, fuelPrice)
      if (money.revenue <= 0) continue
      const perKm = (money.profitRub ?? money.revenue) / (deadheadKm + loadedKm)
      if (money.profitRub !== null && money.profitRub <= 0) continue
      if (perKm < minProfitPerKm) continue
      list.push({
        load,
        deadheadKm,
        loadedKm,
        hours,
        waitHours,
        etaAt,
        loadsAt,
        lateRisk,
        driveAfterRest: driveAfterRestFor(st.driveSinceRest, deadheadKm, loadedKm, waitHours),
        revenue: money.revenue,
        fuelLiters: money.fuelLiters,
        fuelCostRub: money.fuelCostRub,
        profitRub: money.profitRub,
        gain: money.revenue - costOf(deadheadKm + loadedKm, load.weightKg),
        keep: keepIds.includes(load.id),
      })
    }
    return list
  }

  const makeLeg = (c: Cand): RouteLeg => ({
    load: c.load,
    deadheadKm: c.deadheadKm,
    loadedKm: c.loadedKm,
    hours: c.hours,
    revenue: c.revenue,
    fuelLiters: c.fuelLiters === null ? null : Math.round(c.fuelLiters),
    fuelCostRub: c.fuelCostRub,
    profitRub: c.profitRub,
    profitPerKm: Math.round((c.profitRub ?? c.revenue) / Math.max(1, c.deadheadKm + c.loadedKm)),
    returnsHome: normalizeCityKey(c.load.toCity) === startKey,
    byTheWay: c.deadheadKm > 0,
    etaAt: c.etaAt,
    loadsAt: c.loadsAt,
    lateRisk: c.lateRisk,
    waitHours: c.waitHours,
    driveAfterRest: c.driveAfterRest,
  })

  let beam: State[] = [
    {
      legs: [],
      currentPoint: startPoint,
      currentKey: startKey,
      clock: 0,
      driveSinceRest: 0,
      used: new Set<string>(),
      usedFrom: new Set<string>(),
      gainSum: 0,
      score: 0,
      keepHits: 0,
    },
  ]
  const finished: State[] = []

  for (let depth = 0; depth < maxLegs; depth += 1) {
    const next: State[] = []
    for (const st of beam) {
      const list = candidatesOf(st)
      if (list.length === 0) {
        finished.push(st)
        continue
      }
      // Ветвление: согласованные — вперёд, дальше по абсолютной прибыли. Плюс
      // всегда держим одно плечо с самой высокой ставкой на километр: короткое
      // плечо связывает цепочку (живой замер: «Казань → Елабуга» открывало
      // дорогу на «Рамонь»).
      const byRatio = [...list].sort(
        (a, b) =>
          (b.profitRub ?? b.revenue) / Math.max(1, b.deadheadKm + b.loadedKm) -
          (a.profitRub ?? a.revenue) / Math.max(1, a.deadheadKm + a.loadedKm)
      )[0]
      const ordered = [...list].sort((a, b) => {
        if (a.keep !== b.keep) return a.keep ? -1 : 1
        return b.gain - a.gain
      })
      if (byRatio) {
        const at = ordered.findIndex((c) => c.load.id === byRatio.load.id)
        if (at > 0) {
          ordered.splice(at, 1)
          ordered.unshift(byRatio)
        }
      }
      for (const cand of ordered.slice(0, options.branch)) {
        const legs = [...st.legs, makeLeg(cand)]
        const gainSum = st.gainSum + cand.gain
        const state: State = {
          legs,
          currentPoint: cand.load.toPoint ?? null,
          currentKey: normalizeCityKey(cand.load.toCity),
          clock: st.clock + cand.waitHours + cand.hours,
          driveSinceRest: cand.driveAfterRest,
          used: new Set([...st.used, cand.load.id]),
          usedFrom: new Set([...st.usedFrom, normalizeCityKey(cand.load.fromCity)]),
          gainSum,
          score: gainSum - homeReturnCost(cand.load.toPoint ?? null),
          keepHits: st.keepHits + (cand.keep ? 1 : 0),
        }
        // Вернулись домой — годный финал, но НЕ тупик: из дома можно взять
        // следующий груз, если в лимит ещё влезает.
        if (state.currentKey === startKey) finished.push(state)
        next.push(state)
      }
    }
    if (next.length === 0) break
    next.sort((a, b) => b.keepHits - a.keepHits || b.score - a.score)
    beam = next.slice(0, options.width)
  }
  finished.push(...beam)

  const seen = new Set<string>()
  return finished
    .sort((a, b) => b.keepHits - a.keepHits || b.score - a.score)
    .filter((item) => {
      const key = item.legs.map((leg) => leg.load.id).join("|")
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, options.chains)
    .map((item) => item.legs)
}

/**
 * Цепочка под конкретную машину.
 *
 * Жадный обход: из текущего города берём самый выгодный груз — из того же
 * города или «по пути» (если точка погрузки в пределах радиуса), переезжаем
 * в его город выгрузки, повторяем. Убыточные плечи не берём. Грузы из
 * keepIds (уже согласованы звонком) имеют приоритет на своём шаге.
 */
function buildChain(
  startCity: string,
  startPoint: Point | null,
  pool: BuilderLoad[],
  vehicle: BuilderVehicle,
  fuelPrice: number | null,
  maxLegs: number,
  minProfitPerKm: number,
  detourKm: number,
  startRadiusKm: number,
  maxHours: number,
  keepIds: readonly string[],
  departAt: Date,
  preliminaryMode = false
): { legs: RouteLeg[]; stop: ChainStop } {
  const legs: RouteLeg[] = []
  const used = new Set<string>()
  // Города, с которых уже забирали: машина не может трижды ездить «из точки
  // А в точку Б» — это три отдельные поездки, а не один маршрут. Поэтому
  // с одной погрузочной точки берём один груз.
  const usedFromKeys = new Set<string>()
  const startKey = normalizeCityKey(startCity)
  let currentKey = startKey
  let currentPoint: Point | null = startPoint
  // Часы с момента выезда — по ним считаем, когда доедем до погрузки
  let clock = 0
  // Часы вождения с последнего отдыха: по ним добавляем отдых в бюджет
  let driveSinceRest = 0

  for (let step = 0; step < maxLegs; step += 1) {
    // Первый груз ищем шире: порожний выезд за ним — норма, если ставка
    // покрывает пробег. Дальше по цепочке — уже «по пути».
    //
    // Радиус считаем ВНУТРИ цикла. Пока он считался один раз до цикла, в
    // legs.length === 0 условие срабатывало всегда: живой замер для базы
    // «Ярославль» дал цепочку из шести плеч, где второе начиналось в 292 км
    // от точки выгрузки первого, четвёртое — в 252 км, пятое — в 271 км.
    // «По пути» на экране значило 300 км, хотя логист выставил 150.
    const radius = legs.length === 0 ? startRadiusKm : detourKm

    // Рядом: город совпал ИЛИ груз в радиусе (если есть координаты)
    const nearby = pool.filter((load) => {
      if (used.has(load.id)) return false
      if (!loadFitsVehicle(load, vehicle)) return false
      if (normalizeCityKey(load.fromCity) === currentKey) return true
      if (radius > 0 && currentPoint && load.fromPoint) {
        // Радиус от базы логист понимает «по карте», подъезд по пути — по
        // дорогам (тем же roadKm, что попадёт в часы и деньги).
        return reachKm(currentPoint, load.fromPoint, legs.length === 0) <= radius
      }
      return false
    })
    // Из городов, где уже забирали, не берём: это другая поездка, не цепочка
    const candidates = nearby.filter((load) => !usedFromKeys.has(normalizeCityKey(load.fromCity)))

    // Порядок выбора — ровно как логист смотрит биржу, стоя в городе:
    //  1. согласованные звонком грузы — они в приоритете;
    //  2. НЕ обратка на базу: груз, который везёт домой, первым плечом
    //     бессмысленен — машина уедет из дома и вернётся, а потом опять
    //     уедет. Обратка имеет смысл в КОНЦЕ маршрута, и её добирает
    //     отдельный шаг. Поэтому на старте такой груз идёт в конец списка;
    //  3. грузы, к дате загрузки которых успеваем: уехавший груз не купить
    //     никакой ставкой;
    //  4. тот, кто готов раньше: простаивающая машина — потерянные деньги,
    //     поэтому маршрут двигается по календарю, а не прыгает по датам;
    //  5. при равной готовности — самая высокая ставка за километр.
    const firstLeg = legs.length === 0
    /**
     * Везёт ли машину куда-то, откуда в пуле есть груз домой.
     *
     * Зачем: без этого первый груз выбирался по ставке за километр — лучшим
     * оказывалось самое длинное плечо, а из его точки выгрузки на бирже
     * ничего не везли на базу. Живой замер (база «Ярославль», лимит 72 ч):
     * единственное плечо «Ярославль → Свердловск» за 270 000 ₽, 27 ч из 72,
     * и 1062 км порожнего возврата. При этом в пуле лежали грузы из
     * Екатеринбурга. Помощник не знал, что финишная точка — тупик.
     */
    const hasWayHome = (load: BuilderLoad): boolean => {
      if (!startPoint || !load.toPoint || startRadiusKm <= 0) return false
      const pickupRadius = Math.max(detourKm, 200)
      return pool.some((candidate) => {
        // Сам груз обраткой не считается: его погрузка всегда рядом с его же
        // выгрузкой, и без этой строки любой груз «везёт домой» сам себя.
        if (candidate.id === load.id) return false
        if (used.has(candidate.id)) return false
        if (!candidate.fromPoint || !candidate.toPoint) return false
        if (!loadFitsVehicle(candidate, vehicle)) return false
        if (loadPrice(candidate) <= 0) return false
        const toHome = samePlace(candidate.toCity, startCity)
        if (!toHome && haversineKm(startPoint, candidate.toPoint) > startRadiusKm) return false
        return haversineKm(load.toPoint!, candidate.fromPoint) <= pickupRadius
      })
    }
    const ordered = [...candidates].sort((a, b) => {
      const aKeep = keepIds.includes(a.id) ? 0 : 1
      const bKeep = keepIds.includes(b.id) ? 0 : 1
      if (aKeep !== bKeep) return aKeep - bKeep
      // Из точки, откуда есть обратка, — раньше, чем из тупика. Разница в
      // ставке это не отменяет: тупик просто перестаёт быть первым выбором.
      const aHome = hasWayHome(a) ? 0 : 1
      const bHome = hasWayHome(b) ? 0 : 1
      if (aHome !== bHome) return aHome - bHome
      if (firstLeg) {
        const aHome = samePlace(a.toCity, startCity) ? 1 : 0
        const bHome = samePlace(b.toCity, startCity) ? 1 : 0
        if (aHome !== bHome) return aHome - bHome
      }
      const aLate = isLate(a) ? 1 : 0
      const bLate = isLate(b) ? 1 : 0
      if (aLate !== bLate) return aLate - bLate
      const aWait = waitDays(a)
      const bWait = waitDays(b)
      if (aWait !== bWait) return aWait - bWait
      const ra = loadRatePerKm(a) ?? -1
      const rb = loadRatePerKm(b) ?? -1
      return rb - ra
    })

    /** Приедем ли мы к дате загрузки: сравниваем календарные дни. */
    function isLate(load: BuilderLoad): boolean {
      if (preliminaryMode) return false
      const date = loadDate(load)
      if (!date) return false
      return dayStart(arriveAt(clock)) > dayStart(date)
    }

    /** Сколько суток ждать загрузки от нашего приезда. 0 — груз готов. */
    function waitDays(load: BuilderLoad): number {
      const date = loadDate(load, preliminaryMode)
      if (!date) return 0
      const diff = Math.round((dayStart(date) - dayStart(arriveAt(clock))) / 86400000)
      return diff > 0 ? diff : 0
    }

    /** Момент приезда к текущей точке, если ехать прямо сейчас. */
    function arriveAt(clockHours: number): Date {
      return new Date(departAt.getTime() + clockHours * 3600000)
    }

    /**
     * Дорога домой из города выгрузки кандидата, часы.
     *
     * Зачем в бюджете шага: маршрут обещан на N часов — значит, машина
     * должна успеть вернуться на базу. Без этого проверка пропускала
     * цепочку на 49 ч при лимите 48, а «уложились в лимит» становилось
     * неправдой: хвост потом снимали вслепую.
     */
    function backHomeHours(load: BuilderLoad, sinceRest = driveSinceRest): number {
      if (samePlace(load.toCity, startCity)) return 0
      if (!startPoint || !load.toPoint) return 0
      return legHours(roadKm(startPoint, load.toPoint), 0, null, sinceRest)
    }

    let best: {
      load: BuilderLoad
      money: ReturnType<typeof legMoney>
      deadheadKm: number
      loadedKm: number
      profitPerKm: number
      byTheWay: boolean
      hours: number
      waitHours: number
    } | null = null
    // Причина остановки на этом шаге — по факту, а не на глазок.
    // Часы важнее ставки: «не хватило срока» логист исправит лимитом,
    // а «низкая ставка» — только звонком фрахтователю.
    let byLate: ChainStop | null = null
    let byHours: ChainStop | null = null
    let byProfit: ChainStop | null = null
    const noStop: ChainStop | null =
      candidates.length === 0 ? { ...EMPTY_STOP, kind: nearby.length > 0 ? "used-city" : "none" } : null
    let scanned = 0
    for (const load of ordered) {
      if (scanned >= CANDIDATE_SCAN) break
      scanned += 1
      const sameCity = normalizeCityKey(load.fromCity) === currentKey
      const deadheadKm = sameCity || !currentPoint || !load.fromPoint ? 0 : roadKm(currentPoint, load.fromPoint)
      const loadedKm = loadedDistanceKm(load)
      const totalKm = deadheadKm + loadedKm
      // Часы плеча: дорога + погрузка/выгрузка по весу + отдых, если норма
      // вождения уже выработана.
      const drive = driveHours(deadheadKm, loadedKm)
      const rest = restForSegment(driveSinceRest, drive)
      const hours = legHours(deadheadKm, loadedKm, load.weightKg, driveSinceRest)
      // Ожидание даты загрузки — тоже время маршрута: логист договорился
      // «еду трое суток», и пять суток простоя это нарушение.
      // Считаем ФАКТИЧЕСКИЕ часы от приезда до даты груза — и в проверке
      // бюджета, и в итоге маршрута. Раньше проверка брала сутки «с
      // запасом», а итог — факт: маршрут вылезал за лимит (72.6 ч при
      // лимите 72), а «дома ≈» врало на сутки.
      const moment = loadMoment(load, preliminaryMode)
      const waitHours = moment ? Math.max(0, hoursBetween(arriveAt(clock + deadheadKm / AVG_DEADHEAD_KMH), moment)) : 0
      // Плечо, к загрузке которого мы уже не успеваем, не берём — кроме
      // первого (машина может выехать прямо сейчас) и согласованного звонком.
      //
      // Живой экран, из-за которого это появилось: вторым плечом стоял груз
      // «Прикубанский → Нововеликовская ст.» на 80 км с загрузкой 29 окт, а
      // расчёт показывал «приедем ≈ 30 окт». Логист видел маршрут, в котором
      // машина опаздывает на сутки, и вопрос «разве это грамотный маршрут»
      // был ровно по делу: уехавший груз не купить никакой ставкой.
      if (legs.length > 0 && !keepIds.includes(load.id) && isLate(load)) {
        byLate ??= { kind: "late", load, waitHours, hours }
        continue
      }
      // Маршрут планируется по времени. Плечо не влезло — это ещё не конец:
      // следующий кандидат может быть короче или готов раньше, поэтому
      // запоминаем причину и пробуем дальше по списку.
      const backHours = backHomeHours(load, rest.driveAfter)
      if (clock + waitHours + hours + backHours > maxHours) {
        // Запоминаем самого «дешёвого по часам» непрошедшего: объяснять
        // будем именно ему — ближайший груз, который не влез в срок
        if (byHours === null || waitHours + hours < byHours.waitHours + byHours.hours) {
          byHours = { kind: "hours", load, waitHours, hours }
        }
        continue
      }
      const money = legMoney(load, totalKm, vehicle, fuelPrice)
      const perKm = totalKm > 0 ? (money.profitRub ?? money.revenue) / totalKm : money.revenue
      const unprofitable =
        money.revenue <= 0 ||
        (money.profitRub !== null && money.profitRub <= 0) ||
        (totalKm > 0 && perKm < minProfitPerKm)
      if (unprofitable) {
        byProfit ??= { kind: "profit", load, waitHours, hours }
        continue
      }
      best = {
        load,
        money,
        deadheadKm,
        loadedKm,
        profitPerKm: perKm,
        byTheWay: !sameCity,
        hours,
        waitHours,
      }
      break
    }

    if (!best) {
      if (legs.length >= maxLegs) {
        return { legs, stop: { ...EMPTY_STOP, kind: "legs" } }
      }
      return { legs, stop: byHours ?? byLate ?? byProfit ?? noStop ?? EMPTY_STOP }
    }

    // ЕТА погрузки: выезд + часы в пути. Если фрахтователь назвал дату
    // загрузки позже — стоим и ждём, часы ожидания тоже идут в маршрут.
    const deadheadHours = best.deadheadKm / AVG_DEADHEAD_KMH
    const arriveHours = clock + deadheadHours
    const etaAt = new Date(departAt.getTime() + arriveHours * 3600000)
    const loadsAt = loadDate(best.load, preliminaryMode)
    const lateRisk = !preliminaryMode && loadsAt ? dayStart(etaAt) > dayStart(loadsAt) : false
    const startHours =
      loadsAt && !lateRisk && hoursBetween(departAt, loadsAt) > arriveHours
        ? hoursBetween(departAt, loadsAt)
        : arriveHours
    // Ожидание даты загрузки дольше 8 часов — это и есть отдых: счётчик
    // вождения обнуляется, иначе следующее плечо возьмёт лишние 11 часов.
    if (startHours - arriveHours >= 8) driveSinceRest = 0
    clock = startHours + best.loadedKm / AVG_LOADED_KMH + handlingHours(best.load.weightKg)

    used.add(best.load.id)
    usedFromKeys.add(normalizeCityKey(best.load.fromCity))
    legs.push({
      load: best.load,
      deadheadKm: best.deadheadKm,
      loadedKm: loadedDistanceKm(best.load),
      hours: best.hours,
      revenue: best.money.revenue,
      fuelLiters: best.money.fuelLiters === null ? null : Math.round(best.money.fuelLiters),
      fuelCostRub: best.money.fuelCostRub,
      profitRub: best.money.profitRub,
      profitPerKm: Math.round(best.profitPerKm),
      returnsHome: normalizeCityKey(best.load.toCity) === startKey,
      byTheWay: best.byTheWay,
      etaAt,
      loadsAt,
      lateRisk,
      waitHours: best.waitHours,
      driveAfterRest: driveAfterRestFor(driveSinceRest, best.deadheadKm, best.loadedKm, best.waitHours),
    })
    // Машина пришла домой — маршрут закончен.
    //
    // Живой замер (база «Нижний Новгород»): цепочка шла «НН → Москва →
    // НН (домой) → Дзержинск → Дзержинск», то есть после возврата на базу
    // брала ещё одно плечо в 35 км. Для логиста это не один рейс, а два: домой
    // приехали — выезд закончился, следующий считается отдельно. Иначе экран
    // показывал «домой с грузом» и приписывал к этой поездке чужой заработок.
    // Счётчик вождения: отдых уже заложен в часы плеча, поэтому после
    // длинного отрезка начинаем новый подсчёт.
    driveSinceRest = restForSegment(driveSinceRest, driveHours(best.deadheadKm, best.loadedKm)).driveAfter
    currentKey = normalizeCityKey(best.load.toCity)
    // Точку выгрузки геокодер не знает — где машина после плеча, мы не знаем.
    // Держать прежнюю точку нельзя: живой замер помощника для базы «Нижний
    // Новгород» дал плечо «Дзержинск -> Азов» без точки выгрузки, и следующее
    // плечо считало пробег ОТ САРАНСКА (253 км), хотя машина стоит в Азове
    // (~600 км). «По пути» на экране становилось ложью, а бюджет часа —
    // занижением. Поэтому позиция обнуляется: точное совпадение города ещё
    // работает (машина в том городе, куда привезли), а радиус «по пути»
    // честно выключается, пока координаты неизвестны.
    currentPoint = best.load.toPoint ?? null

    if (currentKey === startKey) {
      return { legs, stop: { ...EMPTY_STOP, kind: "home" } }
    }
  }

  // Перебрали все плеча — больше на один выезд не берём
  return { legs, stop: { ...EMPTY_STOP, kind: "legs" } }
}

// ---------------------------------------------------------------------------
// Сборка маршрута
// ---------------------------------------------------------------------------

/**
 * Собрать маршрут из грузов биржи.
 *
 * Перебираем автопарк: для каждой машины строим цепочку и оставляем вариант
 * с лучшей прибылью на километр. Так «маленькая машина рядом» не съедает
 * выгодный длинный маршрут на фуре, и наоборот.
 */
/** Сборы перед выездом, часы — из них считаем ЕТА первой погрузки. */
const DEPART_DELAY_HOURS = 2

export function buildRoute(options: BuildRouteOptions): BuiltRoute | null {
  const route = buildRouteFor(options, options.maxHours)
  if (route && options.preliminaryMode) {
    route.preliminary = true
    route.reasons.unshift("Предварительный маршрут — необходимо подтвердить возможность погрузки")
  }
  return route
}

// ---------------------------------------------------------------------------
// Карта маршрута
// ---------------------------------------------------------------------------

/** Точка на карте цепочки: база, погрузка или выгрузка. */
export interface RouteMapPoint {
  lat: number
  lng: number
  /** Подпись точки: город и что на ней происходит */
  label: string
  /** Номер плеча — рисуем в кружке. У базы номера нет. */
  index?: number
  /** Домашняя точка — другим цветом */
  home?: boolean
  /** Что происходит в точке: погрузка / выгрузка. Карта различает цветом. */
  kind?: "load" | "unload"
}

/**
 * Точки для карты: база → погрузка → выгрузка → …
 *
 * Объединяем только точно совпадающие соседние координаты: близкие адреса
 * всё равно могут быть разными точками маршрута. Полный список операций
 * показывается отдельно, даже если несколько из них совпадают на карте.
 */

/** Сколько остаётся после топлива и работы машины. */
function routeMoney(route: BuiltRoute): number {
  return route.netProfitRub ?? route.totalProfitRub ?? route.totalRevenue
}

/** Сколько остаётся на километр собственного пробега. */
function routeNetPerKm(route: BuiltRoute): number {
  if (route.totalDistanceKm <= 0) return 0
  return routeMoney(route) / route.totalDistanceKm
}

/** Доля порожнего пробега для набора плеч и возврата домой. */
function routeEmptyShareOf(legs: RouteLeg[], returnDeadheadKm: number, totalKm: number): number {
  if (totalKm <= 0) return 0
  const dead = legs.reduce((sum, leg) => sum + leg.deadheadKm, 0) + returnDeadheadKm
  return dead / totalKm
}

/** Доля порожнего пробега: подъезды к погрузкам + возврат домой. */
function routeEmptyShare(route: BuiltRoute): number {
  if (route.totalDistanceKm <= 0) return 0
  const deadhead = route.legs.reduce((sum, leg) => sum + leg.deadheadKm, 0) + route.returnDeadheadKm
  return deadhead / route.totalDistanceKm
}

/**
 * Сколько денег можно потерять, чтобы маршрут стал «ближе» (меньше порожняка).
 * 10% денег — заметно меньше, чем экономия на пустом ходе.
 */
const CLOSER_ROUTE_TOLERANCE = 0.1
/** Порожний пробег больше этой доли — уже «далековато». */
const EMPTY_SHARE_LIMIT = 0.35
/**
 * Минимум, который рейс обязан оставлять на километр СОБСТВЕННОГО пробега
 * (после топлива и работы машины). Ниже — это не рейс, а перегон: машина
 * едет 2 000 км, чтобы привезти 7 000 ₽. Живой замер (О556АА750, лимит 120 ч):
 * «Ярославль → Елабуга», 1 989 км, из них 926 порожним, остаётся 7 035 ₽ =
 * 3,5 ₽/км. Такой маршрут логисту не нужен: за те же сутки он найдёт ближний.
 */
const MIN_NET_PER_KM = 12
/** Насколько должна упасть доля порожнего, чтобы вариант считался «ближе». */
const EMPTY_SHARE_GAIN = 0.1

/**
 * Выбрать маршрут из вариантов.
 *
 * Правила по порядку:
 *   1. согласованные звонком грузы важнее лишних денег (логист договорился);
 *   2. убыточный рейс не предлагаем вовсе;
 *   3. среди прибыльных берём самый денежный;
 *   4. НО если у него больше 35% пробега порожним, а есть вариант, где
 *      порожняка на 10 п.п. меньше и он теряет не больше 10% денег — берём
 *      ближний и честно пишем, почему.
 *
 * Пункт 4 — ответ на «не уводи так далеко»: рейс с 720 км пустого пробега
 * на 1 614 км логисту не нужен, даже если формально он прибыльный.
 */
function pickRoute(routes: BuiltRoute[], keepIds: readonly string[] = [], allowOneWay = false): BuiltRoute | null {
  // Убыточные и «перегонные» варианты не показываем: убыточный рейс не нужен,
  // а рейс на 2 000 км с 7 000 ₽ остатка — это не заработок, а износ.
  //
  // Порог ₽/км снимается, когда логист прямо попросил рейс в одну сторону:
  // он знает про обратную загрузку больше, чем биржа. Убыточный рейс при этом
  // не показываем всё равно — деньги после топлива и работы машины должны
  // остаться хотя бы в нуле.
  const live = routes.filter((item) =>
    allowOneWay ? routeMoney(item) > 0 : routeMoney(item) > 0 && routeNetPerKm(item) >= MIN_NET_PER_KM
  )
  if (live.length === 0) return null
  const keepHits = (item: BuiltRoute): number =>
    item.legs.reduce((sum, leg) => sum + (keepIds.includes(leg.load.id) ? 1 : 0), 0)
  const sorted = [...live].sort((a, b) => keepHits(b) - keepHits(a) || routeMoney(b) - routeMoney(a))
  const best = sorted[0]
  const bestShare = routeEmptyShare(best)
  if (bestShare <= EMPTY_SHARE_LIMIT) return best
  const floor = routeMoney(best) * (1 - CLOSER_ROUTE_TOLERANCE)
  const closer = sorted.find(
    (item) =>
      routeMoney(item) >= floor &&
      routeEmptyShare(item) <= bestShare - EMPTY_SHARE_GAIN &&
      keepHits(item) >= keepHits(best)
  )
  if (!closer) return best
  const lost = Math.round(routeMoney(best) - routeMoney(closer))
  closer.reasons = [
    `Выбран более близкий вариант: порожним ${Math.round(routeEmptyShare(closer) * 100)}% вместо ` +
      `${Math.round(bestShare * 100)}%. Он приносит на ${formatMoney(lost)} меньше, зато короче пустой ход.`,
    ...closer.reasons,
  ]
  return closer
}

export function routeMapPoints(route: BuiltRoute): RouteMapPoint[] {
  const points: RouteMapPoint[] = []
  const push = (
    point: Point | null | undefined,
    label: string,
    index?: number,
    home?: boolean,
    kind?: "load" | "unload"
  ) => {
    if (!point) return
    const last = points[points.length - 1]
    if (last && last.lat === point.lat && last.lng === point.lng) return
    points.push({ lat: point.lat, lng: point.lng, label, index, home, kind })
  }

  if (!route.startPoint) return [] // нельзя скрывать неизвестный старт и рисовать сокращённую дорогу
  const hasReturn = route.operations ? route.returnToStart : route.returnDeadheadKm > 0
  // An explicitly different destination without coordinates cannot be replaced by the start.
  if (hasReturn && route.returnCity && route.returnCity !== route.startCity && !route.returnPoint) return []
  const destination = route.returnPoint ?? route.startPoint
  push(route.startPoint, `${route.operations ? "Старт" : "База"}: ${route.path[0]}`, undefined, true)
  if (route.operations) {
    for (const [index, operation] of route.operations.entries()) {
      const load = route.legs.find((leg) => leg.load.id === operation.loadId)?.load
      const point = operation.point ?? (operation.kind === "load" ? load?.fromPoint : load?.toPoint)
      if (!point) return [] // never draw a shortcut over an unknown stop
      const last = points[points.length - 1]
      if (!last || last.lat !== point.lat || last.lng !== point.lng) {
        points.push({
          lat: point.lat,
          lng: point.lng,
          label: `${index + 1}. ${operation.kind === "load" ? "Погрузка" : "Выгрузка"}: ${operation.label ?? ""}`,
          index: index + 1,
          kind: operation.kind,
        })
      }
    }
    if (route.returnToStart && destination) {
      const last = points[points.length - 1]
      if (!last || last.lat !== destination.lat || last.lng !== destination.lng)
        points.push({ ...destination, label: `Возврат: ${route.returnCity ?? route.path[0]}`, home: true })
    }
    return points
  }
  if (route.legs.some((leg) => !leg.load.fromPoint || !leg.load.toPoint)) return []
  route.legs.forEach((leg, index) => {
    // kind нужен карте: погрузка и выгрузка различаются цветом кружка —
    // «откуда забрали» и «куда везём» считываются без чтения подписей.
    push(leg.load.fromPoint, `${index + 1}. Погрузка: ${shortCity(leg.load.fromCity)}`, index + 1, false, "load")
    push(leg.load.toPoint, `${index + 1}. Выгрузка: ${shortCity(leg.load.toCity)}`, index + 1, false, "unload")
  })
  if (route.returnDeadheadKm > 0) {
    push(destination, `Возврат: ${route.returnCity ?? route.path[0]}`, undefined, true)
  }
  return points
}

// ---------------------------------------------------------------------------
// Варианты маршрута: выбор за логистом, а не за программой
// ---------------------------------------------------------------------------

/** Шаги лимита времени: сутки → двое → трое → пятеро → неделя. */
export const HOURS_STEPS = [24, 48, 72, 120, 168]

/** «72» → «3 дня». Для подписей вариантов и кнопок. */
export function hoursLabel(hours: number): string {
  if (hours % 24 === 0) {
    const days = hours / 24
    if (days === 1) return "1 день"
    if (days < 5) return `${days} дня`
    return `${days} дней`
  }
  return `${hours} ч`
}

/**
 * Часы словами, как их планирует логист: «11 ч», «2 дня 5 ч».
 *
 * Зачем: на экране рядом стоят «занял» и «осталось» — их надо читать
 * одинаково, иначе сравнение не работает.
 */
export function hoursSpan(hours: number): string {
  const rounded = Math.round(hours)
  if (rounded <= 0) return "0 ч"
  if (rounded < 24) return `${rounded} ч`
  const days = Math.floor(rounded / 24)
  const rest = rounded % 24
  if (rest === 0) return hoursLabel(rounded)
  return `${days} ${plural(days, ["день", "дня", "дней"])} ${rest} ч`
}

/**
 * Расстояния считаем по прямой между точками грузов — реальный пробег
 * больше. Это оценка, и на экране она должна быть помечена как оценка.
 */
export const DISTANCE_NOTE =
  "Километры грузов — из данных АТИ; подъезды и возврат — по прямой с коэффициентом дороги 1,2. Погрешность остаётся в пределах 5–10%"

/**
 * Почему цепочка перестала расти — по одному-двум предложениями на причину.
 *
 * Правило простое: каждая строка должна быть проверяемой. «Дальше грузы
 * были, но маршрут не влезал в лимит времени» — непроверяемая и часто
 * ложная, поэтому вместо неё — какой груз, когда готов и сколько ждать.
 */
function stopReasons(stop: ChainStop, maxHours: number, detourKm: number, legs: number): string[] {
  const limitText = `лимит ${maxHours} ч`
  switch (stop.kind) {
    case "hours": {
      const load = stop.load
      const where = load
        ? `Ближайший груз по пути — ${shortCity(load.fromCity)} → ${shortCity(load.toCity)}`
        : "Дальше по пути грузы были"
      const date = load?.loadingDate ? formatDateShort(load.loadingDate) : null
      if (stop.waitHours >= 12) {
        const ready = date ? `, готов к загрузке ${date}` : ""
        return [`${where}${ready}: ждать ${hoursSpan(stop.waitHours)} — с ним выезд вышел бы за ${limitText}`]
      }
      return [`${where}, но плечо ${hoursSpan(stop.hours)} плюс дорога домой — в ${limitText} уже не влезало`]
    }
    case "late": {
      // Груз уже ушёл: к его дате загрузки машина не успевает. Это НЕ «не
      // хватило срока маршрута» — увеличение лимита тут не поможет.
      const load = stop.load
      const where = load ? `${shortCity(load.fromCity)} → ${shortCity(load.toCity)}` : "Следующий груз"
      const date = load?.loadingDate ? formatDateShort(load.loadingDate) : null
      return [`${where} грузится${date ? ` ${date}` : ""} — машина приедет позже: этот груз уже не взять`]
    }
    case "profit":
      return ["Дальше по пути были грузы, но ставка не покрывала пробег и топливо"]
    case "used-city":
      return ["Дальше грузы были только из городов, где мы уже забирали: с одной точки берём один груз"]
    case "legs":
      return [`Маршрут уже ${legs} ${pluralLegs(legs)} — столько хватает на один выезд`]
    case "none":
    default:
      return [`Дальше в радиусе ${detourKm} км грузов «по пути» не нашлось`]
  }
}

/** Следующий шаг лимита времени: 24 → 48 → 72 → 120 → 168. */
export function nextHoursStep(current: number): number {
  return HOURS_STEPS.find((value) => value > current) ?? current
}

/** Предыдущий шаг лимита времени: 168 → 120 → 72 → 48 → 24. */
export function prevHoursStep(current: number): number {
  const lower = HOURS_STEPS.filter((value) => value < current)
  return lower.length > 0 ? lower[lower.length - 1] : current
}

/** Чем отличаются варианты маршрута. */
export type RouteVariantKind = "chosen" | "money" | "fast"

export interface RouteVariant {
  kind: RouteVariantKind
  /** Короткая подпись для переключателя: «Больше денег» */
  label: string
  /** Чем этот вариант отличается: «5 дней в пути» */
  hint: string
  /** Лимит часов этого варианта — им и пересобираем при выборе */
  hours: number
  route: BuiltRoute
}

/**
 * Несколько вариантов одного и того же выезда.
 *
 * Логист на бирже никогда не строит «единственно правильный» маршрут: он
 * смотрит, что дадут сутки, что дадут трое, и выбирает по обстоятельствам —
 * машина нужна завтра или можно подольше поработать. Поэтому помощник
 * предлагает три плана с одним выездом и одной базой:
 *
 *  • «Как выбрано» — ровно тот лимит часов, который задал логист;
 *  • «Больше денег» — на шаг дольше: цепочка длиннее, выручка выше;
 *  • «Быстрее домой» — на шаг короче: меньше плеч, машина свободна раньше.
 *
 * Одинаковые маршруты не дублируем: если длиннее не набирается ничего
 * нового, варианта просто нет.
 */
export function buildRouteVariants(options: BuildRouteOptions): RouteVariant[] {
  const base = options.maxHours && options.maxHours > 0 ? options.maxHours : 72
  const plans: Array<{ kind: RouteVariantKind; label: string; hours: number }> = [
    { kind: "chosen", label: "Как выбрано", hours: base },
    { kind: "money", label: "Больше денег", hours: nextHoursStep(base) },
    { kind: "fast", label: "Быстрее домой", hours: prevHoursStep(base) },
  ]

  const variants: RouteVariant[] = []
  const seen = new Set<string>()
  for (const plan of plans) {
    const route = buildRouteFor(options, plan.hours)
    if (!route) continue
    if (options.preliminaryMode) {
      route.preliminary = true
      route.reasons.unshift("Предварительный маршрут — необходимо подтвердить возможность погрузки")
    }
    if (seen.has(route.id)) continue
    seen.add(route.id)
    variants.push({
      kind: plan.kind,
      label: plan.label,
      // Подпись — про ФАКТИЧЕСКОЕ время маршрута, а не про лимит: «3 дня в
      // пути» над маршрутом на 20 ч — такая же ложь, как «в лимит уложились»
      hint: `${hoursSpan(route.totalHours)} в пути`,
      hours: plan.hours,
      route,
    })
  }
  return variants
}

/**
 * Собрать маршрут с заданным лимитом часов. Внутренняя: варианты маршрута
 * («как выбрано», «больше денег», «быстрее домой») отличаются только им.
 */
function buildRouteFor(options: BuildRouteOptions, maxHoursOption?: number): BuiltRoute | null {
  const now = options.now ?? new Date()
  const departAt = departTime(now)
  // Жёсткий предел плеч — страховка от бесконечной цепочки; реальный
  // лимит задаёт время (maxHours)
  const maxLegs = 8
  const maxHours =
    maxHoursOption && maxHoursOption > 0
      ? maxHoursOption
      : options.maxHours && options.maxHours > 0
        ? options.maxHours
        : 72
  const minProfitPerKm = options.minProfitPerKm ?? 25
  const detourKm = options.detourKm ?? 150
  const startRadiusKm = options.startRadiusKm ?? 300
  const fuelPrice = options.fuelPriceRubPerL
  const excludeIds = new Set(options.excludeIds ?? [])
  const keepIds = options.keepIds ?? []

  const preExcluded: ExcludedLoad[] = []
  const pool: BuilderLoad[] = []

  // Until the fallback can independently reconstruct arrival including all
  // rest, do not promise a route for a known pickup end.
  const candidates = options.preliminaryMode
    ? preliminaryPool(
        options.loads.filter(
          (load) => !!options.preliminaryOrganizationId && load.organizationId === options.preliminaryOrganizationId
        ),
        now,
        excludeIds
      ).filter((load) => load.pickupWindow?.to == null)
    : options.loads
  for (const load of candidates) {
    if (load.status !== "new") {
      preExcluded.push({ load, reason: "груз уже не в бирже" })
      continue
    }
    if (excludeIds.has(load.id)) {
      preExcluded.push({ load, reason: "исключён вами" })
      continue
    }
    if (!normalizeCityKey(load.fromCity) || !normalizeCityKey(load.toCity)) {
      preExcluded.push({ load, reason: "маршрут неизвестен" })
      continue
    }
    if (loadPrice(load) <= 0) {
      preExcluded.push({ load, reason: "ставка не озвучена" })
      continue
    }
    if (!loadHasRoute(load)) {
      preExcluded.push({ load, reason: "погрузка и выгрузка в одном городе" })
      continue
    }
    if (!options.preliminaryMode && !isFresh(load, now)) {
      preExcluded.push({ load, reason: "дата загрузки прошла" })
      continue
    }
    pool.push(load)
  }

  if (pool.length === 0) return null

  // Точка старта: база машины, иначе город самого выгодного груза
  const startCity = options.startCity.trim()
  const startFromCity = startCity.length > 0
  const effectiveStart = startFromCity ? startCity : shortCity(pool[0].fromCity)

  const vehicles = usableVehicles(options.vehicles)
  if (vehicles.length === 0) return null

  // Перебор машин: маленькие сначала — дешевле рейс
  const vehicleOrder = [...vehicles].sort((a, b) => {
    const byStatus = Number(a.status !== "available") - Number(b.status !== "available")
    if (byStatus !== 0) return byStatus
    return (a.capacity ?? Number.MAX_SAFE_INTEGER) - (b.capacity ?? Number.MAX_SAFE_INTEGER)
  })

  let bestRoute: BuiltRoute | null = null

  for (const vehicle of vehicleOrder) {
    // Грузы, которые влезают в эту машину
    const fitting = pool.filter((load) => loadFitsVehicle(load, vehicle))
    if (fitting.length === 0) continue

    const chain = buildChain(
      effectiveStart,
      options.startPoint ?? null,
      fitting,
      vehicle,
      fuelPrice,
      maxLegs,
      minProfitPerKm,
      detourKm,
      startRadiusKm,
      maxHours,
      keepIds,
      departAt,
      options.preliminaryMode === true
    )
    /**
     * Довести цепочку до готового маршрута.
     *
     * Один путь для всех вариантов поиска: обрезка по лимиту часов, обратка
     * домой, «укоротить ради обратки» (как ВТОРОЙ вариант, а не замена),
     * итоги и объяснения.
     */
    const finish = (chainLegs: RouteLeg[], chainStop: ChainStop): BuiltRoute | null => {
      if (chainLegs.length === 0) return null
      const legs = [...chainLegs]
      const stop = chainStop
      let trimmedByHours = false
      /** Второй вариант — укороченный ради гружёного возврата. */
      let cutLegs: RouteLeg[] | null = null

      // Маршрут обещан на N часов — считаем с дорогой домой. Если цепочка
      // вместе с порожним возвратом не влезает в срок, снимаем последние
      // плечи: лучше короче ехать, чем нарушить обещанные сутки. Согласованные
      // звонком грузы не трогаем — логист уже договорился.
      while (legs.length > 1) {
        const last = legs[legs.length - 1]
        // Домой = тот же город или тот же городской округ
        const backHome = samePlace(last.load.toCity, effectiveStart)
        const back =
          backHome || !options.startPoint || !last.load.toPoint ? 0 : roadKm(options.startPoint, last.load.toPoint)
        // Возврат считается ТЕМ ЖЕ legHours, что и плечи: после длинной
        // смены водителю нужен отдых, иначе часы маршрута занижаются.
        const withReturn =
          legs.reduce((sum, leg) => sum + leg.hours + leg.waitHours, 0) +
          (back > 0 ? legHours(back, 0, null, last.driveAfterRest ?? 0) : 0)
        if (withReturn <= maxHours) break
        if (keepIds.includes(last.load.id)) break
        legs.pop()
        trimmedByHours = true
      }

      // Обратный груз домой: машина не едет порожняком, если на бирже есть
      // груз из конечного города на базу.
      const lastIsHome = samePlace(legs[legs.length - 1].load.toCity, effectiveStart)
      const backLeg = lastIsHome
        ? null
        : findBackHomeLeg({
            legs,
            pool,
            vehicle,
            fuelPrice,
            startCity: effectiveStart,
            currentCity: legs[legs.length - 1].load.toCity,
            currentPoint: legs[legs.length - 1].load.toPoint ?? null,
            startPoint: options.startPoint ?? null,
            // «Дом» — база и её окрестности, а НЕ весь радиус поиска первого груза.
            homeRadiusKm: homeRadiusKmFor(startRadiusKm, detourKm),
            maxHours,
            minProfitPerKm,
            detourKm,
            keepIds,
            clock: legs.reduce((sum, leg) => sum + leg.hours + leg.waitHours, 0),
            driveAfterRest: legs[legs.length - 1].driveAfterRest ?? 0,
            departAt,
            preliminaryMode: options.preliminaryMode,
          })
      if (backLeg) {
        legs.push(backLeg)
        trimmedByHours = false
      }

      // Круг не закрылся, и из конечного города домой ничего не везут. Тогда
      // пробуем УКОРОТИТЬ цепочку: может, из предыдущей точки домой везут.
      // Это ДОПОЛНИТЕЛЬНЫЙ вариант: раньше он молча затирал полную цепочку, и
      // если по деньгам полная была лучше, её уже никто не считал.
      if (!backLeg && !lastIsHome && legs.length > 1) {
        const fuelFor = (km: number) =>
          fuelPrice !== null && km > 0 ? (estimateFuelL(vehicle, km, 0) ?? 0) * fuelPrice : 0
        const legValue = (leg: RouteLeg) => leg.profitRub ?? leg.revenue
        const deadHomeFrom = (leg: RouteLeg) =>
          samePlace(leg.load.toCity, effectiveStart) || !options.startPoint || !leg.load.toPoint
            ? 0
            : roadKm(options.startPoint, leg.load.toPoint)
        let bestValue = legs.reduce((sum, leg) => sum + legValue(leg), 0) - fuelFor(deadHomeFrom(legs[legs.length - 1]))
        let bestLegs: RouteLeg[] | null = null
        for (let cut = legs.length - 1; cut >= 1; cut -= 1) {
          const head = legs.slice(0, cut)
          const last = head[head.length - 1]
          const alt = findBackHomeLeg({
            legs: head,
            pool,
            vehicle,
            fuelPrice,
            startCity: effectiveStart,
            currentCity: last.load.toCity,
            currentPoint: last.load.toPoint ?? null,
            startPoint: options.startPoint ?? null,
            homeRadiusKm: homeRadiusKmFor(startRadiusKm, detourKm),
            maxHours,
            minProfitPerKm,
            detourKm,
            keepIds,
            clock: head.reduce((sum, leg) => sum + leg.hours + leg.waitHours, 0),
            driveAfterRest: last.driveAfterRest ?? 0,
            departAt,
          })
          if (!alt) continue
          const value = head.reduce((sum, leg) => sum + legValue(leg), 0) + legValue(alt) - fuelFor(deadHomeFrom(alt))
          // Гружёный возврат выигрывает, если проигрывает не больше 15%.
          if (value * 1.15 >= bestValue) {
            bestValue = value
            bestLegs = [...head, alt]
            break
          }
        }
        if (bestLegs) {
          cutLegs = bestLegs
          trimmedByHours = false
        }
      }

      /** Итоги и объяснения для конкретного набора плеч. */
      const build = (candidateLegs: RouteLeg[], trimmed: boolean): BuiltRoute | null => {
        const tail = candidateLegs[candidateLegs.length - 1]
        const built = finalize({
          legs: candidateLegs,
          vehicle,
          effectiveStart,
          startFromCity,
          startPoint: options.startPoint ?? null,
          pool,
          preExcluded,
          excludeIds,
          keepIds,
          fuelPrice,
          totalRevenue: candidateLegs.reduce((sum, leg) => sum + leg.revenue, 0),
          totalLoaded: candidateLegs.reduce((sum, leg) => sum + leg.loadedKm, 0),
          totalDeadhead: candidateLegs.reduce((sum, leg) => sum + leg.deadheadKm, 0),
          lastCity: shortCity(tail.load.toCity),
          atHome: samePlace(tail.load.toCity, effectiveStart),
          now,
          departAt,
          minProfitPerKm,
          detourKm,
          maxHours,
          operatingCostPerKmRub: options.operatingCostPerKmRub,
          stop,
          trimmedByHours: trimmed,
        })
        // Лимит часов — обещание, а не пожелание: если даже после обрезки и
        // обратки маршрут не влезает, он не показывается (было «89,1 ч при
        // лимите 72»). Проверяем здесь, а не до обратки: обратка может
        // закрыть выезд и вернуть маршрут в лимит.
        if (built && built.totalHours > maxHours + 0.05) return null
        return built
      }

      const full = build(legs, trimmedByHours)
      if (!cutLegs) return full
      const cut = build(cutLegs, false)
      if (!full) return cut
      if (!cut) return full
      return routeMoney(cut) > routeMoney(full) ? cut : full
    }

    // 1. Жадная цепочка — как раньше, но теперь это лишь один из вариантов.
    const routes: BuiltRoute[] = []
    const greedyRoute = finish(chain.legs, chain.stop)
    if (greedyRoute) routes.push(greedyRoute)

    // 2. Луч: несколько цепочек, из которых выбирается лучшая по деньгам.
    const beamLegs =
      options.variantSearch === false
        ? []
        : beamChains(
            effectiveStart,
            options.startPoint ?? null,
            fitting,
            vehicle,
            fuelPrice,
            Math.min(maxLegs, 6),
            minProfitPerKm,
            detourKm,
            startRadiusKm,
            maxHours,
            keepIds,
            departAt,
            now,
            {
              preliminaryMode: options.preliminaryMode,
              width: options.beam?.width ?? BEAM_WIDTH,
              branch: options.beam?.branch ?? BEAM_BRANCH,
              chains: options.beam?.chains ?? BEAM_CHAINS,
              operatingCostPerKm:
                vehicle.operatingCostPerKm ?? options.operatingCostPerKmRub ?? DEFAULT_OPERATING_COST_PER_KM,
            }
          )
    for (const candidateLegs of beamLegs) {
      const built = finish(candidateLegs, chain.stop)
      if (built) routes.push(built)
    }

    // 3. Выбор маршрута: деньги, потом — «не уводить далеко».
    const route = pickRoute(routes, keepIds, options.allowOneWay === true)
    if (!route) continue

    // Лучший маршрут — тот, который приносит больше денег за ВЫБРАННЫЙ СРОК.
    // Лимит часов уже учтён: цепочка вместе с порожним возвратом обрезается
    // под него, поэтому все варианты сравнимы «сколько заработаем за поездку».
    //
    // Раньше выбор шёл по «₽/км», и короткий рейс побеждал длинный: на
    // Новосибирске помощник брал 10-тонную фуру с одним плечом 317 км на
    // 18 872 ₽ (59 ₽/км) вместо 20-тонной с двумя плечами 3118 км на
    // 152 888 ₽ (49 ₽/км). По деньгам за поездку разница в восемь раз.
    // «₽/км» и «₽/час» остались показателями на экране — по ним логист
    // смотрит на плотность рейса, но выбор идёт по прибыли поездки.
    const money = (item: BuiltRoute): number | null =>
      item.totalProfitRub !== null ? item.totalProfitRub : item.totalRevenue > 0 ? item.totalRevenue : null
    if (
      bestRoute === null ||
      money(route) === null ||
      (money(bestRoute) !== null && money(route)! > money(bestRoute)!) ||
      (money(route) === money(bestRoute) &&
        ((route.profitPerHour ?? -1) > (bestRoute.profitPerHour ?? -1) ||
          ((route.profitPerHour ?? -1) === (bestRoute.profitPerHour ?? -1) &&
            (route.profitPerKm ?? -1) > (bestRoute.profitPerKm ?? -1))))
    ) {
      bestRoute = route
    }
  }

  // ---------------------------------------------------------------------
  // Проверка обещания «поставьте срок N — помощник доберёт этот груз».
  // ---------------------------------------------------------------------
  // Подсказка считается по тому, на чём встала цепочка на ТЕКУЩЕМ сроке.
  // Но цепочка жадная: на большем сроке она может пойти иначе — и тогда
  // обещанного груза в ней нет. Живой замер на бирже (300 + 300 грузов,
  // 4 машины × 5 лимитов × 4 радиуса): все 5 подсказок оказались ложью.
  // Поэтому обещание проверяем повторной сборкой и, если оно не сбылось,
  // говорим правду: либо про деньги («на 72 ч маршрут выгоднее на N ₽»),
  // либо молчим вовсе.
  if (bestRoute && bestRoute.growthHours && !options.skipGrowthCheck) {
    const longerHours = bestRoute.growthHours
    const promisedId = bestRoute.growthLoadId
    const longer = buildRouteFor({ ...options, maxHours: longerHours, skipGrowthCheck: true }, longerHours)
    const promisedIncluded =
      promisedId !== null && longer !== null && longer.legs.some((leg) => leg.load.id === promisedId)
    if (!promisedIncluded) {
      const now = bestRoute.totalProfitRub ?? 0
      const then = longer?.totalProfitRub ?? null
      if (longer && then !== null && then - now > 1000) {
        bestRoute.growthHint =
          `На сроке ${hoursLabel(longerHours)} (${longerHours} ч) помощник соберёт маршрут ` +
          `на ${formatMoney(then - now)} выгоднее — другой состав плеч.`
        bestRoute.growthHours = longerHours
        bestRoute.growthLoadId = null
      } else {
        // Обещанного не будет — не обещаем.
        bestRoute.growthHint = null
        bestRoute.growthHours = null
        bestRoute.growthLoadId = null
      }
    }
  }

  return bestRoute
}

interface FinalizeInput {
  legs: RouteLeg[]
  vehicle: BuilderVehicle
  effectiveStart: string
  startFromCity: boolean
  startPoint: Point | null
  pool: BuilderLoad[]
  /** Грузы, отсеянные ещё до цепочки: не в бирже, исключены вами, без ставки… */
  preExcluded: ExcludedLoad[]
  excludeIds: Set<string>
  keepIds: readonly string[]
  fuelPrice: number | null
  totalRevenue: number
  totalLoaded: number
  totalDeadhead: number
  lastCity: string
  atHome: boolean
  now: Date
  /** Когда машина выезжает — от этого считаем ЕТА и дату дома */
  departAt: Date
  minProfitPerKm: number
  detourKm: number
  maxHours: number
  /** Ставка работы машины, ₽/км — из настроек или по умолчанию */
  operatingCostPerKmRub?: number
  /** Почему цепочка перестала расти — точная причина, а не «грузы были» */
  stop: ChainStop
  /** Хвост цепочки сняли: с дорогой домой маршрут не влезал в лимит */
  trimmedByHours: boolean
}

/**
 * Почему груз остался на бирже — причина словами, а не «другое направление».
 *
 * Было: любой невзятый груз подписывался «другое направление», и на экране
 * «Брянск → Ярославль» (обратка домой!) стоял с этим ярлыком — логист читал
 * это как «груз не туда едет», хотя дело было в другом. Живой случай
 * (А421ВС750, 72 ч): маршрут «Тутаев → Раменское + Черноголовка → Ярославль»
 * закрыт, а в остатке биржи все 117 грузов были подписаны одинаково.
 *
 * Теперь причина считается от собранного маршрута: с этого города уже брали
 * груз, до погрузки далеко от маршрута, плечо не окупается, в лимит часов не
 * влезает — и только если ничего не подошло, «в цепочку не встал».
 */
function leftoverReason(
  load: BuilderLoad,
  legs: RouteLeg[],
  vehicle: BuilderVehicle,
  fuelPrice: number | null,
  input: {
    startPoint: Point | null
    detourKm: number
    maxHours: number
    minProfitPerKm: number
    excludeIds: Set<string>
    effectiveStart: string
  }
): string {
  if (input.excludeIds.has(load.id)) return "исключён вами"
  if (loadPrice(load) <= 0) return "ставка не озвучена"
  if (!loadHasRoute(load)) return "погрузка и выгрузка в одном городе"
  if (!loadFitsVehicle(load, vehicle)) return "не влезает в выбранную машину"
  const fromKey = normalizeCityKey(load.fromCity)
  if (legs.some((leg) => normalizeCityKey(leg.load.fromCity) === fromKey)) {
    return "с этого города уже берём груз"
  }
  // Насколько погрузка далеко от того, где машина уже проезжает
  const routePoints: Point[] = []
  if (input.startPoint) routePoints.push(input.startPoint)
  for (const leg of legs) {
    if (leg.load.fromPoint) routePoints.push(leg.load.fromPoint)
    if (leg.load.toPoint) routePoints.push(leg.load.toPoint)
  }
  let nearestKm: number | null = null
  if (load.fromPoint && routePoints.length > 0) {
    nearestKm = Math.min(...routePoints.map((point) => haversineKm(point, load.fromPoint as Point)))
  }
  const detour = Math.max(input.detourKm, 0)
  if (nearestKm !== null && nearestKm > detour) {
    if (samePlace(load.toCity, input.effectiveStart)) {
      return `обратка, но погрузка в ${Math.round(nearestKm)} км от маршрута`
    }
    return `погрузка в ${Math.round(nearestKm)} км от маршрута — не по пути`
  }
  const km = loadedDistanceKm(load)
  const money = legMoney(load, km, vehicle, fuelPrice)
  if (money.profitRub !== null && money.profitRub <= 0) return "плечо в убыток"
  if (km > 0 && (money.profitRub ?? money.revenue) / km < input.minProfitPerKm) {
    return "слишком низкая ставка"
  }
  const backKm = load.toPoint && input.startPoint ? roadKm(load.toPoint, input.startPoint) : 0
  const hours = legHours(nearestKm ?? 0, km) + legHours(backKm, 0)
  if (input.maxHours > 0 && hours > input.maxHours) {
    return `не влезает в лимит ${input.maxHours} ч`
  }
  // Маршрут уже закрыт грузом домой — вторая обратка в тот же рейс не нужна.
  if (legs.some((leg) => leg.returnsHome) && samePlace(load.toCity, input.effectiveStart)) {
    return "обратка уже есть — маршрут закрыт"
  }
  // Груз прошёл все проверки сборщика, но в жадную цепочку не попал: честно
  // так и говорим — его можно взять вместо любого плеча вручную.
  return "подошёл бы, но в цепочку не встал"
}

/** Считать итоги маршрута и собрать объяснения — один раз на вариант. */
function finalize(input: FinalizeInput): BuiltRoute | null {
  const {
    legs,
    vehicle,
    effectiveStart,
    startFromCity,
    startPoint,
    pool,
    preExcluded,
    excludeIds,
    keepIds,
    fuelPrice,
    totalRevenue,
    totalLoaded,
    totalDeadhead,
    lastCity,
    atHome,
    maxHours,
    departAt,
  } = input

  // Дорога домой: если последнее плечо не привело на базу, считаем порожний
  // возврат — иначе прибыль маршрута была бы завышена на весь обратный путь.
  const lastLeg = legs[legs.length - 1]
  const lastPoint = lastLeg.load.toPoint ?? null
  // Без координат выгрузки возврат нельзя посчитать по карте — но и нулём его
  // считать нельзя: рейс «Ярославль → Ростов-на-Дону» показывал 112 414 ₽
  // остатка, как будто 1 336 км обратно ехать не надо. Берём длину гружёного
  // плеча: обратная дорога из точки выгрузки почти всегда не короче прямой,
  // и это честная оценка «не меньше чем». В подписи называем её оценкой.
  const returnEstimated = !atHome && Boolean(startPoint) && !lastPoint
  const returnDeadheadKm =
    atHome || !startPoint ? 0 : lastPoint ? roadKm(startPoint, lastPoint) : Math.round(loadedDistanceKm(lastLeg.load))
  const returnFuelLiters = returnDeadheadKm > 0 ? estimateFuelL(vehicle, returnDeadheadKm, 0) : null
  const returnFuelCostRub =
    returnFuelLiters !== null && fuelPrice !== null && fuelPrice > 0 ? Math.round(returnFuelLiters * fuelPrice) : null

  // «Домой с грузом» — не только точное совпадение города. Живой замер
  // (Е774ОР750, 120 ч): маршрут кончался выгрузкой в Корюково д. — это 8 км от
  // Ярославля, машина фактически дома, но экран писал «порожняком 8 км»,
  // потому что названия городов разные. Считаем домом и выгрузку в пределах
  // 25 км от базы: это тот же городской район, а не отдельный рейс.
  const HOME_CITY_KM = 25
  const endsAtHome = (leg: RouteLeg): boolean => {
    if (leg.returnsHome) return true
    if (!startPoint || !leg.load.toPoint) return false
    return haversineKm(startPoint, leg.load.toPoint) <= HOME_CITY_KM
  }
  const returnsHomeWithLoad = atHome || legs.some(endsAtHome)

  const totalDistanceKm = totalLoaded + totalDeadhead + returnDeadheadKm
  // Время: плечи + дорога домой (если возврат не гружёный)
  // Время поездки = дорога + погрузки/выгрузки + ожидание дат загрузки +
  // дорога домой. Логист планирует «сколько едем» целиком: простой под дату
  // загрузки — такое же время маршрута, как километры.
  const legsHours = legs.reduce((sum, leg) => sum + leg.hours + leg.waitHours, 0)
  const waitHoursTotal = legs.reduce((sum, leg) => sum + leg.waitHours, 0)
  // Возврат домой — тоже дорога с нормами вождения: после длинной смены
  // водителю нужен отдых 11 ч. Без этого часы маршрута занижались.
  const returnHours =
    returnDeadheadKm > 0 ? legHours(returnDeadheadKm, 0, null, legs[legs.length - 1]?.driveAfterRest ?? 0) : 0
  const totalHours = Math.round((legsHours + returnHours) * 10) / 10
  // Домой — конец того же таймлайна: выезд + все часы маршрута
  const homeAt = new Date(departAt.getTime() + totalHours * 3600000)
  const lateRiskLegs = legs.filter((leg) => leg.lateRisk).length
  const hasFuel =
    legs.every((leg) => leg.fuelCostRub !== null) && (returnDeadheadKm === 0 || returnFuelCostRub !== null)
  const legsFuel = legs.reduce((sum, leg) => sum + (leg.fuelCostRub ?? 0), 0)
  const totalFuelCostRub = hasFuel ? legsFuel + (returnFuelCostRub ?? 0) : null
  const totalProfitRub = totalFuelCostRub !== null ? totalRevenue - totalFuelCostRub : null
  const profitPerKm =
    totalProfitRub !== null && totalDistanceKm > 0 ? Math.round(totalProfitRub / totalDistanceKm) : null
  const profitPerHour = totalProfitRub !== null && totalHours > 0 ? Math.round(totalProfitRub / totalHours) : null
  // Работа машины: водитель, износ, ТО, шины, платные дороги. Считаем на весь
  // пробег рейса, включая порожний возврат: он тоже жжёт ресурс и оплачивается.
  // Ставка работы машины: своя у машины, иначе — организации, иначе ориентир.
  const operatingCostPerKm = vehicle.operatingCostPerKm ?? input.operatingCostPerKmRub ?? DEFAULT_OPERATING_COST_PER_KM
  const operatingCostRub =
    operatingCostPerKm > 0 && totalDistanceKm > 0 ? Math.round(operatingCostPerKm * totalDistanceKm) : null
  const netProfitRub = totalProfitRub !== null ? totalProfitRub - (operatingCostRub ?? 0) : null
  const netProfitPerKm =
    netProfitRub !== null && totalDistanceKm > 0 ? Math.round(netProfitRub / totalDistanceKm) : null
  const netProfitPerHour = netProfitRub !== null && totalHours > 0 ? Math.round(netProfitRub / totalHours) : null
  const needsFuelSetup = vehicle.fuelConsumptionPer100 == null || vehicle.fuelConsumptionPer100 <= 0

  // Что осталось за бортом — с причинами. Сначала отсеянные до цепочки
  // (их причина известна точно), потом непопавшие грузы из общего пула.
  const usedIds = new Set(legs.map((leg) => leg.load.id))
  const excluded: ExcludedLoad[] = [...preExcluded]
  for (const load of pool) {
    if (usedIds.has(load.id)) continue
    if (excluded.some((item) => item.load.id === load.id)) continue
    let reason = leftoverReason(load, legs, vehicle, fuelPrice, input)
    excluded.push({ load, reason })
  }

  // Остаток биржи — по причинам, без двойного счёта: excluded = отсеянные
  // до цепочки + грузы пула, которые не взяли. Поэтому «пригодные» считаем
  // из пула, а причины — из финального списка.
  const notUsed = pool.filter((load) => !usedIds.has(load.id))
  const usable = notUsed.filter((load) => loadFitsVehicle(load, vehicle)).length
  const countReason = (pattern: RegExp) => excluded.filter((item) => pattern.test(item.reason)).length
  const leftover: LeftoverCounts = {
    usable,
    noRate: countReason(/ставка не озвучена/),
    pastDate: countReason(/дата загрузки прошла/),
    notFit: notUsed.length - usable,
    other:
      excluded.length -
      usable -
      (notUsed.length - usable) -
      countReason(/ставка не озвучена/) -
      countReason(/дата загрузки прошла/),
  }

  const reasons: string[] = []
  if (!startFromCity) {
    reasons.push(`Город старта не указан — начали от самого выгодного груза в ${shortCity(effectiveStart)}`)
  }
  if (legs.length > 1) {
    reasons.push(`Цепочка из ${legs.length} плеч: ${shortCity(effectiveStart)} → ${lastCity}`)
  }
  if (legs.length > 1 && legs.some((leg) => leg.loadsAt)) {
    reasons.push("Грузы набирались по датам загрузки: ближайший к нашему приезду — первым")
  }
  const firstLeg = legs[0]
  if (firstLeg && firstLeg.byTheWay && firstLeg.deadheadKm > 0) {
    reasons.push(`Первый груз в ${firstLeg.deadheadKm} км от базы — порожний выезд учтён в прибыли`)
  }
  // «По пути» и «по дороге домой» — разные правила, и врать между ними нельзя:
  // обратку берём с погрузкой дальше детура, потому что машина всё равно едет
  // домой. Раньше оба плеча попадали в одну строку «в пределах 150 км», и
  // объяснение врало.
  const byTheWay = legs.filter((leg) => leg.byTheWay && !leg.homeLeg).length
  if (byTheWay > 0) {
    reasons.push(
      `${formatCount(byTheWay, ["груз", "груза", "грузов"])} ${
        byTheWay === 1 ? "взят" : "взяты"
      } «по пути» — в пределах ${input.detourKm} км от маршрута`
    )
  }
  const homeLegs = legs.filter((leg) => leg.homeLeg)
  if (homeLegs.length > 0) {
    const farKm = Math.round(Math.max(...homeLegs.map((leg) => leg.deadheadKm)))
    reasons.push(
      `${formatCount(homeLegs.length, ["груз", "груза", "грузов"])} закрыл${
        homeLegs.length === 1 ? "" : "и"
      } выезд — погрузка по дороге домой, до ${farKm} км: машина всё равно ехала в эту сторону`
    )
  }
  // Честно про пустой ход: если больше трети пробега машина едет порожней,
  // это не «маршрут мечты», а тонкий рейс — и логист должен видеть это сразу.
  // Плюс конкретика: почему обратки нет. Не «на бирже пусто», а «там 12 грузов,
  // и все тяжелее вашей машины» — это разные вещи.
  if (routeEmptyShareOf(legs, returnDeadheadKm, totalDistanceKm) > EMPTY_SHARE_LIMIT) {
    const dead = legs.reduce((sum, leg) => sum + leg.deadheadKm, 0) + returnDeadheadKm
    const tailCity = legs[legs.length - 1].load.toCity
    const usedIds = new Set(legs.map((leg) => leg.load.id))
    const there = pool.filter(
      (load) => !usedIds.has(load.id) && samePlace(load.fromCity, tailCity) && loadPrice(load) > 0
    )
    const tooHeavy = there.filter((load) => !loadFitsVehicle(load, vehicle))
    let why = "обратки в эту сторону на бирже нет"
    if (there.length > 0 && tooHeavy.length === there.length) {
      const weights = tooHeavy
        .map((load) => load.weightKg ?? 0)
        .filter((kg) => kg > 0)
        .sort((a, b) => a - b)
      const myCapacity = vehicle.capacity ?? 0
      const range =
        weights.length === 0
          ? ""
          : weights[0] === weights[weights.length - 1]
            ? `все по ${Math.round(weights[0] / 1000)} т`
            : `от ${Math.round(weights[0] / 1000)} до ${Math.round(weights[weights.length - 1] / 1000)} т`
      why =
        `в точке выгрузки (${shortCity(tailCity)}) на бирже ` +
        `${formatCount(there.length, ["груз", "груза", "грузов"])}, но ни один не влезает ` +
        `в машину (${range} при ваших ${Math.round(myCapacity / 1000)} т)`
    } else if (there.length > 0) {
      why =
        `в точке выгрузки (${shortCity(tailCity)}) на бирже ` +
        `${formatCount(there.length, ["груз", "груза", "грузов"])}, но не подошли по ставке или сроку`
    }
    reasons.push(
      `Порожним ${Math.round((dead / Math.max(1, totalDistanceKm)) * 100)}% пробега ` + `(${dead} км): ${why}.`
    )
  }
  if (totalDeadhead > 0) {
    reasons.push(`Подъезды к погрузке: ${totalDeadhead} км порожними — учтены в прибыли`)
  }
  if (returnsHomeWithLoad) {
    reasons.push("Возврат домой с грузом — машина не поедет пустой")
  } else if (returnEstimated) {
    // Оценка — первой: иначе ветка «возврат посчитан» перекрывает её и экран
    // выдаёт оценку по длине плеча за измеренное расстояние.
    reasons.push(
      `Обратно в ${shortCity(effectiveStart)} — порожним, ${returnDeadheadKm} км по длине гружёного ` +
        "плеча (координат выгрузки нет, точное расстояние посчитает навигатор) — учтено в прибыли"
    )
  } else if (returnDeadheadKm > 0) {
    reasons.push(`Обратно в ${shortCity(effectiveStart)}: ${returnDeadheadKm} км порожнем — учтено в прибыли`)
  } else if (!atHome) {
    reasons.push(`Обратно в ${shortCity(effectiveStart)} — порожним пробегом; точное расстояние посчитает навигатор`)
  }
  // Время — честно: сколько заняли и сколько осталось. «В лимит уложились»
  // на маршруте из 11 ч при лимите 48 ч звучит как насмешка над логистом.
  const restHours = Math.round((maxHours - totalHours) * 10) / 10
  const busyText = hoursSpan(totalHours)
  const limitText = `лимит ${maxHours} ч`
  if (input.trimmedByHours) {
    reasons.push(`Маршрут занял ${busyText} при ${limitText}: лимит исчерпан, хвост сняли`)
  } else if (restHours > 0) {
    reasons.push(`Маршрут занял ${busyText} при ${limitText} — осталось ${hoursSpan(restHours)}`)
  } else {
    reasons.push(`Маршрут занял ${busyText} при ${limitText} — лимит выбран полностью`)
  }
  // Дисклеймер по расстояниям: точки грузов соединяем по прямой, а не по
  // дорогам. Молчать об этом — значит врать про километры и прибыль.
  if (totalDistanceKm > 0) {
    reasons.push(DISTANCE_NOTE)
  }
  if (waitHoursTotal >= 12) {
    reasons.push(`Ожидание дат загрузки: ${Math.round(waitHoursTotal)} ч — грузы готовы к разным числам`)
  }
  if (lateRiskLegs > 0) {
    reasons.push(
      `По датам: ${formatCount(lateRiskLegs, ["плечо", "плеча", "плеч"])} с риском не успеть к загрузке — уточните дату при звонке`
    )
  }
  if (input.trimmedByHours) {
    reasons.push("Последние плечи сняли: с дорогой домой маршрут не влезал в лимит времени")
  }
  // Почему цепочка встала — словами по факту, а не «грузы были»
  reasons.push(...stopReasons(input.stop, maxHours, input.detourKm, legs.length))
  if (needsFuelSetup) {
    reasons.push("У машины не заполнен расход топлива — прибыль не посчитана")
  } else if (vehicle.fuelEstimated) {
    reasons.push("Расход топлива — оценка по типу кузова: уточните его в карточке машины для точной прибыли")
  }
  if (keepIds.length > 0) {
    const kept = legs.filter((leg) => keepIds.includes(leg.load.id)).length
    // Формулировка по факту: в keepIds попадают и грузы, по которым логист
    // позвонил, и плечи, которые пересборка после додобора просто сохраняет.
    // Живой экран писал «Согласованные грузы сохранены: 2» на чистой странице,
    // где никто ничего не согласовывал, — это та же «частичная ложь» внизу.
    if (kept > 0) {
      reasons.push(`Плечи, уже бывшие в маршруте, сохранены при пересборке: ${kept}`)
    }
  }

  const path = [shortCity(effectiveStart)]
  for (const leg of legs) path.push(shortCity(leg.load.toCity))

  // Подсказка «как ехать длиннее» — только когда она правда поможет.
  // Маршрут встал на дате загрузки → поднять лимит; встал на пустоте →
  // расширить радиус. Всё остальное — не наша забота.
  let growthHint: string | null = null
  let growthHours: number | null = null
  let growthLoadId: string | null = null
  const stopLoad = input.stop.load
  const lastLoadCity = legs.length > 0 ? legs[legs.length - 1].load.toCity : ""
  if (input.stop.kind === "hours" && stopLoad) {
    const longer = nextHoursStep(maxHours)
    if (longer > maxHours) {
      growthHours = longer
      growthLoadId = stopLoad.id
      const date = stopLoad.loadingDate ? formatDateShort(stopLoad.loadingDate) : null
      const ready = date ? ` (готов ${date})` : ""
      growthHint =
        `Следующий груз${ready}: ${shortCity(stopLoad.fromCity)} → ${shortCity(stopLoad.toCity)}. ` +
        `Чтобы взять его, поставьте срок ${hoursLabel(longer)} (${longer} ч) — помощник доберёт его в цепочку.`
    }
  } else if (input.stop.kind === "late" && stopLoad) {
    // Правда вместо совета «увеличьте срок»: этот груз уже не взять, сколько
    // ни ставь дней. Логист должен искать груз с более поздней датой.
    const date = stopLoad.loadingDate ? formatDateShort(stopLoad.loadingDate) : null
    growthHint =
      `Груз «${shortCity(stopLoad.fromCity)} → ${shortCity(stopLoad.toCity)}»` +
      `${date ? ` грузится ${date}` : " грузится раньше"}: машина приедет позже. ` +
      "Срок маршрута тут не поможет — нужен груз с более поздней датой загрузки."
  } else if (input.stop.kind === "none" && legs.length > 0 && !input.atHome) {
    // Совет «расширьте радиус» нужен, только если маршрут НЕ закрылся на базе.
    // Живой экран ПК-версии: машина вернулась домой с грузом («Ярославль →
    // Кемерово → Ярославль»), а под итогом красовалось красным «в радиусе
    // 150 км от маршрута грузов не нашлось — увеличьте радиус». Это уже не
    // правда: круг закрыт, добирать нечего.
    growthHint =
      `За ${shortCity(lastLoadCity)} грузов «по пути» в радиусе ${input.detourKm} км не нашлось. ` +
      "Увеличьте радиус «грузы по пути» в тонкой настройке — цепочка станет длиннее."
  }

  // Круг не закрылся, а обратка ЕСТЬ — просто без цены.
  //
  // Живой экран: маршрут «Ярославль → Омск» возвращался 2900 км порожнем, а в
  // остатке биржи висели строки «Омск → Ярославль · ставка не озвучена». Это не
  // тупик и не наша недоработка — фрахтователь цену не назвал. Но логисту об
  // этом надо сказать словами: за 2900 км пустого хода стоит позвонить и
  // спросить цену. Молчать про такой груз — значит показать «обратки нет».
  if (!input.atHome && legs.length > 0) {
    const fromKey = normalizeCityKey(lastLoadCity)
    const homeRadius = Math.max(input.detourKm, 300)
    const silentHome = pool.filter((load) => {
      if (legs.some((leg) => leg.load.id === load.id)) return false
      if (loadPrice(load) > 0) return false
      if (normalizeCityKey(load.fromCity) !== fromKey) return false
      if (!loadFitsVehicle(load, vehicle)) return false
      if (samePlace(load.toCity, effectiveStart)) return true
      return Boolean(startPoint && load.toPoint && haversineKm(startPoint, load.toPoint) <= homeRadius)
    })
    if (silentHome.length > 0) {
      reasons.push(
        `Из ${shortCity(lastLoadCity)} в сторону дома есть ${formatCount(silentHome.length, [
          "груз",
          "груза",
          "грузов",
        ])} без озвученной ставки — позвоните фрахтователю: цена может закрыть обратный ход`
      )
    }
  }

  return {
    id: `route:${legs.map((leg) => leg.load.id).join("-")}`,
    startCity: shortCity(effectiveStart),
    startPoint,
    path,
    legs,
    vehicle,
    returnDeadheadKm,
    returnsHomeWithLoad,
    totalDistanceKm,
    totalHours,
    maxHours,
    departAt,
    homeAt,
    lateRiskLegs,
    totalRevenue,
    totalFuelCostRub,
    totalProfitRub,
    profitPerKm,
    profitPerHour,
    operatingCostRub,
    operatingCostPerKm,
    netProfitRub,
    netProfitPerKm,
    netProfitPerHour,
    needsFuelSetup,
    unprofitable: totalProfitRub !== null && totalProfitRub < 0,
    // «В одну сторону» — это про отсутствие обратного груза, а не про
    // прибыльность: маршрут кончается выгрузкой, дальше машина едет пустой.
    oneWay: returnDeadheadKm > 0 && !returnsHomeWithLoad,
    emptyReturnKm: returnDeadheadKm,
    excluded,
    leftover,
    reasons,
    growthHint,
    growthHours,
    growthLoadId,
  }
}

// ---------------------------------------------------------------------------
// Почему маршрут не собрался
// ---------------------------------------------------------------------------

/**
 * Разбор причины: из этого города грузов нет, они не влезают в машины,
 * ставка не озвучена, дата прошла или плечо убыточное.
 *
 * Зачем: помощник обязан объяснять провал словами и показывать, откуда
 * можно строить. Молчаливое «не собралось» — это тупик для логиста.
 */
export interface FailureReason {
  /** Город, из которого пробовали строить */
  city: string
  /** Сколько грузов биржи выходят из этого города */
  loadsFromCity: number
  /**
   * Грузы «рядом» — в радиусе поиска от базы, а не только из этого города.
   *
   * Зачем: база «Москва», а грузы стоят в Ступино, Раменском, Денисово.
   * Объяснять «грузов из Москвы нет» — тупик: помощник строит из радиуса,
   * значит и провал должен считаться по тому же радиусу.
   */
  loadsNearby: number
  /** Из них со озвученной ставкой — реальные кандидаты */
  loadsNearbyPriced: number
  /** Без озвученной ставки — нечем мерить выгоду */
  noPrice: number
  /** Не влезают ни в одну машину парка по ВЕСУ */
  tooHeavy: number
  /**
   * Не влезают по ОБЪЁМУ: груз не тяжелее машины, но кубатура больше кузова.
   *
   * Живой случай: логист выбрал 5-тонную изотерму (32 м³), а единственный
   * подходящий по весу груз — ТНП на 82 м³. Экран писал «1 груз тяжелее ваших
   * машин»: вес 5 т при пятитонке — и логист шёл проверять, что сломалось.
   */
  tooVolumetric: number
  /** Не встают в кузов: тент в изотерму, реф в открытую площадку и т. п. */
  tooBody: number
  /** Дата загрузки уже прошла */
  overdue: number
  /** Ставка ниже себестоимости или ниже порога ₽/км */
  unprofitable: number
  /** Плечо дольше выбранного лимита времени маршрута */
  tooLong: number
  /**
   * Груз загружается позже, чем позволяет срок маршрута: ожидание даты
   * съедает лимит.
   *
   * Живой случай: Ярославль → Брянск, 3,6 т, 90 000 ₽ — груз подходит и по
   * весу, и по ставке, но загрузка 4 ноября. При лимите 3 дня ожидание не
   * влезает, и экран писал «ничего не сложилось в окупаемую цепочку» —
   * логист видел непонятный отказ при нормальном грузе.
   */
  waitingLate: number
  /** Главная причина одной строкой — для экрана */
  headline: string
}

/** Разбор провала по городу старта. null — город пустой. */
export function explainFailure(options: {
  preliminaryMode?: boolean
  startCity: string
  loads: BuilderLoad[]
  vehicles: BuilderVehicle[]
  fuelPriceRubPerL: number | null
  /** Ставка работы машины, ₽/км — та же, что у сборщика */
  operatingCostPerKmRub?: number
  minProfitPerKm?: number
  /** Лимит времени маршрута, часы — чтобы объяснить «дольше, чем выбрано» */
  maxHours?: number
  /** Радиус поиска первого груза от базы, км — считаем «рядом» как сборщик */
  startRadiusKm?: number
  /** Точка базы: без неё «рядом» считаем только по городу */
  startPoint?: Point | null
  now?: Date
}): FailureReason | null {
  const city = options.startCity.trim()
  if (!city) return null
  const now = options.now ?? new Date()
  const minPerKm = options.minProfitPerKm ?? 25
  const maxHours = options.maxHours && options.maxHours > 0 ? options.maxHours : 72
  const vehicles = usableVehicles(options.vehicles)

  const key = normalizeCityKey(city)
  const fromCity = options.loads.filter((load) => normalizeCityKey(load.fromCity) === key)
  // «Рядом» — ровно как считает сборщик: тот же город ИЛИ точка погрузки в
  // радиусе поиска от базы. Иначе провал в Москве объясняется «грузов нет»,
  // хотя в радиусе 300 км их больше сотни.
  const radiusKm = options.startRadiusKm ?? 300
  const nearby =
    options.startPoint && radiusKm > 0
      ? options.loads.filter(
          (load) =>
            load.status === "new" &&
            load.fromPoint &&
            haversineKm(options.startPoint as Point, load.fromPoint) <= radiusKm
        )
      : []
  const nearbyPriced = nearby.filter((load) => loadPrice(load) > 0).length
  const fitsSomeVehicle = (load: BuilderLoad) =>
    vehicles.length > 0 && vehicles.some((vehicle) => loadFitsVehicle(load, vehicle))

  // ── Разбор провала: каждый груз попадает ровно в одну причину ────────────
  //
  // Было: категории считались независимыми фильтрами и пересекались (груз без
  // ставки и с прошедшей датой попадал в обе), поэтому «сумма причин» легко
  // превышала число грузов и любая ветка объяснения считалась исчерпывающей.
  // Живой случай: пятитонка в Ярославле. Экран писал «грузов из Ярославля не
  // влезают в ваши машины — нужна большегрузная», хотя 18 грузов влезают, а
  // два из них просто загружаются через два дня. Логист шёл искать «сломанную»
  // машину вместо того, чтобы увеличить срок.
  type Reject =
    "noPrice" | "overdue" | "tooHeavy" | "tooVolumetric" | "tooBody" | "tooLong" | "waitingLate" | "unprofitable"

  const buckets: Record<Reject, number> = {
    noPrice: 0,
    overdue: 0,
    tooHeavy: 0,
    tooVolumetric: 0,
    tooBody: 0,
    tooLong: 0,
    waitingLate: 0,
    unprofitable: 0,
  }
  /** Грузы, которые проходят все проверки одного плеча: их не берут не из-за груза */
  let fitting = 0

  // Почему не влезает: вес, объём или кузов. Считаем по САМОЙ БОЛЬШОЙ машине
  // парка — если груз не влезает даже в неё, причина в самом грузе.
  const biggest = [...vehicles].sort(
    (a, b) => (b.capacity ?? 0) - (a.capacity ?? 0) || (b.volume ?? 0) - (a.volume ?? 0)
  )[0]
  const classifyUnfit = (load: BuilderLoad): "tooHeavy" | "tooVolumetric" | "tooBody" => {
    if (!biggest) return "tooHeavy"
    const capacity = biggest.capacity ?? 0
    if (capacity > 0 && load.weightKg != null && load.weightKg > capacity) return "tooHeavy"
    const volume = biggest.volume ?? 0
    if (volume > 0 && load.volumeM3 != null && load.volumeM3 > volume) return "tooVolumetric"
    return "tooBody"
  }

  for (const load of fromCity) {
    if (loadPrice(load) <= 0) {
      buckets.noPrice += 1
      continue
    }
    if (!options.preliminaryMode && !isFresh(load, now)) {
      buckets.overdue += 1
      continue
    }
    const vehicle = vehicles.find((item) => loadFitsVehicle(load, item))
    if (!vehicle) {
      buckets[classifyUnfit(load)] += 1
      continue
    }
    const km = loadedDistanceKm(load)
    if (km <= 0) {
      // Расстояние неизвестно — планировать нечего. Считаем «дольше срока»,
      // чтобы груз не пропал из объяснения вовсе.
      buckets.tooLong += 1
      continue
    }
    // Ожидание даты загрузки входит в срок маршрута: груз с загрузкой через
    // четыре дня в трёхдневный рейс не встаёт. Сначала — «дорога сама не
    // влезает», и только потом «дорога влезает, а ожидание даты — нет».
    const date = loadDate(load, options.preliminaryMode)
    const waitHours = date ? Math.max(0, (date.getTime() - now.getTime()) / 3600000) : 0
    const travelHours = legHours(0, km)
    if (travelHours > maxHours) {
      buckets.tooLong += 1
      continue
    }
    if (travelHours + waitHours > maxHours) {
      buckets.waitingLate += 1
      continue
    }
    const money = legMoney(load, km, vehicle, options.fuelPriceRubPerL)
    // Работа машины вычитается, когда известна: иначе «окупаемо» считалось бы
    // только по топливу, а на экране стояли другие деньги.
    const rate = vehicle.operatingCostPerKm ?? options.operatingCostPerKmRub ?? 0
    const net = money.profitRub !== null ? money.profitRub - rate * km : null
    const perKm = net !== null ? net / km : loadPrice(load) / km
    if ((net !== null && net <= 0) || perKm < minPerKm) {
      buckets.unprofitable += 1
      continue
    }
    fitting += 1
  }

  const { noPrice, overdue, tooHeavy, tooVolumetric, tooBody, tooLong, waitingLate, unprofitable } = buckets
  const cityShort = shortCity(city)
  // В фразах «грузов из «Ярославля»» город стоит в родительном падеже: без
  // него экран писал «из «Ярославль»» — машинный текст, который логист
  // читает как ошибку вёрстки. Не угадали падеж — оставляем как есть.
  const cityGen = cityGenitive(city) ?? cityShort
  const plural = (count: number, forms: [string, string, string]) => {
    const mod10 = count % 10
    const mod100 = count % 100
    if (mod10 === 1 && mod100 !== 11) return forms[0]
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1]
    return forms[2]
  }

  const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

  /** Причина, которая мешает больше всего, — одной фразой. */
  const phrases: Array<{ key: Reject; count: number; text: string }> = [
    {
      key: "tooHeavy",
      count: tooHeavy,
      text: `Грузы из «${cityGen}» не влезают в ваши машины по весу — нужна машина больше`,
    },
    {
      key: "tooVolumetric",
      count: tooVolumetric,
      text: `Грузы из «${cityGen}» не влезают в ваши машины по объёму — нужен кузов побольше`,
    },
    {
      key: "tooBody",
      count: tooBody,
      text: `Грузы из «${cityGen}» не встают в ваш кузов — нужен тент или реф`,
    },
    {
      key: "unprofitable",
      count: unprofitable,
      text: `Плечи из «${cityGen}» не окупаются: ставка ниже топлива и работы машины`,
    },
    {
      key: "noPrice",
      count: noPrice,
      text: `Из «${cityGen}» есть грузы, но ставка нигде не озвучена`,
    },
    {
      key: "overdue",
      count: overdue,
      text: `Даты загрузки из «${cityGen}» уже прошли`,
    },
  ]

  let headline: string
  if (fromCity.length === 0) {
    headline =
      nearbyPriced > 0
        ? `Из «${cityGen}» прямо сейчас грузов нет, но рядом в радиусе ${radiusKm} км — ${nearbyPriced} со ставкой: постройте маршрут от ближайшего`
        : `Из «${cityGen}» и рядом (${radiusKm} км) грузов на бирже сейчас нет`
  } else {
    // Главная причина — самая массовая из «физических» (вес, объём, кузов,
    // деньги, ставка, даты), а неудобные сроки называются отдельной фразой:
    // это то, что логист может исправить одним движением ползунка.
    const sorted = [...phrases].sort((a, b) => b.count - a.count)
    const main = sorted[0]
    const lateOnly = waitingLate + tooLong > 0 && (!main || main.count === 0) && fitting === 0
    let leadWaiting = false

    if (lateOnly) {
      // Мешает только срок — так и говорим: это правится одним движением.
      headline =
        `Грузы из «${cityGen}» загружаются позже выбранного срока — ` +
        "увеличьте время маршрута, и они встанут в кольцо"
    } else if (fitting > 0) {
      // Главное: груз ЕСТЬ. Раньше на этом месте стояла самая массовая
      // причина отказа — и пятитонка в Ярославле читала «нужна большегрузная»,
      // хотя под неё подходило 18 грузов. Логист шёл менять машину вместо
      // того, чтобы удлинить срок.
      headline =
        `Из «${cityGen}» подходит ${fitting} ${plural(fitting, ["груз", "груза", "грузов"])}, ` +
        "но кольцо с возвратом домой не собралось: обратный груз либо не влезает, " +
        "либо не окупает порожний пробег"
      if (main && main.count > 0) {
        headline += `. Остальные не взяли: ${lowerFirst(main.text)}`
      }
    } else if (waitingLate > 0 && main && main.count > 0) {
      // Под вес и деньги грузы проходят, мешает только срок. Это правится
      // ползунком «время маршрута», поэтому говорим об этом первым, а не о
      // том, что большинство грузов тяжелее машины: сменить машину — не
      // действие на один тап.
      headline =
        `Грузы из «${cityGen}» подходят по весу и деньгам, но загружаются позже выбранного срока — ` +
        `увеличьте время маршрута, и они встанут в кольцо. Остальные не взяли: ${lowerFirst(main.text)}`
      // Срок уже назван — второй раз ту же мысль в хвосте не повторяем.
      leadWaiting = true
    } else if (main && main.count > 0) {
      headline = main.text
    } else {
      headline = `Из «${cityGen}» ничего не сложилось в окупаемую цепочку`
    }

    const late = waitingLate + tooLong
    if (late > 0 && !lateOnly && !leadWaiting) {
      headline +=
        `. Плюс ${late} ${plural(late, ["груз", "груза", "грузов"])} ` +
        `${late === 1 ? "подходит" : "подходят"} по весу и деньгам, но ` +
        `${late === 1 ? "не влезает" : "не влезают"} в выбранный срок — ` +
        "загрузка позже или дорога длиннее: увеличьте время маршрута"
    }
  }

  return {
    city: shortCity(city),
    loadsFromCity: fromCity.length,
    loadsNearby: nearby.length,
    loadsNearbyPriced: nearbyPriced,
    noPrice,
    tooHeavy,
    tooVolumetric,
    tooBody,
    waitingLate,
    overdue,
    unprofitable,
    tooLong,
    headline,
  }
}

/**
 * Под какую машину парка влезает больше всего грузов из этого пула.
 *
 * Зачем: логист выбирает пятитонку, под неё в городе ничего не влезает — и
 * экран упирается в «маршрут не собрался». Решение должно быть кнопкой, а не
 * советом «выберите машину побольше»: считаем, какая машина заберёт больше
 * всего грузов, и предлагаем пересобрать на ней.
 *
 * Возвращает null, если ни одна машина не берёт ни одного груза.
 */
export function suggestVehicleFor(
  loads: readonly BuilderLoad[],
  vehicles: readonly BuilderVehicle[]
): { vehicle: BuilderVehicle; fits: number; total: number } | null {
  const usable = usableVehicles([...vehicles])
  if (usable.length === 0) return null
  const total = loads.length
  let best: { vehicle: BuilderVehicle; fits: number; total: number } | null = null
  for (const vehicle of usable) {
    const fits = loads.filter((load) => loadFitsVehicle(load, vehicle)).length
    // При равенстве берём машину поменьше: незачем гонять фуру под 2 тонны
    const better =
      !best || fits > best.fits || (fits === best.fits && (vehicle.capacity ?? 0) < (best.vehicle.capacity ?? 0))
    if (better) best = { vehicle, fits, total }
  }
  return best && best.fits > 0 ? best : null
}

/** Строка-итог маршрута для карточек и шапок. */
export function routeSummaryLine(route: BuiltRoute): string {
  const parts = [
    `${route.legs.length} ${pluralLegs(route.legs.length)}`,
    route.totalDistanceKm > 0 ? `${route.totalDistanceKm} км` : null,
    route.totalRevenue > 0 ? formatMoney(route.totalRevenue) : null,
    route.totalProfitRub !== null
      ? route.totalProfitRub < 0
        ? `убыток ${formatMoney(Math.abs(route.totalProfitRub))}`
        : `прибыль ${formatMoney(route.totalProfitRub)}`
      : null,
  ]
  return parts.filter(Boolean).join(" · ")
}

export function pluralLegs(count: number): string {
  const n = Math.abs(count) % 100
  const tail = n % 10
  if (n > 10 && n < 20) return "плеч"
  if (tail > 1 && tail < 5) return "плеча"
  if (tail === 1) return "плечо"
  return "плеч"
}
