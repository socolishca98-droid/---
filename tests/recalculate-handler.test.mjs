import test from "node:test"
import assert from "node:assert/strict"
import { handleRecalculate } from "../lib/routing/recalculate-handler.ts"
const reply = (body, status) => ({ body, status })
test("injected boundary does not call operation before auth, role and flag checks", async () => {
  let operations = 0,
    flagChecks = 0
  const run = async (scope) => {
    operations++
    return { status: 200, scope }
  }
  const deps = {
    authorize: async () => ({ ok: false, response: { status: 401 } }),
    enabled: () => {
      flagChecks++
      return true
    },
    reply,
    run,
  }
  assert.equal((await handleRecalculate(deps)).status, 401)
  assert.equal(flagChecks, 0)
  deps.authorize = async () => ({ ok: true, isManager: false, organizationId: "a", userId: "u" })
  assert.equal((await handleRecalculate(deps)).status, 403)
  assert.equal(flagChecks, 0)
  deps.authorize = async () => ({ ok: true, isManager: true, organizationId: "a", userId: "u" })
  deps.enabled = () => false
  assert.equal((await handleRecalculate(deps)).status, 409)
  assert.equal(operations, 0)
  deps.enabled = () => true
  assert.deepEqual(await handleRecalculate(deps), { status: 200, scope: { organizationId: "a", userId: "u" } })
  assert.equal(operations, 1)
  delete deps.run
  const unavailable = await handleRecalculate(deps)
  assert.equal(unavailable.status, 503)
  assert.equal(unavailable.body.code, "leg_recalc_unavailable")
})
