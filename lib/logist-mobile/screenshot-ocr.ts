/** Ограничивает даже зависшую задачу и передаёт отмену её ресурсам. */
export async function runWithDeadline<T>(
  task: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parent?: AbortSignal
): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => {
      controller.abort()
      reject(new Error("Распознавание отменено"))
    }
    if (parent?.aborted) onAbort()
    else parent?.addEventListener("abort", onAbort, { once: true })
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error("Распознавание заняло слишком много времени"))
    }, timeoutMs)
  })
  try {
    if (parent?.aborted) return await aborted
    return await Promise.race([task(controller.signal), aborted])
  } finally {
    if (timer) clearTimeout(timer)
    if (onAbort) parent?.removeEventListener("abort", onAbort)
  }
}

/** Изображение обрабатывается в браузере; библиотека и языковая модель загружаются из сети. */
export async function recognizeInBrowser(
  image: string,
  signal: AbortSignal,
  onProgress: (message: string) => void
): Promise<string> {
  const { createWorker } = await import("tesseract.js")
  if (signal.aborted) throw new Error("Распознавание отменено")
  onProgress("Загружаем распознаватель и языковые модели…")
  const worker = await createWorker("rus+eng", undefined, {
    logger: (event) => {
      if (!signal.aborted && event.status === "recognizing text") {
        onProgress(`Читаем текст: ${Math.round(event.progress * 100)}%`)
      }
    },
  })
  if (signal.aborted) {
    await worker.terminate()
    throw new Error("Распознавание отменено")
  }
  const stop = () => void worker.terminate().catch(() => {})
  signal.addEventListener("abort", stop, { once: true })
  try {
    const result = await worker.recognize(image)
    return result.data.text
  } finally {
    signal.removeEventListener("abort", stop)
    if (!signal.aborted) await worker.terminate()
  }
}
