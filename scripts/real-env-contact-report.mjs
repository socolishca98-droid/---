// Append a bounded, sanitized marker test log and a blocking status to the
// existing real-env report. The fixture is executed by the existing CI runner.
import { readFileSync, writeFileSync } from "node:fs"
import { makeRedactor } from "./real-env-verify.mjs"

const reportPath = "artifacts/real-env-report.md"
const logPath = process.env.V28_CONTACT_LOG ?? ""
const status = process.env.V28_CONTACT_STATUS === "0" ? "PASS" : "FAIL"
const password = readFileSync(process.env.V28_PASSWORD_FILE ?? "", "utf8").trim()
const redact = makeRedactor("", { POSTGRES_PASSWORD: password })
const report = readFileSync(reportPath, "utf8")
if (/^\| 8c\./m.test(report) || !/\| 9\. Итог \|[^\n]*\n/.test(report)) throw Error("invalid report table")
const log = redact(readFileSync(logPath, "utf8")).slice(-160000)
const updated = report.replace(/(\| 9\. Итог \|[^\n]*\n)/, `| 8c. Contact markers PostgreSQL | ${status} | 0 |\n$1`)
writeFileSync(reportPath, `${updated}\n## 8c: contact marker fixture\n\`\`\`\n${log}\n\`\`\`\n`)
