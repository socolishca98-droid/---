import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
const { isFresh } = await import("../lib/logist-mobile/route-builder.ts")
const { fromAtiCache } = await import("../lib/routing/availability-adapters.ts")
const { assessLoadAvailability: assess } = await import("../lib/routing/load-availability.ts")
const { classifyCandidate } = await import("../lib/routing/candidate-classifier.ts")
const run = (tz, reverse = false) =>
  execFileSync(
    process.execPath,
    ["--import", "./tests/support/node-typescript-offline-111.mjs", "tests/availability-market-13a1.mjs"],
    { encoding: "utf8", env: { ...process.env, TZ: tz, MARKET_REVERSE: reverse ? "1" : "0", NODE_NO_WARNINGS: "1" } }
  )
const utc = run("UTC"),
  data = JSON.parse(utc)
test("1000 independent external and 100 independent own synthetic records; control subset", () =>
  assert.deepEqual(data.counts, { external: 1000, own: 100, cleanExternal: 200, cleanOwn: 20 }))
test("every view partitions its candidate groups", () => {
  for (const r of Object.values(data.summaries))
    assert.equal(r.standard + r.conditional + r.recheck + r.excluded + r.invalid, r.count)
})
test("order permutation does not change deterministic results or batches", () => assert.equal(run("UTC", true), utc))
test("all model/classifier result counts are timezone independent; legacy isFresh may differ", () => {
  const keep = (x) =>
    Object.fromEntries(
      Object.entries(x.summaries).map(([k, r]) => [
        k,
        [r.count, r.automatic, r.standard, r.conditional, r.recheck, r.excluded, r.invalid, JSON.stringify(r.reasons)],
      ])
    )
  for (const z of ["Europe/Moscow", "Asia/Yekaterinburg", "Asia/Vladivostok"])
    assert.deepEqual(keep(JSON.parse(run(z))), keep(data))
})
test("phone and price do not affect assessment, linked cache never becomes a free candidate", () => {
  const row = { id: "c", atiLoadId: "e", status: "imported", loadingDate: null, scannedAt: null, expiresAt: null }
  const input = fromAtiCache(row, { linkedOrder: "present" })
  const ctx = { now: "2026-10-22T12:55:00.000Z" }
  const a = assess(input, ctx)
  for (const extra of [{ price: 0 }, { phone: null }, { price: 999, phone: "fake" }])
    assert.deepEqual(assess({ ...input, ...extra }, ctx), a)
  assert.equal(
    classifyCandidate(a, { access: "allowed", demo: "no", excludedLocally: false, logistRejected: false }).kind,
    "EXCLUDED"
  )
})
test("local strings can change legacy isFresh by process timezone", () => {
  const z = ["UTC", "Europe/Moscow", "Asia/Yekaterinburg", "Asia/Vladivostok"].map(
    (k) => JSON.parse(run(k)).summaries["all|none|P1|external"].isFresh
  )
  assert.ok(new Set(z).size > 1, JSON.stringify(z))
})
