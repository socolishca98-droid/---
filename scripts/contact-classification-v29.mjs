// Conservative static over-approximation: every local import and call in a
// reachable module is considered, including code unused by a handler. Unknown
// dynamic calls/imports and external modules prevent exclusion. No runtime code
// from the application or external service is executed.
import ts from "typescript"
import { existsSync, statSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import path from "node:path"

const root = process.cwd()
const schema = readFileSync("prisma/schema.prisma", "utf8")
const modelNames = [...schema.matchAll(/^model\s+(\w+)\s*\{/gm)].map((match) => match[1])
const modelLookup = new Map(modelNames.map((name) => [name.toLowerCase(), name]))
const methods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])
const modules = new Map()
const routes = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name)
    return entry.isDirectory() ? routes(file) : entry.name === "route.ts" ? [file] : []
  })
const existsFile = (file) =>
  existsSync(file) && statSync(file).isFile() && !file.includes(`${path.sep}node_modules${path.sep}`)
function resolve(from, specifier) {
  let base
  if (specifier.startsWith("@/")) base = path.join(root, specifier.slice(2))
  else if (specifier.startsWith(".")) base = path.resolve(path.dirname(from), specifier)
  else return null
  if (!base.startsWith(root + path.sep)) return null
  return (
    [
      base,
      ...[".ts", ".tsx", ".js", ".mjs", ".cjs", ".json"].map((ext) => base + ext),
      ...["index.ts", "index.tsx", "index.js"].map((name) => path.join(base, name)),
    ].find((candidate) => existsFile(candidate)) ?? null
  )
}
function summary(file) {
  if (modules.has(file)) return modules.get(file)
  const result = { imports: new Set(), models: new Set(), calls: new Set(), unknown: new Set(), methods: new Set() }
  modules.set(file, result)
  if (file.endsWith(".json")) {
    result.unknown.add("JSON module contents not analyzed")
    return result
  }
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  if (source.parseDiagnostics.length) result.unknown.add("AST parse diagnostics")
  function link(spec) {
    if (!ts.isStringLiteralLike(spec)) {
      result.unknown.add("dynamic import/require")
      return
    }
    const target = resolve(file, spec.text)
    if (target) result.imports.add(target)
    else
      result.unknown.add(
        (spec.text.startsWith(".") || spec.text.startsWith("@/") ? "unresolved local import " : "external module ") +
          spec.text
      )
  }
  function visit(node) {
    if (ts.isImportDeclaration(node)) link(node.moduleSpecifier)
    if (ts.isExportDeclaration(node) && node.moduleSpecifier) link(node.moduleSpecifier)
    if (
      (ts.isFunctionDeclaration(node) || ts.isVariableStatement(node)) &&
      node.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      if (ts.isFunctionDeclaration(node) && node.name && methods.has(node.name.text)) result.methods.add(node.name.text)
      if (ts.isVariableStatement(node))
        for (const decl of node.declarationList.declarations)
          if (ts.isIdentifier(decl.name) && methods.has(decl.name.text)) result.methods.add(decl.name.text)
    }
    if (ts.isIdentifier(node) || ts.isStringLiteral(node)) {
      const model = modelLookup.get(node.text.toLowerCase())
      if (model) result.models.add(model)
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const expr = node.expression
      if (expr.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(expr) && expr.text === "require")) {
        if (node.arguments?.length === 1) link(node.arguments[0])
        else result.unknown.add("dynamic import/require")
      }
      const name = expr.getText(source)
      if (/\bfetch\b|axios|https?\.(?:request|get)|\brequest\s*$/i.test(name)) result.calls.add("fetch/network")
      if (/openai|anthropic|generative|completion|chatcompletion|\bai\b/i.test(name)) result.calls.add("AI")
      if (/mail|smtp|sendEmail|sendMail/i.test(name)) result.calls.add("mail")
      if (/notif|push/i.test(name)) result.calls.add("notification")
      if (/file|storage|readFile|writeFile|upload|download/i.test(name)) result.calls.add("file/storage")
      // Resolve names conservatively by importing entire modules; since dynamic
      // dispatch and call targets are not proven, no such path can be exempted.
      result.unknown.add("call target not proven: " + (name.length > 90 ? name.slice(0, 90) : name))
    }
    if (
      ts.isElementAccessExpression(node) &&
      (!node.argumentExpression || !ts.isStringLiteralLike(node.argumentExpression))
    )
      result.unknown.add("dynamic property access")
    ts.forEachChild(node, visit)
  }
  visit(source)
  return result
}
function closure(file) {
  const seen = new Set(),
    pending = [file],
    model = new Set(),
    call = new Set(),
    unknown = new Set()
  while (pending.length) {
    const current = pending.pop()
    if (seen.has(current)) continue
    seen.add(current)
    const info = summary(current)
    info.models.forEach((item) => model.add(item))
    info.calls.forEach((item) => call.add(item))
    info.unknown.forEach((item) => unknown.add(item))
    info.imports.forEach((item) => pending.push(item))
  }
  const reasons = [...unknown].sort()
  return {
    models: [...model].sort(),
    externalCalls: [...call].sort(),
    unknownCount: reasons.length,
    unknownExamples: reasons.slice(0, 6),
    modules: seen.size,
  }
}
const entries = []
for (const relative of routes("app/api").sort()) {
  const file = path.resolve(relative),
    info = summary(file)
  if (!info.methods.size) throw new Error(`${relative}: no directly exported method; review re-exports`)
  const result = closure(file)
  for (const method of [...info.methods].sort())
    entries.push({
      file: relative,
      method,
      ...result,
      disposition: result.models.length || result.externalCalls.length || result.unknownCount ? "test" : "exclude",
    })
}
// Include all page entrypoints, not only files with a server directive. Client
// entrypoints can still be part of a server-rendered tree and unknown cannot
// be used as a safety exemption.
const pages = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name)
    return entry.isDirectory() ? pages(file) : /^page\.(tsx?|jsx?)$/.test(entry.name) ? [file] : []
  })
const pageEntries = pages("app")
  .sort()
  .map((file) => {
    const result = closure(path.resolve(file))
    return {
      file,
      ...result,
      disposition: result.models.length || result.externalCalls.length || result.unknownCount ? "test" : "exclude",
    }
  })
const pageTotals = {
  total: pageEntries.length,
  test: pageEntries.filter((entry) => entry.disposition === "test").length,
  excluded: pageEntries.filter((entry) => entry.disposition === "exclude").length,
}
const totals = {
  total: entries.length,
  test: entries.filter((entry) => entry.disposition === "test").length,
  excluded: entries.filter((entry) => entry.disposition === "exclude").length,
}
const payload = {
  version: 29,
  method: "TypeScript AST; over-approximate transitive local imports and calls; unknown prevents exclusion",
  totals,
  entries,
  pageTotals,
  pageEntries,
}
if (process.argv.includes("--check")) {
  const old = JSON.parse(readFileSync("docs/route-builder-contact-classification-v29.json", "utf8"))
  if (JSON.stringify(old) !== JSON.stringify(payload)) throw new Error("classification is stale: regenerate and review")
}
if (process.argv.includes("--write")) {
  writeFileSync("docs/route-builder-contact-classification-v29.json", JSON.stringify(payload, null, 2) + "\n")
}
console.log(JSON.stringify({ api: totals, pages: pageTotals }))
