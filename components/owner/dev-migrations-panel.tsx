// components/owner/dev-migrations-panel.tsx — «Миграции БД» в кабинете разработчика.
//
// Зачем: ручные SQL-миграции (prisma/sql/*.postgres.sql для боевого PostgreSQL)
// раньше применял человек через psql. Теперь — одна кнопка прямо в кабинете
// владельца: видно, какие файлы миграций есть в репозитории и какие уже
// применены, кнопка «Применить недостающие» накатывает остальные.
//
// Безопасность: эндпоинт доступен только владельцу платформы (как и весь
// кабинет), CSRF — на уровне proxy.ts, имена файлов — строго из репозитория.

"use client"

import { useEffect, useState } from "react"
import { CheckCircle2, Database, Loader2, RefreshCw, ShieldAlert } from "lucide-react"

import { Panel, formatDateTime } from "@/components/owner/owner-ui"
import { useJsonApi } from "@/hooks/use-json-api"

interface MigrationItem {
  name: string
  file: string
  applied: boolean
  appliedAt: string | null
  note: string | null
  /** PostgreSQL: есть только SQLite-вариант — применить нельзя, но видно владельцу */
  unavailable?: boolean
  reason?: string | null
}

interface MigrationStatus {
  success: boolean
  dialect: "postgres" | "sqlite"
  pending: number
  migrations: MigrationItem[]
}

interface ApplyResponse {
  success: boolean
  applied: string[]
  autoAccepted: string[]
  failed: Array<{ name: string; error: string }>
  auditLogged: boolean
  auditWarning?: string
  error?: string
}

export function DevMigrationsPanel() {
  const api = useJsonApi<MigrationStatus>("/api/admin/dev/migrate")
  const [applying, setApplying] = useState(false)
  const [result, setResult] = useState<ApplyResponse | null>(null)

  const migrations = api.data?.migrations ?? []
  const pending = api.data?.pending ?? 0
  const unavailableCount = migrations.filter((m) => m.unavailable && !m.applied).length

  const apply = async () => {
    const names = migrations.filter((m) => !m.applied && !m.unavailable).map((m) => m.name)
    if (names.length === 0) return
    const ok = window.confirm(
      `Применить ${names.length} миграций к базе?\n\n${names.join("\n")}\n\n` +
        "Файлы берутся из prisma/sql/, каждый — одной транзакцией. Действие будет записано в журнал.",
    )
    if (!ok) return
    setApplying(true)
    setResult(null)
    try {
      const response = await fetch("/api/admin/dev/migrate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      })
      const body = (await response.json().catch(() => null)) as ApplyResponse | null
      setResult(
        body ?? {
          success: false,
          applied: [],
          autoAccepted: [],
          failed: [{ name: "—", error: `Сервер ответил ${response.status} без тела` }],
          auditLogged: false,
        },
      )
      api.reload()
    } catch (error) {
      setResult({
        success: false,
        applied: [],
        autoAccepted: [],
        failed: [{ name: "—", error: error instanceof Error ? error.message : String(error) }],
        auditLogged: false,
      })
    } finally {
      setApplying(false)
    }
  }

  return (
    <Panel
      title={`Миграции БД: ${pending === 0 ? "все применены" : `недостаёт ${pending}`}`}
      action={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => api.reload()}
            disabled={api.loading}
            aria-label="Обновить список миграций"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border transition-colors hover:bg-secondary"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${api.loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => void apply()}
            disabled={applying || pending === 0 || api.loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-[12.5px] font-medium text-primary-foreground transition-opacity disabled:cursor-not-allowed disabled:opacity-40 hover:opacity-90"
          >
            {applying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Database className="h-3.5 w-3.5" />}
            Применить недостающие
          </button>
        </div>
      }
    >
      {api.loading && !api.data ? (
        <p className="flex items-center gap-2 px-4 py-4 text-[13px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Читаю prisma/sql/…
        </p>
      ) : api.error ? (
        <p className="px-4 py-6 text-center text-[13px] text-destructive">{api.error}</p>
      ) : migrations.length === 0 ? (
        <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">
          В prisma/sql/ для этой базы ({api.data?.dialect === "postgres" ? "PostgreSQL" : "SQLite"}) файлов нет
        </p>
      ) : (
        <div className="divide-y divide-border">
          {migrations.map((migration) => (
            <div key={migration.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-foreground/90" title={migration.file}>
                {migration.file}
              </span>
              {migration.unavailable && !migration.applied ? (
                <span
                  className="inline-flex items-center gap-1 rounded bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
                  title={migration.reason ?? "Миграция недоступна на этой базе"}
                >
                  нет postgres-файла
                </span>
              ) : migration.applied ? (
                <span
                  className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-400"
                  title={migration.note ?? "Применена"}
                >
                  <CheckCircle2 className="h-3 w-3" /> применена
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-400">
                  ожидает
                </span>
              )}
              <span className="whitespace-nowrap text-[11.5px] text-muted-foreground">
                {migration.appliedAt ? formatDateTime(migration.appliedAt) : "—"}
              </span>
            </div>
          ))}
        </div>
      )}

      {result ? (
        <div
          className={`border-t border-border px-4 py-3 text-[12.5px] ${
            result.success ? "text-emerald-400" : "text-destructive"
          }`}
        >
          {result.applied.length > 0 ? <p>Применено: {result.applied.join(", ")}</p> : null}
          {result.autoAccepted.length > 0 ? (
            <p className="text-amber-400">Уже были применены вручную (помечены): {result.autoAccepted.join(", ")}</p>
          ) : null}
          {result.failed.map((failure) => (
            <p key={failure.name} className="mt-1 break-words">
              {failure.name}: {failure.error}
            </p>
          ))}
          {result.auditWarning ? (
            <p className="mt-1 flex items-center gap-1.5 text-amber-400">
              <ShieldAlert className="h-3.5 w-3.5" /> {result.auditWarning}
            </p>
          ) : null}
        </div>
      ) : null}

      <p className="px-4 pb-3 pt-2 text-[12px] text-muted-foreground">
        Имя диалекта выбирается по DATABASE_URL (.postgres.sql для PostgreSQL, .sql для SQLite).
        Каждый файл применяется одной транзакцией; «уже существовало» засчитывается как
        «применено вручную». Запуск пишется в журнал действий.
        {unavailableCount > 0
          ? ` Миграций без postgres-варианта: ${unavailableCount} — на этой базе не применяются (нужны вручную, см. scripts/db-sql.mjs).`
          : ""}
      </p>
    </Panel>
  )
}
