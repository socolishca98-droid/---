import { prisma } from "@/lib/prisma"

const ACTION = "ati_scan_result_v32"
export type SourceStats = {
  calls: number | null
  received: number | null
  outsideRegion: number | null
  missingIdentity: number | null
  repeatedIdentity: number | null
  filtered: number | null
  selected: number | null
  written: number | null
  errorCode:
    "auth" | "rate" | "captcha" | "cooldown" | "disabled" | "other" | "http_401" | "http_403" | "http_429" | null
}
export type ScanSummary = {
  status: "complete" | "partial" | "failed"
  source: "boards" | "exchange" | "both"
  boards: number | null
  exchange: number | null
  boardsState: "responded" | "unavailable" | "not_checked" | "unknown"
  exchangeState: "responded" | "unavailable" | "not_checked" | "unknown"
  received: number | null
  added: number | null
  updated: number | null
  reason: "auth" | "rate" | "captcha" | "disabled" | "other" | null
  sourceStats?: { boards: SourceStats; exchange: SourceStats }
}
const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null

function safeSourceStats(value: unknown): ScanSummary["sourceStats"] {
  if (!value || typeof value !== "object") return undefined
  const record = value as Record<string, unknown>
  function read(raw: unknown): SourceStats | null {
    if (!raw || typeof raw !== "object") return null
    const r = raw as Record<string, unknown>
    const errorCode = [
      "auth",
      "rate",
      "captcha",
      "cooldown",
      "disabled",
      "other",
      "http_401",
      "http_403",
      "http_429",
    ].includes(String(r.errorCode))
      ? (r.errorCode as SourceStats["errorCode"])
      : null
    return {
      calls: count(r.calls),
      received: count(r.received),
      outsideRegion: count(r.outsideRegion),
      missingIdentity: count(r.missingIdentity),
      repeatedIdentity: count(r.repeatedIdentity),
      filtered: count(r.filtered),
      selected: count(r.selected),
      written: count(r.written),
      errorCode,
    }
  }
  const boards = read(record.boards),
    exchange = read(record.exchange)
  return boards && exchange ? { boards, exchange } : undefined
}

/** Never persist provider payloads, contacts, user-provided text or credentials. */
export function summarizeScan(result: Record<string, unknown>, source: ScanSummary["source"]): ScanSummary {
  const funnel = result.funnel && typeof result.funnel === "object" ? (result.funnel as Record<string, unknown>) : {}
  const bySource =
    result.bySource && typeof result.bySource === "object" ? (result.bySource as Record<string, unknown>) : {}
  const errorText = [result.error, ...(Array.isArray(result.errors) ? result.errors : [])]
    .filter((v): v is string => typeof v === "string")
    .join(" ")
    .toLowerCase()
  const reason =
    result.exchangeDisabled === true
      ? "disabled"
      : /429|ограничил запрос/.test(errorText)
        ? "rate"
        : /капч|captcha|проверку/.test(errorText)
          ? "captcha"
          : /401|403|отклонил доступ|токен/.test(errorText)
            ? "auth"
            : /отключ[её]н/.test(errorText)
              ? "disabled"
              : errorText || result.success === false
                ? "other"
                : null
  const completeness =
    result.completeness && typeof result.completeness === "object"
      ? (result.completeness as Record<string, unknown>)
      : {}
  const boards =
    count(funnel.boardsReceived) ?? count(bySource.boards) ?? (source === "boards" ? count(result.found) : null)
  const exchange =
    count(funnel.exchangeMapped) ?? count(bySource.exchange) ?? (source === "exchange" ? count(result.found) : null)
  return {
    status: result.success !== true ? "failed" : result.partial === true ? "partial" : "complete",
    source,
    boards: completeness.boards === "unavailable" ? null : boards,
    exchange: completeness.exchange === "unavailable" || completeness.exchange === "disabled" ? null : exchange,
    boardsState:
      source === "exchange"
        ? "not_checked"
        : completeness.boards === "unavailable"
          ? "unavailable"
          : boards !== null
            ? "responded"
            : "unknown",
    exchangeState:
      source === "boards"
        ? "not_checked"
        : completeness.exchange === "unavailable" || completeness.exchange === "disabled"
          ? "unavailable"
          : exchange !== null
            ? "responded"
            : "unknown",
    received: count(result.found),
    added: count(result.count),
    updated: count(result.updated),
    reason,
    ...(safeSourceStats(result.sourceStats) ? { sourceStats: safeSourceStats(result.sourceStats) } : {}),
  }
}
export async function saveScanSummary(organizationId: string, summary: ScanSummary): Promise<boolean> {
  try {
    await prisma.auditLog.create({
      data: {
        organizationId,
        actorId: "system",
        action: ACTION,
        targetType: "ati_scan",
        metadata: JSON.stringify(summary),
      },
    })
    return true
  } catch {
    return false
  }
}
export async function lastScanSummary(organizationId: string): Promise<{ at: string; summary: ScanSummary } | null> {
  const row = await prisma.auditLog.findFirst({
    where: { organizationId, action: ACTION },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, metadata: true },
  })
  if (!row?.metadata) return null
  try {
    const value = JSON.parse(row.metadata) as Record<string, unknown>
    if (
      !["boards", "exchange", "both"].includes(String(value.source)) ||
      !["complete", "partial", "failed"].includes(String(value.status))
    )
      return null
    const reason = ["auth", "rate", "captcha", "disabled", "other"].includes(String(value.reason))
      ? (value.reason as ScanSummary["reason"])
      : null
    return {
      at: row.createdAt.toISOString(),
      summary: {
        source: value.source as ScanSummary["source"],
        status: value.status as ScanSummary["status"],
        boards: count(value.boards),
        exchange: count(value.exchange),
        boardsState: ["responded", "unavailable", "not_checked", "unknown"].includes(String(value.boardsState))
          ? (value.boardsState as ScanSummary["boardsState"])
          : "unknown",
        exchangeState: ["responded", "unavailable", "not_checked", "unknown"].includes(String(value.exchangeState))
          ? (value.exchangeState as ScanSummary["exchangeState"])
          : "unknown",
        received: count(value.received),
        added: count(value.added),
        updated: count(value.updated),
        reason,
        ...(safeSourceStats(value.sourceStats) ? { sourceStats: safeSourceStats(value.sourceStats) } : {}),
      },
    }
  } catch {
    return null
  }
}
