# v24: миграция resolver в 53 тестах

Источник: `af437ae` до и `2b9cd21` после механической миграции. Было: статический import / стало: динамический import после регистрации resolver / причина: механика загрузки модуля в тесте. Таблица считает вызовы и сравнивает AST вне импортов, а также источник и bindings импортов. Изменения других более поздних коммитов в эту пару не входят.

| Файл                                                     | test/it/describe до → после | assert/expect до → после | AST без импортов | Импорты | Итог |
| -------------------------------------------------------- | --------------------------: | -----------------------: | ---------------- | ------- | ---- |
| `tests/ati-contact-provenance.test.mjs`                  |                       1 → 1 |                    9 → 9 | OK               | OK      | OK   |
| `tests/ati-coverage-offline.test.mjs`                    |                       4 → 4 |                  45 → 45 | OK               | OK      | OK   |
| `tests/ati-pagination-synthetic.test.mjs`                |                       3 → 3 |                  17 → 17 | OK               | OK      | OK   |
| `tests/availability-abc-13a.test.mjs`                    |                       5 → 5 |                  17 → 17 | OK               | OK      | OK   |
| `tests/availability-abc-economic-paths-13b.test.mjs`     |                       2 → 2 |                  29 → 29 | OK               | OK      | OK   |
| `tests/availability-abc-plan-13a.test.mjs`               |                       1 → 1 |                    3 → 3 | OK               | OK      | OK   |
| `tests/availability-adapters-13a.test.mjs`               |                     11 → 11 |                  26 → 26 | OK               | OK      | OK   |
| `tests/availability-conflicts-13a1.test.mjs`             |                     19 → 19 |                  41 → 41 | OK               | OK      | OK   |
| `tests/availability-contract-13b.test.mjs`               |                     22 → 22 |                  41 → 41 | OK               | OK      | OK   |
| `tests/availability-diagnostics-13b.test.mjs`            |                       4 → 4 |                  19 → 19 | OK               | OK      | OK   |
| `tests/availability-evidence-factors-final-13b.test.mjs` |                       2 → 2 |                    6 → 6 | OK               | OK      | OK   |
| `tests/availability-evidence-relations-13b.test.mjs`     |                     13 → 13 |                  30 → 30 | OK               | OK      | OK   |
| `tests/availability-found-pool-13b.test.mjs`             |                     18 → 18 |                103 → 103 | OK               | OK      | OK   |
| `tests/availability-input-guards.test.mjs`               |                       4 → 4 |                  13 → 13 | OK               | OK      | OK   |
| `tests/availability-isolated-load-matrix-13b.test.mjs`   |                       4 → 4 |                  50 → 50 | OK               | OK      | OK   |
| `tests/availability-market-13a1.test.mjs`                |                       6 → 6 |                    7 → 7 | OK               | OK      | OK   |
| `tests/availability-pipeline-13a.test.mjs`               |                       4 → 4 |                    9 → 9 | OK               | OK      | OK   |
| `tests/availability-shadow-13b.test.mjs`                 |                     11 → 11 |                  46 → 46 | OK               | OK      | OK   |
| `tests/boards-observation-scanner.test.mjs`              |                     10 → 10 |                  66 → 66 | OK               | OK      | OK   |
| `tests/candidate-scope-api.test.mjs`                     |                       4 → 4 |                  21 → 21 | OK               | OK      | OK   |
| `tests/commercial-opportunities.test.mjs`                |                     23 → 23 |                166 → 166 | OK               | OK      | OK   |
| `tests/commercial-segments.test.mjs`                     |                       7 → 7 |                  13 → 13 | OK               | OK      | OK   |
| `tests/confirmed-prefix.test.mjs`                        |                       3 → 3 |                  14 → 14 | OK               | OK      | OK   |
| `tests/contact-card-react.test.mjs`                      |                       1 → 1 |                  32 → 32 | OK               | OK      | OK   |
| `tests/discovery-abc-chain.test.mjs`                     |                     24 → 24 |                239 → 239 | OK               | OK      | OK   |
| `tests/economic-strategy.test.mjs`                       |                       3 → 3 |                  14 → 14 | OK               | OK      | OK   |
| `tests/empty-reasons.test.mjs`                           |                       5 → 5 |                  19 → 19 | OK               | OK      | OK   |
| `tests/fixed-prefix.test.mjs`                            |                       9 → 9 |                  53 → 53 | OK               | OK      | OK   |
| `tests/leg-recalc-handler.test.mjs`                      |                       2 → 2 |                  17 → 17 | OK               | OK      | OK   |
| `tests/logist-actions.test.mjs`                          |                       3 → 3 |                  18 → 18 | OK               | OK      | OK   |
| `tests/manual-import-api.test.mjs`                       |                       5 → 5 |                  24 → 24 | OK               | OK      | OK   |
| `tests/manual-import-pipeline.test.mjs`                  |                       6 → 6 |                  27 → 27 | OK               | OK      | OK   |
| `tests/manual-order-contact.test.mjs`                    |                       4 → 4 |                  24 → 24 | OK               | OK      | OK   |
| `tests/old-schema-feature-gates-v16.test.mjs`            |                       2 → 2 |                    8 → 8 | OK               | OK      | OK   |
| `tests/preliminary-mode-api.test.mjs`                    |                       2 → 2 |                  10 → 10 | OK               | OK      | OK   |
| `tests/preliminary-mutation-api.test.mjs`                |                       2 → 2 |                    6 → 6 | OK               | OK      | OK   |
| `tests/preliminary-prepare-guards.test.mjs`              |                       5 → 5 |                  14 → 14 | OK               | OK      | OK   |
| `tests/preliminary-server-availability.test.mjs`         |                     19 → 19 |                  50 → 50 | OK               | OK      | OK   |
| `tests/preliminary-service-chain.test.mjs`               |                     31 → 31 |                193 → 193 | OK               | OK      | OK   |
| `tests/preliminary-working-path.test.mjs`                |                     18 → 18 |                  67 → 67 | OK               | OK      | OK   |
| `tests/rate-estimate.test.mjs`                           |                       4 → 4 |                  10 → 10 | OK               | OK      | OK   |
| `tests/recalculation-flags.test.mjs`                     |                       2 → 2 |                    4 → 4 | OK               | OK      | OK   |
| `tests/route-contact-client-v13.test.mjs`                |                       1 → 1 |                    2 → 2 | OK               | OK      | OK   |
| `tests/route-default-flags-audit.test.mjs`               |                       6 → 6 |                  27 → 27 | OK               | OK      | OK   |
| `tests/route-preparation-memory-v14.test.mjs`            |                       3 → 3 |                  13 → 13 | OK               | OK      | OK   |
| `tests/route-script-selection.test.mjs`                  |                       2 → 2 |                    7 → 7 | OK               | OK      | OK   |
| `tests/routing-pickup-gate.test.mjs`                     |                       2 → 2 |                  11 → 11 | OK               | OK      | OK   |
| `tests/selected-ids-13a.test.mjs`                        |                       3 → 3 |                    5 → 5 | OK               | OK      | OK   |
| `tests/strategy-service.test.mjs`                        |                       3 → 3 |                  12 → 12 | OK               | OK      | OK   |
| `tests/trusted-recalculation.test.mjs`                   |                       6 → 6 |                  56 → 56 | OK               | OK      | OK   |
| `tests/v3-start-state.test.mjs`                          |                       2 → 2 |                  13 → 13 | OK               | OK      | OK   |
| `tests/workplace-contacts.test.mjs`                      |                       4 → 4 |                  19 → 19 | OK               | OK      | OK   |
| `tests/workplace-react.test.mjs`                         |                       2 → 2 |                    9 → 9 | OK               | OK      | OK   |
