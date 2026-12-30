// Run from the baseline checkout, using only this harness and current network guards.
import { readdirSync, writeFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
const root = process.cwd(),
  harness = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const excluded = new Set([
  "db-backup-integration.test.mjs",
  "db-backup.test.mjs",
  "payment-ledger-adapter.test.mjs",
  "payment-ledger-schema.test.mjs",
  "payment-ledger-service.test.mjs",
  "route-crew-postgres.test.mjs",
  "route-preparation-postgres.test.mjs",
])
const baseEnv = {
  ...process.env,
  NODE_ENV: "test",
  OSRM_PUBLIC: "off",
  ATI_BOARDS_OBSERVATIONS: "0",
  TZ: "UTC",
  NODE_NO_WARNINGS: "1",
}
for (const k of Object.keys(baseEnv))
  if (
    /ATI|OSRM|PAYMENT|LEDGER|DEPLOY|TOKEN|SECRET|PASSWORD|PASSWD|API.?KEY|PRIVATE.?KEY|DATABASE_URL|DIRECT_URL|POSTGRES_URL|AUTH|COOKIE/i.test(
      k
    )
  )
    delete baseEnv[k]
baseEnv.OSRM_PUBLIC = "off"
baseEnv.ATI_BOARDS_OBSERVATIONS = "0"
const guard = path.join(harness, "tests/support/offline-network-guard.cjs"),
  shim = path.join(harness, "tests/support/node-typescript-offline-111.mjs")
const run = (args, options) =>
  spawnSync(process.execPath, args, {
    cwd: root,
    env: { ...baseEnv, ...options },
    encoding: "utf8",
    timeout: 300000,
    maxBuffer: 30 * 1024 * 1024,
  })
const files = readdirSync(path.join(root, "tests"))
  .filter((f) => f.endsWith(".test.mjs") && !excluded.has(f))
  .sort()
const nodeFailed = [],
  nodeDetails = {}
for (const file of files) {
  const flags = ["payment-ledger-overview.test.mjs", "payment-ledger.test.mjs"].includes(file)
    ? ["--experimental-transform-types"]
    : []
  const r = run([...flags, "--test", path.join(root, "tests", file)], {
    NODE_OPTIONS: `--require=${guard} --import=${shim}`,
  })
  if (r.status !== 0) {
    nodeFailed.push(file)
    const lines = ((r.stdout ?? "") + "\n" + (r.stderr ?? ""))
      .split(/\r?\n/)
      .filter((line) =>
        /SyntaxError|TypeError|AssertionError|ERR_[A-Z_]+|Cannot redefine property|did not initialize/.test(line)
      )
      .slice(0, 4)
    nodeDetails[file] = lines.map((line) =>
      line.replace(/\bpostgres(?:ql)?:\/\/[^\s`\"']+/gi, "[CONNECTION REDACTED]").slice(0, 400)
    )
  }
}
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory()
      ? walk(path.join(dir, d.name))
      : d.name.match(/\.(?:test|spec)\.[cm]?[jt]sx?$/)
        ? [path.join(dir, d.name)]
        : []
  )
}
const vitestFiles = walk(path.join(root, "__tests__")).filter(
  (f) => !/(assistant-draft-migration|vehicle-expense-migration|ledger-api-integration)/.test(f)
)
const find = (out) => [
  ...new Set([...out.matchAll(/\bFAIL\s+(\S+\.(?:test|spec)\.[cm]?[jt]sx?)/g)].map((x) => path.basename(x[1]))),
]
const vitest = path.join(root, "node_modules/vitest/vitest.mjs"),
  args = [
    "run",
    "--exclude",
    "**/assistant-draft-migration*",
    "--exclude",
    "**/vehicle-expense-migration*",
    "--exclude",
    "**/ledger-api-integration*",
  ]
const main = run([vitest, ...args], { NODE_OPTIONS: `--require=${guard}` }),
  iso = run([vitest, "run", "--config", "vitest.isolation.config.ts"], { NODE_OPTIONS: `--require=${guard}` })
const result = {
  node: { files, fail: nodeFailed, details: nodeDetails, available: true },
  main: {
    files: vitestFiles.filter((f) => !f.includes("/isolation/")).map((f) => path.basename(f)),
    fail: find((main.stdout ?? "") + (main.stderr ?? "")),
    available: main.status === 0 || find((main.stdout ?? "") + (main.stderr ?? "")).length > 0,
  },
  isolation: {
    files: vitestFiles.filter((f) => f.includes("/isolation/")).map((f) => path.basename(f)),
    fail: find((iso.stdout ?? "") + (iso.stderr ?? "")),
    available: iso.status === 0 || find((iso.stdout ?? "") + (iso.stderr ?? "")).length > 0,
  },
}
writeFileSync(process.argv[2], JSON.stringify(result))
console.log(
  `Baseline: Node ${files.length} files, ${nodeFailed.length} fail; main ${result.main.fail.length} fail; isolation ${result.isolation.fail.length} fail`
)
