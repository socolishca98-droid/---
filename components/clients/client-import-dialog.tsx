"use client"

// components/clients/client-import-dialog.tsx
//
// Мастер импорта клиентской базы — три шага, «3 клика»:
//   1) Файл — Excel, CSV, 1С-выгрузка, да хоть «блакнот» (UTF-8 и Windows-1251);
//   2) Колонки — автоопределение: разделитель, заголовки, что куда лечь;
//   3) Импорт — что создадим, что дополним, что пропустим.
//
// Каждое распознавание подписано и объяснено (всплывающие подсказки),
// цифры анимированы, колонки можно переназначить руками — импорт ничего
// не решает молча.

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AnimatePresence,
  animate,
  motion,
} from "framer-motion"
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  Info,
  Loader2,
  Phone,
  Search,
  Sparkles,
  Table2,
  Upload,
  Wand2,
  X,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/** Поля, в которые раскладываются колонки файла. Совпадают с IMPORT_FIELDS на сервере. */
const FIELD_LABELS: Array<{ id: string; label: string; hint: string }> = [
  { id: "name", label: "Название", hint: "По нему импорт ищет дубли: «ООО “Ромашка”» и «ромашка» — одна карточка." },
  { id: "inn", label: "ИНН", hint: "Для ИП — 12 цифр, для организаций — 10. Контрольная сумма проверяется автоматически." },
  { id: "kpp", label: "КПП", hint: "9 цифр. Если ИНН и КПП записаны вместе («ИНН/КПП»), они разложатся сами." },
  { id: "address", label: "Адрес", hint: "Куда откатывать вагон: свободный текст, как в файле." },
  { id: "contactName", label: "Контактное лицо", hint: "С кем договариваться: диспетчер, бухгалтер, снабженец." },
  { id: "phone", label: "Телефон", hint: "Все номера из колонки попадут в карточку: два — два, три — три. Первый станет основным." },
  { id: "email", label: "E-mail", hint: "Почта для счетов и накладных." },
  { id: "paymentType", label: "Оплата", hint: "Наличный / безналичный / отсрочка — слова файла приводятся к справочнику." },
  { id: "vatType", label: "НДС", hint: "С НДС / без НДС / УСН — как в карточке." },
  { id: "deferredDays", label: "Отсрочка", hint: "«14 дней», «отсрочка 30» — превратится в число." },
  { id: "notes", label: "Примечание", hint: "Всё, что вы записали о клиенте: «только по пятницам», «не звонить после 19:00»." },
]

const NONE = "__none__"

type ImportMode = "merge" | "add"

type Preview = {
  delimiter: string
  delimiterLabel: string
  headerRow: number
  columns: Array<{
    index: number
    header: string
    field: string | null
    sample: string | null
    combinedInnKpp?: boolean
    source?: "header" | "content" | "none" | null
  }>
  rows: Array<{
    line: number
    values: string[]
    fields: Record<string, unknown>
    existingClientId: string | null
    issues: Array<{ code: string; message: string; severity: "skip" | "warning" }>
  }>
  summary: {
    total: number
    create: number
    update: number
    skip: number
    noName: number
    duplicateExisting: number
    duplicateInFile: number
    invalidInn: number
    unmappedHeaders: string[]
    missingFields: string[]
    totalPhones: number
    loose: boolean
  }
}

type Plan = {
  summary: { create: number; update: number; skip: number }
  rows: Array<{ line: number; action: string; changedFields: string[] }>
}

type ActionTab = "all" | "create" | "update" | "skip"

interface ClientImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImported: () => void
}

const STEP_TITLES = ["Файл", "Колонки", "Импорт"] as const

/** Плавное появление цифры: виджеты «оживают» при счёте. */
function useAnimatedNumber(value: number, duration = 0.7) {
  const [display, setDisplay] = useState(value)
  const previous = useRef(value)

  useEffect(() => {
    const from = previous.current
    previous.current = value
    if (from === value) {
      setDisplay(value)
      return
    }
    const controls = animate(from, value, {
      duration,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => setDisplay(Math.round(latest)),
    })
    return () => controls.stop()
  }, [value, duration])

  return display
}

/** Маленький виджет-счётчик для шага «Колонки». */
function Widget({
  icon,
  label,
  value,
  tone = "default",
  tooltip,
}: {
  icon: React.ReactNode
  label: string
  value: number
  tone?: "default" | "good" | "accent" | "phones"
  tooltip: string
}) {
  const animated = useAnimatedNumber(value)
  const toneClass =
    tone === "good"
      ? "border-emerald-500/30 bg-emerald-500/5"
      : tone === "accent"
        ? "border-primary/30 bg-primary/5"
        : tone === "phones"
          ? "border-sky-500/30 bg-sky-500/5"
          : "border-border bg-card"
  const valueClass =
    tone === "good"
      ? "text-emerald-600"
      : tone === "accent"
        ? "text-primary"
        : tone === "phones"
          ? "text-sky-600"
          : "text-foreground"

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className={cn("cursor-help rounded-xl border p-2.5 sm:p-3", toneClass)}>
          <div className="flex items-center gap-1.5 text-[10.5px] font-medium uppercase leading-tight tracking-wide text-muted-foreground">
            {icon}
            <span>{label}</span>
            <Info className="h-3 w-3 shrink-0 opacity-50" />
          </div>
          <div className={cn("mt-1 text-xl font-semibold tabular-nums sm:text-2xl", valueClass)}>
            {animated}
          </div>
        </div>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-[260px] text-left">
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

/** Подсказка-иконка в строке текста. */
function Hint({ children, label }: { children: React.ReactNode; label?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label ?? "Подсказка"}
          className="inline-flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground"
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[280px] text-left">{children}</TooltipContent>
    </Tooltip>
  )
}

/** Этапы мастера: «Файл → Колонки → Импорт». */
function StepIndicator({ step, complete = false }: { step: 1 | 2 | 3; complete?: boolean }) {
  return (
    <div className="flex items-center gap-1.5 sm:gap-2" aria-hidden>
      {STEP_TITLES.map((title, index) => {
        const position = (index + 1) as 1 | 2 | 3
        const isDone = complete || step > position
        const isActive = !complete && step === position
        return (
          <div key={title} className="flex flex-1 items-center gap-1.5 sm:gap-2">
            {index > 0 && (
              <div className="relative h-0.5 min-w-3 flex-1 overflow-hidden rounded-full bg-border">
                <motion.div
                  className="absolute inset-y-0 left-0 rounded-full bg-primary"
                  initial={false}
                  animate={{ width: isDone || isActive ? "100%" : "0%" }}
                  transition={{ duration: 0.45, ease: "easeOut" }}
                />
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <motion.div
                initial={false}
                animate={{ scale: isActive ? 1.12 : 1 }}
                transition={{ type: "spring", stiffness: 380, damping: 22 }}
                className={cn(
                  "flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold transition-colors duration-300",
                  isDone || isActive ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                )}
              >
                {isDone ? <Check className="h-3.5 w-3.5" /> : position}
              </motion.div>
              <span
                className={cn(
                  "hidden text-xs font-medium sm:inline",
                  isActive ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {title}
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** Анимация успешного завершения: рисуем галочку. */
function SuccessCheck() {
  return (
    <div className="relative mx-auto flex h-28 w-28 items-center justify-center">
      {[0, 1].map((index) => (
        <motion.span
          key={index}
          className="absolute inset-0 rounded-full border border-emerald-500/40"
          initial={{ opacity: 0.7, scale: 0.6 }}
          animate={{ opacity: 0, scale: 1.6 }}
          transition={{ duration: 1.6, delay: 0.4 + index * 0.5, repeat: Number.POSITIVE_INFINITY, repeatDelay: 1.2 }}
        />
      ))}
      <motion.svg viewBox="0 0 96 96" className="h-28 w-28">
        <motion.circle
          cx="48"
          cy="48"
          r="42"
          fill="none"
          stroke="currentColor"
          strokeWidth="5"
          strokeLinecap="round"
          className="text-emerald-500"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 0.55, ease: "easeOut" }}
        />
        <motion.path
          d="M31 50 L44 62 L68 37"
          fill="none"
          stroke="currentColor"
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-emerald-500"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.4, delay: 0.45, ease: "easeOut" }}
        />
      </motion.svg>
    </div>
  )
}

const ACCEPT = ".xlsx,.xlsm,.csv,.tsv,.txt"

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`
}

export function ClientImportDialog({ open, onOpenChange, onImported }: ClientImportDialogProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [text, setText] = useState("")
  const [rows, setRows] = useState<string[][] | null>(null)
  const [sourceName, setSourceName] = useState<string | null>(null)
  const [sourceMeta, setSourceMeta] = useState<{ detail: string; encoding?: string } | null>(null)
  const [mode, setMode] = useState<ImportMode>("merge")
  const [mapping, setMapping] = useState<Record<string, number>>({})
  const [headerRow, setHeaderRow] = useState<number | undefined>(undefined)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [isWorking, setIsWorking] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [actionTab, setActionTab] = useState<ActionTab>("all")
  const [search, setSearch] = useState("")
  const [done, setDone] = useState<{
    created: number
    updated: number
    skipped: number
    linkedOrders: number
    phones: number
  } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const reset = useCallback(() => {
    setStep(1)
    setText("")
    setRows(null)
    setSourceName(null)
    setSourceMeta(null)
    setMode("merge")
    setMapping({})
    setHeaderRow(undefined)
    setPreview(null)
    setPlan(null)
    setIsWorking(false)
    setAnalyzing(false)
    setError(null)
    setDragOver(false)
    setActionTab("all")
    setSearch("")
    setDone(null)
  }, [])

  useEffect(() => {
    if (!open) reset()
  }, [open, reset])

  const hasSource = rows !== null || text.trim().length > 0

  const request = useCallback(
    async (payload: Record<string, unknown>) => {
      setIsWorking(true)
      setError(null)

      try {
        const res = await fetch("/api/clients/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
        const data = await res.json().catch(() => null)

        if (!res.ok || !data?.success) {
          throw new Error(data?.error || "Не удалось разобрать файл")
        }

        return data as { preview: Preview; plan: Plan; result?: Record<string, number> }
      } catch (e: any) {
        setError(e?.message || "Не удалось разобрать файл")
        return null
      } finally {
        setIsWorking(false)
      }
    },
    [],
  )

  const sourcePayload = useCallback(
    (extra: Record<string, unknown> = {}) =>
      rows
        ? { rows, ...extra }
        : { text, ...extra },
    [rows, text],
  )

  const applyPreviewData = useCallback((data: { preview: Preview; plan: Plan }, options?: { mappingSent: boolean }) => {
    setPreview(data.preview)
    setPlan(data.plan)

    if (!options?.mappingSent) {
      const detected: Record<string, number> = {}
      for (const column of data.preview.columns) {
        if (column.field) detected[column.field] = column.index
      }
      setMapping(detected)
    }
    setHeaderRow((current) => current ?? data.preview.headerRow)
  }, [])

  /** Шаг 1 → 2: «распознать колонки» — анимация не ради картинки, а чтобы
   *  человек увидел, что файл реально прошёл через разбор. */
  const analyze = useCallback(async () => {
    if (!hasSource) {
      setError("Выберите файл или вставьте строки из базы")
      return
    }

    setAnalyzing(true)
    setError(null)
    const startedAt = Date.now()

    const data = await request(sourcePayload({ mode, headerRow, mapping: Object.keys(mapping).length ? mapping : undefined }))

    // минимум 1.1 с анализа: иначе шаг «моргнул» бы незаметно
    const elapsed = Date.now() - startedAt
    if (elapsed < 1100) await new Promise((resolve) => setTimeout(resolve, 1100 - elapsed))

    setAnalyzing(false)
    if (!data) return

    applyPreviewData(data)
    setStep(2)
  }, [hasSource, request, sourcePayload, mode, headerRow, mapping, applyPreviewData])

  const recalc = useCallback(
    async (overrides?: { mapping?: Record<string, number>; headerRow?: number; mode?: ImportMode }) => {
      const nextMapping = overrides?.mapping ?? mapping
      const nextHeaderRow = overrides?.headerRow ?? headerRow
      const nextMode = overrides?.mode ?? mode

      const data = await request(
        sourcePayload({
          mode: nextMode,
          headerRow: nextHeaderRow,
          mapping: nextMapping,
        }),
      )
      if (!data) return
      applyPreviewData(data, { mappingSent: true })
    },
    [request, sourcePayload, mapping, headerRow, mode, applyPreviewData],
  )

  const handleSpreadsheet = useCallback(async (file: File) => {
    // Excel читаем на клиенте: на сервер этой библиотеке делать нечего.
    // read-excel-file читает только .xlsx/.xlsm; .xls и .ods не тянет —
    // об этом честно говорим в ошибке (см. handleFile).
    const readExcelFile = (await import("read-excel-file/browser")).default
    const sheets = await readExcelFile(file)
    const first = sheets[0]
    if (!first) throw new Error("В файле не нашлось ни одного листа")
    const firstSheet = first.sheet

    const cellText = (cell: string | number | boolean | Date | null | undefined) => {
      if (cell === null || cell === undefined) return ""
      if (cell instanceof Date) {
        const pad = (n: number) => String(n).padStart(2, "0")
        return `${pad(cell.getDate())}.${pad(cell.getMonth() + 1)}.${cell.getFullYear()}`
      }
      if (typeof cell === "boolean") return cell ? "TRUE" : "FALSE"
      return String(cell).trim()
    }
    const aoa = first.data
      .map((row) => (Array.isArray(row) ? row.map(cellText) : []))
      // пропускаем полностью пустые строки (как blankrows: false раньше)
      .filter((row) => row.some((cell) => cell !== ""))
      .slice(0, 5000)
    const parsed = aoa
    const columns = parsed.reduce((max, row) => Math.max(max, row.length), 0)

    setRows(parsed)
    setText("")
    setSourceName(file.name)
    setSourceMeta({
      detail: `${parsed.length} строк · до ${columns} колонок · лист «${firstSheet}» · ${formatBytes(file.size)}`,
    })
    setPreview(null)
    setPlan(null)
  }, [])

  const handleTextFile = useCallback(async (file: File) => {
    const buffer = await file.arrayBuffer()
    let decoded: string
    let encoding = "UTF-8"
    try {
      // строгий UTF-8: если файл в 1251 — fatal:true бросит, и мы декодируем правильно
      decoded = new TextDecoder("utf-8", { fatal: true }).decode(buffer)
    } catch {
      decoded = new TextDecoder("windows-1251").decode(buffer)
      encoding = "Windows-1251"
    }
    decoded = decoded.replace(/^﻿/, "")

    setText(decoded)
    setRows(null)
    setSourceName(file.name)
    setSourceMeta({
      detail: `${formatBytes(file.size)}${encoding !== "UTF-8" ? " · кодировка Windows-1251 (открыли верно)" : ""}`,
      encoding,
    })
    setPreview(null)
    setPlan(null)
  }, [])

  const handleFile = useCallback(
    async (file: File) => {
      setError(null)
      try {
        if (/\.(xlsx|xlsm)$/i.test(file.name)) {
          await handleSpreadsheet(file)
        } else if (/\.(xls|ods)$/i.test(file.name)) {
          // старые форматы больше не читаем (уязвимый парсер убран) —
          // честно подсказываем, что делать
          throw new Error(
            "Формат .xls/.ods больше не поддерживается. Откройте файл в Excel и сохраните как .xlsx или выгрузите в CSV",
          )
        } else {
          await handleTextFile(file)
        }
      } catch (e: any) {
        setError(e?.message || "Не удалось прочитать файл")
      }
    },
    [handleSpreadsheet, handleTextFile],
  )

  const handleApply = useCallback(async () => {
    const data = await request(sourcePayload({ mode, mapping, headerRow, apply: true }))
    if (!data?.result) return

    setDone({
      created: data.result.created ?? 0,
      updated: data.result.updated ?? 0,
      skipped: data.result.skipped ?? 0,
      linkedOrders: data.result.linkedOrders ?? 0,
      phones: data.preview?.summary.totalPhones ?? 0,
    })
    onImported()
  }, [request, sourcePayload, mode, mapping, headerRow, onImported])

  const mappedFields = useMemo(
    () => new Set(Object.keys(mapping).filter((field) => mapping[field] !== undefined)),
    [mapping],
  )
  const hasNameColumn = mappedFields.has("name")

  const filteredPlanRows = useMemo(() => {
    if (!plan) return []
    const query = search.trim().toLowerCase()
    return plan.rows.filter((row) => {
      if (actionTab !== "all" && row.action !== actionTab) return false
      if (!query) return true
      const name = String(preview?.rows.find((item) => item.line === row.line)?.fields.name ?? "").toLowerCase()
      return name.includes(query)
    })
  }, [plan, preview, actionTab, search])

  const tabCounts = plan?.summary ?? { create: 0, update: 0, skip: 0 }

  const resetForNewImport = () => {
    reset()
  }

  // ------------------------------------------------------------------ render

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[94vh] max-w-4xl gap-0 overflow-y-auto p-0 sm:max-w-4xl" showCloseButton={false}>
        {/* Шапка мастера */}
        <div className="border-b bg-muted/30 px-5 py-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/90 to-primary/60 text-primary-foreground shadow-sm">
                <Table2 className="h-6 w-6" />
              </div>
              <div>
                <DialogTitle className="text-lg leading-tight">Импорт клиентской базы</DialogTitle>
                <DialogDescription className="mt-0.5 max-w-md text-xs">
                  Любой файл, как вы его ведёте: Excel, CSV, выгрузка из 1С или «блакнот».
                  Три клика — и база работает.
                </DialogDescription>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label="Закрыть"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-3 pr-2">
            <StepIndicator step={step} complete={done !== null} />
          </div>
        </div>

        {error && (
          <div className="mx-5 mt-4 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <AnimatePresence mode="wait" initial={false}>
          {/* ================================================= ШАГ 1 — ФАЙЛ */}
          {step === 1 && (
            <motion.div
              key="step-1"
              initial={{ opacity: 0, x: 32 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -32 }}
              transition={{ duration: 0.25 }}
              className="space-y-5 px-5 py-5"
            >
              {/* Зона выбора файла */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragOver(true)
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(event) => {
                  event.preventDefault()
                  setDragOver(false)
                  const file = event.dataTransfer.files?.[0]
                  if (file) void handleFile(file)
                }}
                className={cn(
                  "group flex w-full flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors",
                  dragOver
                    ? "border-primary bg-primary/5"
                    : "border-border bg-muted/20 hover:border-primary/50 hover:bg-muted/40",
                )}
              >
                <motion.div
                  animate={dragOver ? { scale: 1.15, y: -4 } : { scale: 1, y: 0 }}
                  transition={{ type: "spring", stiffness: 320, damping: 18 }}
                  className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/15 to-primary/5 text-primary"
                >
                  <Upload className="h-8 w-8" />
                </motion.div>
                <div>
                  <div className="text-base font-semibold">
                    {dragOver ? "Отпустите — и поехали" : "Перетащите файл сюда или выберите"}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    Excel (.xlsx, .xlsm), CSV, TSV, TXT, выгрузка из 1С — до 5 000 строк
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border bg-background px-3 py-1 text-[11px] font-medium text-muted-foreground shadow-sm">
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
                  <span className="text-border">•</span>
                  <FileText className="h-3.5 w-3.5" /> CSV / 1С / блокнот
                </span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPT}
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) void handleFile(file)
                  event.target.value = ""
                }}
              />

              {/* Карточка выбранного источника */}
              {sourceName && (
                <motion.div
                  layout
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3"
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    {rows ? <FileSpreadsheet className="h-6 w-6" /> : <FileText className="h-6 w-6" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{sourceName}</div>
                    <div className="text-xs text-muted-foreground">{sourceMeta?.detail}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setRows(null)
                      setText("")
                      setSourceName(null)
                      setSourceMeta(null)
                    }}
                    className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                    aria-label="Убрать файл"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </motion.div>
              )}

              {/* Или вставить текстом */}
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <span>или вставьте как есть — из «блакнота», письма, 1С</span>
                  <Hint label="Как это работает">
                    Даже если строки выглядят как «ООО Ромашка +7 900 111-22-33 инн 7601001234»,
                    импорт разберёт каждую: телефон — по формату номера, ИНН — по контрольной
                    сумме, остальное — по словам.
                  </Hint>
                </div>
                <Textarea
                  value={text}
                  onChange={(event) => {
                    setText(event.target.value)
                    if (rows) {
                      setRows(null)
                      setSourceName(null)
                      setSourceMeta(null)
                    }
                    setPreview(null)
                    setPlan(null)
                  }}
                  rows={4}
                  className="font-mono text-xs"
                  placeholder={"Наименование;Телефон;ИНН/КПП;Отсрочка\nООО Ромашка;+7 900 000-00-01;7601001234/760101001;14 дней"}
                />
              </div>

              {/* Кнопка «Распознать» — второй клик */}
              <div className="flex items-center justify-between gap-3 border-t pt-4">
                <p className="hidden max-w-[300px] text-[11px] leading-snug text-muted-foreground sm:block">
                  Ничего не сохраняется, пока вы не нажмёте «Импортировать». Сначала покажем, что поняли.
                </p>
                <Button size="lg" onClick={() => void analyze()} disabled={analyzing || !hasSource}>
                  {analyzing ? (
                    <Loader2 className="animate-spin" />
                  ) : (
                    <Wand2 />
                  )}
                  Распознать колонки
                  <ChevronRight />
                </Button>
              </div>

              {/* Анализирующая шторка */}
              <AnimatePresence>
                {analyzing && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden"
                  >
                    <div className="space-y-2 rounded-xl border bg-muted/40 p-4">
                      {[
                        "Смотрим структуру файла…",
                        "Определяем разделитель и заголовки…",
                        "Сверяем колонки: название, ИНН, телефоны…",
                        "Проверяем контрольные суммы ИНН…",
                      ].map((line, index) => (
                        <AnalyzingLine key={line} text={line} index={index} />
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}

          {/* ============================================= ШАГ 2 — КОЛОНКИ */}
          {step === 2 && preview && (
            <motion.div
              key="step-2"
              initial={{ opacity: 0, x: 32 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -32 }}
              transition={{ duration: 0.25 }}
              className="space-y-4 px-5 py-5"
            >
              {/* Виджеты сводки */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Widget
                  icon={<Table2 className="h-3.5 w-3.5" />}
                  label="Строк в файле"
                  value={preview.summary.total}
                  tooltip="Данные строк, без заголовка и пустых строк."
                />
                <Widget
                  icon={<Building2 className="h-3.5 w-3.5" />}
                  label="Новых карточек"
                  value={preview.summary.create}
                  tone="good"
                  tooltip="Строки, по которым в вашей базе не нашлось дубля."
                />
                <Widget
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                  label="Дополним"
                  value={preview.summary.update}
                  tone="accent"
                  tooltip="Совпали с существующими (по названию): в режиме «дополнить» пустые поля заполнятся из файла."
                />
                <Widget
                  icon={<Phone className="h-3.5 w-3.5" />}
                  label="Телефонов всего"
                  value={preview.summary.totalPhones}
                  tone="phones"
                  tooltip="Все номера из всех телефонных колонок, включая «Телефон 2», «Мобильный» и не сопоставленные. Два номера — два, три — три."
                />
              </div>

              {preview.summary.loose && (
                <div className="flex items-start gap-2 rounded-xl border border-sky-500/30 bg-sky-500/5 p-3 text-xs text-sky-800 dark:text-sky-200">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Файл без табличной структуры — разобрали построчно: телефон вытащили по формату,
                    ИНН — по контрольной сумме, название — по чистым словам. Колонки можно назначить
                    вручную ниже и нажать «Пересчитать».
                  </span>
                </div>
              )}

              {preview.summary.invalidInn > 0 && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    ИНН с вопросом: {preview.summary.invalidInn}. Криптостойко — контрольная сумма не
                    сошлась. Карточки создадутся, но ИНН стоит проверить глазами: возможно, в файле опечатка.
                  </span>
                </div>
              )}

              {/* Колонки */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Колонки файла
                    <Hint label="Как это читается">
                      «Авто» — импорт определил сам: по заголовку или по содержимому (ИНН — 10/12 цифр
                      с верной контрольной суммой, телефон — по формату номера). «Ваша правка» — назначено
                      вами, всегда приоритетнее.
                    </Hint>
                  </div>
                  <Badge variant="secondary" className="text-[10px]">
                    {preview.columns.length} кол. · {preview.delimiterLabel}
                  </Badge>
                </div>

                <div className="overflow-hidden rounded-xl border">
                  <div className="max-h-64 overflow-y-auto">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
                        <tr className="text-left">
                          <th className="p-2 font-medium">В файле</th>
                          <th className="p-2 font-medium">Пример значения</th>
                          <th className="p-2 font-medium">Куда положить</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.columns.map((column, index) => (
                          <motion.tr
                            key={column.index}
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.05 * index, duration: 0.3 }}
                            className="border-t align-middle"
                          >
                            <td className="max-w-[170px] p-2">
                              <div className="truncate font-medium" title={column.header}>
                                {column.header || `Колонка ${column.index + 1}`}
                              </div>
                              {column.combinedInnKpp && (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span className="mt-0.5 inline-flex cursor-help items-center gap-1 rounded bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-600 dark:text-violet-300">
                                      ИНН+КПП вместе
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent className="max-w-[260px] text-left">
                                    В ячейке два числа через «/» или пробел: слева — ИНН (10 или 12 цифр),
                                    справа — КПП (9 цифр). Разложилось по длине автоматически.
                                  </TooltipContent>
                                </Tooltip>
                              )}
                              {column.source === "content" && (
                                <span className="mt-0.5 inline-flex items-center gap-1 rounded bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                                  по содержимому
                                </span>
                              )}
                            </td>
                            <td className="max-w-[200px] truncate p-2 text-muted-foreground" title={column.sample ?? undefined}>
                              {column.sample || "—"}
                            </td>
                            <td className="p-2">
                              <div className="flex items-center gap-1.5">
                                <Select
                                  value={
                                    Object.entries(mapping).find(([, col]) => col === column.index)?.[0] ?? NONE
                                  }
                                  onValueChange={(value) => {
                                    setMapping((prev) => {
                                      const next = { ...prev }
                                      for (const [field, col] of Object.entries(next)) {
                                        if (col === column.index) delete next[field]
                                      }
                                      if (value !== NONE) next[value] = column.index
                                      return next
                                    })
                                  }}
                                >
                                  <SelectTrigger className="h-8 w-[180px] text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value={NONE}>Не импортировать</SelectItem>
                                    {FIELD_LABELS.map((field) => (
                                      <SelectItem
                                        key={field.id}
                                        value={field.id}
                                        disabled={
                                          field.id !== "name" &&
                                          mapping[field.id] !== undefined &&
                                          mapping[field.id] !== column.index
                                        }
                                      >
                                        {field.label}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                {(() => {
                                  const assigned = Object.entries(mapping).find(([, col]) => col === column.index)?.[0]
                                  if (!assigned) return null
                                  const wasAuto = column.field === assigned
                                  return (
                                    <Hint label={wasAuto ? "Назначено автоматически" : "Ваша правка"}>
                                      {FIELD_LABELS.find((item) => item.id === assigned)?.hint}
                                      <span className="mt-1 block text-[10px] opacity-70">
                                        {wasAuto ? "Назначено автоматически" : "Назначено вами — всегда приоритетнее"}
                                      </span>
                                    </Hint>
                                  )
                                })()}
                              </div>
                            </td>
                          </motion.tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {preview.columns.some((column) => column.combinedInnKpp) && (
                  <p className="text-[11px] text-muted-foreground">
                    ИНН/КПП в одной ячейке разложены по длине: 10 или 12 цифр — ИНН, 9 — КПП.
                  </p>
                )}

                <div className="flex flex-wrap items-end gap-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-medium">
                      Строка заголовков
                      <Hint label="Про строку заголовков">
                        Нет строки заголовков (колонки — просто данные)? Выберите «Без заголовков» —
                        импорт узнает колонки по содержимому: ИНН — по контрольной сумме, телефон —
                        по формату номера.
                      </Hint>
                    </div>
                    <Select
                      value={String(headerRow ?? preview.headerRow)}
                      onValueChange={(value) => {
                        const next = Number(value)
                        setHeaderRow(next)
                        void recalc({ headerRow: next })
                      }}
                    >
                      <SelectTrigger className="h-9 w-44">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="-1">Без заголовков</SelectItem>
                        {Array.from({ length: Math.min(6, preview.rows.length + 1) }).map((_, index) => (
                          <SelectItem key={index} value={String(index)}>
                            {index + 1}-я строка
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <Button
                    variant="secondary"
                    size="sm"
                    className="mb-0.5"
                    onClick={() => void recalc()}
                    disabled={isWorking}
                  >
                    {isWorking ? <Loader2 className="animate-spin" /> : <Search />}
                    Пересчитать
                  </Button>

                  {!hasNameColumn && (
                    <p className="mb-1 flex items-center gap-1.5 text-xs text-destructive">
                      <AlertTriangle className="h-4 w-4" />
                      Не выбрана колонка с названием — без неё карточки не завести
                    </p>
                  )}
                </div>

                {preview.summary.unmappedHeaders.length > 0 && (
                  <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      Не поняли колонки: <span className="font-medium text-foreground">{preview.summary.unmappedHeaders.join(", ")}</span>.
                      Назначьте их вручную выше — или оставьте «Не импортировать»: они не попадут в базу.
                    </span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 border-t pt-4">
                <Button variant="ghost" onClick={() => setStep(1)} disabled={isWorking}>
                  <ArrowLeft />
                  Назад
                </Button>
                <Button size="lg" onClick={() => setStep(3)} disabled={!hasNameColumn || !plan}>
                  Смотреть, что создастся
                  <ArrowRight />
                </Button>
              </div>
            </motion.div>
          )}

          {/* =========================================== ШАГ 3 — ИМПОРТ */}
          {step === 3 && preview && plan && !done && (
            <motion.div
              key="step-3"
              initial={{ opacity: 0, x: 32 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -32 }}
              transition={{ duration: 0.25 }}
              className="space-y-4 px-5 py-5"
            >
              {/* Режим: что делать с существующими */}
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    {
                      id: "merge" as const,
                      title: "Дополнить карточки",
                      description: "Пустые поля заполнятся из файла. Ваши данные, введённые вручную, не перезапишутся.",
                      tooltip: "Если у клиента уже записан телефон, а в файле другой — ваш телефон останется. Новые, отсутствующие поля (ИНН, адрес, отсрочка) — допишем.",
                    },
                    {
                      id: "add" as const,
                      title: "Только новых",
                      description: "Существующие карточки не трогаем: заведём только тех, кого в базе ещё нет.",
                      tooltip: "Совпавшие по названию клиенты будут пропущены целиком — как будто их в файле не было. Всё остальное импортируется.",
                    },
                  ]
                ).map((option) => {
                  const selected = mode === option.id
                  return (
                    <div
                      key={option.id}
                      role="radio"
                      tabIndex={0}
                      aria-checked={selected}
                      onClick={() => {
                        const next = option.id
                        if (next === mode) return
                        setMode(next)
                        void recalc({ mode: next })
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter" && event.key !== " ") return
                        event.preventDefault()
                        const next = option.id
                        if (next === mode) return
                        setMode(next)
                        void recalc({ mode: next })
                      }}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-left transition-colors select-none outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selected ? "border-primary/60 bg-primary/5" : "hover:border-primary/30",
                      )}
                    >
                      <span
                        className={cn(
                          "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors",
                          selected ? "border-primary bg-primary" : "border-muted-foreground/40",
                        )}
                      >
                        {selected && <span className="h-1.5 w-1.5 rounded-full bg-primary-foreground" />}
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 text-sm font-medium">
                          {option.title}
                          <Hint label={option.title}>{option.tooltip}</Hint>
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
                          {option.description}
                        </span>
                      </span>
                    </div>
                  )
                })}
              </div>

              {/* Фильтры плана */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs">
                  {(
                    [
                      ["all", `Все · ${plan.rows.length}`],
                      ["create", `Создать · ${tabCounts.create}`],
                      ["update", `Дополнить · ${tabCounts.update}`],
                      ["skip", `Пропустить · ${tabCounts.skip}`],
                    ] as Array<[ActionTab, string]>
                  ).map(([tab, label]) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setActionTab(tab)}
                      className={cn(
                        "rounded-md px-2.5 py-1.5 font-medium transition-colors",
                        actionTab === tab ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Найти клиента…"
                    className="h-8 w-44 rounded-lg border bg-background pl-8 pr-3 text-xs outline-none placeholder:text-muted-foreground focus:border-primary/50"
                  />
                </div>
              </div>

              {/* Таблица плана */}
              <div className="overflow-hidden rounded-xl border">
                <div className="max-h-64 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
                      <tr className="text-left">
                        <th className="p-2 font-medium">Строка</th>
                        <th className="p-2 font-medium">Клиент</th>
                        <th className="p-2 font-medium">Что сделаем</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPlanRows.slice(0, 300).map((row) => {
                        const previewRow = preview.rows.find((item) => item.line === row.line)
                        const name = String(previewRow?.fields.name ?? "—")
                        const issues = previewRow?.issues ?? []

                        return (
                          <tr key={row.line} className="border-t align-top">
                            <td className="p-2 tabular-nums text-muted-foreground">{row.line + 1}</td>
                            <td className="max-w-[240px] p-2">
                              <div className="truncate font-medium" title={name}>
                                {name || "—"}
                              </div>
                              {issues.map((issue, index) => (
                                <div
                                  key={index}
                                  className={cn(
                                    "text-[10.5px] leading-snug",
                                    issue.severity === "warning" ? "text-amber-600" : "text-destructive",
                                  )}
                                >
                                  {issue.message}
                                </div>
                              ))}
                            </td>
                            <td className="p-2">
                              {row.action === "create" ? (
                                <Badge className="bg-emerald-600/90 text-[10px] hover:bg-emerald-600/90">
                                  создать
                                </Badge>
                              ) : row.action === "update" ? (
                                <span className="text-muted-foreground">
                                  дополнить
                                  {row.changedFields.length > 0
                                    ? `: ${row.changedFields
                                        .map((field) => FIELD_LABELS.find((item) => item.id === field)?.label ?? field)
                                        .join(", ")}`
                                    : ""}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">пропустить</span>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                      {filteredPlanRows.length === 0 && (
                        <tr>
                          <td colSpan={3} className="p-6 text-center text-xs text-muted-foreground">
                            Под фильтр ничего не попало
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              {filteredPlanRows.length > 300 && (
                <p className="text-[10.5px] text-muted-foreground">
                  Показаны первые 300 строк из {filteredPlanRows.length} — импортированы будут все.
                </p>
              )}

              {/* Финал */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <Button variant="ghost" onClick={() => setStep(2)} disabled={isWorking}>
                  <ArrowLeft />
                  К колонкам
                </Button>
                <div className="flex items-center gap-3">
                  <div className="hidden text-right text-[11px] leading-tight text-muted-foreground sm:block">
                    <div className="font-medium text-foreground">
                      {tabCounts.create + tabCounts.update} карточек · {preview.summary.totalPhones} телефонов
                    </div>
                    <div>после импорта заказы привяжутся к клиентам по названию</div>
                  </div>
                  <Button
                    size="lg"
                    className="bg-gradient-to-r from-emerald-600 to-emerald-500 text-white hover:from-emerald-600 hover:to-emerald-600"
                    onClick={() => void handleApply()}
                    disabled={isWorking || !hasNameColumn || tabCounts.create + tabCounts.update === 0}
                  >
                    {isWorking ? <Loader2 className="animate-spin" /> : <Check />}
                    Импортировать ({tabCounts.create + tabCounts.update})
                  </Button>
                </div>
              </div>
            </motion.div>
          )}

          {/* ============================================ ГОТОВО — УСПЕХ */}
          {done && (
            <motion.div
              key="done"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="flex flex-col items-center gap-5 px-6 py-10 text-center"
            >
              <SuccessCheck />
              <div>
                <h3 className="text-xl font-semibold">База импортирована</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Карточки созданы и дополнены, телефоны на месте. Заказы привязаны к клиентам по названию.
                </p>
              </div>
              <div className="grid w-full max-w-lg grid-cols-2 gap-2 sm:grid-cols-4">
                <Widget icon={<Building2 className="h-3.5 w-3.5" />} label="Создано" value={done.created} tone="good" tooltip="Новые карточки, которых не было в базе." />
                <Widget icon={<Sparkles className="h-3.5 w-3.5" />} label="Дополнено" value={done.updated} tone="accent" tooltip="Существующие карточки, у которых дописались пустые поля." />
                <Widget icon={<Phone className="h-3.5 w-3.5" />} label="Телефонов" value={done.phones} tone="phones" tooltip="Сколько номеров всего распознано и сохранено." />
                <Widget icon={<Check className="h-3.5 w-3.5" />} label="Заказы привязаны" value={done.linkedOrders} tooltip="Заказы без карточки клиента получили её по совпадению названия." />
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" onClick={resetForNewImport}>
                  Импортировать ещё один файл
                </Button>
                <Button onClick={() => onOpenChange(false)}>Готово</Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  )
}

/** Строка «разбираем…»: появляется по очереди, с галочкой в конце. */
function AnalyzingLine({ text, index }: { text: string; index: number }) {
  const [state, setState] = useState<"waiting" | "working" | "done">("waiting")

  useEffect(() => {
    const start = 150 + index * 280
    const finish = start + 320
    const timers = [
      window.setTimeout(() => setState("working"), start),
      window.setTimeout(() => setState("done"), finish),
    ]
    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [index])

  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      {state === "done" ? (
        <Check className="h-3.5 w-3.5 text-emerald-500" />
      ) : state === "working" ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
      ) : (
        <span className="h-3.5 w-3.5 rounded-full border border-border" />
      )}
      <span className={state === "done" ? "text-foreground" : undefined}>{text}</span>
    </div>
  )
}
