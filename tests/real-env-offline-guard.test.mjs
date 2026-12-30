import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import path from "node:path"

test("network guard rejects external TCP without opening a socket", () => {
  const guard = path.resolve("tests/support/offline-network-guard.cjs")
  const script =
    "require('node:net').connect(443,'203.0.113.1').on('error',e=>{console.log(e.code);process.exit(e.code==='ENETUNREACH'?0:1)})"
  const r = spawnSync(process.execPath, ["--require", guard, "-e", script], { encoding: "utf8", timeout: 3000 })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /ENETUNREACH/)
})
