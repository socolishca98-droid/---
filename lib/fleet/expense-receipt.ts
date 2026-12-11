import "server-only"
import { createHash } from "node:crypto"
import sharp from "sharp"
import { NextRequest, NextResponse } from "next/server"

export const RECEIPT_MAX_BYTES = 2 * 1024 * 1024
const MAX_REQUEST_BYTES = 3 * 1024 * 1024
const MAX_PIXELS = 25_000_000

/** Сначала ограничиваем поток, даже если content-length не передан. */
export async function readExpenseBody(
  request: NextRequest
): Promise<{ body: unknown; response?: never } | { response: NextResponse; body?: never }> {
  const length = Number(request.headers.get("content-length"))
  if (Number.isFinite(length) && length > MAX_REQUEST_BYTES)
    return { response: NextResponse.json({ success: false, error: "Расход с фото слишком большой" }, { status: 413 }) }
  const reader = request.body?.getReader()
  if (!reader) return { response: NextResponse.json({ success: false, error: "Некорректные данные" }, { status: 400 }) }
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_REQUEST_BYTES) {
        await reader.cancel().catch(() => {})
        return {
          response: NextResponse.json({ success: false, error: "Расход с фото слишком большой" }, { status: 413 }),
        }
      }
      chunks.push(value)
    }
    return {
      body: JSON.parse(
        Buffer.concat(
          chunks.map((chunk) => Buffer.from(chunk)),
          size
        ).toString("utf8")
      ),
    }
  } catch {
    return { response: NextResponse.json({ success: false, error: "Некорректные данные" }, { status: 400 }) }
  }
}

/** Проверяет и нормализует фото; EXIF, включая геоданные, не сохраняется. */
export async function prepareReceipt(input: unknown): Promise<{ bytes: Buffer; mime: string; hash: string } | null> {
  if (input === null || input === undefined) return null
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Некорректный файл чека")
  const { mime, data, ...unknown } = input as Record<string, unknown>
  if (Object.keys(unknown).length || typeof mime !== "string" || typeof data !== "string")
    throw new Error("Некорректный файл чека")
  const formats: Record<string, string> = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" }
  if (
    !Object.hasOwn(formats, mime) ||
    data.length > Math.ceil(RECEIPT_MAX_BYTES / 3) * 4 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)
  )
    throw new Error("Нужно фото JPEG, PNG или WebP до 2 МБ")
  const source = Buffer.from(data, "base64")
  if (!source.length || source.length > RECEIPT_MAX_BYTES || source.toString("base64") !== data)
    throw new Error("Нужно фото JPEG, PNG или WebP до 2 МБ")
  try {
    const metadata = await sharp(source, { limitInputPixels: MAX_PIXELS, failOn: "error" }).metadata()
    if (
      metadata.format !== formats[mime] ||
      !metadata.width ||
      !metadata.height ||
      metadata.width * metadata.height > MAX_PIXELS ||
      (metadata.pages ?? 1) !== 1
    )
      throw new Error("invalid")
    const bytes = await sharp(source, { limitInputPixels: MAX_PIXELS, failOn: "error" })
      .rotate()
      .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 82 })
      .toBuffer()
    if (bytes.length > RECEIPT_MAX_BYTES) throw new Error("too large")
    return { bytes, mime: "image/jpeg", hash: createHash("sha256").update(bytes).digest("hex") }
  } catch {
    throw new Error("Не удалось обработать фото чека: выберите другое изображение до 2 МБ")
  }
}

/** Никогда не возвращаем бинарное содержимое в списке или ответе записи. */
export const EXPENSE_FIELDS = {
  id: true,
  organizationId: true,
  vehicleId: true,
  type: true,
  amount: true,
  spentAt: true,
  note: true,
  createdById: true,
  clientId: true,
  voidedAt: true,
  voidedById: true,
  voidReason: true,
  createdAt: true,
  receiptMime: true,
  receiptHash: true,
} as const
export function expenseForResponse<T extends { receiptMime?: string | null; receiptHash?: string | null }>(row: T) {
  const { receiptMime, receiptHash: _receiptHash, ...rest } = row
  return { ...rest, hasReceipt: Boolean(receiptMime) }
}
