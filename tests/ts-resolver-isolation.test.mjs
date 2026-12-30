import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"

test("resolver registers module resolution without changing globals or environment", () => {
  const code = `
    import assert from 'node:assert/strict'
    import net from 'node:net'
    await assert.rejects(import('./tests/support/resolver-probe-subject.ts?before'), {code:'ERR_MODULE_NOT_FOUND'})
    const beforeFetch = globalThis.fetch, beforeConnect = net.Socket.prototype.connect
    Object.getOwnPropertyDescriptors(globalThis) // warm Node's lazy globals before the snapshot
    const beforeEnv = {...process.env}, beforeGlobals = Object.getOwnPropertyDescriptors(globalThis), beforeCwd = process.cwd()
    await import('./tests/helpers/ts-resolver.mjs')
    assert.equal(globalThis.fetch, beforeFetch)
    assert.equal(net.Socket.prototype.connect, beforeConnect)
    assert.equal(process.cwd(), beforeCwd)
    assert.deepEqual({...process.env}, beforeEnv)
    const afterGlobals = Object.getOwnPropertyDescriptors(globalThis)
    assert.deepEqual(Reflect.ownKeys(afterGlobals), Reflect.ownKeys(beforeGlobals))
    for (const key of Reflect.ownKeys(beforeGlobals)) assert.deepEqual(afterGlobals[key], beforeGlobals[key])
    assert.equal((await import('./tests/support/resolver-probe-subject.ts?after')).resolvedValue, 42)
  `
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8",
    env: { ...process.env, NODE_OPTIONS: "" },
  })
  assert.equal(result.status, 0, result.stderr)
})
