// Exercise the actual production parser in fresh Node processes, once per TZ.
import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
const cases = [
  ["undefined", null],
  ["null", null],
  ["empty", null],
  ["whitespace", null],
  ["zero number", null],
  ["zero string", null],
  ["timestamp string", null],
  ["date only", "2026-10-22T00:00:00.000Z"],
  ["UTC", "2026-10-22T12:00:00.000Z"],
  ["plus 03", "2026-10-22T09:00:00.000Z"],
  ["plus 05", "2026-10-22T07:00:00.000Z"],
  ["minus 04", "2026-10-22T16:00:00.000Z"],
  ["no offset", "LOCAL"],
  ["leap valid", "2028-02-29T00:00:00.000Z"],
  ["leap invalid", null],
  ["february 30", null],
  ["april 31", null],
  ["month 00", null],
  ["month 13", null],
  ["day 00", null],
  ["invalid time", null],
  ["arbitrary", null],
  ["non-ISO valid", "NONISO"],
  ["non-ISO invalid", null],
  ["dot invalid", null],
  ["US invalid", null],
  ["US dash invalid", null],
  ["US valid", "NONISO"],
  ["partial", null],
  ["Date object", null],
  ["offset day boundary", "2026-10-21T21:30:00.000Z"],
]
const child = `import {parseCacheDate as p} from './lib/cache-date.ts'; const values=[undefined,null,'','   ',0,'0','1792670400000','2026-10-22','2026-10-22T12:00:00Z','2026-10-22T12:00:00+03:00','2026-10-22T12:00:00+05:00','2026-10-22T12:00:00-04:00','2026-10-22T12:00:00','2028-02-29T00:00:00Z','2027-02-29T00:00:00Z','2026-02-30T00:00:00Z','2026-04-31T00:00:00Z','2026-00-01','2026-13-01','2026-10-00','2026-10-22T24:01:00Z','garbage','2026/10/22','2026/02/30','2026.02.30','02/30/2026','02-30-2026','10/22/2026','2026-10',new Date('2026-10-22T00:00:00Z'),'2026-10-22T00:30:00+03:00']; console.log(JSON.stringify(values.map(x=>p(x)?.toISOString()??null)))`
const zones = {
  UTC: ["2026-10-22T12:00:00.000Z", "2026-10-22T00:00:00.000Z"],
  "Europe/Moscow": ["2026-10-22T09:00:00.000Z", "2026-10-21T21:00:00.000Z"],
  "Asia/Yekaterinburg": ["2026-10-22T07:00:00.000Z", "2026-10-21T19:00:00.000Z"],
  "Asia/Vladivostok": ["2026-10-22T02:00:00.000Z", "2026-10-21T14:00:00.000Z"],
}
for (const [tz, [local, noniso]] of Object.entries(zones)) {
  const actual = JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", child], {
      encoding: "utf8",
      env: { ...process.env, TZ: tz, NODE_NO_WARNINGS: "1" },
    })
  )
  for (const [i, [name, expected]] of cases.entries())
    test(`${tz}: ${name}`, () =>
      assert.equal(actual[i], expected === "LOCAL" ? local : expected === "NONISO" ? noniso : expected))
}
