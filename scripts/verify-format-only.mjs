// Structural format comparison, not an application-equivalence proof.
import { execFileSync, spawnSync } from "node:child_process"
import { readFileSync, existsSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import * as prettier from "prettier"

const BASE = "2f8e6eea7fd5bb7b8c78c460b6b8a20d61df502c"
const CODE = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"])
const TEXT = new Set([".md", ".yml", ".yaml", ".css"])
const kinds = {
  ".ts": ts.ScriptKind.TS,
  ".tsx": ts.ScriptKind.TSX,
  ".js": ts.ScriptKind.JS,
  ".jsx": ts.ScriptKind.JSX,
  ".mjs": ts.ScriptKind.JS,
  ".cjs": ts.ScriptKind.JS,
  ".mts": ts.ScriptKind.TS,
  ".cts": ts.ScriptKind.TS,
}

// React/TypeScript JSX text whitespace: trim line edges, retain one separator
// between non-empty lines, and preserve spaces on the first and last line.
function jsxText(text) {
  const lines = text.replace(/\t/g, " ").split(/\r\n|\n|\r/)
  let last = 0
  lines.forEach((line, i) => {
    if (/[^ ]/.test(line)) last = i
  })
  return lines
    .map((line, i) => {
      if (i) line = line.replace(/^ +/, "")
      if (i !== lines.length - 1) line = line.replace(/ +$/, "")
      return line && i !== last ? line + " " : line
    })
    .join("")
}
function propertyName(node) {
  const p = node.parent
  return (
    p &&
    p.name === node &&
    (ts.isPropertyAssignment(p) ||
      ts.isMethodDeclaration(p) ||
      ts.isPropertyDeclaration(p) ||
      ts.isPropertySignature(p) ||
      ts.isMethodSignature(p) ||
      ts.isGetAccessorDeclaration(p) ||
      ts.isSetAccessorDeclaration(p))
  )
}
export function canonical(source, file) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kinds[path.extname(file).toLowerCase()])
  if (sf.parseDiagnostics.length)
    throw Error(`parse error in ${file}: ${ts.flattenDiagnosticMessageText(sf.parseDiagnostics[0].messageText, " ")}`)
  const rows = []
  function visit(n) {
    if (n.kind === ts.SyntaxKind.EmptyStatement) return
    if (ts.isJsxText(n) && jsxText(n.text) === "") return
    if (n.kind === ts.SyntaxKind.ParenthesizedExpression) {
      visit(n.expression)
      return
    }
    let kind = ts.SyntaxKind[n.kind],
      value = null
    if ((ts.isIdentifier(n) || ts.isStringLiteral(n)) && propertyName(n)) {
      kind = "PropertyName"
      value = n.text
    } else if (
      ts.isIdentifier(n) ||
      ts.isStringLiteral(n) ||
      ts.isPrivateIdentifier(n) ||
      ts.isRegularExpressionLiteral(n)
    )
      value = n.text
    else if (ts.isNumericLiteral(n)) value = String(Number(n.text.replaceAll("_", "")))
    else if (ts.isBigIntLiteral(n)) value = BigInt(n.text.slice(0, -1).replaceAll("_", "")).toString()
    else if (ts.isJsxText(n)) value = jsxText(n.text)
    else if (
      ts.isNoSubstitutionTemplateLiteral(n) ||
      ts.isTemplateHead(n) ||
      ts.isTemplateMiddle(n) ||
      ts.isTemplateTail(n)
    )
      value = n.getText(sf)
    rows.push([kind, value])
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) {
      visit(ts.isJsxElement(n) ? n.openingElement : n.openingFragment)
      let text = ""
      function flushText() {
        if (text) rows.push(["JsxText", text], ["/JsxText", null])
        text = ""
      }
      for (const child of n.children) {
        if (ts.isJsxText(child)) text += jsxText(child.text)
        else if (
          ts.isJsxExpression(child) &&
          child.expression &&
          (ts.isStringLiteral(child.expression) || ts.isNoSubstitutionTemplateLiteral(child.expression))
        )
          text += child.expression.text
        else {
          flushText()
          visit(child)
        }
      }
      flushText()
      visit(ts.isJsxElement(n) ? n.closingElement : n.closingFragment)
    } else ts.forEachChild(n, visit)
    rows.push(["/" + kind, null])
  }
  visit(sf)
  return rows
}
export function compareCode(before, after, file) {
  const a = canonical(before, file),
    b = canonical(after, file)
  const index = a.findIndex((row, i) => JSON.stringify(row) !== JSON.stringify(b[i]))
  const i = index < 0 && a.length !== b.length ? Math.min(a.length, b.length) : index
  return i < 0
    ? { same: true }
    : { same: false, index: i, before: a.slice(Math.max(0, i - 2), i + 4), after: b.slice(Math.max(0, i - 2), i + 4) }
}
function comments(source, file) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kinds[path.extname(file).toLowerCase()])
  const found = new Map()
  function add(ranges) {
    for (const r of ranges ?? []) found.set(r.pos, source.slice(r.pos, r.end).replace(/\s+/g, " ").trim())
  }
  function visit(n) {
    add(ts.getLeadingCommentRanges(source, n.pos))
    add(ts.getTrailingCommentRanges(source, n.end))
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return [...found].sort((a, b) => a[0] - b[0]).map(([, value]) => value)
}
async function main() {
  const paths = execFileSync("git", ["diff", "--name-only", "--diff-filter=ACMR", `${BASE}..HEAD`], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .filter(Boolean)
  const rows = [],
    safe = []

  for (const file of paths) {
    const ext = path.extname(file).toLowerCase()
    if ((!CODE.has(ext) && !TEXT.has(ext) && ext !== ".json") || !existsSync(file)) continue
    const info = await prettier.getFileInfo(file, { ignorePath: ".prettierignore", resolveConfig: true })
    if (info.ignored) continue
    const original = readFileSync(file, "utf8")
    const formatted = await prettier.format(original, {
      ...((await prettier.resolveConfig(file)) ?? {}),
      filepath: file,
    })
    if (original === formatted) {
      rows.push({ file, status: "already formatted" })
      continue
    }
    let proof = { same: true }
    try {
      if (CODE.has(ext)) proof = compareCode(original, formatted, file)
      else if (ext === ".json")
        proof = { same: JSON.stringify(JSON.parse(original)) === JSON.stringify(JSON.parse(formatted)) }
    } catch (error) {
      proof = { same: false, error: error.message }
    }
    if (!proof.same) {
      rows.push({ file, status: "BLOCKED: structural difference", ...proof })
      continue
    }
    const commentDifference =
      CODE.has(ext) && JSON.stringify(comments(original, file)) !== JSON.stringify(comments(formatted, file))
    rows.push({
      file,
      status: CODE.has(ext) ? "PASS: AST" : ext === ".json" ? "PASS: parsed JSON" : "NO PROOF: document/workflow",
      commentDifference,
    })
    safe.push(file)
  }
  writeFileSync(process.env.FORMAT_REPORT ?? "/tmp/v23-format-audit.json", JSON.stringify(rows, null, 2) + "\n")
  for (const row of rows.filter((row) => row.status.startsWith("BLOCKED"))) console.log(JSON.stringify(row))
  console.log(
    JSON.stringify({
      checked: rows.length,
      safe: safe.length,
      blocked: rows.filter((row) => row.status.startsWith("BLOCKED")).length,
    })
  )
  if (process.argv.includes("--apply") && safe.length) {
    const result = spawnSync("./node_modules/.bin/prettier", ["--write", ...safe], { stdio: "inherit" })
    if (result.status !== 0) process.exitCode = 1
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main()
