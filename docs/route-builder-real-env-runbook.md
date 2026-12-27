# Проверка стенда GitHub Actions

Локальный запуск владельцем **ОТМЕНЁН**. `real-env-verify` автоматически запускается на PR для указанных путей: отдельный PostgreSQL service и, после 6f, отдельная БД для SQL-наборов. Production-секреты не используются. Скрипт публикует полный обезличенный отчёт комментарием; при длинном отчёте — несколькими частями с номерами. Статус job сам по себе не заменяет вердикт отчёта.

## Где читать

1. Откройте PR #60 на GitHub, вкладку **Conversation**.
2. Найдите последний комментарий **real-env-verify**; прочитайте все части, если их несколько.
3. При красном вердикте сохраните текст ошибки; при необходимости скопируйте комментарий в чат, предварительно проверив отсутствие секретов. Агент также читает отчёт через GitHub API; запускать команды владельцу не нужно.

| Шаг | Что проверяется |
|---|---|
| 1–2 | Окружение и установка зафиксированных зависимостей |
| 3–4 | Prisma generate; validate PostgreSQL-копии и SQLite-схемы |
| 5 | Диагностики TypeScript и сравнение с baseline при доступном baseline job |
| 6a–6f | Пустота, db push, diff, R4 DROP и два последовательных прохода пяти build SQL, diff, draft и diff |
| 7–8 | Node, основной Vitest и отдельный isolation; исключённые SQL/PGlite отдельно |
| 7b–8b | SQL-наборы на отдельной пустой `scratch_suites`; запускаются только после завершения 6f |
| 9 | Сравнение известных и новых причин падений |

При красном вердикте не считать стенд готовым: в отчёте есть полные ошибки и статусы. Diff 6e/6f — находка, не команда к исполнению. До проверки доступа preview к production не открывать Vercel preview PR #60 и не сливать main. Результаты на одноразовой БД не заменяют проверку реальных данных и production; synthetic не означает реальный HTTP, браузер или производительность.

### Безопасность schema diff и шаг 10

**ОПАСНО: `db push` / `migrate dev` на рабочей БД может удалить обнаруженные в diff 6e объекты; запускать запрещено.** Не применять предложенные diff автоматически. Подробная классификация — в readiness.

Шаг 10 Actions создаёт третью пустую локальную `scratch_build`, проверяет её пустоту и имя до `db push`, затем выполняет команду из `vercel.json` — `npm run build`, без deploy. Это не воспроизведение production-настроек Vercel: `VERCEL_ENV` не задаётся, поэтому production-only deploy SQL пропускается. Результат и последние 80 строк — в комментарии PR. Одноразовая БД не заменяет реальные данные и проверку production.

## v13: незавершённые проверки и запрет развёртывания

Результаты одноразового PostgreSQL service не подтверждают работоспособность или безопасность реального preview/production. Preview PR #60 открывать и main сливать нельзя до устранения красных шагов и отдельного разрешения. Не применять `db push` к существующим базам: raw-SQL таблицы без моделей Prisma им не управляются.

Baseline проверяется в чистом checkout вне workspace диагностического harness; перед TypeScript проверяется `git status --porcelain --untracked-files=all`. Списки ошибок отдельно сравниваются с baseline. Ранее напечатанные исторические сигнатуры не являются классификацией относительно baseline.

`package.json:9` выполняет четыре deploy-скрипта до Next build. `deploy-vehicle-expenses.mjs:3–7`, `deploy-route-crew-uniqueness.mjs:6–10`, `deploy-assistant-draft.mjs:3–7` запускают SQL только при `VERCEL_ENV=production` и PostgreSQL `DATABASE_URL`; `deploy-payment-ledger.mjs:5–18` дополнительно допускает `LEDGER_MIGRATION_CI=1` только для локальной `/ledger_ci`. Шаг 10 без `VERCEL_ENV=production` не проверяет production-ветку; требуемый отдельный четвёртый `scratch_buildprod` с двумя сборками пока отсутствует. Запускать SQL вне одноразового service запрещено.

Заблокировано: преобразование cache в order без ложного подтверждения требует переработки семантики `prepareOrders` (`lib/routing/prepare-orders.ts:219–257`); direct route запрещён `app/api/routes/route.ts:649–662`. Вызов ATI отдаёт телефон только в ответе и не сохраняет отдельную запись клика (`app/api/ati/loads/contacts/route.ts:99–127`); использовать `AtiCache.contactPhone` как доказательство запрещено. Отдельный `ManualOrderContact` доступен при `ROUTE_MANUAL_ORDER_CONTACTS=1`; неоднозначное `Order.clientContact` по-прежнему скрыто.

### v14: production-ветка build на одноразовой базе

Шаг 10b создаёт четвёртую базу `scratch_buildprod` внутри того же одноразового PostgreSQL service. `runBuildProdCheck` допускает только точный локальный URL без параметров, не принимает production-окружение wrapper и несовпадающие `DATABASE_URL`/`DIRECT_URL`; read-only catalog probe отказывает при непустой базе до `db push`. Затем обе сборки идут с одинаковыми адресами на эту базу, `VERCEL_ENV=production`, без production `NODE_ENV` wrapper и с сетевым guard. Вывод deploy-entry, последние 80 строк каждой сборки и разница объектов пишутся в отчёт. Статус Actions job не заменяет таблицу комментария. Реальные существующие базы и секреты не используются; preview и merge по-прежнему запрещены.

**Фактическая находка v14 Actions №1 (`b8c597e`, 51907380494):** каталог был пуст, `db push` PASS, обе сборки FAIL. Оба раза выполнен вход в `deploy-payment-ledger.mjs` (две команды SQL успешны) и `deploy-vehicle-expenses.mjs`; последующие `deploy-route-crew-uniqueness.mjs`, `deploy-assistant-draft.mjs` и Next build не достигнуты. Дословно: `ERROR: VehicleExpense already exists without migration marker`. Причина: Prisma `db push` уже создаёт `VehicleExpense`, а защищённый `prisma/deploy-migrations/2026-12-13-vehicle-expenses.postgres.sql:17–19` намеренно отказывается применять миграцию без `VehicleExpenseMigration`. Миграцию и существующие данные не менять, таблицу после push не удалять для искусственного PASS. Требуется отдельно согласованная стратегия начального состояния/миграций.

После первой сборки по сравнению с `db push` обнаружены таблицы `PaymentLedgerState`, `PaymentLedgerEntry`, `PaymentLedgerReview`, `PaymentLedgerVoid`, `PaymentLedgerMigration`, `PaymentLedgerCorrectionMigration`, функция `payment_ledger_immutable` и связанные индексы, включая `Order_organizationId_id_ledger_key`; после второй — те же объекты относительно снимка после push. Полный каталог, оба фрагмента вывода и имена индексов — в комментарии PR того запуска. Это только одноразовая база и не подтверждает производство.

**Уточнение v15 к исторической записи выше:** по прямому разрешению владельца R4 DROP допустим только внутри свежей одноразовой `scratch_buildprod`, после проверки пустоты и `db push`: используется тот же разобранный из пяти build-SQL список объектов и тот же `dropBuildSql`, что в 6d. После DROP запускаются две production-сборки; ошибка DROP блокирует обе. Это не разрешение удалять объекты или запускать `db push` в существующей БД. Исторический FAIL v14 остаётся фактом.

## v18 (работа не завершена)
В Actions допускаются только три проверенные пустые локальные scratch-БД: `scratch_old_base`, `scratch_old_branch`, `scratch_new_tables`. Последняя дополнительно получает черновик SQL исключительно после старой схемы, R4, сборки и тестового заполнения. Реальные базы, Vercel и Supabase не используются. Новый прямой observation-пробник отключает сеть; результаты и ограничения см. в отчёте шага 11. Незавершённая матрица флагов и необъяснённые отличия ответов — FAIL, даже если job завершён успешно.
