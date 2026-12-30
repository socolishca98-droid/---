import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

test("real-env Actions workflow is isolated and publishes its report", () => {
  const y = readFileSync(".github/workflows/real-env-verify.yml", "utf8")
  assert.doesNotMatch(y, /secrets\.|vars\.|pull_request_target|contents:\s*write/i)
  assert.match(y, /pull-requests:\s*write/)
  assert.match(y, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/)
  assert.match(y, /publish-real-env-comment\.mjs/)
  assert.match(readFileSync("scripts/publish-real-env-comment.mjs", "utf8"), /<!-- real-env-verify -->/)
  for (const pattern of [
    /workflow_dispatch:/,
    /pull_request:/,
    /opened, synchronize, reopened/,
    /permissions:\s*\n\s*contents: read/,
    /timeout-minutes: 60/,
    /image: postgres:16/,
    /POSTGRES_PASSWORD_FILE: \/proc\/sys\/kernel\/random\/uuid/,
    /POSTGRES_DB: scratch_test/,
    /pg_isready/,
    /127\.0\.0\.1:5432:5432/,
    /actions\/checkout@v4/,
    /actions\/setup-node@v4/,
    /node-version:\s*['"]22['"]/,
    /node scripts\/real-env-verify\.mjs/,
    /--database-url=postgresql:\/\//,
    /--summary-file=/,
    /scratch_suites/,
    /--sql-suites-only/,
    /--with-sql-suites/,
    /GITHUB_STEP_SUMMARY/,
    /actions\/upload-artifact@v4/,
    /if: always\(\)/,
  ])
    assert.match(y, pattern)
  assert.doesNotMatch(y, /^\s*(?:DATABASE_URL|DIRECT_URL|VERCEL\w*|SUPABASE\w*|ATI\w*|OSRM\w*)\s*:/m)
})

test("13b uses Moscow/Russian locale with synthetic mocked networking and no TCP guard", () => {
  const workflow = readFileSync(".github/workflows/real-env-verify.yml", "utf8")
  const section = workflow
    .split("- name: Synthetic 13b in Moscow and Russian locale")[1]
    .split("- name: Publish summary")[0]
  assert.match(section, /locale-gen ru_RU\.UTF-8/)
  assert.match(section, /LANG=ru_RU\.UTF-8 TZ=Europe\/Moscow/)
  assert.match(section, /env -u NODE_OPTIONS/)
  assert.doesNotMatch(section, /--require=.*offline-network-guard/)
  assert.match(section, /availability-abc-economic-paths-13b\.test\.mjs/)
})

test("baseline tsc runs in a clean checkout outside the harness workspace", () => {
  const workflow = readFileSync(".github/workflows/real-env-verify.yml", "utf8").split("  verify:")[0]
  assert.match(workflow, /mv baseline-v13-temporary "\$RUNNER_TEMP\/baseline"/)
  assert.match(workflow, /working-directory: \$\{\{ runner.temp \}\}\/baseline/)
  assert.match(workflow, /git status --porcelain --untracked-files=all/)
  assert.ok(workflow.indexOf("git status --porcelain --untracked-files=all") < workflow.indexOf("tsc --noEmit"))
})

test("10b uses the fourth database of the existing service and always reports failures", () => {
  const workflow = readFileSync(".github/workflows/real-env-verify.yml", "utf8")
  const section = workflow
    .split("- name: Production builds on a fourth empty database")[1]
    .split("- name: Synthetic 13b")[0]
  assert.match(section, /job.services.postgres.id/)
  assert.match(section, /createdb -U postgres scratch_buildprod/)
  assert.match(section, /--buildprod-only --ci-report-only/)
  assert.match(section, /10b\. Production build \| FAIL/)
  assert.doesNotMatch(section, /secrets\.|pull_request_target|contents:\s*write/i)
})

test("v27 removes runner-wide firewall, gates the report and builds Docker without pushing", () => {
  const workflow = readFileSync(".github/workflows/real-env-verify.yml", "utf8")
  const formerMirror = readFileSync("scripts/real-env-ci-mirror.mjs", "utf8")
  assert.doesNotMatch(workflow, /ci-mirror|iptables|ip6tables/)
  assert.doesNotMatch(formerMirror, /iptables|ip6tables|spawnSync|function mirror/)
  assert.match(workflow, /node scripts\/real-env-report-gate\.mjs artifacts\/real-env-report\.md/)
  assert.match(workflow, /docker-build:/)
  assert.match(workflow, /docker\/setup-buildx-action@v3/)
  assert.match(workflow, /docker\/build-push-action@v5/)
  assert.match(workflow, /push:\s*false/)
  assert.doesNotMatch(workflow, /docker\/login-action|build-args:|secrets\./)
})
