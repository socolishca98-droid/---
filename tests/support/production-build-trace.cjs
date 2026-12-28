// Test harness only: report entry into individual deploy scripts, never env.
const path = require("node:path")
const name = path.basename(process.argv[1] ?? "")
if (
  [
    "deploy-payment-ledger.mjs",
    "deploy-vehicle-expenses.mjs",
    "deploy-route-crew-uniqueness.mjs",
    "deploy-assistant-draft.mjs",
  ].includes(name)
)
  console.log(`[10b] deploy-entry ${name}`)
