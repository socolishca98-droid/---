import { readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import path from "node:path"

// 11b is deliberately informational. Missing and duplicated rows fail closed.
export function checkReport(report) {
  const required = ["1", "2", "3", "4", "5", "6", "7", "7b", "7c", "7d", "8", "8b", "8c", "9", "10", "10b", "11", "11a"]
  const results = new Map(required.map((key) => [key, []]))
  for (const line of report.split(/\r?\n/)) {
    const match = /^\|\s*(\d+[a-z]?)\.[^|]*\|\s*([^|]+?)\s*\|/i.exec(line)
    if (match && results.has(match[1].toLowerCase()))
      results.get(match[1].toLowerCase()).push(match[2].trim().toUpperCase())
  }
  return required.flatMap((key) => {
    const values = results.get(key)
    return values.length === 1 && values[0] === "PASS" ? [] : [`${key}: ${values.join(", ") || "MISSING"}`]
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const failures = checkReport(readFileSync(process.argv[2], "utf8"))
    if (failures.length) {
      console.error(`Blocking report steps are not PASS: ${failures.join("; ")}`)
      process.exitCode = 1
    } else console.log("Blocking report steps 1–10b and 11a: PASS; 11b is informational")
  } catch {
    console.error("Cannot read verification report")
    process.exitCode = 1
  }
}
