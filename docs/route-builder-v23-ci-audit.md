# v23: ошибки 53 файлов Node в ci-mirror

Источник: real-env 52351533555 на af437ae, секция branch npm run test. Первая ошибка — распознанная строка лога, не окончательный диагноз. Класс «новый» означает, что файла не было в baseline 2f8e6ee; сравнение не доказывает регрессию production. Baseline компилирует выбранные модули `npm run test:build` (tests/tsconfig.json) в `.test-build`, а затем запускает Node tests; новые тесты также импортируют `.ts` напрямую. Восстановленный resolver нужен для extensionless и alias импортов таких исходников. Node связывает статические импорты до исполнения helper, поэтому относительные импорты переведены на `await import` после регистрации; assertions не менялись. На первом push существующий offline resolver также заменял global fetch. Начиная с fc3baae он разделён: tests/helpers/ts-resolver.mjs только регистрирует существующий resolver, а прежняя сетевая заглушка остаётся только в offline harness. Штатный mirror для этой версии ещё не проверен.

| Файл                                                     | Первая ошибка                                                                                                                                                            | Причина                            | Класс             |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- | ----------------- |
| `tests/ati-contact-provenance.test.mjs`                  | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/clients/normalize' imported from <workspace>/lib/ati/contact-policy.ts`                             | extensionless/alias ESM resolution | новый файл, среда |
| `tests/ati-coverage-offline.test.mjs`                    | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/cache-date' imported from <workspace>/lib/ati-client.ts`                                            | extensionless/alias ESM resolution | новый файл, среда |
| `tests/ati-pagination-synthetic.test.mjs`                | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/ati/exchange-mapping' imported from <workspace>/lib/ati/exchange-client.ts`                         | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-abc-13a.test.mjs`                    | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/preliminary-pool' imported from <workspace>/lib/logist-mobile/route-builder.ts`             | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-abc-economic-paths-13b.test.mjs`     | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/preliminary-pool' imported from <workspace>/lib/logist-mobile/route-builder.ts`             | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-abc-plan-13a.test.mjs`               | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/builder' imported from <workspace>/lib/routing/index.ts`                                    | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-adapters-13a.test.mjs`               | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/load-availability' imported from <workspace>/lib/routing/availability-adapters.ts`          | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-conflicts-13a1.test.mjs`             | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/load-availability' imported from <workspace>/lib/routing/availability-adapters.ts`          | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-contract-13b.test.mjs`               | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/load-availability' imported from <workspace>/lib/routing/availability-adapters.ts`          | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-diagnostics-13b.test.mjs`            | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/logist-mobile/route-builder' imported from <workspace>/lib/routing/availability-diagnostics.ts`     | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-evidence-factors-final-13b.test.mjs` | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/load-availability' imported from <workspace>/lib/routing/availability-adapters.ts`          | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-evidence-relations-13b.test.mjs`     | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/load-availability' imported from <workspace>/lib/routing/availability-adapters.ts`          | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-found-pool-13b.test.mjs`             | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/preliminary-pool' imported from <workspace>/lib/logist-mobile/route-builder.ts`             | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-input-guards.test.mjs`               | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/deadline' imported from <workspace>/lib/routing/service.ts`                                 | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-isolated-load-matrix-13b.test.mjs`   | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/preliminary-pool' imported from <workspace>/lib/logist-mobile/route-builder.ts`             | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-market-13a1.test.mjs`                | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/preliminary-pool' imported from <workspace>/lib/logist-mobile/route-builder.ts`             | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-pipeline-13a.test.mjs`               | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/logist-mobile/route-builder' imported from <workspace>/lib/logist-mobile/pool.ts`                   | extensionless/alias ESM resolution | новый файл, среда |
| `tests/availability-shadow-13b.test.mjs`                 | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/logist-mobile/route-builder' imported from <workspace>/lib/routing/availability-diagnostics.ts`     | extensionless/alias ESM resolution | новый файл, среда |
| `tests/boards-observation-scanner.test.mjs`              | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/cache-date' imported from <workspace>/lib/ati-client.ts`                                            | extensionless/alias ESM resolution | новый файл, среда |
| `tests/candidate-scope-api.test.mjs`                     | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/org' imported from <workspace>/app/api/logist/routing/plan/route.ts`                                | extensionless/alias ESM resolution | новый файл, среда |
| `tests/commercial-opportunities.test.mjs`                | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/compatibility' imported from <workspace>/lib/routing/adapter.ts`                            | extensionless/alias ESM resolution | новый файл, среда |
| `tests/commercial-segments.test.mjs`                     | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/builder' imported from <workspace>/lib/routing/index.ts`                                    | extensionless/alias ESM resolution | новый файл, среда |
| `tests/confirmed-prefix.test.mjs`                        | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/builder' imported from <workspace>/lib/routing/index.ts`                                    | extensionless/alias ESM resolution | новый файл, среда |
| `tests/contact-card-react.test.mjs`                      | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@/lib' imported from <workspace>/app/lm/routes/assistant/commercial-card.tsx`                                      | extensionless/alias ESM resolution | новый файл, среда |
| `tests/discovery-abc-chain.test.mjs`                     | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/cache-date' imported from <workspace>/lib/ati-client.ts`                                            | extensionless/alias ESM resolution | новый файл, среда |
| `tests/economic-strategy.test.mjs`                       | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/compatibility' imported from <workspace>/lib/routing/adapter.ts`                            | extensionless/alias ESM resolution | новый файл, среда |
| `tests/empty-reasons.test.mjs`                           | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/deadline' imported from <workspace>/lib/routing/api.ts`                                     | extensionless/alias ESM resolution | новый файл, среда |
| `tests/fixed-prefix.test.mjs`                            | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/compatibility' imported from <workspace>/lib/routing/adapter.ts`                            | extensionless/alias ESM resolution | новый файл, среда |
| `tests/leg-recalc-handler.test.mjs`                      | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/recalculate-handler' imported from <workspace>/app/api/logist/routing/recalculate/route.ts` | extensionless/alias ESM resolution | новый файл, среда |
| `tests/logist-actions.test.mjs`                          | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/pricing/status' imported from <workspace>/lib/routing/logist-actions.ts`                            | extensionless/alias ESM resolution | новый файл, среда |
| `tests/manual-import-api.test.mjs`                       | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/import/orders-csv' imported from <workspace>/app/api/logist/routing/manual-import/route.ts`         | extensionless/alias ESM resolution | новый файл, среда |
| `tests/manual-import-pipeline.test.mjs`                  | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/import/orders-csv' imported from <workspace>/lib/routing/manual-import-pool.ts`                     | extensionless/alias ESM resolution | новый файл, среда |
| `tests/manual-order-contact.test.mjs`                    | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/clients/normalize' imported from <workspace>/app/api/orders/[id]/manual-contact/route.ts`           | extensionless/alias ESM resolution | новый файл, среда |
| `tests/old-schema-feature-gates-v16.test.mjs`            | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/clients/phones' imported from <workspace>/lib/routing/contactable.ts`                               | extensionless/alias ESM resolution | новый файл, среда |
| `tests/preliminary-mode-api.test.mjs`                    | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/org' imported from <workspace>/app/api/logist/routing/plan/route.ts`                                | extensionless/alias ESM resolution | новый файл, среда |
| `tests/preliminary-mutation-api.test.mjs`                | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/org' imported from <workspace>/app/api/routes/prepare/route.ts`                                     | extensionless/alias ESM resolution | новый файл, среда |
| `tests/preliminary-prepare-guards.test.mjs`              | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/orders/stages' imported from <workspace>/lib/routing/prepare-orders.ts`                             | extensionless/alias ESM resolution | новый файл, среда |
| `tests/preliminary-server-availability.test.mjs`         | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/load-availability' imported from <workspace>/lib/routing/preliminary-availability.ts`       | extensionless/alias ESM resolution | новый файл, среда |
| `tests/preliminary-service-chain.test.mjs`               | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/preliminary-availability' imported from <workspace>/lib/routing/preliminary-pool.ts`        | extensionless/alias ESM resolution | новый файл, среда |
| `tests/preliminary-working-path.test.mjs`                | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/preliminary-availability' imported from <workspace>/lib/routing/preliminary-pool.ts`        | extensionless/alias ESM resolution | новый файл, среда |
| `tests/rate-estimate.test.mjs`                           | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/compatibility' imported from <workspace>/lib/routing/rate-estimate.ts`                      | extensionless/alias ESM resolution | новый файл, среда |
| `tests/recalculation-flags.test.mjs`                     | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/deadline' imported from <workspace>/lib/routing/api.ts`                                     | extensionless/alias ESM resolution | новый файл, среда |
| `tests/route-contact-client-v13.test.mjs`                | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@/lib' imported from <workspace>/lib/routing/contactable.ts`                                                       | extensionless/alias ESM resolution | новый файл, среда |
| `tests/route-default-flags-audit.test.mjs`               | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/org' imported from <workspace>/app/api/logist/routing/plan/route.ts`                                | extensionless/alias ESM resolution | новый файл, среда |
| `tests/route-preparation-memory-v14.test.mjs`            | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/org' imported from <workspace>/app/api/logist/routing/plan/route.ts`                                | extensionless/alias ESM resolution | новый файл, среда |
| `tests/route-script-selection.test.mjs`                  | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/selection-priority' imported from <workspace>/scripts/route-script-selection.ts`            | extensionless/alias ESM resolution | новый файл, среда |
| `tests/routing-pickup-gate.test.mjs`                     | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/builder' imported from <workspace>/lib/routing/index.ts`                                    | extensionless/alias ESM resolution | новый файл, среда |
| `tests/selected-ids-13a.test.mjs`                        | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/deadline' imported from <workspace>/lib/routing/api.ts`                                     | extensionless/alias ESM resolution | новый файл, среда |
| `tests/strategy-service.test.mjs`                        | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/deadline' imported from <workspace>/lib/routing/api.ts`                                     | extensionless/alias ESM resolution | новый файл, среда |
| `tests/trusted-recalculation.test.mjs`                   | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/capacity' imported from <workspace>/lib/routing/builder.ts`                                 | extensionless/alias ESM resolution | новый файл, среда |
| `tests/v3-start-state.test.mjs`                          | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/routing/compatibility' imported from <workspace>/lib/routing/adapter.ts`                            | extensionless/alias ESM resolution | новый файл, среда |
| `tests/workplace-contacts.test.mjs`                      | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '<workspace>/lib/ati/contacts' imported from <workspace>/app/api/ati/loads/contacts/route.ts`                        | extensionless/alias ESM resolution | новый файл, среда |
| `tests/workplace-react.test.mjs`                         | `# Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@/lib' imported from <workspace>/app/lm/routes/assistant/commercial-card.tsx`                                      | extensionless/alias ESM resolution | новый файл, среда |

Локальная выборка 53 файлов: 418 PASS (Node v22.22.3, с offline-network-guard); не штатный `npm run test` и не подтверждение runner. package.json, build, зависимости и lock не менялись.

Baseline 52351533555: три 20-секундных timeout: `__tests__/isolation/driver-route.test.ts:125`, `__tests__/isolation/route-estimate.test.ts:624,734`. Сеть — гипотеза, не установленная причина; `lib/eta/osrm-client.ts:71` содержит сетевой fetch, но лог не доказывает, что он был причиной. Нужны runner trace/изолированный эксперимент тех же тестов на baseline. Mirror и ci.yml используют Node 22 (mirror runner v22.24.0). Firewall запрещает внешние IPv4/IPv6 интерфейсы, но не loopback или Unix sockets.

## Реальные PR CI/CD jobs и шаги: 52371543216, 2b9cd21

Снимок API во время выполнения; pending не является PASS. Исходный workflow `.github/workflows/ci.yml` не менялся.

| Job             | Step                                               | Заключение API |
| --------------- | -------------------------------------------------- | -------------- |
| security        | Set up job                                         | success        |
| security        | Run actions/checkout@v4                            | success        |
| security        | Run actions/setup-node@v4                          | success        |
| security        | npm audit (high и выше — падаем)                   | failure        |
| security        | Секреты не должны быть в коде и в git              | skipped        |
| security        | Post Run actions/setup-node@v4                     | skipped        |
| security        | Post Run actions/checkout@v4                       | success        |
| security        | Complete job                                       | success        |
| test            | Set up job                                         | success        |
| test            | Run actions/checkout@v4                            | success        |
| test            | Run actions/setup-node@v4                          | success        |
| test            | Run npm ci                                         | success        |
| test            | Run npm run test                                   | success        |
| test            | Run npm run audit:orgs                             | failure        |
| test            | Post Run actions/setup-node@v4                     | skipped        |
| test            | Post Run actions/checkout@v4                       | success        |
| test            | Complete job                                       | success        |
| typecheck       | Set up job                                         | success        |
| typecheck       | Run actions/checkout@v4                            | in_progress    |
| typecheck       | Run actions/setup-node@v4                          | pending        |
| typecheck       | Run npm ci                                         | pending        |
| typecheck       | Run npm run typecheck                              | pending        |
| typecheck       | Post Run actions/checkout@v4                       | pending        |
| ledger-postgres | Set up job                                         | success        |
| ledger-postgres | Initialize containers                              | success        |
| ledger-postgres | Run actions/checkout@v4                            | success        |
| ledger-postgres | Run actions/setup-node@v4                          | success        |
| ledger-postgres | Run npm ci                                         | success        |
| ledger-postgres | Run npm run test:build                             | success        |
| ledger-postgres | Prepare isolated PostgreSQL fixture                | success        |
| ledger-postgres | Exercise real Prisma transactions                  | success        |
| ledger-postgres | Vehicle expenses migration and Prisma transactions | success        |
| ledger-postgres | Assistant draft migration and real Prisma access   | success        |
| ledger-postgres | Post Run actions/setup-node@v4                     | success        |
| ledger-postgres | Post Run actions/checkout@v4                       | success        |
| ledger-postgres | Stop containers                                    | success        |
| ledger-postgres | Complete job                                       | success        |
| lint            | Set up job                                         | success        |
| lint            | Run actions/checkout@v4                            | success        |
| lint            | Run actions/setup-node@v4                          | success        |
| lint            | Run npm ci                                         | success        |
| lint            | Run npm run lint                                   | success        |
| lint            | Prettier (только изменённые файлы — ratchet)       | failure        |
| lint            | Post Run actions/setup-node@v4                     | skipped        |
| lint            | Post Run actions/checkout@v4                       | success        |
| lint            | Complete job                                       | success        |

## PR CI/CD на c76cb1c: 52373176466 (окончательные шаги API)

| Job             | Шаг                                                | Результат |
| --------------- | -------------------------------------------------- | --------- |
| typecheck       | Set up job                                         | success   |
| typecheck       | Run actions/checkout@v4                            | success   |
| typecheck       | Run actions/setup-node@v4                          | success   |
| typecheck       | Run npm ci                                         | success   |
| typecheck       | Run npm run typecheck                              | success   |
| typecheck       | Post Run actions/setup-node@v4                     | success   |
| typecheck       | Post Run actions/checkout@v4                       | success   |
| typecheck       | Complete job                                       | success   |
| ledger-postgres | Set up job                                         | success   |
| ledger-postgres | Initialize containers                              | success   |
| ledger-postgres | Run actions/checkout@v4                            | success   |
| ledger-postgres | Run actions/setup-node@v4                          | success   |
| ledger-postgres | Run npm ci                                         | success   |
| ledger-postgres | Run npm run test:build                             | success   |
| ledger-postgres | Prepare isolated PostgreSQL fixture                | success   |
| ledger-postgres | Exercise real Prisma transactions                  | success   |
| ledger-postgres | Vehicle expenses migration and Prisma transactions | success   |
| ledger-postgres | Assistant draft migration and real Prisma access   | success   |
| ledger-postgres | Post Run actions/setup-node@v4                     | success   |
| ledger-postgres | Post Run actions/checkout@v4                       | success   |
| ledger-postgres | Stop containers                                    | success   |
| ledger-postgres | Complete job                                       | success   |
| test            | Set up job                                         | success   |
| test            | Run actions/checkout@v4                            | success   |
| test            | Run actions/setup-node@v4                          | success   |
| test            | Run npm ci                                         | success   |
| test            | Run npm run test                                   | failure   |
| test            | Run npm run audit:orgs                             | skipped   |
| test            | Post Run actions/setup-node@v4                     | skipped   |
| test            | Post Run actions/checkout@v4                       | success   |
| test            | Complete job                                       | success   |
| lint            | Set up job                                         | success   |
| lint            | Run actions/checkout@v4                            | success   |
| lint            | Run actions/setup-node@v4                          | success   |
| lint            | Run npm ci                                         | success   |
| lint            | Run npm run lint                                   | success   |
| lint            | Prettier (только изменённые файлы — ratchet)       | failure   |
| lint            | Post Run actions/setup-node@v4                     | skipped   |
| lint            | Post Run actions/checkout@v4                       | success   |
| lint            | Complete job                                       | success   |
| security        | Set up job                                         | success   |
| security        | Run actions/checkout@v4                            | success   |
| security        | Run actions/setup-node@v4                          | success   |
| security        | npm audit (high и выше — падаем)                   | failure   |
| security        | Секреты не должны быть в коде и в git              | skipped   |
| security        | Post Run actions/setup-node@v4                     | skipped   |
| security        | Post Run actions/checkout@v4                       | success   |
| security        | Complete job                                       | success   |
| build           | —                                                  | skipped   |
| docker          | —                                                  | skipped   |
