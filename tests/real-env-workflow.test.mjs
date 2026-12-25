import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

test('real-env Actions workflow is isolated and publishes its report',()=>{
 const y=readFileSync('.github/workflows/real-env-verify.yml','utf8')
 assert.doesNotMatch(y,/secrets\.|vars\.|pull_request_target|contents:\s*write/i)
 assert.match(y,/pull-requests:\s*write/);assert.match(y,/github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);assert.match(y,/publish-real-env-comment\.mjs/)
 assert.match(readFileSync('scripts/publish-real-env-comment.mjs','utf8'),/<!-- real-env-verify -->/)
 for(const pattern of [/workflow_dispatch:/,/pull_request:/,/opened, synchronize, reopened/,/permissions:\s*\n\s*contents: read/,/timeout-minutes: 60/,/image: postgres:16/,/POSTGRES_PASSWORD_FILE: \/proc\/sys\/kernel\/random\/uuid/,/POSTGRES_DB: scratch_test/,/pg_isready/,/127\.0\.0\.1:5432:5432/,/actions\/checkout@v4/,/actions\/setup-node@v4/,/node-version: '22'/,/node scripts\/real-env-verify\.mjs/,/--database-url=postgresql:\/\//,/--summary-file=/,/scratch_suites/,/--sql-suites-only/,/--with-sql-suites/,/GITHUB_STEP_SUMMARY/,/actions\/upload-artifact@v4/,/if: always\(\)/])assert.match(y,pattern)
 assert.doesNotMatch(y,/^\s*(?:DATABASE_URL|DIRECT_URL|VERCEL\w*|SUPABASE\w*|ATI\w*|OSRM\w*)\s*:/m)
})
