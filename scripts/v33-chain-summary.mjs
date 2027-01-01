// Summarise only allowlisted test names and line numbers, never raw errors,
// payloads, credentials, database URLs, or logs from the runner.
import { readFileSync } from "node:fs"
const file = process.argv[2],
  exit = Number(process.argv[3])
const allowed = new Map([
  ["button POST → both simulated sources → cache → route", "manual-refresh"],
  ["scheduled boards endpoint → cache → route; no scheduled webapi expansion", "scheduled-boards"],
])
let failed = exit !== 0
try {
  const report = JSON.parse(readFileSync(file, "utf8"))
  let count = 0
  for (const suite of report.testResults ?? []) {
    for (const item of suite.assertionResults ?? []) {
      const name = allowed.get(item.title)
      if (!name) continue
      count++
      if (item.status === "passed") console.log(`v33 ${name}: PASS`)
      else {
        failed = true
        const text = (item.failureMessages ?? []).join("\n")
        const line = /v33-postgres-chain\.test\.ts:(\d+):\d+/.exec(text)?.[1]
        const kind = /AssertionError/.test(text) ? "assertion" : /Error/.test(text) ? "error" : "not passed"
        console.log(
          `::error file=__tests__/v33-postgres-chain.test.ts${line ? `,line=${line}` : ""}::v33 ${name}: ${kind}`
        )
      }
    }
  }
  if (count !== allowed.size) {
    failed = true
    console.log(`::error::v33 test report incomplete: ${count}/${allowed.size}`)
  }
} catch {
  failed = true
  console.log("::error::v33 test report unavailable")
}
if (failed) {
  console.log("::error::v33 PostgreSQL chain failed or incomplete")
  process.exitCode = 1
}
