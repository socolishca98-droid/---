// Informational CI mirror. Only a disposable runner and a separately cloned baseline
// are allowed. npm test runs with networking blocked at the runner firewall, not
// with a TypeScript loader or altered npm command. Never pass deployment secrets.
import { spawnSync } from "node:child_process"
import { appendFileSync, existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

export function failedFiles(output) {
  // Strip terminal colour codes without changing the raw log itself.
  const lines = String(output)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .split(/\r?\n/)
  const result = []
  for (let i = 0; i < lines.length; i++) {
    const match = /^not ok \d+ - (.+\.(?:test|spec)\.(?:mjs|js|ts|tsx))$/.exec(lines[i])
    if (match) {
      // Node prints a crashed file's diagnostic immediately before its file
      // Subtest header; do not reset the buffer on that header.
      const previous = lines.slice(Math.max(0, i - 100), i)
      const first = previous
        .reverse()
        .find((item) => /^# (?:Error(?: \[[^\]]+\])?:|AssertionError|SyntaxError|TypeError)/.test(item))
      result.push({ file: match[1], firstError: first ?? "первая ошибка не найдена в ближайших 100 строках" })
    }
  }
  // A test assertion failure is a TAP subtest (not a crashed file), so the
  // owning path is in the diagnostic location rather than the `not ok` title.
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*not ok \d+ - /.test(lines[i])) continue
    const following = lines.slice(i + 1, i + 80)
    const end = following.findIndex((line) => /^\s*\.\.\.\s*$|^# Subtest:|^(?:not )?ok \d+ - /.test(line))
    const next = end < 0 ? following : following.slice(0, end)
    const location = next.find((line) => /^\s*location: /.test(line))
    const match = location?.match(/((?:tests|__tests__)\/[^'"\s]+\.(?:test|spec)\.(?:mjs|js|ts|tsx)):\d+(?::\d+)?/)
    if (!match || result.some((item) => item.file === match[1])) continue
    const errorAt = next.findIndex((line) => /^\s*error:/.test(line))
    const inline = errorAt < 0 ? "" : next[errorAt].replace(/^\s*error:\s*/, "").trim()
    const detail =
      errorAt < 0
        ? null
        : inline && inline !== "|-" && inline !== "|"
          ? inline
          : next.slice(errorAt + 1).find((line) => line.trim())
    result.push({ file: match[1], firstError: detail?.trim() ?? "ошибка TAP без диагностического текста" })
  }
  // Vitest reports failures after the suite as `FAIL file > test`, followed by
  // its diagnostic. Preserve the first error per file, including timeouts.
  for (let i = 0; i < lines.length; i++) {
    const match = /^\s*FAIL\s+([^\s]+\.(?:test|spec)\.(?:mjs|js|ts|tsx))(?:\s|$)/.exec(lines[i])
    if (!match || result.some((item) => item.file === match[1])) continue
    const next = lines.slice(i + 1, i + 12)
    const first = next.find((item) => /^\s*(?:[A-Za-z]*Error(?: \[[^\]]+\])?:|AssertionError)/.test(item))
    result.push({ file: match[1], firstError: first?.trim() ?? "первая ошибка Vitest не найдена" })
  }
  return result
}

export function advisorySummary(audit, lock) {
  if (!audit?.vulnerabilities || !lock?.packages) return []
  return Object.entries(audit.vulnerabilities).map(([name, detail]) => {
    const paths = Object.entries(lock.packages).filter(
      ([key]) => key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`)
    )
    return {
      name,
      severity: detail.severity,
      direct: !!detail.isDirect,
      runtime: paths.some(([, value]) => !value.dev),
      paths: paths.map(([key]) => key),
    }
  })
}

function sanitized(text) {
  return String(text)
    .replace(/postgres(?:ql)?:\/\/[^\s)]+/gi, "[DB URL REDACTED]")
    .replace(/(?:ghp|github_pat)_[A-Za-z0-9_]+/g, "[TOKEN REDACTED]")
}
const tail = (text) => sanitized(text).split(/\r?\n/).slice(-80).join("\n")
function run(cwd, command, args, extra = {}, timeout = 1200000) {
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    CI: "true",
    LANG: "C.UTF-8",
    ...extra,
  }
  // Keep any npm descendants in their own process group and terminate that
  // group before lifting the firewall, including on timeout or output overflow.
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout,
    detached: true,
  })
  if (result.pid) {
    try {
      process.kill(-result.pid, "SIGKILL")
    } catch {
      /* already exited */
    }
  }
  return {
    code: result.status ?? 1,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}${result.error ? `\n${result.error.message}` : ""}`,
  }
}
function firewall(tool, action) {
  const position = action === "-I" ? ["1"] : []
  return spawnSync(
    "sudo",
    [
      tool,
      "-w",
      action,
      "OUTPUT",
      ...position,
      "!",
      "-o",
      "lo",
      "-m",
      "comment",
      "--comment",
      "arena-ci-mirror",
      "-j",
      "REJECT",
    ],
    { encoding: "utf8" }
  )
}
function unblock() {
  firewall("iptables", "-D")
  firewall("ip6tables", "-D")
}

export function mirror({ branch, baseline, report }) {
  if (!process.env.GITHUB_ACTIONS || process.env.RUNNER_OS !== "Linux" || !process.env.RUNNER_TEMP)
    throw Error("CI mirror допускается только на одноразовом Linux runner")
  const temp = path.resolve(process.env.RUNNER_TEMP)
  if (!path.resolve(baseline).startsWith(temp + path.sep) || !existsSync(path.join(baseline, ".git")))
    throw Error("baseline должен быть отдельным checkout внутри RUNNER_TEMP")
  const sections = [
    "\n## ci-mirror (информация, не меняет вердикт 1–11A)",
    "Точные npm-команды CI; Node 22. У job test CI нет DATABASE_URL. scratch_ci создан, но в команды не подставляется. Внешняя сеть на время npm test заблокирована firewall; результаты могут отличаться от CI. Секреты и production env не передаются.",
  ]
  for (const [name, cwd] of [
    ["branch", branch],
    ["baseline", baseline],
  ]) {
    sections.push(`\n### ${name}`)
    const installation = run(cwd, "npm", ["ci", "--no-audit", "--no-fund"])
    sections.push(`\n#### npm ci: exit=${installation.code}\n\`\`\`\n${tail(installation.output)}\n\`\`\``)
    if (installation.code !== 0) {
      sections.push("Остальные команды не выполнены: установка не удалась.")
      continue
    }
    for (const [label, command, args, extra] of [
      ["prettier", "npm", ["run", "format:pr"], { BASE_SHA: "2f8e6eea7fd5bb7b8c78c460b6b8a20d61df502c" }],
      ["eslint", "npm", ["run", "lint"], {}],
      ["tsc", "npm", ["run", "typecheck"], {}],
      ["audit", "npm", ["audit", "--audit-level=high"], {}],
    ]) {
      const result = run(cwd, command, args, extra)
      sections.push(
        `\n#### ${label}: ${command} ${args.join(" ")}; exit=${result.code}\n\`\`\`\n${tail(result.output)}\n\`\`\``
      )
    }
    const raw = run(cwd, "npm", ["audit", "--json", "--audit-level=high"])
    try {
      const audit = JSON.parse(raw.output),
        lock = JSON.parse(readFileSync(path.join(cwd, "package-lock.json"), "utf8"))
      const advisories = advisorySummary(audit, lock)
      sections.push(
        `\nAdvisory (runtime означает не dev-only по lock; paths — расположение в lock):\n\`\`\`json\n${JSON.stringify({ counts: audit.metadata?.vulnerabilities, advisories }, null, 2)}\n\`\`\``
      )
      if (advisories.length) {
        const tree = run(cwd, "npm", ["ls", "--all", ...advisories.map((item) => item.name)])
        sections.push(`\nПути зависимостей npm ls (exit=${tree.code}):\n\`\`\`\n${tail(tree.output)}\n\`\`\``)
      }
    } catch {
      sections.push("Advisory JSON не разобран; сводка недоступна.")
    }
    const ipv4 = firewall("iptables", "-I")
    const ipv6 = ipv4.status === 0 ? firewall("ip6tables", "-I") : { status: 1 }
    if (ipv4.status !== 0 || ipv6.status !== 0) {
      unblock()
      sections.push("\n#### npm run test: НЕ ВЫПОЛНЕНО — не удалось запретить внешнюю сеть IPv4 и IPv6 firewall.")
      continue
    }
    let result
    try {
      result = run(cwd, "npm", ["run", "test"])
    } finally {
      unblock()
    }
    const failures = failedFiles(result.output)
    if (result.code !== 0 && failures.length === 0)
      failures.push({ file: null, firstError: "Не удалось распознать файл; см. хвост npm run test и код завершения" })
    sections.push(`\n#### npm run test: exit=${result.code}\n\`\`\`\n${tail(result.output)}\n\`\`\``)
    sections.push(
      `\nУпавшие файлы и первая распознанная ошибка TAP/Vitest:\n\`\`\`json\n${sanitized(JSON.stringify(failures, null, 2))}\n\`\`\``
    )
  }
  appendFileSync(report, sections.join("\n") + "\n")
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    mirror({ branch: process.cwd(), baseline: process.argv[2], report: process.argv[3] })
  } catch (error) {
    if (process.argv[3] && existsSync(process.argv[3]))
      appendFileSync(process.argv[3], `\n## ci-mirror: НЕ ВЫПОЛНЕНО\n${sanitized(error.message)}\n`)
    console.error("ci-mirror failed:", error.message)
    process.exitCode = 1
  }
}
