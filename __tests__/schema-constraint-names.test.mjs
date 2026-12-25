import {test,expect} from 'vitest'
import {readFileSync} from 'node:fs'
import {auditFiles,schemaConstraintErrors} from '../scripts/check-schema-constraint-names.mjs'

test('all Prisma and draft constraint names are unique for PostgreSQL',()=>{
 expect(auditFiles(process.env.SCHEMA_CONSTRAINT_FILE||'prisma/schema.prisma')).toEqual([])
})
test('recognises implicit truncated names, explicit maps and duplicate relations',()=>{
 const schema=readFileSync('prisma/schema.prisma','utf8').replace(', map: "elo_scope_state_observed_idx"','').replace(', map: "elo_scope_route_observed_idx"','')
 expect(schemaConstraintErrors(schema,readFileSync('docs/draft-new-tables.sql','utf8')).join('\n')).toContain('ExternalLoadObservation_organizationId_connectionGeneration_idx')
 const sample='model A {\n  x String @unique(map: "same")\n  y String @unique(map: "same")\n}\n'
 expect(schemaConstraintErrors(sample,'').join('\n')).toContain('duplicate name same')
 expect(schemaConstraintErrors('', 'CREATE INDEX "x" ON "T" ("a"); CREATE INDEX "x" ON "T" ("b");').join('\n')).toContain('duplicate name x')
 const relation='model A {\n b B @relation("reused")\n c C @relation("reused")\n}\nmodel B {\n a A @relation("reused")\n}\n'
 expect(schemaConstraintErrors(relation,'').join('\n')).toContain('duplicate relation name reused')
 const mapped='model A {\n x String @map("same")\n y String @map("same")\n}\n'
 expect(schemaConstraintErrors(mapped,'').join('\n')).toContain('duplicate name same')
})
test('explicit observation index maps match draft DDL',()=>{
 const schema=readFileSync('prisma/schema.prisma','utf8'),sql=readFileSync('docs/draft-new-tables.sql','utf8')
 for(const name of ['elo_scope_state_observed_idx','elo_scope_route_observed_idx']){
  expect(schema).toContain(`map: "${name}"`);expect(sql).toContain(`CREATE INDEX "${name}"`)
 }
})
