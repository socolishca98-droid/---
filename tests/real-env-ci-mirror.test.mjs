import test from "node:test"
import assert from "node:assert/strict"
import { advisorySummary, failedFiles } from "../scripts/real-env-ci-mirror.mjs"

test("CI mirror captures crashed file and its first diagnostic before Subtest", () => {
  const out = [
    "# Error [ERR_MODULE_NOT_FOUND]: first synthetic error",
    "# Node.js v22",
    "# Subtest: tests/example.test.mjs",
    "not ok 1 - tests/example.test.mjs",
  ].join("\n")
  assert.deepEqual(failedFiles(out), [
    { file: "tests/example.test.mjs", firstError: "# Error [ERR_MODULE_NOT_FOUND]: first synthetic error" },
  ])
})

test("CI mirror reports Vitest failures and their first error", () => {
  const output = " FAIL  __tests__/isolation/example.test.ts > example\nTestTimeoutError: Test timed out in 20000ms.\n"
  assert.deepEqual(failedFiles(output), [
    { file: "__tests__/isolation/example.test.ts", firstError: "TestTimeoutError: Test timed out in 20000ms." },
  ])
})

test("advisories identify direct and runtime dependencies from the lock", () => {
  const audit = { vulnerabilities: { demo: { severity: "high", isDirect: false } } }
  const lock = { packages: { "node_modules/demo": { dev: true }, "node_modules/runtime/node_modules/demo": {} } }
  assert.deepEqual(advisorySummary(audit, lock), [
    {
      name: "demo",
      severity: "high",
      direct: false,
      runtime: true,
      paths: ["node_modules/demo", "node_modules/runtime/node_modules/demo"],
    },
  ])
})

test("CI mirror associates TAP assertion failures with their location", () => {
  const out = [
    "not ok 28 - semantic fixture comparison",
    "  ---",
    "  location: '/runner/work/repo/tests/example.test.mjs:7:1'",
    "  failureType: 'testCodeFailure'",
    "  error: |-",
    "    Expected values to be strictly equal:",
    "  ...",
  ].join("\n")
  assert.deepEqual(failedFiles(out), [
    { file: "tests/example.test.mjs", firstError: "Expected values to be strictly equal:" },
  ])
})
test("CI mirror parses coloured Vitest failure output", () => {
  assert.deepEqual(
    failedFiles(
      "\u001b[31m FAIL  __tests__/isolation/example.test.ts\u001b[0m > timeout\nTestTimeoutError: Test timed out in 20000ms.\n"
    ),
    [{ file: "__tests__/isolation/example.test.ts", firstError: "TestTimeoutError: Test timed out in 20000ms." }]
  )
})
