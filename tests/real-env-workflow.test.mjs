import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

test('real-env Actions workflow is isolated and publishes its report',()=>{
 const y=readFileSync('.github/workflows/real-env-verify.yml','utf8')
 assert.doesNotMatch(y,/secrets\.|vars\./i)
 for(const pattern of [/workflow_dispatch:/,/pull_request:/,/opened, synchronize, reopened/,/permissions:\s*\n\s*contents: read/,/timeout-minutes: 60/,/image: postgres:16/,/POSTGRES_PASSWORD_FILE: \/proc\/sys\/kernel\/random\/uuid/,/POSTGRES_DB: scratch_test/,/pg_isready/,/127\.0\.0\.1:5432:5432/,/actions\/checkout@v4/,/actions\/setup-node@v4/,/node-version: '22'/,/node scripts\/real-env-verify\.mjs/,/--database-url=postgresql:\/\//,/--summary-file=/,/GITHUB_STEP_SUMMARY/,/actions\/upload-artifact@v4/,/if: always\(\)/])assert.match(y,pattern)
 assert.doesNotMatch(y,/^\s*(?:DATABASE_URL|DIRECT_URL|VERCEL\w*|SUPABASE\w*|ATI\w*|OSRM\w*)\s*:/m)
})
