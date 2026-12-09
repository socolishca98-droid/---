// app/lm/orders/new/page.tsx — создание заказа с телефона.
//
// Все поля доступны сразу: маршрут, груз, клиент и деньги. У каждого поля
// есть подсказка-пример, а если что-то не так — текст об ошибке появляется
// под этим полем, а не всплывашкой внизу экрана.
//
// Заказчика и адреса не заставляем вводить руками: города подставляются из
// прошлых заказов, клиенты — из справочника (вместе с телефоном). Это те
// данные, которые уже есть в системе, — грех их не подсказать.
//
// Обязательный минимум — тот же, что в серверной схеме (lib/validators.ts):
// откуда, куда и что везём. Остальное можно дозаполнить в карточке заказа:
// экран карточки сам подскажет, чего не хватает.

"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowRight, Check, Loader2, MapPin, User, Wallet } from "lucide-react"

import Link from "next/link"
import { SendEmailDialog } from "@/components/orders/send-email-dialog"
import { LogistHeader } from "@/components/logist-mobile/app-header"
import { useStaffSession } from "@/hooks/use-staff-session"
import { apiSend, useJsonApi } from "@/hooks/use-json-api"
import {
  parseScreenshotText,
  normalizeScreenshotFields,
  parseScreenshotRates,
  type ScreenshotRate,
} from "@/lib/logist-mobile/screenshot-parse"
import { recognizeInBrowser, runWithDeadline } from "@/lib/logist-mobile/screenshot-ocr"

interface FormState {
  routeFrom: string
  routeTo: string
  cargoType: string
  requirements: string
  notes: string
  distance: string
  weight: string
  volume: string
  price: string
  clientName: string
  clientKind: "" | "individual" | "business"
  vatType: "" | "none" | "included" | "vat20" | "vat10"
  clientContact: string
  clientContact2: string
  deadline: string
}

type FieldName = keyof FormState

const EMPTY: FormState = {
  routeFrom: "",
  routeTo: "",
  cargoType: "",
  requirements: "",
  notes: "",
  distance: "",
  weight: "",
  volume: "",
  price: "",
  clientName: "",
  clientKind: "",
  vatType: "",
  clientContact: "",
  clientContact2: "",
  deadline: "",
}

/** Что чаще всего везут — подсказки на старте, дальше подставляются свои. */
const CARGO_HINTS = ["Паллеты", "Продукты", "Стройматериалы", "Оборудование", "Металл"]

interface ClientSuggestion {
  id: string
  name: string
  phone: string | null
  contactName: string | null
  clientKind?: "individual" | "business" | null
}

export default function NewOrderPage() {
  const router = useRouter()
  const { user } = useStaffSession()
  const [form, setForm] = useState<FormState>(EMPTY)
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({})
  const [saving, setSaving] = useState(false)
  const [focus, setFocus] = useState<FieldName | null>(null)
  const [ownDate, setOwnDate] = useState(false)
  const [createdOrderId, setCreatedOrderId] = useState<string | null>(null)
  const [pickedClient, setPickedClient] = useState<string | null>(null)
  const [pickedClientId, setPickedClientId] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanNote, setScanNote] = useState<string | null>(null)

  const [scanText, setScanText] = useState("")
  const [scanRates, setScanRates] = useState<ScreenshotRate[]>([])
  const [rateNeedsChoice, setRateNeedsChoice] = useState(false)
  const scanController = useRef<AbortController | null>(null)
  useEffect(() => () => scanController.current?.abort(), [])

  async function handleScreenshotUpload(file: File) {
    const controller = new AbortController()
    scanController.current = controller
    const initialForm = form
    setScanning(true)
    setScanNote("Отправляем изображение на распознавание…")
    setScanText("")
    setScanRates([])
    setRateNeedsChoice(false)
    try {
      const dataUrl = await runWithDeadline<string>(
        (signal) =>
          new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result ?? ""))
            reader.onerror = () => reject(new Error("Не удалось прочитать изображение"))
            signal.addEventListener(
              "abort",
              () => {
                reader.abort()
                reject(new Error("Распознавание отменено"))
              },
              { once: true }
            )
            reader.readAsDataURL(file)
          }),
        15000,
        controller.signal
      )

      let response: {
        ok: boolean
        status: number
        data: { rawText?: unknown; fields?: unknown; priceOptions?: unknown; error?: string }
      } | null = null
      try {
        response = await runWithDeadline(
          async (signal) => {
            const res = await fetch("/api/orders/parse-screenshot", {
              method: "POST",
              credentials: "include",
              signal,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ imageDataUrl: dataUrl }),
            })
            return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) }
          },
          25000,
          controller.signal
        )
      } catch {
        if (controller.signal.aborted) throw new Error("Распознавание отменено")
      }
      if (response && [401, 403, 429].includes(response.status)) {
        throw new Error(response.data.error || "Не удалось выполнить распознавание. Повторите позже.")
      }
      let rawText = response?.ok && typeof response.data.rawText === "string" ? response.data.rawText : ""
      let fields = response?.ok ? normalizeScreenshotFields(response.data.fields) : {}
      if (!rawText.trim() && !Object.keys(fields).length) {
        setScanNote("Распознаём на устройстве. При первом запуске нужно загрузить языковую модель…")
        rawText = await runWithDeadline(
          (signal) => recognizeInBrowser(dataUrl, signal, setScanNote),
          90000,
          controller.signal
        )
      }
      if (controller.signal.aborted) return
      let rates: ScreenshotRate[] = []
      if (rawText.trim()) {
        setScanText(rawText.slice(0, 8000))
        fields = normalizeScreenshotFields(parseScreenshotText(rawText))
        rates = parseScreenshotRates(rawText)
      } else if (Array.isArray(response?.data.priceOptions)) {
        const values = response.data.priceOptions as Array<{ amount?: unknown; label?: unknown }>
        rates = values
          .flatMap((entry) => {
            const amount = normalizeScreenshotFields({ price: entry?.amount }).price
            if (!amount) return []
            return [{ amount, label: typeof entry.label === "string" ? entry.label.slice(0, 100) : `${amount} ₽` }]
          })
          .filter(
            (item, index, all) =>
              all.findIndex((entry) => entry.amount === item.amount && entry.label === item.label) === index
          )
      }
      if (rates.length > 1) {
        setScanRates(rates)
        setRateNeedsChoice(true)
        delete fields.price
      }
      const entries = Object.entries(fields) as [keyof typeof fields, string][]
      if (!entries.length && rates.length <= 1) {
        setScanNote("Текст не удалось разобрать на поля. Попробуйте более чёткий скриншот или заполните заказ вручную.")
        return
      }
      setForm((prev) => {
        const next = { ...prev }
        for (const [key, value] of entries) {
          // Если пользователь успел исправить поле во время распознавания, не перезаписываем его.
          if (prev[key] === initialForm[key]) next[key] = value
        }
        return next
      })
      const missingRoute = !fields.routeFrom || !fields.routeTo
      setScanNote(
        missingRoute
          ? "Некоторые поля заполнены. Проверьте маршрут: один или оба адреса не распознаны."
          : "Поля заполнены по скриншоту. Проверьте их перед сохранением."
      )
    } catch (error) {
      setScanNote(
        controller.signal.aborted
          ? "Распознавание отменено. Можно выбрать скриншот ещё раз."
          : `${error instanceof Error ? error.message : "Не удалось распознать изображение"}. Попробуйте ещё раз или заполните поля вручную.`
      )
    } finally {
      if (scanController.current === controller) {
        scanController.current = null
        setScanning(false)
      }
    }
  }

  const fromRef = useRef<HTMLInputElement | null>(null)
  const toRef = useRef<HTMLInputElement | null>(null)

  // Подсказки берём из того, что уже есть: адреса прошлых заказов и клиенты
  const recentOrders = useJsonApi<{ orders: { routeFrom: string; routeTo: string; cargoType: string | null }[] }>(
    user ? "/api/orders?limit=200" : null
  )
  const clientsState = useJsonApi<{ clients: ClientSuggestion[] }>(user ? "/api/clients" : null)

  const addressSuggestions = useMemo(() => {
    const seen = new Map<string, string>()
    for (const order of recentOrders.data?.orders ?? []) {
      for (const address of [order.routeFrom, order.routeTo]) {
        const clean = address?.trim()
        if (clean && !seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), clean)
      }
    }
    return [...seen.values()]
  }, [recentOrders.data])

  const cargoSuggestions = useMemo(() => {
    const seen = new Set<string>()
    for (const order of recentOrders.data?.orders ?? []) {
      const clean = order.cargoType?.trim()
      if (clean && clean !== "Груз") seen.add(clean)
    }
    return [...CARGO_HINTS.filter((item) => !seen.has(item)), ...seen].slice(0, 8)
  }, [recentOrders.data])

  function update(field: FieldName, value: string) {
    setForm((prev) => ({
      ...prev,
      [field]: value,
      ...(field === "clientName" && value !== prev.clientName ? { clientKind: "" } : {}),
    }))
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: undefined }))
    if (field === "clientName") {
      setPickedClient(null)
      setPickedClientId(null)
    }
    if (field === "price") setRateNeedsChoice(false)
  }

  function suggestAddress(field: "routeFrom" | "routeTo"): string[] {
    const value = form[field].trim().toLowerCase()
    const other = field === "routeFrom" ? form.routeTo.trim().toLowerCase() : form.routeFrom.trim().toLowerCase()
    return addressSuggestions
      .filter((item) => item.toLowerCase() !== other)
      .filter((item) => (value.length === 0 ? true : item.toLowerCase().includes(value)))
      .slice(0, 4)
  }

  function suggestClients(): ClientSuggestion[] {
    const value = form.clientName.trim().toLowerCase()
    const list = clientsState.data?.clients ?? []
    return list.filter((client) => (value.length === 0 ? false : client.name.toLowerCase().includes(value))).slice(0, 4)
  }

  function pickDeadline(days: number | null) {
    if (days === null) {
      setOwnDate(true)
      return
    }
    const date = new Date()
    date.setDate(date.getDate() + days)
    setOwnDate(false)
    update("deadline", date.toISOString().slice(0, 10))
  }

  /** Проверка перед отправкой: возвращает поля с ошибками. */
  function validate(): Partial<Record<FieldName, string>> {
    const next: Partial<Record<FieldName, string>> = {}
    if (!form.routeFrom.trim()) next.routeFrom = "Укажите, откуда везём — это обязательное поле"
    if (!form.routeTo.trim()) next.routeTo = "Укажите, куда везём — это обязательное поле"
    else if (form.routeTo.trim().toLowerCase() === form.routeFrom.trim().toLowerCase()) {
      next.routeTo = "Откуда и куда совпадают — проверьте адреса"
    }
    const weight = Number(form.weight || 0)
    if (rateNeedsChoice) next.price = "Выберите подходящую ставку или введите её вручную"
    if (weight > 40000) next.weight = "Больше 40 тонн в одну машину не влезет — проверьте вес"
    return next
  }

  async function submit(openEmail = false) {
    const found = validate()
    setErrors(found)

    if (Object.keys(found).length > 0) {
      toast.error("Проверьте выделенные поля")
      if (found.routeFrom) fromRef.current?.focus()
      else if (found.routeTo) toRef.current?.focus()
      return
    }

    setSaving(true)
    const payload: Record<string, unknown> = {
      routeFrom: form.routeFrom.trim(),
      routeTo: form.routeTo.trim(),
      cargoType: form.cargoType.trim() || "Груз",
      requirements: [form.requirements.trim(), form.notes.trim()].filter(Boolean).join(" · ") || undefined,
      distance: form.distance.trim() || 0,
      weight: form.weight.trim() || 0,
      volume: form.volume.trim() || undefined,
      price: form.price.trim() || 0,
      clientName: form.clientName.trim() || undefined,
      clientId: pickedClientId || undefined,
      clientKind: form.clientKind || undefined,
      vatType: form.vatType || undefined,
      clientContact: [form.clientContact.trim(), form.clientContact2.trim()].filter(Boolean).join(" · ").slice(0, 200),
    }
    if (form.deadline.trim()) {
      // <input type="date"> отдаёт «2026-10-12»; сервер принимает строку даты
      payload.deadline = new Date(`${form.deadline}T18:00:00`).toISOString()
    }

    const result = await apiSend<{ order?: { id: string }; warning?: string }>("/api/orders", "POST", payload)
    setSaving(false)

    if (!result.ok) {
      toast.error(result.error || "Не удалось создать заказ")
      return
    }

    toast.success("Заказ создан — в карточке подскажем, что дальше")
    const created = result.data?.order?.id
    if (result.data?.warning) toast.warning(result.data.warning)
    if (openEmail && created) setCreatedOrderId(created)
    else router.replace(created ? `/lm/orders/${created}` : "/lm/orders")
  }

  if (createdOrderId) {
    return (
      <>
        <LogistHeader title="Заказ создан" subtitle="Проверьте письмо перед отправкой" back userName={user?.name} />
        <div className="mx-auto max-w-md space-y-3 px-4 pt-4">
          <p className="rounded-xl border border-success/30 bg-success/10 p-4 text-sm">
            Заказ сохранён. Письмо не отправляется автоматически — проверьте получателя и текст.
          </p>
          <SendEmailDialog
            orderId={createdOrderId}
            defaultOpen
            triggerLabel="Открыть письмо клиенту"
            triggerClassName="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-primary font-semibold text-primary-foreground"
          />
          <Link
            href={`/lm/orders/${createdOrderId}`}
            className="flex min-h-[48px] items-center justify-center rounded-xl border border-border"
          >
            Открыть заказ
          </Link>
        </div>
      </>
    )
  }

  const readyToSave = form.routeFrom.trim().length > 0 && form.routeTo.trim().length > 0

  return (
    <>
      <LogistHeader title="Новый заказ" subtitle="Два поля — и заказ готов" back userName={user?.name} />

      <div className="mx-auto max-w-md px-4 pt-3">
        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 transition-colors active:opacity-75">
          <div>
            <p className="text-[13.5px] font-semibold text-amber-300">
              {scanning ? "Распознаём заявку…" : "Заполнить по фото / скриншоту"}
            </p>
            <p role="status" aria-live="polite" className="text-[11.5px] text-muted-foreground">
              {scanNote ?? "Выберите скриншот. Проверьте распознанные поля перед сохранением."}
            </p>
          </div>
          <input
            type="file"
            accept="image/*"
            disabled={scanning}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void handleScreenshotUpload(file)
              e.target.value = ""
            }}
          />
        </label>
        {scanning && (
          <button
            type="button"
            onClick={() => scanController.current?.abort()}
            className="mt-2 min-h-[44px] text-sm font-medium text-primary"
          >
            Отменить распознавание
          </button>
        )}
        {scanText && !scanning && (
          <details className="mt-2 text-xs text-muted-foreground">
            <summary className="cursor-pointer py-2">Показать распознанный текст</summary>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-xl border border-border p-3">
              {scanText}
            </pre>
          </details>
        )}
      </div>

      <div className="space-y-3 px-4 pt-4">
        {/* Шаг 1. Маршрут */}
        <Step title="Откуда и куда" hint="Обязательное. Города подставим из прошлых заказов.">
          <div className="space-y-3">
            <SuggestionField
              label="Откуда"
              value={form.routeFrom}
              error={errors.routeFrom}
              placeholder="Город и адрес склада"
              icon={<MapPin className="h-4 w-4" />}
              suggestions={focus === "routeFrom" ? suggestAddress("routeFrom") : []}
              onFocus={() => setFocus("routeFrom")}
              onBlur={() => setFocus(null)}
              onChange={(value) => update("routeFrom", value)}
              onPick={(value) => {
                update("routeFrom", value)
                setFocus(null)
              }}
              inputRef={fromRef}
            />
            <SuggestionField
              label="Куда"
              value={form.routeTo}
              error={errors.routeTo}
              placeholder="Город и адрес выгрузки"
              icon={<MapPin className="h-4 w-4" />}
              suggestions={focus === "routeTo" ? suggestAddress("routeTo") : []}
              onFocus={() => setFocus("routeTo")}
              onBlur={() => setFocus(null)}
              onChange={(value) => update("routeTo", value)}
              onPick={(value) => {
                update("routeTo", value)
                setFocus(null)
              }}
              inputRef={toRef}
            />
          </div>
        </Step>

        {/* Шаг 2. Груз */}
        <Step title="Груз" hint="Можно пропустить: вес и объём уточните позже.">
          <div className="space-y-3">
            <label className="block">
              <span className="mb-1.5 block text-[12.5px] text-muted-foreground">Что везём</span>
              <input
                value={form.cargoType}
                onChange={(event) => update("cargoType", event.target.value)}
                placeholder="Что везём"
                className={inputClass}
              />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {cargoSuggestions.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => update("cargoType", item)}
                  className={`rounded-md border px-3 py-1.5 text-[12.5px] ${
                    form.cargoType === item
                      ? "border-primary/40 bg-primary/15 text-primary"
                      : "border-border text-foreground/90"
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>
            <label className="block">
              <span className="mb-1.5 block text-[12.5px] text-muted-foreground">
                Расстояние, км (проверьте по маршруту)
              </span>
              <input
                value={form.distance}
                onChange={(event) => update("distance", event.target.value.replace(/[^\d]/g, ""))}
                inputMode="numeric"
                placeholder="Не указано"
                className={inputClass}
              />
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="block">
                <span className="mb-1.5 block text-[12.5px] text-muted-foreground">Вес, кг</span>
                <input
                  value={form.weight}
                  onChange={(event) => update("weight", event.target.value.replace(/[^\d]/g, ""))}
                  inputMode="numeric"
                  placeholder="Сколько весит"
                  className={fieldClass(Boolean(errors.weight))}
                />
                {errors.weight ? <ErrorText>{errors.weight}</ErrorText> : null}
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[12.5px] text-muted-foreground">Объём, м³</span>
                <input
                  value={form.volume}
                  onChange={(event) => update("volume", event.target.value.replace(/[^\d.,]/g, ""))}
                  inputMode="decimal"
                  placeholder="Сколько кубов"
                  className={inputClass}
                />
              </label>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-[12.5px] text-muted-foreground">Тип кузова / требования</span>
              <input
                value={form.requirements}
                onChange={(event) => update("requirements", event.target.value)}
                placeholder="реф. -18°, тент, задн. загр."
                className={inputClass}
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[12.5px] text-muted-foreground">
                Дополнительно (ставки, НДС, предоплата)
              </span>
              <textarea
                value={form.notes}
                onChange={(event) => update("notes", event.target.value)}
                rows={Math.max(4, form.notes.split("\n").length + 1)}
                placeholder="Варианты ставок, предоплата 80%, погрузка..."
                className={`${inputClass} py-2.5`}
              />
            </label>
          </div>
        </Step>

        {/* Шаг 3. Клиент и деньги */}
        <Step title="Клиент и деньги" hint="Можно заполнить потом — карточка напомнит.">
          <div className="space-y-3">
            <label className="block">
              <span className="mb-1.5 flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                <User className="h-3.5 w-3.5" /> Клиент
              </span>
              <input
                value={form.clientName}
                onChange={(event) => update("clientName", event.target.value)}
                onFocus={() => setFocus("clientName")}
                onBlur={() => window.setTimeout(() => setFocus(null), 150)}
                placeholder="Название клиента"
                className={pickedClient ? `${inputClass} border-success/40` : inputClass}
              />
              {pickedClient ? (
                <span className="mt-1.5 inline-flex items-center gap-1 text-[12px] text-success">
                  <Check className="h-3.5 w-3.5" /> {pickedClient}
                </span>
              ) : (
                <span className="mt-1.5 block text-[12px] text-muted-foreground/80">
                  Начните вводить — подставим контакт из справочника
                </span>
              )}
            </label>

            {focus === "clientName" && suggestClients().length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {suggestClients().map((client) => (
                  <button
                    key={client.id}
                    type="button"
                    onClick={() => {
                      update("clientName", client.name)
                      if (client.phone) update("clientContact", client.phone)
                      setForm((previous) => ({ ...previous, clientKind: client.clientKind ?? "" }))
                      setPickedClientId(client.id)
                      setPickedClient(client.phone ? `Контакт подставлен: ${client.phone}` : "Клиент из справочника")
                      setFocus(null)
                    }}
                    className="rounded-md border border-border px-3 py-1.5 text-[12.5px] text-foreground"
                  >
                    {client.name}
                    {client.phone ? ` · ${client.phone}` : ""}
                  </button>
                ))}
              </div>
            ) : null}

            <label className="block">
              <span className="mb-1.5 block text-[12.5px] text-muted-foreground">Тип клиента</span>
              <select
                value={form.clientKind}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, clientKind: event.target.value as FormState["clientKind"] }))
                }
                className={inputClass}
              >
                <option value="">Не указан</option>
                <option value="business">Организация / ИП</option>
                <option value="individual">Физическое лицо</option>
              </select>
              <span className="text-xs text-muted-foreground">
                Выбирается вручную. Выбранный тип сохранится и в карточке клиента.
              </span>
            </label>

            <label className="block">
              <span className="mb-1.5 block text-[12.5px] text-muted-foreground">Контакт клиента</span>
              <div className="space-y-2">
                <input
                  value={form.clientContact}
                  onChange={(event) => update("clientContact", event.target.value)}
                  inputMode="tel"
                  placeholder="Телефон и имя менеджера"
                  className={inputClass}
                />
                <input
                  value={form.clientContact2}
                  onChange={(event) => update("clientContact2", event.target.value)}
                  inputMode="tel"
                  placeholder="Второй телефон (если есть)"
                  className={inputClass}
                />
              </div>
            </label>

            <label className="block">
              <span className="mb-1.5 flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                <Wallet className="h-3.5 w-3.5" /> Цена, ₽
              </span>
              <input
                value={form.price}
                onChange={(event) => update("price", event.target.value.replace(/[^\d]/g, ""))}
                inputMode="numeric"
                placeholder="Сумма"
                className={inputClass}
              />
            </label>

            <label className="block">
              <span className="mb-1.5 block text-[12.5px] text-muted-foreground">
                Условие НДС (выберите после согласования)
              </span>
              <select
                value={form.vatType}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, vatType: event.target.value as FormState["vatType"] }))
                }
                className={inputClass}
              >
                <option value="">Не согласован</option>
                <option value="none">Без НДС</option>
                <option value="included">НДС включён в сумму</option>
                <option value="vat20">НДС 22% сверху</option>
                <option value="vat10">НДС 10% сверху</option>
              </select>
            </label>
            {scanRates.length > 1 && (
              <div className="rounded-xl border border-warning/40 p-3">
                <p className="text-sm font-semibold">Найдено несколько ставок — выберите подходящую</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {scanRates.map((rate) => (
                    <button
                      key={`${rate.amount}:${rate.label}`}
                      type="button"
                      onClick={() => update("price", rate.amount)}
                      className="min-h-[44px] rounded-lg border border-border px-3 text-sm"
                    >
                      {rate.label}
                    </button>
                  ))}
                </div>
                {rateNeedsChoice && (
                  <p className="mt-2 text-xs text-warning">
                    Проверьте НДС и условия. Можно также ввести сумму вручную.
                  </p>
                )}
              </div>
            )}
            {errors.price && <ErrorText>{errors.price}</ErrorText>}
            <div>
              <span className="mb-1.5 block text-[12.5px] text-muted-foreground">Выгрузить до</span>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: "today", label: "Сегодня", days: 0 },
                  { id: "tomorrow", label: "Завтра", days: 1 },
                  { id: "plus3", label: "Через 3 дня", days: 3 },
                ].map((item) => {
                  const active = !ownDate && form.deadline === isoDay(item.days)
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => pickDeadline(item.days)}
                      className={`rounded-md border px-3 py-1.5 text-[12.5px] ${
                        active ? "border-primary/40 bg-primary/15 text-primary" : "border-border text-foreground/90"
                      }`}
                    >
                      {item.label}
                    </button>
                  )
                })}
                <button
                  type="button"
                  onClick={() => pickDeadline(null)}
                  className={`rounded-md border px-3 py-1.5 text-[12.5px] ${
                    ownDate ? "border-primary/40 bg-primary/15 text-primary" : "border-border text-foreground/90"
                  }`}
                >
                  Своя дата
                </button>
              </div>
              {ownDate ? (
                <input
                  type="date"
                  value={form.deadline}
                  onChange={(event) => update("deadline", event.target.value)}
                  className={`${inputClass} mt-2 [color-scheme:dark]`}
                />
              ) : null}
            </div>
          </div>
        </Step>

        {/* Итог перед сохранением: видно, что получится */}
        {readyToSave ? (
          <div className="rounded-xl border border-border bg-card shadow-sm px-4 py-3">
            <p className="text-[12px] uppercase tracking-wide text-muted-foreground">Получится</p>
            <p className="mt-1 flex items-center gap-1.5 text-[14px] font-medium text-foreground">
              <span className="truncate">{form.routeFrom.trim()}</span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{form.routeTo.trim()}</span>
            </p>
            <p className="mt-0.5 text-[12.5px] text-muted-foreground">
              {[
                form.cargoType.trim() || "груз",
                form.weight.trim() ? `${form.weight.trim()} кг` : null,
                form.price.trim() ? `${Number(form.price).toLocaleString("ru-RU")} ₽` : "цена потом",
                form.clientName.trim() || "клиент потом",
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        ) : null}

        <button
          type="button"
          disabled={saving}
          onClick={() => void submit()}
          className="mt-1 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-primary text-[15px] font-semibold text-primary-foreground active:opacity-70 disabled:opacity-40"
        >
          {saving ? <Loader2 className="h-5 w-5 animate-spin" /> : null}
          {saving ? "Создаю…" : "Создать заказ"}
        </button>

        <button
          type="button"
          disabled={saving}
          onClick={() => void submit(true)}
          className="flex min-h-[48px] w-full items-center justify-center rounded-xl border border-primary/50 px-3 text-[14px] font-semibold text-primary disabled:opacity-40"
        >
          Сохранить и написать клиенту
        </button>

        <p className="pb-2 text-center text-[12px] text-muted-foreground/80">
          Водителя и машину назначите в карточке — или соберёте заказ в рейс.
        </p>
      </div>
    </>
  )
}

function isoDay(daysFromToday: number): string {
  const date = new Date()
  date.setDate(date.getDate() + daysFromToday)
  return date.toISOString().slice(0, 10)
}

function Step({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card shadow-sm/60 p-3.5">
      <div className="flex items-start gap-2.5">
        <div className="min-w-0">
          <p className="text-[14.5px] font-semibold text-foreground">{title}</p>
          <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{hint}</p>
        </div>
      </div>
      <div className="mt-3">{children}</div>
    </section>
  )
}

/** Поле адреса с подсказками из прошлых заказов. */
function SuggestionField({
  label,
  value,
  error,
  placeholder,
  icon,
  suggestions,
  onFocus,
  onBlur,
  onChange,
  onPick,
  inputRef,
}: {
  label: string
  value: string
  error?: string
  placeholder: string
  icon: React.ReactNode
  suggestions: string[]
  onFocus: () => void
  onBlur: () => void
  onChange: (value: string) => void
  onPick: (value: string) => void
  inputRef: React.RefObject<HTMLInputElement | null>
}) {
  return (
    <div>
      <label className="block">
        <span className="mb-1.5 flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
          {icon} {label}
        </span>
        <input
          ref={inputRef}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onFocus={onFocus}
          onBlur={onBlur}
          placeholder={placeholder}
          className={fieldClass(Boolean(error))}
        />
      </label>
      {error ? (
        <ErrorText>{error}</ErrorText>
      ) : suggestions.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {suggestions.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => onPick(item)}
              className="max-w-full truncate rounded-md border border-border px-3 py-1.5 text-[12.5px] text-foreground/90"
            >
              {item}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function ErrorText({ children }: { children: React.ReactNode }) {
  return <span className="mt-1.5 block text-[12px] text-destructive">{children}</span>
}

const inputClass =
  "min-h-[48px] w-full rounded-xl border border-border bg-card px-3.5 text-[15px] text-foreground placeholder:text-muted-foreground/80 focus:border-primary/50 focus:outline-none"

function fieldClass(invalid: boolean): string {
  return invalid
    ? "min-h-[48px] w-full rounded-xl border border-destructive/50 bg-destructive/10 px-3.5 text-[15px] text-foreground placeholder:text-muted-foreground/80 focus:border-destructive/70 focus:outline-none"
    : inputClass
}
