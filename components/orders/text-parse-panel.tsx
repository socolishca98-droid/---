"use client"

// components/orders/text-parse-panel.tsx
//
// «Разобрать текст» — заказ из текста заявки (письма, сообщения клиента).
//
// Как это работает и почему так:
//   * разбор детерминированный (правила и регулярные выражения), без внешних
//     ИИ-сервисов: результат предсказуем, ничего не уходит на сторону, и его
//     можно проверить глазами;
//   * разбор НИЧЕГО не создаёт сам — это совет: поля показываются рядом с
//     исходным текстом, их можно поправить руками;
//   * заказ создаётся только по явному нажатию «Создать заказ» (этап
//     «Согласование» — цена ещё не согласована) и открывается его карточка;
//   * чего в тексте не нашлось, видно списком: сервис не выдумывает города,
//     вес и телефоны.

import { useMemo, useState } from "react"
import { toast } from "sonner"
import { AlertTriangle, ArrowRight, Bot, CheckCircle2, Loader2, Wand2 } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { parseOrderText, type ParsedFields } from "@/lib/orders/parse-request-text"

const EXAMPLE_TEXT = `Звонили из «Север-Строй», срочно нужно перевезти
12 тонн пиломатериалов из Ярославля в Москву до пятницы.
Машина нужна тент. Обещают 60 тысяч, контакт Сергей +7 910 123-45-67`

export function TextParsePanel() {
  const [text, setText] = useState("")
  const [fields, setFields] = useState<ParsedFields | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])
  const [parsed, setParsed] = useState(false)
  const [pickedClientId, setPickedClientId] = useState<string | null>(null)
  const [candidate, setCandidate] = useState<{
    id: string
    name: string
    phone: string | null
    inn: string | null
  } | null>(null)

  const distanceHint = useMemo(() => {
    if (!fields?.routeFrom || !fields?.routeTo) return null
    if (fields.distance) return null
    return "Расстояние не распознано — можно указать вручную, оно понадобится для расчёта цены за км"
  }, [fields])

  const set = <K extends keyof ParsedFields>(key: K, value: ParsedFields[K]) =>
    setFields((prev) => (prev ? { ...prev, [key]: value } : prev))

  const handleParse = () => {
    if (text.trim().length < 10) {
      toast.error("Вставьте текст заявки — например, письмо от клиента")
      return
    }
    const result = parseOrderText(text)
    setFields(result.fields)
    setPickedClientId(null)
    setCandidate(null)
    setWarnings(result.warnings)
    setParsed(true)
  }

  const [creating, setCreating] = useState(false)

  const handleCreate = async () => {
    if (!fields) return
    if (!fields.routeFrom.trim() || !fields.routeTo.trim()) {
      toast.error("Нужны города отправления и назначения")
      return
    }

    setCreating(true)
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: "manual",
          routeFrom: fields.routeFrom.trim(),
          routeTo: fields.routeTo.trim(),
          distance: fields.distance ? Number(fields.distance) : 0,
          weight: fields.weight ? Number(fields.weight) : 0,
          volume: fields.volume ? Number(fields.volume) : undefined,
          cargoType: fields.cargoType.trim() || "Груз",
          price: fields.price ? Number(fields.price) : 0,
          clientName: fields.clientName.trim() || undefined,
          clientId: pickedClientId || undefined,
          clientContact: fields.clientContact.trim() || undefined,
          deadline: fields.deadline ? new Date(fields.deadline).toISOString() : undefined,
        }),
      })
      const data = await response.json()
      if (!response.ok || !data.success) {
        if (data.code === "client_selection_required" && data.client) setCandidate(data.client)
        toast.error(data.error || "Не удалось создать заказ")
        return
      }

      if (data.warning) toast.warning(data.warning)
      const order = data.order
      toast.success("Заказ разборчив: карточка уже в песочнице", {
        description: "Груз, маршрут и вес встали в нужные поля — проверьте и планируйте рейс",
      })
      // Карточка появляется прямо в песочнице заказов: песочница слушает
      // событие и кладёт заказ на активный лист, страница переключает вкладку
      window.dispatchEvent(
        new CustomEvent("tms:sandbox-add-order", {
          detail: {
            orderId: order?.id,
            routeFrom: fields.routeFrom.trim(),
            routeTo: fields.routeTo.trim(),
            distance: fields.distance ? Number(fields.distance) : 0,
            cargo: fields.cargoType.trim() || "Груз",
            weight: fields.weight ? Number(fields.weight) : 0,
            volume: fields.volume ? Number(fields.volume) : undefined,
            price: fields.price ? Number(fields.price) : 0,
            clientCompany: fields.clientName.trim() || undefined,
            clientPhone: fields.clientContact.trim() || undefined,
            loadingDate: fields.deadline ? fields.deadline.slice(0, 10) : undefined,
            status: "negotiation",
          },
        })
      )
      window.dispatchEvent(new CustomEvent("tms:orders-tab", { detail: "orders" }))
    } catch {
      toast.error("Ошибка связи с сервером")
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="space-y-4">
      <Card className="border-l-4 border-l-primary">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Wand2 className="h-4 w-4 text-primary" />
            Заказ из текста заявки
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Вставьте текст письма или сообщения клиента. Разбор идёт по правилам — без внешних сервисов: система только{" "}
            <strong>предлагает</strong> поля, заказ создаётся по кнопке и всегда начинается с этапа «Согласование».
          </p>
          <Textarea
            rows={9}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={EXAMPLE_TEXT}
          />
          <div className="flex flex-wrap gap-2">
            <Button onClick={handleParse} disabled={creating}>
              <Wand2 className="h-4 w-4 mr-2" />
              Разобрать текст
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setText(EXAMPLE_TEXT)
                setFields(null)
                setWarnings([])
                setParsed(false)
              }}
              disabled={creating}
            >
              Вставить пример
            </Button>
          </div>
        </CardContent>
      </Card>

      {parsed && fields && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Bot className="h-4 w-4 text-primary" />
              Что удалось понять
              <Badge variant="outline" className="ml-1">
                проверьте и поправьте
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ["routeFrom", "Откуда"],
                  ["routeTo", "Куда"],
                  ["cargoType", "Груз"],
                  ["weight", "Вес, кг"],
                  ["volume", "Объём, м³"],
                  ["price", "Цена, ₽"],
                  ["distance", "Расстояние, км"],
                  ["clientName", "Контактное лицо"],
                  ["clientContact", "Телефон"],
                  ["requirements", "Требования"],
                ] as [keyof ParsedFields, string][]
              ).map(([key, label]) => (
                <div key={key} className="space-y-1.5">
                  <Label htmlFor={`parse-${key}`}>{label}</Label>
                  <Input
                    id={`parse-${key}`}
                    value={fields[key]}
                    onChange={(event) => {
                      if (key === "clientName") {
                        setPickedClientId(null)
                        setCandidate(null)
                      }
                      set(key, event.target.value)
                    }}
                    placeholder="—"
                  />
                </div>
              ))}
              <div className="space-y-1.5">
                <Label htmlFor="parse-deadline">Срок (дата и время)</Label>
                <Input
                  id="parse-deadline"
                  type="datetime-local"
                  value={fields.deadline.slice(0, 16)}
                  onChange={(event) => set("deadline", event.target.value)}
                />
              </div>
            </div>

            {(warnings.length > 0 || distanceHint) && (
              <div className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
                {warnings.map((warning) => (
                  <div key={warning} className="flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 mt-0.5 flex-shrink-0" />
                    {warning}
                  </div>
                ))}
                {distanceHint && (
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 mt-0.5 flex-shrink-0" />
                    {distanceHint}
                  </div>
                )}
              </div>
            )}

            {candidate ? (
              <div className="rounded-lg border border-amber-400 p-3 text-sm">
                Найден похожий клиент: {candidate.name} {candidate.inn ? `· ИНН ${candidate.inn}` : ""}{" "}
                {candidate.phone ? `· ${candidate.phone}` : ""}. Проверьте, что это тот же клиент, и выберите карточку
                либо уточните имя.
                <Button
                  type="button"
                  variant="outline"
                  className="ml-2"
                  onClick={() => {
                    set("clientName", candidate.name)
                    setPickedClientId(candidate.id)
                    setCandidate(null)
                  }}
                >
                  Выбрать клиента
                </Button>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={() => void handleCreate()} disabled={creating}>
                {creating ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 mr-2" />
                )}
                В песочницу на планирование
              </Button>
              <span className="text-xs text-muted-foreground flex items-center gap-1">
                заказ появится на этапе «Согласование»
                <ArrowRight className="h-3 w-3" />
                дальше переговоры и торг по цене
              </span>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

export default TextParsePanel
