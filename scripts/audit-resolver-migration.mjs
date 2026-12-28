// Compare the 53 v23 test files at the resolver-import migration itself.
import { execFileSync } from "node:child_process"
import ts from "typescript"
import { compareCode } from "./verify-format-only.mjs"

const [before, after] = ["af437ae", "2b9cd21"]
const files = execFileSync("git", ["diff", "--name-only", before, after, "--", "tests/*.test.mjs"], {
  encoding: "utf8",
})
  .trim()
  .split("\n")
  .filter((file) => file && file !== "tests/real-env-ci-mirror.test.mjs")
const read = (rev, file) => execFileSync("git", ["show", `${rev}:${file}`], { encoding: "utf8" })
const printer = ts.createPrinter({ removeComments: true })
function inspect(source, file) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  if (sf.parseDiagnostics.length) throw Error(`Parse error: ${file}`)
  let tests = 0,
    assertions = 0
  function count(n) {
    if (ts.isCallExpression(n)) {
      if (ts.isIdentifier(n.expression) && ["test", "it", "describe"].includes(n.expression.text)) tests++
      if (
        ts.isPropertyAccessExpression(n.expression) &&
        ts.isIdentifier(n.expression.expression) &&
        ["test", "it", "describe"].includes(n.expression.expression.text)
      )
        tests++
      if (ts.isIdentifier(n.expression) && n.expression.text === "expect") assertions++
      if (
        ts.isPropertyAccessExpression(n.expression) &&
        ts.isIdentifier(n.expression.expression) &&
        n.expression.expression.text === "assert"
      )
        assertions++
    }
    ts.forEachChild(n, count)
  }
  count(sf)
  const imports = [],
    remaining = []
  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s)) {
      if (s.moduleSpecifier.text === "./helpers/ts-resolver.mjs") continue
      const clause = s.importClause,
        bindings = []
      if (clause?.name) bindings.push(`default:${clause.name.text}`)
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings))
        for (const b of clause.namedBindings.elements)
          bindings.push(`${b.propertyName?.text ?? b.name.text}:${b.name.text}`)
      if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings))
        bindings.push(`*:${clause.namedBindings.name.text}`)
      imports.push({ source: s.moduleSpecifier.text, bindings: bindings.sort() })
      continue
    }
    if (ts.isVariableStatement(s) && s.declarationList.declarations.length === 1) {
      const d = s.declarationList.declarations[0],
        v = d.initializer
      if (
        v &&
        ts.isAwaitExpression(v) &&
        ts.isCallExpression(v.expression) &&
        v.expression.expression.kind === ts.SyntaxKind.ImportKeyword &&
        ts.isStringLiteral(v.expression.arguments[0])
      ) {
        let bindings = []
        if (ts.isObjectBindingPattern(d.name))
          bindings = d.name.elements.map(
            (b) => `${b.propertyName?.getText(sf) ?? b.name.getText(sf)}:${b.name.getText(sf)}`
          )
        else if (ts.isIdentifier(d.name)) bindings = [`*:${d.name.text}`]
        imports.push({ source: v.expression.arguments[0].text, bindings: bindings.sort() })
        continue
      }
    }
    if (
      ts.isExpressionStatement(s) &&
      ts.isAwaitExpression(s.expression) &&
      ts.isCallExpression(s.expression.expression) &&
      s.expression.expression.expression.kind === ts.SyntaxKind.ImportKeyword &&
      ts.isStringLiteral(s.expression.expression.arguments[0])
    ) {
      imports.push({ source: s.expression.expression.arguments[0].text, bindings: [] })
      continue
    }
    remaining.push(printer.printNode(ts.EmitHint.Unspecified, s, sf))
  }
  return { tests, assertions, imports, body: remaining.join("\n") }
}
console.log("| Файл | test/it/describe до → после | assert/expect до → после | AST без импортов | Импорты | Итог |")
console.log("|---|---:|---:|---|---|---|")
let failures = 0
for (const file of files) {
  const a = inspect(read(before, file), file),
    b = inspect(read(after, file), file)
  const imports = JSON.stringify(a.imports) === JSON.stringify(b.imports)
  const body = compareCode(a.body, b.body, file).same
  const ok = a.tests === b.tests && a.assertions === b.assertions && body && imports
  if (!ok) failures++
  console.log(
    `| \`${file}\` | ${a.tests} → ${b.tests} | ${a.assertions} → ${b.assertions} | ${body ? "OK" : "FAIL"} | ${imports ? "OK" : "FAIL"} | ${ok ? "OK" : "FAIL"} |`
  )
}
console.error(`files=${files.length} failures=${failures}`)
if (files.length !== 53 || failures) process.exitCode = 1
