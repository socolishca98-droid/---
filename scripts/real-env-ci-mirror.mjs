// Historical pure log-parsing helpers retained for their regression tests.
// The CI mirror runner and its global firewall were removed in v27.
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
