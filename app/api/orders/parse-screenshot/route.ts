import { NextRequest, NextResponse } from "next/server"
import { requireStaffAuth } from "@/lib/api-auth"
import { buildRateLimitHeaders, recordFailureAsync, getClientIp } from "@/lib/rate-limiter"
import { parseScreenshotProviderResponse } from "@/lib/logist-mobile/screenshot-provider"

export const dynamic = "force-dynamic"

const SYSTEM_PROMPT = `Ты — парсер скриншотов грузоперевозок (в том числе карточек с биржи АТИ.СУ).
Если видны несколько карточек, извлеки данные только первой (верхней) заявки, не смешивай их.
Не угадывай значения, которые не видны. Даты погрузки и диапазоны не превращай в срок выгрузки.
Если есть разные суммы за перевозку, верни ВСЕ варианты в priceOptions с суммой и условиями; price оставь пустым. Цена за километр — не ставка перевозки.
Верни СТРОГО валидный JSON без markdown-обёртки:
{
  "routeFrom": "город погрузки (строка или пусто)",
  "routeTo": "город выгрузки (строка или пусто)",
  "distance": "расстояние в км целым числом (или пусто)",
  "cargoType": "наименование груза / тип кузова (строка или пусто)",
  "weight": "вес в кг числом (например 5000, если 5 т — переведи в 5000, или пусто)",
  "volume": "объём в м3 числом (например 32, или пусто)",
  "price": "ставка в рублях числом (например 45000, или пусто)",
  "clientName": "название фирмы / заказчика (или пусто)",
  "clientContact": "телефон или контакт (или пусто)",
  "clientContact2": "второй телефон, если указан (или пусто)",
  "requirements": "тип кузова и требования (или пусто)",
  "notes": "варианты ставок, НДС, даты и условия из объявления, без догадок (или пусто)",
  "priceOptions": [{"amount": "число рублей", "label": "сумма и условия из объявления"}]
}`

export async function POST(request: NextRequest) {
  const auth = await requireStaffAuth(request)
  if (auth.error) return auth.error

  // Вызов внешнего сервиса с деньгами за запрос — не больше 20 скриншотов
  // на сотрудника за 10 минут: квота не выгорает от одного лишнего пальца.
  const rateLimitKey = `parse-screenshot:${getClientIp(request)}:${auth.user.id}`
  // Лимитер блокирует на max-й попытке; первые 20 разрешены, 21-я отклоняется.
  const rateLimit = await recordFailureAsync(rateLimitKey, {
    max: 21,
    windowMs: 10 * 60 * 1000,
    blockMs: 10 * 60 * 1000,
  })
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { success: false, error: "Слишком много запросов на распознавание. Подождите немного." },
      { status: 429, headers: buildRateLimitHeaders(rateLimit, 20) }
    )
  }

  const maxBodyBytes = 8 * 1024 * 1024
  const length = Number(request.headers.get("content-length"))
  if (Number.isFinite(length) && length > maxBodyBytes)
    return NextResponse.json({ success: false, error: "Изображение слишком большое" }, { status: 413 })
  let body: { imageDataUrl?: string }
  try {
    const reader = request.body?.getReader()
    if (!reader) throw new Error("empty")
    const chunks: Uint8Array[] = []
    let size = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBodyBytes) {
        await reader.cancel()
        return NextResponse.json({ success: false, error: "Изображение слишком большое" }, { status: 413 })
      }
      chunks.push(value)
    }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    body = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return NextResponse.json({ success: false, error: "Некорректный JSON" }, { status: 400 })
  }

  const imageDataUrl = typeof body?.imageDataUrl === "string" ? body.imageDataUrl.trim() : ""
  if (!/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(imageDataUrl)) {
    return NextResponse.json({ success: false, error: "Передайте изображение (data:image/...)" }, { status: 400 })
  }

  const apiKey = process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY
  if (!apiKey) {
    const ocrKey = process.env.OCR_SPACE_API_KEY?.trim()
    if (!ocrKey) {
      // Ни одного своего ключа не задано — внешнее распознавание отключено.
      // Скриншоты с данными клиентов никуда не отправляются.
      return NextResponse.json(
        {
          success: false,
          code: "needs_ai_key",
          error: "Распознавание скриншотов не настроено. Заполните поля по скриншоту вручную.",
        },
        { status: 503 }
      )
    }
    try {
      const fd = new FormData()
      fd.append("base64Image", imageDataUrl)
      fd.append("language", "rus")
      fd.append("OCREngine", "2")
      fd.append("isTable", "true")
      const ocrRes = await fetch("https://api.ocr.space/parse/image", {
        method: "POST",
        signal: AbortSignal.timeout(20000),
        headers: { apikey: ocrKey },
        body: fd,
      })
      const ocrJson = await ocrRes.json()
      const rawText = ocrJson?.ParsedResults?.[0]?.ParsedText
      if (rawText && typeof rawText === "string" && rawText.trim()) {
        return NextResponse.json({ success: true, rawText: rawText.trim() })
      }
    } catch {
      // fallback to client OCR
    }
    return NextResponse.json(
      {
        success: false,
        code: "needs_ai_key",
        error: "Распознавание скриншотов временно перегружено.",
      },
      { status: 503 }
    )
  }

  const isOpenRouter = !process.env.OPENAI_API_KEY && Boolean(process.env.OPENROUTER_API_KEY)
  const endpoint = isOpenRouter
    ? "https://openrouter.ai/api/v1/chat/completions"
    : "https://api.openai.com/v1/chat/completions"
  const model = isOpenRouter ? "openai/gpt-4o-mini" : "gpt-4o-mini"

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(20000),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 500,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              { type: "text", text: "Распознай данные груза со скриншота:" },
              { type: "image_url", image_url: { url: imageDataUrl } },
            ],
          },
        ],
      }),
    })

    if (!res.ok) {
      const txt = await res.text().catch(() => "")
      return NextResponse.json(
        { success: false, error: `Ошибка сервиса распознавания (${res.status}): ${txt.slice(0, 120)}` },
        { status: 502 }
      )
    }

    const data = await res.json()
    const raw = String(data?.choices?.[0]?.message?.content ?? "").trim()
    const parsed = parseScreenshotProviderResponse(raw)

    const options =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>).priceOptions
        : undefined
    return NextResponse.json({ success: true, fields: parsed, priceOptions: options })
  } catch (error) {
    console.error("[parse-screenshot] не удалось распознать скриншот:", error)
    return NextResponse.json({ success: false, error: "Не удалось распознать скриншот" }, { status: 500 })
  }
}
