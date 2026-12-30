import { test, expect } from "vitest"
import { readFileSync } from "node:fs"
import { auditFiles, schemaConstraintErrors } from "../scripts/check-schema-constraint-names.mjs"

test("all Prisma and draft constraint names are unique for PostgreSQL", () => {
  expect(auditFiles(process.env.SCHEMA_CONSTRAINT_FILE || "prisma/schema.prisma")).toEqual([])
})
test("recognises implicit truncated names, explicit maps and duplicate relations", () => {
  const schema = readFileSync("prisma/schema.prisma", "utf8")
    .replace(', map: "elo_scope_state_observed_idx"', "")
    .replace(', map: "elo_scope_route_observed_idx"', "")
  expect(schemaConstraintErrors(schema, readFileSync("docs/draft-new-tables.sql", "utf8")).join("\n")).toContain(
    "ExternalLoadObservation_organizationId_connectionGeneration_idx"
  )
  const sample = 'model A {\n  x String @unique(map: "same")\n  y String @unique(map: "same")\n}\n'
  expect(schemaConstraintErrors(sample, "").join("\n")).toContain("duplicate name same")
  expect(
    schemaConstraintErrors("", 'CREATE INDEX "x" ON "T" ("a"); CREATE INDEX "x" ON "T" ("b");').join("\n")
  ).toContain("duplicate name x")
  const relation =
    'model A {\n b B @relation("reused")\n c C @relation("reused")\n}\nmodel B {\n a A @relation("reused")\n}\n'
  expect(schemaConstraintErrors(relation, "").join("\n")).toContain("duplicate relation name reused")
  const mapped = 'model A {\n x String @map("same")\n y String @map("same")\n}\n'
  expect(schemaConstraintErrors(mapped, "").join("\n")).toContain("duplicate name same")
})
test("explicit observation index maps match draft DDL", () => {
  const schema = readFileSync("prisma/schema.prisma", "utf8"),
    sql = readFileSync("docs/draft-new-tables.sql", "utf8")
  for (const name of ["elo_scope_state_observed_idx", "elo_scope_route_observed_idx"]) {
    expect(schema).toContain(`map: "${name}"`)
    expect(sql).toContain(`CREATE INDEX "${name}"`)
  }
})

test("draft SQL indexes and foreign keys match Prisma maps or generated names", () => {
  const schema = readFileSync("prisma/schema.prisma", "utf8"),
    sql = readFileSync("docs/draft-new-tables.sql", "utf8").replace(/--[^\n]*/g, "")
  const tables = ["ExternalLoadObservation", "AtiBoardsAccessScope", "ManualOrderContact", "ManualImportedLoad"]
  const pgName = (table, fields, suffix) =>
    Buffer.from(`${table}_${fields.join("_")}`)
      .subarray(0, 63 - Buffer.byteLength(suffix))
      .toString() + suffix
  for (const table of tables) {
    const body = schema.match(new RegExp(`model ${table} \\{([\\s\\S]*?)\\n\\}`))[1]
    const expected = []
    for (const match of body.matchAll(/@@(index|unique)\(\[([^\]]+)\]([^\n]*)/g)) {
      const fields = match[2].split(",").map((x) => x.trim()),
        kind = match[1],
        name = match[3].match(/map:\s*"([^"]+)"/)?.[1] ?? pgName(table, fields, kind === "index" ? "_idx" : "_key")
      expected.push({ name, fields, unique: kind === "unique" })
    }
    const indexes = [
      ...sql.matchAll(new RegExp(`CREATE (UNIQUE )?INDEX "([^"]+)" ON "${table}" \\(([^)]+)\\)`, "g")),
    ].map((m) => ({ name: m[2], fields: [...m[3].matchAll(/"([^"]+)"/g)].map((x) => x[1]), unique: !!m[1] }))
    expect(indexes.sort((a, b) => a.name.localeCompare(b.name))).toEqual(
      expected.sort((a, b) => a.name.localeCompare(b.name))
    )
    const tableSql = sql.match(new RegExp(`CREATE TABLE "${table}" \\(([\\s\\S]*?)\\n\\);`))[1]
    const relations = [...body.matchAll(/@relation\(([^)]*fields:\s*\[([^\]]+)\][^)]*)\)/g)].map((m) => {
      const fields = m[2].split(",").map((x) => x.trim())
      return { name: m[1].match(/map:\s*"([^"]+)"/)?.[1] ?? pgName(table, fields, "_fkey"), fields }
    })
    const constraints = [...tableSql.matchAll(/CONSTRAINT "([^"]+)" FOREIGN KEY \(([^)]+)\)/g)].map((m) => ({
      name: m[1],
      fields: [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]),
    }))
    expect(constraints.sort((a, b) => a.name.localeCompare(b.name))).toEqual(
      relations.sort((a, b) => a.name.localeCompare(b.name))
    )
  }
})
