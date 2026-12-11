import { NextRequest, NextResponse } from "next/server"
import sharp from "sharp"
import { requireAnySession } from "@/lib/auth/session"
import { requireOrganization } from "@/lib/org"
import { buildRateLimitHeaders, recordFailureAsync } from "@/lib/rate-limiter"
import { recognizeImage } from "@/lib/ocr/recognize"
import { parseDocument } from "@/lib/ocr/parse"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"
const MAX_BYTES = 4 * 1024 * 1024
const MAX_PIXELS = 25_000_000
const TYPES = new Set(["image/jpeg", "image/png", "image/webp"])

/** OCR только предлагает поля. Файл и его текст не сохраняются и не отправляются сторонним сервисам. */
export async function POST(request: NextRequest) {
  const auth = await requireAnySession(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  const rate = await recordFailureAsync(`vehicle-receipt:${org.organizationId}:${org.userId}`, {
    max: 11,
    windowMs: 10 * 60_000,
    blockMs: 10 * 60_000,
  })
  if (!rate.allowed)
    return NextResponse.json(
      { success: false, error: "Слишком много попыток. Попробуйте через несколько минут или введите расход вручную." },
      { status: 429, headers: buildRateLimitHeaders(rate, 10) }
    )
  const contentType = request.headers.get("content-type")?.split(";")[0].toLowerCase() || ""
  if (!TYPES.has(contentType))
    return NextResponse.json({ success: false, error: "Нужно фото JPEG, PNG или WebP." }, { status: 415 })
  const length = Number(request.headers.get("content-length"))
  if (Number.isFinite(length) && length > MAX_BYTES)
    return NextResponse.json({ success: false, error: "Фото больше 4 МБ." }, { status: 413 })
  const reader = request.body?.getReader()
  if (!reader) return NextResponse.json({ success: false, error: "Фото не передано." }, { status: 400 })
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_BYTES) {
        await reader.cancel().catch(() => {})
        return NextResponse.json({ success: false, error: "Фото больше 4 МБ." }, { status: 413 })
      }
      chunks.push(value)
    }
  } catch {
    return NextResponse.json({ success: false, error: "Не удалось прочитать фото." }, { status: 400 })
  }
  if (!size) return NextResponse.json({ success: false, error: "Фото не передано." }, { status: 400 })
  let image: Buffer
  try {
    const source = Buffer.concat(
      chunks.map((chunk) => Buffer.from(chunk)),
      size
    )
    const metadata = await sharp(source, { limitInputPixels: MAX_PIXELS, failOn: "error" }).metadata()
    const formats: Record<string, string> = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" }
    if (
      metadata.format !== formats[contentType] ||
      !metadata.width ||
      !metadata.height ||
      metadata.width * metadata.height > MAX_PIXELS ||
      (metadata.pages ?? 1) !== 1
    )
      throw new Error("invalid image")
    image = await sharp(source, { limitInputPixels: MAX_PIXELS, failOn: "error" })
      .rotate()
      .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .png()
      .toBuffer()
  } catch {
    return NextResponse.json(
      { success: false, error: "Фото повреждено или его размер слишком велик. Выберите другое изображение." },
      { status: 400 }
    )
  }
  try {
    const ocr = await recognizeImage(image)
    if (ocr.failed)
      return NextResponse.json(
        { success: false, error: "Распознавание недоступно. Введите данные вручную." },
        { status: 503 }
      )
    const parsed = parseDocument(ocr.text, "receipt")
    if (parsed.kind !== "receipt") throw new Error("invalid parser response")
    return NextResponse.json(
      {
        success: true,
        receipt: { total: parsed.total, date: parsed.date, vendor: parsed.vendor, warnings: parsed.warnings },
        message: "Проверьте данные перед сохранением. Фото не сохраняется.",
      },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch {
    return NextResponse.json(
      { success: false, error: "Не удалось распознать чек. Введите данные вручную." },
      { status: 503 }
    )
  }
}
