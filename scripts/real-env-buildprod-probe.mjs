// Read-only catalog probe for the disposable CI database. No SQL data leaves it.
import pg from "pg"
const raw = process.env.DATABASE_URL ?? ""
let url
try {
  url = new URL(raw)
} catch {
  process.exit(2)
}
if (
  !["postgres:", "postgresql:"].includes(url.protocol) ||
  !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
  url.pathname !== "/scratch_buildprod" ||
  url.search ||
  url.hash ||
  process.env.DIRECT_URL !== raw ||
  !["--empty", "--inventory"].includes(process.argv[2])
) {
  console.error("scratch_buildprod probe rejected")
  process.exit(2)
}
const client = new pg.Client({ connectionString: raw })
try {
  await client.connect()
  const result = await client.query(`SELECT n.nspname AS schema, c.relname AS name, c.relkind::text AS kind
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE left(n.nspname,3) <> 'pg_' AND n.nspname <> 'information_schema'
     AND c.relkind IN ('r','p','v','m','S','i')
   UNION ALL SELECT n.nspname, p.proname, 'function' FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE left(n.nspname,3) <> 'pg_' AND n.nspname <> 'information_schema'
   UNION ALL SELECT n.nspname, t.typname, 'type' FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
   WHERE left(n.nspname,3) <> 'pg_' AND n.nspname <> 'information_schema'
     AND t.typtype IN ('e','d','r','m') AND t.typrelid=0
   ORDER BY 1,2,3`)
  if (process.argv[2] === "--empty" && result.rows.length) {
    console.error("scratch_buildprod is not empty")
    process.exitCode = 3
  } else console.log(JSON.stringify(result.rows))
} catch {
  console.error("scratch_buildprod catalog probe failed")
  process.exitCode = 1
} finally {
  await client.end().catch(() => {})
}
