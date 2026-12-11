import os from "node:os"
import path from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { ocrCacheDir } from "@/lib/ocr/recognize"

afterEach(() => vi.unstubAllEnvs())
it("на Vercel языковой кэш по умолчанию находится в доступной для записи временной папке", () => {
  vi.stubEnv("OCR_CACHE_DIR", "")
  vi.stubEnv("VERCEL", "1")
  expect(ocrCacheDir()).toBe(path.join(os.tmpdir(), "loginex-ocr-cache"))
  vi.stubEnv("OCR_CACHE_DIR", "/custom/ocr")
  expect(ocrCacheDir()).toBe("/custom/ocr")
})
