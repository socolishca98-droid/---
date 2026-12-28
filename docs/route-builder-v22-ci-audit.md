# v22: CI/CD, запуск 52232740946

Workflow `.github/workflows/ci.yml`; Node 22. Job `test` не задаёт env или service, выполняет `npm ci`, `npm run test`, затем при успехе `npm run audit:orgs`. Только job `ledger-postgres` имеет PostgreSQL 16 и локальный DATABASE_URL. Пропущенные `build` и `docker` не имеют шагов в API. Дословные многострочные shell-последовательности в `ci.yml`; здесь показаны команды и все статусы API.

| Job | Шаг | Команда / action | Статус |
|---|---|---|---|
| lint | Set up job | `GitHub runner setup` | success |
| lint | Run actions/checkout@v4 | `actions/checkout@v4` | success |
| lint | Run actions/setup-node@v4 | `actions/setup-node@v4 (Node 22)` | success |
| lint | Run npm ci | `npm ci` | success |
| lint | Run npm run lint | `npm run lint` | success |
| lint | Prettier (только изменённые файлы — ratchet) | `npm run format:pr` | failure |
| lint | Post Run actions/setup-node@v4 | `action post-cleanup` | skipped |
| lint | Post Run actions/checkout@v4 | `action post-cleanup` | success |
| lint | Complete job | `runner cleanup` | success |
| typecheck | Set up job | `GitHub runner setup` | success |
| typecheck | Run actions/checkout@v4 | `actions/checkout@v4` | success |
| typecheck | Run actions/setup-node@v4 | `actions/setup-node@v4 (Node 22)` | success |
| typecheck | Run npm ci | `npm ci` | success |
| typecheck | Run npm run typecheck | `npm run typecheck` | success |
| typecheck | Post Run actions/setup-node@v4 | `action post-cleanup` | success |
| typecheck | Post Run actions/checkout@v4 | `action post-cleanup` | success |
| typecheck | Complete job | `runner cleanup` | success |
| test | Set up job | `GitHub runner setup` | success |
| test | Run actions/checkout@v4 | `actions/checkout@v4` | success |
| test | Run actions/setup-node@v4 | `actions/setup-node@v4 (Node 22)` | success |
| test | Run npm ci | `npm ci` | success |
| test | Run npm run test | `npm run test` | failure |
| test | Run npm run audit:orgs | `npm run audit:orgs` | skipped |
| test | Post Run actions/setup-node@v4 | `action post-cleanup` | skipped |
| test | Post Run actions/checkout@v4 | `action post-cleanup` | success |
| test | Complete job | `runner cleanup` | success |
| ledger-postgres | Set up job | `GitHub runner setup` | success |
| ledger-postgres | Initialize containers | `PostgreSQL 16 service initialization` | success |
| ledger-postgres | Run actions/checkout@v4 | `actions/checkout@v4` | success |
| ledger-postgres | Run actions/setup-node@v4 | `actions/setup-node@v4 (Node 22)` | success |
| ledger-postgres | Run npm ci | `npm ci` | success |
| ledger-postgres | Run npm run test:build | `npm run test:build` | success |
| ledger-postgres | Prepare isolated PostgreSQL fixture | `psql CREATE TABLE; psql INSERT; LEDGER_MIGRATION_CI=1 node scripts/deploy-payment-ledger.mjs ×2` | success |
| ledger-postgres | Exercise real Prisma transactions | `node --test tests/postgres/ledger.integration.mjs` | success |
| ledger-postgres | Vehicle expenses migration and Prisma transactions | `node -r ./scripts/register-path-alias.cjs -r ts-node/register/transpile-only --test tests/postgres/vehicle-expenses.integration.cjs` | success |
| ledger-postgres | Assistant draft migration and real Prisma access | `node --test tests/postgres/assistant-draft.integration.mjs` | success |
| ledger-postgres | Post Run actions/setup-node@v4 | `action post-cleanup` | success |
| ledger-postgres | Post Run actions/checkout@v4 | `action post-cleanup` | success |
| ledger-postgres | Stop containers | `runner service cleanup` | success |
| ledger-postgres | Complete job | `runner cleanup` | success |
| security | Set up job | `GitHub runner setup` | success |
| security | Run actions/checkout@v4 | `actions/checkout@v4` | success |
| security | Run actions/setup-node@v4 | `actions/setup-node@v4 (Node 22)` | success |
| security | npm audit (high и выше — падаем) | `npm audit --audit-level=high` | failure |
| security | Секреты не должны быть в коде и в git | `grep / git ls-files; см. ci.yml:143–155` | skipped |
| security | Post Run actions/setup-node@v4 | `action post-cleanup` | skipped |
| security | Post Run actions/checkout@v4 | `action post-cleanup` | success |
| security | Complete job | `runner cleanup` | success |
| build | вся job | — | skipped |
| docker | вся job | — | skipped |

## Локальный `npm run test` без TS loader

Node v22.22.3 после Prisma generate; внешняя сеть заблокирована `tests/support/offline-network-guard.cjs` через NODE_OPTIONS (в отличие от CI). `npm run test` → `npm run test:unit` → `npm run test:build` PASS → `node --test tests/*.test.mjs` FAIL: 54 файла. Ниже первая распознанная строка ошибки на файл; это не лог GitHub. Класс «новый файл» основан на git baseline, но не доказывает, что все его ошибки являются регрессиями кода. Для одного теста ниже затем добавлен импорт resolver и standalone прошёл; полного штатного прогона после этого изменения в этом списке нет.

| Файл | Первая строка ошибки | Класс |
|---|---|---|
| `tests/ati-contact-paths.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/ati/contact-policy' imported from /home/user/---/app/api/logist/routing/draft-loads/route.ts` | новый тест ветки / без resolver (standalone исправлен v22) |
| `tests/ati-contact-provenance.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/clients/normalize' imported from /home/user/---/lib/ati/contact-policy.ts` | новый тест ветки / без resolver |
| `tests/ati-coverage-offline.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/cache-date' imported from /home/user/---/lib/ati-client.ts` | новый тест ветки / без resolver |
| `tests/ati-pagination-synthetic.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/ati/exchange-mapping' imported from /home/user/---/lib/ati/exchange-client.ts` | новый тест ветки / без resolver |
| `tests/availability-abc-13a.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/preliminary-pool' imported from /home/user/---/lib/logist-mobile/route-builder.ts` | новый тест ветки / без resolver |
| `tests/availability-abc-economic-paths-13b.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/preliminary-pool' imported from /home/user/---/lib/logist-mobile/route-builder.ts` | новый тест ветки / без resolver |
| `tests/availability-abc-plan-13a.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/builder' imported from /home/user/---/lib/routing/index.ts` | новый тест ветки / без resolver |
| `tests/availability-adapters-13a.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/load-availability' imported from /home/user/---/lib/routing/availability-adapters.ts` | новый тест ветки / без resolver |
| `tests/availability-conflicts-13a1.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/load-availability' imported from /home/user/---/lib/routing/availability-adapters.ts` | новый тест ветки / без resolver |
| `tests/availability-contract-13b.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/load-availability' imported from /home/user/---/lib/routing/availability-adapters.ts` | новый тест ветки / без resolver |
| `tests/availability-diagnostics-13b.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/logist-mobile/route-builder' imported from /home/user/---/lib/routing/availability-diagnostics.ts` | новый тест ветки / без resolver |
| `tests/availability-evidence-factors-final-13b.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/load-availability' imported from /home/user/---/lib/routing/availability-adapters.ts` | новый тест ветки / без resolver |
| `tests/availability-evidence-relations-13b.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/load-availability' imported from /home/user/---/lib/routing/availability-adapters.ts` | новый тест ветки / без resolver |
| `tests/availability-found-pool-13b.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/preliminary-pool' imported from /home/user/---/lib/logist-mobile/route-builder.ts` | новый тест ветки / без resolver |
| `tests/availability-input-guards.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/deadline' imported from /home/user/---/lib/routing/service.ts` | новый тест ветки / без resolver |
| `tests/availability-isolated-load-matrix-13b.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/preliminary-pool' imported from /home/user/---/lib/logist-mobile/route-builder.ts` | новый тест ветки / без resolver |
| `tests/availability-market-13a1.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/preliminary-pool' imported from /home/user/---/lib/logist-mobile/route-builder.ts` | новый тест ветки / без resolver |
| `tests/availability-pipeline-13a.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/logist-mobile/route-builder' imported from /home/user/---/lib/logist-mobile/pool.ts` | новый тест ветки / без resolver |
| `tests/availability-shadow-13b.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/logist-mobile/route-builder' imported from /home/user/---/lib/routing/availability-diagnostics.ts` | новый тест ветки / без resolver |
| `tests/boards-observation-scanner.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/cache-date' imported from /home/user/---/lib/ati-client.ts` | новый тест ветки / без resolver |
| `tests/candidate-scope-api.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/org' imported from /home/user/---/app/api/logist/routing/plan/route.ts` | новый тест ветки / без resolver |
| `tests/commercial-opportunities.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/compatibility' imported from /home/user/---/lib/routing/adapter.ts` | новый тест ветки / без resolver |
| `tests/commercial-segments.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/builder' imported from /home/user/---/lib/routing/index.ts` | новый тест ветки / без resolver |
| `tests/confirmed-prefix.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/builder' imported from /home/user/---/lib/routing/index.ts` | новый тест ветки / без resolver |
| `tests/contact-card-react.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@/lib' imported from /home/user/---/app/lm/routes/assistant/commercial-card.tsx` | новый тест ветки / без resolver |
| `tests/discovery-abc-chain.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/cache-date' imported from /home/user/---/lib/ati-client.ts` | новый тест ветки / без resolver |
| `tests/economic-strategy.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/compatibility' imported from /home/user/---/lib/routing/adapter.ts` | новый тест ветки / без resolver |
| `tests/empty-reasons.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/deadline' imported from /home/user/---/lib/routing/api.ts` | новый тест ветки / без resolver |
| `tests/fixed-prefix.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/compatibility' imported from /home/user/---/lib/routing/adapter.ts` | новый тест ветки / без resolver |
| `tests/leg-recalc-handler.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/recalculate-handler' imported from /home/user/---/app/api/logist/routing/recalculate/route.ts` | новый тест ветки / без resolver |
| `tests/logist-actions.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/pricing/status' imported from /home/user/---/lib/routing/logist-actions.ts` | новый тест ветки / без resolver |
| `tests/manual-import-api.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/import/orders-csv' imported from /home/user/---/app/api/logist/routing/manual-import/route.ts` | новый тест ветки / без resolver |
| `tests/manual-import-pipeline.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/import/orders-csv' imported from /home/user/---/lib/routing/manual-import-pool.ts` | новый тест ветки / без resolver |
| `tests/manual-order-contact.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/clients/normalize' imported from /home/user/---/app/api/orders/[id]/manual-contact/route.ts` | новый тест ветки / без resolver |
| `tests/old-schema-feature-gates-v16.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/clients/phones' imported from /home/user/---/lib/routing/contactable.ts` | новый тест ветки / без resolver |
| `tests/preliminary-mode-api.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/org' imported from /home/user/---/app/api/logist/routing/plan/route.ts` | новый тест ветки / без resolver |
| `tests/preliminary-mutation-api.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/org' imported from /home/user/---/app/api/routes/prepare/route.ts` | новый тест ветки / без resolver |
| `tests/preliminary-prepare-guards.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/orders/stages' imported from /home/user/---/lib/routing/prepare-orders.ts` | новый тест ветки / без resolver |
| `tests/preliminary-server-availability.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/load-availability' imported from /home/user/---/lib/routing/preliminary-availability.ts` | новый тест ветки / без resolver |
| `tests/preliminary-service-chain.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/preliminary-availability' imported from /home/user/---/lib/routing/preliminary-pool.ts` | новый тест ветки / без resolver |
| `tests/preliminary-working-path.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/preliminary-availability' imported from /home/user/---/lib/routing/preliminary-pool.ts` | новый тест ветки / без resolver |
| `tests/rate-estimate.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/compatibility' imported from /home/user/---/lib/routing/rate-estimate.ts` | новый тест ветки / без resolver |
| `tests/recalculation-flags.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/deadline' imported from /home/user/---/lib/routing/api.ts` | новый тест ветки / без resolver |
| `tests/route-contact-client-v13.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@/lib' imported from /home/user/---/lib/routing/contactable.ts` | новый тест ветки / без resolver |
| `tests/route-default-flags-audit.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/org' imported from /home/user/---/app/api/logist/routing/plan/route.ts` | новый тест ветки / без resolver |
| `tests/route-preparation-memory-v14.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/org' imported from /home/user/---/app/api/logist/routing/plan/route.ts` | новый тест ветки / без resolver |
| `tests/route-script-selection.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/selection-priority' imported from /home/user/---/scripts/route-script-selection.ts` | новый тест ветки / без resolver |
| `tests/routing-pickup-gate.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/builder' imported from /home/user/---/lib/routing/index.ts` | новый тест ветки / без resolver |
| `tests/selected-ids-13a.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/deadline' imported from /home/user/---/lib/routing/api.ts` | новый тест ветки / без resolver |
| `tests/strategy-service.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/deadline' imported from /home/user/---/lib/routing/api.ts` | новый тест ветки / без resolver |
| `tests/trusted-recalculation.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/capacity' imported from /home/user/---/lib/routing/builder.ts` | новый тест ветки / без resolver |
| `tests/v3-start-state.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/routing/compatibility' imported from /home/user/---/lib/routing/adapter.ts` | новый тест ветки / без resolver |
| `tests/workplace-contacts.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/user/---/lib/ati/contacts' imported from /home/user/---/app/api/ati/loads/contacts/route.ts` | новый тест ветки / без resolver |
| `tests/workplace-react.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@/lib' imported from /home/user/---/app/lm/routes/assistant/commercial-card.tsx` | новый тест ветки / без resolver |

## Audit сейчас, без изменения зависимостей

`npm audit --package-lock-only --audit-level=high` для baseline и ветки отдельно: low 0, moderate 0, high 2, critical 0. Git blob lock одинаков: `44c485e92252f6d4e24bdabbce855ad132cee63d`. Advisory изменяются во времени, поэтому исторический PASS на main не означает отсутствие текущих advisory.

| Пакет | Уровень | Прямой / транзитивный | Runtime приложения по lock | Путь по `npm ls --all` |
|---|---|---|---|---|
| jsdom@26.1.0 | high | прямой dev | нет | `jsdom`; также `vitest → jsdom` |
| parse5@7.3.0 | high | транзитивный | нет | `jsdom → parse5`; также `vitest → jsdom → parse5` |
