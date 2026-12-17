// lib/logist-mobile/types.ts
//
// Типы данных мобильного контура логиста (/lm/*).
//
// Объявлены локально, а не взяты из @prisma/client: мобильные экраны —
// клиентские компоненты, и им нужен только тот срез полей, который реально
// отображается. Так мобильная версия не зависит от генерации Prisma-клиента
// в момент сборки и не тянет серверные типы в браузерный бандл.

export interface MobileOrder {
  id: string
  status: string
  routeFrom: string
  routeTo: string
  distance: number | null
  cargoType: string | null
  weight: number | null
  volume: number | null
  price: number | null
  agreedPrice: number | null
  priceNegotiable: boolean
  paymentType: string | null
  vatType?: string | null
  deferredDays?: number | null
  clientName: string | null
  clientId?: string | null
  clientKind?: "individual" | "business" | null
  clientContact: string | null
  deadline: string | null
  dueDate: string | null
  createdAt: string
  priority: string | null
  isPaid: boolean
  assignedDriverId: string | null
  assignedVehicleId: string | null
  routeId: string | null
  routeSequence: number | null
  requirements: string | null
  notes?: string | null
}

export interface MobileDriver {
  id: string
  name: string
  phone: string | null
  status: string
  vehicleId: string | null
  vehiclePlate: string | null
  vehicleType: string | null
  currentLocation: string | null
  latitude: number | null
  longitude: number | null
  lastGpsUpdate: string | null
  ordersCompleted: number | null
  licenseNumber: string | null
  licenseExpiry: string | null
  medicalExpiry: string | null
}

export interface MobileVehicle {
  id: string
  plate: string
  type: string | null
  brand: string | null
  model: string | null
  capacity: number | null
  volume: number | null
  status: string
}

export interface MobileRouteOrder {
  id: string
  status: string
  routeFrom: string
  routeTo: string
  cargoType: string | null
  clientName: string | null
  weight: number | null
  volume: number | null
  distance: number | null
  price: number | null
  agreedPrice: number | null
  routeSequence: number | null
  isAdditionalLoad?: boolean
  /** Срок доставки заказа (ISO-строка) — для проверки «чего не хватает». */
  deadline?: string | null
  /** Условия оплаты заказа: форма оплаты и НДС — приходят из заказа. */
  paymentType?: string | null
  vatType?: string | null
  /**
   * Состояние переговоров по заказу: new | in_progress | agreed | lost.
   * Нужно, чтобы в карточке рейса увидеть заказы, по которым согласие так и
   * не достигнуто, и пересобрать рейс без них.
   */
  negotiationStatus?: string | null
}

/**
 * Экономика рейса — тот же расчёт, что в компьютерной версии
 * (`lib/routes/economics.ts`): выручка на километр против стоимости километра.
 */
export interface MobileRouteEconomics {
  revenueRub: number
  distanceKm: number
  /** Факт по чекам водителя, null — расходов ещё нет */
  factCostRub: number | null
  /** Оценка топливом, null — не хватает данных машины или цены литра */
  estimatedCostRub: number | null
  rubPerKmRevenue: number | null
  costPerKm: number | null
  profitRub: number | null
  basis: "fact" | "estimate" | null
  unprofitable: boolean
}

export interface MobileRouteExpense {
  type: string
  amount: number
  liters: number | null
}

export interface MobileRoute {
  id: string
  name: string | null
  status: string
  statusLabel?: string
  driverId: string | null
  driver: { id: string; name: string; phone: string | null; status: string } | null
  vehicle: { id: string; plate: string; type: string | null } | null
  startedAt: string | null
  completedAt: string | null
  createdAt: string
  notes: string | null
  orders: MobileRouteOrder[]
  manualWaypoints?: Array<{ label: string; kind: "start" | "load" | "unload" | "return" }> | null
  manualReturnBy?: string | null
  stats: {
    totalOrders?: number
    totalDistance?: number
    cargoWeight?: number
    cargoVolume?: number
    revenue?: number
    deliveredOrders?: number
    activeOrders?: number
  } | null
  /** Пробег рейса по одометру (км), если водитель его вводил */
  totalDistance?: number | null
  /** Расходы рейса по чекам: сумма и топливо (заполняются при проведении) */
  totalCost?: number | null
  fuelExpense?: number | null
  /** Экономика рейса: выручка, себестоимость, прибыль */
  economics?: MobileRouteEconomics | null
  /** Расходы рейса по чекам (детальная карточка) */
  expenses?: MobileRouteExpense[] | null
  capacity?: {
    capacity?: number
    used?: number
    percent?: number
    fits?: boolean
  } | null
}

export interface MobileNotification {
  id: string
  type: string
  title: string
  message: string | null
  priority: string | null
  isRead: boolean
  createdAt: string
  orderId: string | null
  routeId: string | null
  driverId: string | null
}

// ---------------------------------------------------------------------------
// Подписи и цвета статусов
// ---------------------------------------------------------------------------

/**
 * Цветной чип статуса заказа.
 *
 * Цвета берём из токенов темы (те же, что в компьютерной версии), а не из
 * произвольных оттенков Tailwind: тогда чипы выглядят частью продукта, а смена
 * палитры в globals.css меняет оба контура сразу.
 */
export const ORDER_STATUS_STYLES: Record<string, string> = {
  search: "bg-secondary text-muted-foreground border-border",
  negotiation: "bg-warning/15 text-warning border-warning/30",
  agreed: "bg-chart-2/15 text-chart-2 border-chart-2/30",
  in_route: "bg-primary/15 text-primary border-primary/30",
  documents: "bg-chart-5/15 text-chart-5 border-chart-5/30",
  assigned: "bg-chart-3/15 text-chart-3 border-chart-3/30",
  control: "bg-primary/15 text-primary border-primary/30",
  delivered: "bg-success/15 text-success border-success/30",
  cancelled: "bg-destructive/15 text-destructive border-destructive/30",
  rejected: "bg-destructive/15 text-destructive border-destructive/30",
  expired: "bg-secondary text-muted-foreground border-border",
}

/** Группы для фильтров списка заказов. */
export const ORDER_FILTERS: { id: string; label: string; statuses: string[] }[] = [
  {
    id: "active",
    label: "В работе",
    statuses: ["search", "negotiation", "agreed", "in_route", "documents", "assigned", "control"],
  },
  { id: "negotiation", label: "Согласование", statuses: ["search", "negotiation", "agreed"] },
  { id: "route", label: "Маршрут", statuses: ["in_route"] },
  { id: "documents", label: "Документы", statuses: ["documents"] },
  { id: "assignment", label: "Назначение", statuses: ["assigned"] },
  { id: "control", label: "Контроль", statuses: ["control"] },
  { id: "closed", label: "Закрытые", statuses: ["delivered", "cancelled", "rejected", "expired"] },
]

/** Статусы, которые логист видит в блоке «требуют внимания» на дашборде. */
export const ATTENTION_STATUSES = ["negotiation", "agreed", "documents", "assigned"]

export const DRIVER_STATUS_META: Record<string, { label: string; dot: string; text: string }> = {
  available: { label: "Свободен", dot: "bg-success", text: "text-success" },
  busy: { label: "В рейсе", dot: "bg-warning", text: "text-warning" },
  offline: { label: "Не на связи", dot: "bg-muted-foreground", text: "text-muted-foreground" },
  maintenance: { label: "На ТО", dot: "bg-chart-2", text: "text-chart-2" },
}

export const ROUTE_STATUS_META: Record<string, { label: string; style: string }> = {
  planned: { label: "Запланирован", style: "bg-chart-2/15 text-chart-2 border-chart-2/30" },
  draft: { label: "Черновик", style: "bg-secondary text-muted-foreground border-border" },
  // Назначен — водитель получил рейс, но машина ещё не выехала
  active: { label: "Назначен", style: "bg-warning/15 text-warning border-warning/30" },
  in_transit: { label: "В пути", style: "bg-primary/15 text-primary border-primary/30" },
  in_progress: { label: "В пути", style: "bg-primary/15 text-primary border-primary/30" },
  completed: { label: "Завершён", style: "bg-success/15 text-success border-success/30" },
  cancelled: { label: "Отменён", style: "bg-destructive/15 text-destructive border-destructive/30" },
}

export const LOADING_TYPE_LABELS: Record<string, string> = {
  pallets: "Паллеты",
  boxes: "Коробки",
  bulk: "Навалом",
  bags: "Мешки",
  barrels: "Бочки",
  containers: "Контейнеры",
}

// --- Разделы, которых раньше не было в мобильной панели ---------------------

export interface MobileClient {
  id: string
  name: string
  clientKind?: "individual" | "business" | null
  inn: string | null
  kpp?: string | null
  address: string | null
  contactName: string | null
  phone: string | null
  /** Все телефоны карточки (импорт может положить несколько). Первый совпадает с phone. */
  phones?: string[] | null
  email: string | null
  paymentType: string | null
  vatType: string | null
  deferredDays: number | null
  notes: string | null
  stats?: MobileClientStats | null
}

export interface MobileClientStats {
  total: number
  delivered: number
  active: number
  revenueRub: number
  paidRub: number
  unpaidRub: number
  reviewCount: number
  overdueRub: number
  overdueCount: number
  avgPaymentDays: number | null
  reliabilityPercent: number | null
  lastOrderAt: string | null
}

export interface MobilePaymentOrder {
  id: string
  clientId: string | null
  clientName: string | null
  clientContact: string | null
  routeFrom: string
  routeTo: string
  distance: number | null
  status: string
  createdAt: string
  amount: number | null
  paymentType: string | null
  deferredDays: number | null
  dueDate: string | null
  isPaid: boolean
  paidAt: string | null
  isOverdue: boolean
  overdueDays: number | null
}

export interface MobilePaymentsStats {
  totalPending: number
  totalDeferred: number
  totalOverdue: number
  totalPaid: number
  totalRevenue: number
  pendingCount: number
  deferredCount: number
  overdueCount: number
  paidCount: number
  avgPaymentDays: number | null
}

export interface MobileDebtor {
  clientId: string | null
  clientName: string | null
  debt: number
  overdue: number
  ordersCount: number
  oldestDueDate: string | null
}

export interface MobileFleetVehicle {
  id: string
  plate: string
  type: string | null
  brand: string | null
  model: string | null
  year: number | null
  capacity: number | null
  volume: number | null
  mileage: number | null
  status: string
  /** Доп. оборудование: строка JSON или список — разбирает vehicleFeatureLabels. */
  features?: string | null
  lastMaintenanceDate: string | null
  nextMaintenanceDate: string | null
  driverName?: string | null
  deadlines?: {
    maintenance?: { status: string; daysLeft: number; date: string } | null
    insurance?: { status: string; daysLeft: number; date: string } | null
  } | null
}

export interface MobileInsight {
  id: string
  level: string
  title: string
  detail: string | null
  source: string | null
}

/** Переписка с водителем для списка чата (GET /api/lm/chat-threads) */
export interface MobileChatThread {
  driverId: string
  lastMessage: {
    id: string
    content: string
    createdAt: string
    /** Последнее сообщение написал водитель (а не штаб) */
    fromDriver: boolean
    isImportant: boolean
  }
  /** Сколько сообщений водителя ещё не прочитано */
  unreadCount: number
}

export interface MobileChatMessage {
  id: string
  senderId: string | null
  recipientId: string | null
  /** Текст сообщения приходит как content (поля message/text — старые имена) */
  content?: string | null
  message?: string | null
  text?: string | null
  createdAt: string
  isRead?: boolean | null
  senderName?: string | null
}

export const VEHICLE_STATUS_META: Record<string, { label: string; style: string }> = {
  available: { label: "Свободна", style: "bg-success/15 text-success border-success/30" },
  in_use: { label: "В рейсе", style: "bg-chart-2/15 text-chart-2 border-chart-2/30" },
  maintenance: { label: "На ТО", style: "bg-warning/15 text-warning border-warning/30" },
  offline: { label: "Не в работе", style: "bg-secondary text-foreground/90 border-border" },
}

/** Состояние срока (ТО, страховка): сколько дней осталось до даты. */
export const DEADLINE_STATUS_META: Record<string, { label: string; style: string }> = {
  ok: { label: "в порядке", style: "text-muted-foreground" },
  soon: { label: "скоро", style: "text-warning" },
  overdue: { label: "просрочено", style: "text-destructive" },
}

/**
 * Вид подсказки отчёта: тон задаёт цвет, иконку рисует экран (lucide).
 * Эмодзи не используем: на части телефонов и шрифтов они превращаются
 * в пустые квадраты.
 */
export const INSIGHT_LEVEL_META: Record<string, { tone: "ok" | "warn" | "critical" | "info"; style: string }> = {
  ok: { tone: "ok", style: "border-success/25 bg-success/10" },
  warn: { tone: "warn", style: "border-warning/25 bg-warning/10" },
  warning: { tone: "warn", style: "border-warning/25 bg-warning/10" },
  critical: { tone: "critical", style: "border-destructive/25 bg-destructive/10" },
  info: { tone: "info", style: "border-border bg-white/[0.03]" },
}

// --- Поиск грузов (ATI), топливо, фото -------------------------------------

export interface MobileAtiLoad {
  id: string
  atiLoadId?: string | null
  routeFrom: string
  routeTo: string
  distance: number | null
  weight: number | null
  volume: number | null
  cargoType: string | null
  truckType: string | null
  price: number | null
  firmId: string | null
  firmName: string | null
  contactPhone: string | null
  contactName: string | null
  loadingDate: string | null
  status: string
  note: string | null
  /** Откуда груз: площадка организации или общая биржа */
  source?: "boards" | "exchange"
  /**
   * Ссылка на карточку фирмы в ATI. Телефон фрахтователя показывает кнопка
   * «Контакты»: официальный метод ATI (GET /v1.0/firms/{id}/contacts/summary)
   * дёргается только по нажатию человека — за автоматический сбор контактов
   * ATI.SU делает замечания (соглашение, п. 3.2.1.7).
   */
  firmUrl?: string | null
  /**
   * Достоверность цены: CONFIRMED | ESTIMATED | NEGOTIATION_REQUIRED | UNKNOWN.
   * Цена 0 при статусе «не указана» — это НЕ бесплатная перевозка.
   */
  priceStatus?: "CONFIRMED" | "ESTIMATED" | "NEGOTIATION_REQUIRED" | "UNKNOWN"
  /**
   * Готовый текст цены для карточки: сумма либо «недостаточно данных»,
   * диапазон, ₽/км, число аналогов, дата данных, источник, уверенность.
   * Считается на сервере — чтобы экран и API говорили одно и то же.
   */
  priceDisplay?: {
    headline: string
    statusLabel: string
    details: string[]
    confirmed: boolean
    hasAmount: boolean
  } | null
  /** Точки погрузки/выгрузки — для расчёта «по пути» */
  fromPoint?: { lat: number; lng: number } | null
  toPoint?: { lat: number; lng: number } | null
}

export interface MobileAtiStats {
  total: number
  new: number
  imported: number
  expired?: number
  expiringSoon?: number
}

export interface MobileFuelEntry {
  id: string
  spentAt: string
  liters: number | null
  amountRub: number | null
  pricePerL: number | null
  vendor: string | null
  odometer: number | null
  routeId: string | null
  routeName: string | null
  driverName: string | null
  vehiclePlate: string | null
}

export interface MobileFuelVehicle {
  vehicleId: string
  plate: string
  routes: number
  liters: number | null
  amountRub: number
  pricePerL: number | null
  estimatedL: number | null
  diffPct: number | null
  flag: boolean
}

export interface MobilePhoto {
  id: string
  url: string
  type: string
  driverId: string
  orderId: string | null
  routeId: string | null
  description: string | null
  createdAt: string
}

/** Подписи типов фото — те же, что в полной версии. */
export const PHOTO_TYPE_LABELS: Record<string, string> = {
  cargo_before: "До погрузки",
  cargo_after: "После погрузки",
  damage: "Повреждение",
  receipt: "Чек",
  waybill: "Накладная",
  other: "Другое",
}
