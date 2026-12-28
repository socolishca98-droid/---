import test from "node:test"
import assert from "node:assert/strict"
import { compareCode } from "../scripts/verify-format-only.mjs"

test("structural comparison detects code changes", () => {
  for (const [a, b] of [
    ["const a=1", "const b=1"],
    ["const a=1", "const a=2"],
    ["a+b", "a-b"],
    ["f(a,b)", "f(b,a)"],
    ["f(a,b)", "f(a)"],
  ]) {
    assert.equal(compareCode(a, b, "example.ts").same, false, `${a} -> ${b}`)
  }
})
test("structural comparison accepts formatting changes", () => {
  for (const [a, b] of [
    ["const a='x'", 'const a="x"'],
    ["const a=(b)", "const a=b"],
    ["f(a,b,)", "f(a,b)"],
    ["const a=1;\nf(a)", "const a = 1; f(a)"],
    ['const a={"x": 1}', "const a={x: 1}"],
    ["const a=0x10", "const a=16"],
  ]) {
    assert.equal(compareCode(a, b, "example.ts").same, true, `${a} -> ${b}`)
  }
})
test("JSX whitespace and template contents", () => {
  assert.equal(compareCode("<div>hello\n  world</div>", "<div>hello world</div>", "example.tsx").same, true)
  assert.equal(compareCode("<div><span /></div>", "<div>\n  <span />\n</div>", "example.tsx").same, true)
  assert.equal(compareCode("const x=`a b`", "const x=`a  b`", "example.ts").same, false)
})

test("JSX children canonicalization preserves meaningful text and order", () => {
  const same = (a, b) => compareCode(a, b, "children.tsx").same
  assert.equal(same('<div><a /> <b /></div>', '<div><a />{" "}<b /></div>'), true)
  assert.equal(same('<div>hello\n  world</div>', '<div>hello world</div>'), true)
  assert.equal(same('<div>hello</div>', '<div>goodbye</div>'), false)
  assert.equal(same('<div><a /> <b /></div>', '<div><a /><b /></div>'), false)
  assert.equal(same('<div><a /><b /></div>', '<div><b /><a /></div>'), false)
  assert.equal(same('<div>{expr}</div>', '<div></div>'), false)
  assert.equal(same('<div>{" "}\n</div>', '<div></div>'), false)
})
