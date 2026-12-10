import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
const require = createRequire(import.meta.url)
const { csvCell } = require("../.test-build/lib/csv-cell.js")
test("CSV блокирует формулы в текстовых полях и сохраняет числа", () => {
  for (const input of ["=1+1", " +SUM(A1)", "\t@cmd", "-1+3"]) assert.equal(csvCell(input), `'${input}`)
  assert.equal(csvCell(-10), "-10")
  assert.equal(csvCell('=a;"b"'), `"'=a;""b"""`)
})
