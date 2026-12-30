// Sequential node:test files; no build, SQL suites or real network/DB.
import fs from "node:fs"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath, pathToFileURL } from "node:url"

// The 2026-12 synthetic discovery measurement was 75 s for 62 plans (71 s
// in planVehicle); 90 s previously timed out under contention. Give this
// single heavy fixture room without relaxing every other file's 90 s budget.
export const DEFAULT_TEST_TIMEOUT_MS = 90_000
export const DISCOVERY_CHAIN_TIMEOUT_MS = 300_000
export const DB_SQL_EXCLUDED = new Set([
  "db-backup-integration.test.mjs",
  "db-backup.test.mjs",
  "payment-ledger-adapter.test.mjs",
  "payment-ledger-schema.test.mjs",
  "payment-ledger-service.test.mjs",
  "route-crew-postgres.test.mjs",
  "route-preparation-postgres.test.mjs",
])
export function timeoutFor(filename) {
  return path.basename(filename) === "discovery-abc-chain.test.mjs"
    ? DISCOVERY_CHAIN_TIMEOUT_MS
    : DEFAULT_TEST_TIMEOUT_MS
}
async function runFile(file, output, root) {
  const env = {
    ...process.env,
    TZ: "UTC",
    NODE_NO_WARNINGS: "1",
    OSRM_PUBLIC: "off",
    NODE_OPTIONS: `--require=${path.join(root, "tests/support/offline-network-guard.cjs")} --import=${path.join(root, "tests/support/node-typescript-offline-111.mjs")}`,
  }
  for (const key of ["DATABASE_URL", "DIRECT_URL", "POSTGRES_URL", "OSRM_URL", "OSRM_FALLBACK_URLS"]) delete env[key]
  return await new Promise((resolve, reject) => {
    const flags = ["payment-ledger-overview.test.mjs", "payment-ledger.test.mjs"].includes(path.basename(file))
      ? ["--experimental-transform-types"]
      : []
    const out = fs.createWriteStream(output),
      child = spawn(process.execPath, [...flags, "--test", file], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] })
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill("SIGKILL")
    }, timeoutFor(file))
    child.stdout.pipe(out, { end: false })
    child.stderr.pipe(out, { end: false })
    child.on("error", (err) => {
      clearTimeout(timer)
      out.end()
      reject(err)
    })
    child.on("close", (code, signal) => {
      clearTimeout(timer)
      out.end()
      resolve({ code, signal, timedOut })
    })
  })
}
export async function runNodeSuite(root) {
  const dir = path.join(root, "tests"),
    logs = path.join(root, "artifacts/final-node")
  fs.mkdirSync(logs, { recursive: true })
  fs.mkdirSync(path.join(root, "artifacts/stage-1.3b"), { recursive: true })
  const files = fs
    .readdirSync(dir)
    .filter((x) => x.endsWith(".test.mjs"))
    .sort()
  let pass = 0,
    fail = 0,
    skipped = 0
  for (const file of files) {
    if (DB_SQL_EXCLUDED.has(file)) {
      skipped++
      console.log(`SKIP ${file} (DB/SQL)`)
      continue
    }
    const result = await runFile(path.join(dir, file), path.join(logs, file + ".log"), root)
    if (result.code === 0 && !result.timedOut) pass++
    else {
      fail++
      console.log(`FAIL ${file}${result.timedOut ? " (timeout)" : ""}`)
    }
  }
  console.log(`FILES pass=${pass} fail=${fail} skipped=${skipped}`)
  return { pass, fail, skipped }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
  const result = await runNodeSuite(root)
  process.exitCode = result.fail ? 1 : 0
}
