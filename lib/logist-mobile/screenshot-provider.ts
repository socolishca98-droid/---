/** Иногда сервис оборачивает JSON в Markdown, даже когда просили без него. */
export function parseScreenshotProviderResponse(content: string): unknown {
  const trimmed = content.trim()
  const json = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "")
  return JSON.parse(json)
}
