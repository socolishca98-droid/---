// Strict v22 check: a code file may be formatted only if TypeScript emits exactly
// the same JavaScript bytes. JSON is compared as parsed data. Markdown/YAML are
// not claimed to be semantically verified. Files with any difference are skipped.
import { execFileSync, spawnSync } from "node:child_process"
import { readFileSync, existsSync, writeFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import * as prettier from "prettier"

const BASE = "2f8e6eea7fd5bb7b8c78c460b6b8a20d61df502c"
const CODE = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"])
const TEXT = new Set([".md", ".yml", ".yaml", ".css"])
const allowed = new Set([...CODE, ...TEXT, ".json"])
const paths = execFileSync("git", ["diff", "--name-only", "--diff-filter=ACMR", `${BASE}..HEAD`], { encoding: "utf8" }).trim().split("\n").filter(Boolean)
const rows = [], safe = []
const emit = (source, fileName) => ts.transpileModule(source, { fileName, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ESNext, removeComments: true } }).outputText
for (const file of paths) {
  const ext = path.extname(file).toLowerCase()
  if (!allowed.has(ext) || !existsSync(file)) continue
  const info = await prettier.getFileInfo(file, { ignorePath: ".prettierignore", resolveConfig: true })
  if (info.ignored) continue
  const original = readFileSync(file, "utf8")
  const options = await prettier.resolveConfig(file) ?? {}
  const formatted = await prettier.format(original, { ...options, filepath: file })
  if (original === formatted) { rows.push({ file, violations: 0, status: "already formatted" }); continue }
  let before = "", after = "", same = true
  if (CODE.has(ext)) { before = emit(original, file); after = emit(formatted, file); same = before === after }
  else if (ext === ".json") { before = JSON.stringify(JSON.parse(original)); after = JSON.stringify(JSON.parse(formatted)); same = before === after }
  // These existing assertions consume the file's bytes, not parsed JSON; the
  // workflow test also asserts the literal YAML quote style. Do not weaken them.
  const byteContracts = new Set([
    ".github/workflows/real-env-verify.yml",
    "tests/fixtures/commercial-off-before-shortlist.json",
    "tests/fixtures/v3-no-start-before.json",
    "tests/fixtures/v5-recalc-no-prices-before.json",
  ])
  if (same && byteContracts.has(file)) {
    rows.push({ file, violations: 1, status: "BLOCKED: existing byte-sensitive test" })
    continue
  }
  if (!same) {
    let index = 0
    while (index < before.length && before[index] === after[index]) index++
    rows.push({ file, violations: 1, status: "BLOCKED: strict output differs", offset: index,
      before: before.slice(Math.max(0, index - 60), index + 120), after: after.slice(Math.max(0, index - 60), index + 120) })
    continue
  }
  rows.push({ file, violations: 1, status: CODE.has(ext) ? "safe: identical emitted bytes" : ext === ".json" ? "safe: parsed JSON identical" : "format only; text semantics not checked" })
  safe.push(file)
}
writeFileSync(process.env.FORMAT_REPORT ?? "/tmp/v22-format-audit.json", JSON.stringify(rows, null, 2) + "\n")
for (const row of rows.filter(row => row.status.startsWith("BLOCKED"))) console.log(`${row.file}\n  BEFORE ${JSON.stringify(row.before)}\n  AFTER  ${JSON.stringify(row.after)}`)
console.log(JSON.stringify({ checked: rows.length, violations: rows.filter(row => row.violations).length, safe: safe.length, blocked: rows.filter(row => row.status.startsWith("BLOCKED")).length }))
if (process.argv.includes("--apply") && safe.length) {
  const result = spawnSync("./node_modules/.bin/prettier", ["--write", ...safe], { stdio: "inherit" })
  if (result.status !== 0) process.exitCode = 1
}
