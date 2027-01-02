import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const { searchExchange } = await import("../lib/ati/exchange-client.ts")

test("webapi switch and 401/403/429/captcha stop retries and enforce the local pause", async (t) => {
  const old = process.env.ATI_WEBAPI_ENABLED
  t.after(() => {
    if (old === undefined) delete process.env.ATI_WEBAPI_ENABLED
    else process.env.ATI_WEBAPI_ENABLED = old
  })
  let calls = 0
  let response = new Response(JSON.stringify({ loads: [] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  })
  t.mock.method(globalThis, "fetch", async () => {
    calls++
    return response.clone()
  })
  delete process.env.ATI_WEBAPI_ENABLED
  const defaultOff = await searchExchange("synthetic", "default-off", { fromCityId: 88 })
  assert.equal(defaultOff.blocked, "disabled")
  assert.equal(calls, 0)
  process.env.ATI_WEBAPI_ENABLED = "0"
  const off = await searchExchange("synthetic", "off", { fromCityId: 88, maxPages: 3 })
  assert.equal(off.blocked, "disabled")
  assert.equal(calls, 0)
  process.env.ATI_WEBAPI_ENABLED = "1"
  assert.equal((await searchExchange("synthetic", "on", { fromCityId: 88, maxPages: 3 })).pages, 1)
  assert.equal(calls, 1)
  for (const status of [401, 403, 429]) {
    response = new Response("", { status })
    const org = `status-${status}`
    const before = calls
    const result = await searchExchange("synthetic", org, { fromCityId: 88, maxPages: 3 })
    assert.equal(result.blocked, status === 429 ? "rate" : "auth")
    assert.equal(result.httpStatus, status)
    assert.equal(calls, before + 1, `no retry for ${status}`)
    assert.equal((await searchExchange("synthetic", org, { fromCityId: 88 })).blocked, "cooldown")
    assert.equal(calls, before + 1)
  }
  response = new Response("<html>captcha verification</html>", {
    status: 200,
    headers: { "content-type": "text/html" },
  })
  const before = calls
  assert.equal((await searchExchange("synthetic", "captcha", { fromCityId: 88 })).blocked, "captcha")
  assert.equal(calls, before + 1)
  assert.equal((await searchExchange("synthetic", "captcha", { fromCityId: 88 })).blocked, "cooldown")
  assert.equal(calls, before + 1)
})
