// scripts/check-format.mjs
//
// Prettier только для ИЗМЕНЁННЫХ файлов (ratchet): репозиторий исторически
// не был отформатирован Prettier, и разовая массовая перегенерация 800+ файлов
// — бесполезное шумное ревью и конфликты. Поэтому CI проверяет только файлы,
// тронутые этим PR: новый код — сразу аккуратный, старый — переформатируется
// по ходу дела.
//
// Запуск локально:  node scripts/check-format.mjs [base-ref]
// В CI (pull_request): BASE_SHA берётся из github.event.pull_request.base.sha.
import { execSync } from "node:child_process"
import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
process.chdir(root)

const base =
  process.env.BASE_SHA || process.argv[2] || execSync("git merge-base origin/main HEAD", { encoding: "utf8" }).trim()
const SUPPORTED = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".yml",
  ".yaml",
  ".css",
  ".md",
])

let changed
try {
  changed = execSync(`git diff --name-only --diff-filter=ACMR ${base}...HEAD`, { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
} catch (error) {
  console.error(`✗ Не удалось вычислить изменённые файлы (base=${base})`)
  console.error(String(error.message || error))
  process.exit(2)
}

const files = changed.filter((file) => SUPPORTED.has(path.extname(file).toLowerCase()) && existsSync(file))

if (files.length === 0) {
  console.log("Изменённых файлов для Prettier нет")
  process.exit(0)
}

console.log(`Prettier проверяет ${files.length} изменённых файлов (base=${base.slice(0, 12)}):`)
for (const file of files) console.log(`  • ${file}`)

execSync(`./node_modules/.bin/prettier --check ${files.map((f) => JSON.stringify(f)).join(" ")}`, {
  stdio: "inherit",
  shell: false,
})
