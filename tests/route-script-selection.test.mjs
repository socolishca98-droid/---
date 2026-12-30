import "./helpers/ts-resolver.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
const { selectedAtiIds, planLoadedAti } = await import("../scripts/route-script-selection.ts")
test("compare-builders sends its own loaded ATI identifiers explicitly", async () => {
  const rows = [{ atiLoadId: "external-a" }, { atiLoadId: "external-b" }, { atiLoadId: "external-a" }]
  assert.deepEqual(selectedAtiIds(rows), ["external-a", "external-b"])
  const src = readFileSync("scripts/compare-builders.ts", "utf8")
  assert.match(src, /planLoadedAti\(atiRows, orgId, planForOrganisation\)/)
  let sent
  const result = await planLoadedAti(rows, "tenant", async (input) => {
    sent = input
    return { answer: "unchanged" }
  })
  assert.deepEqual(sent, {
    organisationId: "tenant",
    source: "ati",
    poolLimit: 120,
    selectedIds: ["external-a", "external-b"],
  })
  assert.deepEqual(result, { answer: "unchanged" })
  assert.deepEqual(selectedAtiIds([]), [])
})

test("check-plan, check-routing, mass-check pass at most 200 IDs from their loaded pools in client priority", async (t) => {
  const { spawnSync } = await import("node:child_process")
  for (const script of ["check-plan", "check-routing", "mass-check"])
    await t.test(script, () => {
      const child = spawnSync(process.execPath, ["tests/support/route-script-execution.mjs", script], {
        cwd: process.cwd(),
        encoding: "utf8",
        env: { ...process.env, NODE_OPTIONS: "", NODE_NO_WARNINGS: "1" },
      })
      assert.equal(child.status, 0, child.stderr + "\n" + child.stdout)
      assert.match(child.stdout, new RegExp("SCRIPT_SELECTION_OK " + script))
    })
})
