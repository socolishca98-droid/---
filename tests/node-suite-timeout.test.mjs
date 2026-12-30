import test from "node:test"
import assert from "node:assert/strict"
import {
  DEFAULT_TEST_TIMEOUT_MS,
  DISCOVERY_CHAIN_TIMEOUT_MS,
  DB_SQL_EXCLUDED,
  timeoutFor,
} from "../scripts/run-node-tests-offline.mjs"
test("only the measured discovery fixture receives a distinct bounded timeout", () => {
  assert.equal(timeoutFor("/repo/tests/discovery-abc-chain.test.mjs"), DISCOVERY_CHAIN_TIMEOUT_MS)
  assert.equal(timeoutFor("/repo/tests/unrelated.test.mjs"), DEFAULT_TEST_TIMEOUT_MS)
  assert.equal(DB_SQL_EXCLUDED.size, 7)
  assert.ok(DISCOVERY_CHAIN_TIMEOUT_MS > DEFAULT_TEST_TIMEOUT_MS)
})
