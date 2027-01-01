import test from "node:test"
import assert from "node:assert/strict"
import { checkReport } from "../scripts/real-env-report-gate.mjs"

const required = ["1", "2", "3", "4", "5", "6", "7", "7b", "7c", "7d", "8", "8b", "8c", "9", "10", "10b", "11", "11a"]
const report = required.map((key) => `| ${key}. synthetic | PASS | 0 |`).join("\n")
test("blocking report steps must all pass; 11b does not block", () => {
  assert.deepEqual(checkReport(`${report}\n| 11b. flags | INFO | 0 |`), [])
  assert.deepEqual(checkReport(report.replace("| 7. synthetic | PASS", "| 7. synthetic | FAIL")), ["7: FAIL"])
  assert.deepEqual(checkReport(report.replace("| 11a. synthetic | PASS | 0 |", "")), ["11a: MISSING"])
  assert.deepEqual(checkReport(report.replace("| 8c. synthetic | PASS | 0 |", "")), ["8c: MISSING"])
  assert.deepEqual(checkReport(report.replace("| 7d. synthetic | PASS | 0 |", "")), ["7d: MISSING"])
  assert.deepEqual(checkReport(`${report}\n| 10b. duplicate | PASS | 0 |`), ["10b: PASS, PASS"])
  assert.deepEqual(checkReport(`${report}\n| 10b. duplicate | UNKNOWN | 0 |`), ["10b: PASS, UNKNOWN"])
})
