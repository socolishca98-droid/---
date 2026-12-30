// Static PostgreSQL identifier audit; no database or Prisma engine is used.
import { readFileSync } from "node:fs"

function pgName(table, columns, suffix) {
  const prefix = Buffer.from(columns.length ? `${table}_${columns.join("_")}` : table, "utf8")
  // PostgreSQL identifiers have a 63-byte limit; Prisma preserves the suffix.
  let n = prefix.subarray(0, 63 - Buffer.byteLength(suffix)).toString("utf8")
  while (n.endsWith("\ufffd")) n = n.slice(0, -1)
  return n + suffix
}
function add(map, name, where, errors) {
  if (map.has(name)) errors.push(`duplicate name ${name}: ${map.get(name)} and ${where}`)
  else map.set(name, where)
}
export function schemaConstraintErrors(raw, sql) {
  const errors = [],
    names = new Map(),
    sqlNames = new Map(),
    relations = new Map(),
    fkNames = new Map(),
    tables = new Map()
  const source = raw.replace(/\/\/[^\n]*/g, "")
  for (const match of source.matchAll(/\bmodel\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
    const [, model, body] = match,
      table = body.match(/@@map\(\s*"([^"]+)"/)?.[1] ?? model,
      columns = new Map(),
      columnNames = new Map()
    add(tables, table, model, errors)
    for (const line of body.split("\n")) {
      const field = line.match(/^\s*(\w+)\s+([\w?\[\]]+)(.*)$/)
      if (!field) continue
      const [, key, type, rest] = field
      const column = rest.match(/@map\(\s*"([^"]+)"/)?.[1] ?? key
      columns.set(key, column)
      if (!rest.includes("@relation") && !type.includes("[]")) add(columnNames, column, `${model}.${key}`, errors)
    }
    for (const line of body.split("\n")) {
      const compound = line.match(/@@(index|unique|id)\s*\(\s*\[([^\]]+)\]([^\n]*)/)
      if (compound) {
        const [, kind, list, opts] = compound,
          fields = list.split(",").map((x) => x.trim().replace(/\(.*/, "")),
          suffix = kind === "index" ? "_idx" : kind === "unique" ? "_key" : "_pkey"
        const actual =
          opts.match(/\bmap\s*:\s*"([^"]+)"/)?.[1] ??
          (kind === "id"
            ? pgName(table, [], suffix)
            : pgName(
                table,
                fields.map((x) => columns.get(x) ?? x),
                suffix
              ))
        add(names, actual, `${model}.${fields.join(",")}`, errors)
      }
      const field = line.match(/^\s*(\w+)\s+([\w?\[\]]+)(.*)$/)
      if (!field) continue
      const [, key, type, rest] = field
      const id = rest.match(/@id(?:\(([^)]*)\))?/)
      if (id) {
        const actual = id[1]?.match(/\bmap\s*:\s*"([^"]+)"/)?.[1] ?? pgName(table, [], "_pkey")
        add(names, actual, `${model}.${key}`, errors)
      }
      const unique = rest.match(/@unique(?:\(([^)]*)\))?/)
      if (unique) {
        const actual = unique[1]?.match(/\bmap\s*:\s*"([^"]+)"/)?.[1] ?? pgName(table, [columns.get(key)], "_key")
        add(names, actual, `${model}.${key}`, errors)
      }
      const rel = rest.match(/@relation\(([^)]*)\)/)
      if (rel) {
        const relationName = rel[1].match(/^\s*"([^"]+)"/)?.[1] ?? rel[1].match(/\bname\s*:\s*"([^"]+)"/)?.[1]
        if (relationName) {
          const ends = relations.get(relationName) ?? []
          ends.push([model, type.replace(/[?\[\]]/g, ""), key])
          relations.set(relationName, ends)
        }
        const fields = rel[1]
          .match(/fields\s*:\s*\[([^\]]+)\]/)?.[1]
          ?.split(",")
          .map((x) => x.trim())
        if (fields) {
          const actual =
            rel[1].match(/\bmap\s*:\s*"([^"]+)"/)?.[1] ??
            pgName(
              table,
              fields.map((x) => columns.get(x) ?? x),
              "_fkey"
            )
          add(fkNames, `${table}:${actual}`, `${model}.${key}`, errors)
        }
      }
    }
  }
  for (const [name, ends] of relations)
    if (ends.length > 2 || (ends.length === 2 && !(ends[0][0] === ends[1][1] && ends[0][1] === ends[1][0])))
      errors.push(`duplicate relation name ${name}: ${JSON.stringify(ends)}`)
  const clean = sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, " ")
  for (const m of clean.matchAll(
    /\b(?:CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?|CONSTRAINT\s+)("[^"]+"|[A-Za-z_][\w$]*)/gi
  ))
    add(sqlNames, m[1].replace(/^"|"$/g, ""), "draft SQL", errors)
  return errors
}
export function auditFiles(schema = "prisma/schema.prisma", sql = "docs/draft-new-tables.sql") {
  return schemaConstraintErrors(readFileSync(schema, "utf8"), readFileSync(sql, "utf8"))
}
