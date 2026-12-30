import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import ts from "typescript"
import { renderToString } from "react-dom/server"

test("the actual unchecked contact filter renders exactly the documented 11A addition", () => {
  const source = readFileSync("app/lm/routes/assistant/page.tsx", "utf8")
  const tree = ts.createSourceFile("page.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const matches = []
  function visit(node) {
    if (
      ts.isJsxElement(node) &&
      node.openingElement.tagName.getText(tree) === "label" &&
      node.getText(tree).includes("Только грузы с подтверждённым доступным контактом")
    )
      matches.push(node.getText(tree))
    ts.forEachChild(node, visit)
  }
  visit(tree)
  assert.equal(matches.length, 1)
  const compiled = ts.transpileModule(`export const render = (contactableFilter) => (${matches[0]})`, {
    fileName: "label.tsx",
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  new Function("require", "exports", compiled)(createRequire(import.meta.url), exports)
  assert.equal(
    renderToString(exports.render(false)),
    '<label class="m-3 block text-sm"><input type="checkbox"/> Только грузы с подтверждённым доступным контактом</label>'
  )
  assert.match(renderToString(exports.render(true)), /checked=""/)
})
