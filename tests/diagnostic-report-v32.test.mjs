import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
registerHooks({
  resolve(s, c, next) {
    if (s === "@/lib/prisma") return next("data:text/javascript,export const prisma={}", c)
    return next(s, c)
  },
})
const { summarizeScan } = await import("../lib/ati/scan-diagnostics.ts")
const { routeDiagnosticReport, copyReportToClipboard } = await import("../lib/routing/diagnostic-report.ts")

test("scan summaries and copied report never include phone marker or provider text", () => {
  const marker = "+7 999 111-22-33"
  const raw = {
    success: false,
    error: `401 ${marker} secret-token клиент ООО`,
    errors: [`Клиент ${marker}`],
    found: 0,
    count: 0,
    updated: 0,
    funnel: { boardsReceived: 3, exchangeMapped: 0 },
    sourceStats: {
      boards: {
        calls: 2,
        received: 3,
        outsideRegion: 0,
        missingIdentity: 0,
        repeatedIdentity: 0,
        filtered: 1,
        selected: 2,
        written: 2,
        errorCode: marker,
        leak: marker,
      },
      exchange: {
        calls: 1,
        received: 0,
        outsideRegion: 0,
        missingIdentity: 0,
        repeatedIdentity: 0,
        filtered: 0,
        selected: 0,
        written: null,
        errorCode: "auth",
      },
    },
  }
  const summary = summarizeScan(raw, "both")
  assert.equal(summary.reason, "auth")
  assert.equal(summary.boards, 3)
  assert.equal(JSON.stringify(summary).includes(marker), false)
  const report = routeDiagnosticReport({
    buildHash: marker,
    scan: { at: marker, summary },
    build: {
      cache: 8,
      loaded: 8,
      pool: 8,
      eligible: 8,
      selected: 8,
      variants: 0,
      origin: "server",
      reasons: null,
      maxHours: 168,
      radius: 300,
      detour: 150,
      client: marker,
      error: marker,
      startCity: marker,
    },
  })
  assert.doesNotMatch(report, /999|111-22-33|secret-token|ООО/)
  assert.match(report, /официальный API: 3/)
  assert.match(report, /срок 168 ч/)
  assert.match(report, /Площадки: вызовов 2/)
  assert.match(report, /код auth/)
})

test("clipboard is invoked immediately and denial allows a manual fallback", async () => {
  let invoked = false
  const pending = copyReportToClipboard("synthetic", {
    writeText: async (text) => {
      invoked = text === "synthetic"
    },
  })
  assert.equal(invoked, true)
  assert.equal(await pending, true)
  assert.equal(
    await copyReportToClipboard("synthetic", {
      writeText: async () => {
        throw Error("denied")
      },
    }),
    false
  )
  assert.equal(await copyReportToClipboard("synthetic", undefined), false)
})
