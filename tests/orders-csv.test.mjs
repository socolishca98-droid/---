import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  importOrdersCsv,
  escapeCsvCell,
  exportOrdersCsv,
  ORDERS_CSV_MAX_BYTES,
  ORDERS_CSV_MAX_ROWS,
  MANUAL_IMPORT_TTL_MS,
} from "../lib/import/orders-csv.ts"
const now = new Date("2026-10-22T12:55:00Z"),
  enc = new TextEncoder()
const locations = { Москва: [55.75, 37.62], Рязань: [54.63, 39.69] }
const resolve = (city) =>
  locations[city]
    ? {
        id: city,
        city,
        point: { lat: locations[city][0], lng: locations[city][1] },
        region: null,
        timeZone: "Europe/Moscow",
      }
    : null
const run = (s) => importOrdersCsv(typeof s === "string" ? enc.encode(s) : s, "synthetic", resolve, now)
const header =
  "откуда;куда;дата погрузки с;дата погрузки по;вес т;объём м³;тип кузова;ставка ₽;заказчик;внешний номер;комментарий"
const a = "Москва;Рязань;2026-10-22T13:00:00Z;;8;20;Тент;100000;Клиент;X;Обычный"
const b = "Рязань;Москва;2026-10-23T00:00:00Z;2026-10-23T20:00:00Z;;12;Тент;;Другой;Y;Тест"
test("sample: organisation-scoped data, null unknown rate, unknown window and resolver error", async () => {
  const x = await run(readFileSync("docs/examples/orders-sample.csv"))
  assert.equal(x.accepted.length, 2)
  assert.equal(x.rejected.length, 1)
  assert.equal(x.rejected[0].поле, "from")
  assert.equal(x.warnings.length, 1)
  assert.ok(
    x.accepted.every((v) => v.organizationId === "synthetic" && v.source === "manual_import" && !("contactPhone" in v))
  )
  assert.equal(x.accepted.find((v) => v.externalId === "SAMPLE-2").price, null)
  assert.equal(x.accepted.find((v) => v.externalId === "SAMPLE-2").priceStatus, "UNKNOWN")
  assert.equal(Date.parse(x.accepted[0].expiresAt) - now.getTime(), MANUAL_IMPORT_TTL_MS)
})
test("delimiter, BOM, case insensitive English headings and multiline quoted fields", async () => {
  for (const prefix of ["", "\uFEFF"])
    for (const [sep, row] of [
      [";", a],
      [",", 'Москва,Рязань,2026-10-22T13:00:00Z,,8,20,Тент,100000,Клиент,X,"один, два\r\nтри"'],
    ]) {
      const h =
        sep === ";"
          ? header
          : "FROM,TO,PICKUP_START,PICKUP_END,WEIGHT_T,VOLUME_M3,BODY_TYPE,RATE_RUB,CUSTOMER,EXTERNAL_ID,COMMENT"
      const x = await run(prefix + h + "\r\n" + row + "\r\n")
      assert.equal(x.accepted.length, 1, JSON.stringify(x))
      assert.equal(x.rejected.length, 0)
      if (sep === ",") assert.equal(x.accepted[0].comment, "один, два\r\nтри")
    }
})
test("resolver can supply coordinates without a routing Place object", async () => {
  const csv = enc.encode(header + "\n" + a)
  const result = await importOrdersCsv(
    csv,
    "synthetic",
    (city) => {
      const point = locations[city]
      return point ? { lat: point[0], lng: point[1] } : null
    },
    now
  )
  assert.equal(result.accepted.length, 1)
  assert.equal(result.accepted[0].pickup.city, "Москва")
  assert.equal(result.accepted[0].pickup.timeZone, null)
})
test("required headers and row fields, invalid interval and unknown city are reported", async () => {
  const h = await run("куда;вес т\nМосква;1")
  assert.ok(h.rejected.some((x) => x.поле === "from"))
  assert.ok(h.rejected.some((x) => x.поле === "start"))
  const x = await run(
    header +
      "\n" +
      [
        ";Рязань;2026-10-22;;;20;Тент;;;X;",
        "Неизвестно;Рязань;2026-10-22;;;;Тент;;;Y;",
        "Москва;Рязань;2026-10-23;2026-10-22;1;;Тент;;;Z;",
      ].join("\n")
  )
  assert.ok(x.rejected.some((e) => e.поле === "from" && e.причина === "Обязательное поле"))
  assert.ok(x.rejected.some((e) => e.поле === "from" && e.причина === "Город не найден"))
  assert.ok(x.rejected.some((e) => e.поле === "weight/volume"))
  assert.ok(x.rejected.some((e) => e.поле === "end"))
})
test("duplicates remain and are flagged; input permutation preserves accepted and warnings", async () => {
  const a2 = a.replace(";X;", ";Z;"),
    first = await run([header, a, b, a2].join("\n")),
    second = await run([header, a2, b, a].join("\n"))
  assert.equal(first.accepted.length, 3)
  assert.equal(first.accepted.filter((x) => x.duplicate).length, 2)
  assert.deepEqual(first, second)
  const identical = await run([header, a, a].join("\n"))
  assert.equal(identical.accepted.length, 2)
  assert.notEqual(identical.accepted[0].id, identical.accepted[1].id)
  assert.ok(identical.accepted.every((x) => x.duplicate))
  const sameExternal = await run([header, a, b.replace(";Y;", ";X;")].join("\n"))
  assert.ok(sameExternal.accepted.every((x) => x.duplicate))
})
test("spreadsheet formula escaping protects exported CSV cells", () => {
  for (const value of ["=1+1", "+cmd", "-2", "@test", " \t=1"]) assert.ok(escapeCsvCell(value).startsWith("'"))
  assert.equal(escapeCsvCell('A,"B"'), '"A,""B"""')
  assert.equal(escapeCsvCell("обычный"), "обычный")
})
test("CSV export escapes formula values in every user-supplied field", async () => {
  const parsed = await run(header + "\n" + a.replace(";Клиент;X;Обычный", ";=customer;+external;@comment"))
  assert.equal(parsed.accepted.length, 1)
  const csv = exportOrdersCsv(parsed.accepted)
  assert.ok(csv.includes("'=customer"))
  assert.ok(csv.includes("'+external"))
  assert.ok(csv.includes("'@comment"))
})
test("limits, malformed CSV and non-UTF8 are explicit file errors", async () => {
  assert.equal((await run(new Uint8Array(ORDERS_CSV_MAX_BYTES + 1))).rejected[0].поле, "file")
  assert.equal((await run(new Uint8Array([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]))).rejected[0].поле, "encoding")
  assert.equal((await run(header + '\n"незакрыто')).rejected[0].поле, "csv")
  assert.equal((await run(header + "\n" + (a + "\n").repeat(ORDERS_CSV_MAX_ROWS + 1))).rejected[0].поле, "csv")
})
