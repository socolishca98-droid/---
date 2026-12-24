#!/usr/bin/env node
// Safety-only scaffold. Real execution is intentionally blocked: checked-in
// Prisma migrations are SQLite, while this requested target is PostgreSQL.
// No dependencies, subprocesses, database connections, or filesystem writes.
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

export const DRY_RUN_PLAN = [
 'DRY RUN — команды не выполняются, соединения не создаются, файлы не записываются.',
 '1. Окружение: Node/npm; Docker не обязателен.',
 '2. npm ci (кроме --skip-install).',
 '3. Prisma generate для PostgreSQL.',
 '4. Prisma validate для PostgreSQL.',
 '5. tsc --noEmit: число и первые 30 уникальных диагностик.',
 '6. Проверка пустоты БД, миграции, SQL-черновик, Prisma diff — ЗАБЛОКИРОВАНО: имеющиеся миграции SQLite, цель PostgreSQL.',
 '7. Node: последовательно, отдельный процесс на файл; DB/SQL только с --with-sql-suites.',
 '8. Vitest: SQL/PGlite только с --with-sql-suites.',
 '9. Таблица результатов и сравнение с известными ошибками в artifacts/real-env-report.md.',
 'Реальный запуск заблокирован до согласования PostgreSQL-миграций; отчёт не создан.'
]

export function validateTarget(raw,{acknowledgeRemote=false,nodeEnv='',userTables}={}) {
 if(nodeEnv.toLowerCase()==='production')return {ok:false,reason:'production_environment'}
 let url
 try { url=new URL(raw) } catch {return {ok:false,reason:'invalid_url'}}
 if(!['postgres:','postgresql:'].includes(url.protocol))return {ok:false,reason:'postgres_required'}
 const hostname=url.hostname.toLowerCase().replace(/^\[|\]$/g,'')
 if(!hostname)return {ok:false,reason:'invalid_host'}
 let database
 try {database=decodeURIComponent(url.pathname.slice(1))}catch{return {ok:false,reason:'invalid_database'}}
 if(!database || database.includes('/'))return {ok:false,reason:'invalid_database'}
 const local=['localhost','127.0.0.1','::1','host.docker.internal'].includes(hostname)
 if(!local && (!acknowledgeRemote || !/(test|tmp|scratch)/i.test(database)))return {ok:false,reason:'remote_requires_throwaway_ack_and_name'}
 if(userTables!==undefined && (!Number.isSafeInteger(userTables)||userTables<0||userTables>0))return {ok:false,reason:'database_not_empty'}
 return {ok:true}
}
export function maskUrl(raw) {
 try {const url=new URL(raw);if(url.username)url.username='REDACTED';if(url.password)url.password='REDACTED';url.search='';url.hash='';return url.toString()} catch {return '[INVALID URL REDACTED]'}
}
// Broad denylist covers all repo ATI/OSRM variables and secret-bearing names;
// runtime consumers can only receive the explicit test DB URL in future.
export function scrubEnv(input) {
 const out={}
 for(const [key,value] of Object.entries(input)) {
  if(/ATI|OSRM|PAYMENT|LEDGER|DEPLOY|TOKEN|SECRET|PASSWORD|PASSWD|API.?KEY|PRIVATE.?KEY|DATABASE_URL|DIRECT_URL|POSTGRES_URL|S3_ACCESS_KEY|AUTH|COOKIE/i.test(key))continue
  out[key]=value
 }
 out.OSRM_PUBLIC='off';out.NODE_ENV='test';out.ATI_BOARDS_OBSERVATIONS='0'
 return out
}
export function main(args,env=process.env,io={log:console.log,error:console.error}) {
 const flags=new Set(args.filter(x=>x.startsWith('--')&&!x.includes('=')))
 const allowed=new Set(['--skip-install','--with-sql-suites','--dry-run','--i-know-this-is-a-throwaway-db'])
 if([...flags].some(f=>!allowed.has(f)) || args.some(x=>!x.startsWith('--')) || args.some(x=>x.includes('=')&&!x.startsWith('--database-url='))) {io.error('Неизвестный аргумент.');return 2}
 const urls=args.filter(x=>x.startsWith('--database-url='))
 if(urls.length!==1){io.error('Нужен ровно один --database-url.');return 2}
 const url=urls[0].slice('--database-url='.length)
 const checked=validateTarget(url,{nodeEnv:env.NODE_ENV??'',acknowledgeRemote:flags.has('--i-know-this-is-a-throwaway-db')})
 if(!checked.ok){io.error(`Отказ защиты: ${checked.reason}.`);return 2}
 if(flags.has('--dry-run')){for(const line of DRY_RUN_PLAN)io.log(line);return 0}
 io.error('Реальный запуск отключён: prisma/migrations/migration_lock.toml задаёт sqlite, а запрошена PostgreSQL БД. Нужен согласованный источник PostgreSQL-миграций. Никаких команд не выполнялось.')
 return 1
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href)process.exitCode=main(process.argv.slice(2))
