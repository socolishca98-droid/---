# Node-регрессии: архив и рабочая версия

> Исторические разделы ниже описывают прежние ревизии. При расхождении актуальна последняя секция «Актуализация» / «Уточнение».

Последовательный отдельный процесс на файл; архив `git archive 2f8e6ee`, текущий код `8858e8d`. Запуск Node без build с TS loader и отключённой сетью; семь DB/SQL файлов исключены по запрету. 128 baseline: 118 pass, 3 fail, 7 пропущено. 189 сейчас: 174 pass, 8 fail, 7 пропущено. Ни один файл, прошедший в baseline, не упал сейчас. Пять упавших отсутствуют в baseline — называть их прежними падениями нельзя. Fail означает файл, не число под-тестов.

| Тест                                               | HEAD 2f8e6ee          | Сейчас                |
| -------------------------------------------------- | --------------------- | --------------------- |
| `acceptance-ux-regression.test.mjs`                | pass                  | pass                  |
| `api-calls.test.mjs`                               | pass                  | pass                  |
| `api-docs.test.mjs`                                | pass                  | pass                  |
| `app-links.test.mjs`                               | pass                  | pass                  |
| `assistant-base-from-org.test.mjs`                 | pass                  | pass                  |
| `assistant-browser.test.mjs`                       | pass                  | pass                  |
| `assistant-region-only.test.mjs`                   | pass                  | pass                  |
| `ati-boards-mapping.test.mjs`                      | pass                  | pass                  |
| `ati-cache-contact-identity.test.mjs`              | pass                  | pass                  |
| `ati-cache-lifecycle-11.test.mjs`                  | отсутствует           | pass                  |
| `ati-contact-paths.test.mjs`                       | отсутствует           | pass                  |
| `ati-contact-provenance.test.mjs`                  | отсутствует           | pass                  |
| `ati-contacts-policy.test.mjs`                     | pass                  | pass                  |
| `ati-coverage-offline.test.mjs`                    | отсутствует           | pass                  |
| `ati-exchange-mapping.test.mjs`                    | pass                  | pass                  |
| `ati-pagination-synthetic.test.mjs`                | отсутствует           | pass                  |
| `ati-regions.test.mjs`                             | pass                  | pass                  |
| `ati-scan-profile.test.mjs`                        | pass                  | pass                  |
| `ati-search-geo.test.mjs`                          | pass                  | pass                  |
| `auth-access.test.mjs`                             | pass                  | pass                  |
| `auth-owner.test.mjs`                              | pass                  | pass                  |
| `auth-password.test.mjs`                           | pass                  | pass                  |
| `auth-token.test.mjs`                              | pass                  | pass                  |
| `automatic-chain-acceptance.test.mjs`              | pass                  | pass                  |
| `availability-abc-13a.test.mjs`                    | отсутствует           | pass                  |
| `availability-abc-13a1.test.mjs`                   | отсутствует           | pass                  |
| `availability-abc-economic-paths-13b.test.mjs`     | отсутствует           | pass                  |
| `availability-abc-plan-13a.test.mjs`               | отсутствует           | pass                  |
| `availability-adapters-13a.test.mjs`               | отсутствует           | pass                  |
| `availability-api-projection-13a1.test.mjs`        | отсутствует           | fail                  |
| `availability-attachment-13a1.test.mjs`            | отсутствует           | pass                  |
| `availability-benchmark-13a.test.mjs`              | отсутствует           | pass                  |
| `availability-boundaries-13a.test.mjs`             | отсутствует           | pass                  |
| `availability-boundaries-13a1.test.mjs`            | отсутствует           | pass                  |
| `availability-conflicts-13a1.test.mjs`             | отсутствует           | pass                  |
| `availability-contract-13b.test.mjs`               | отсутствует           | pass                  |
| `availability-coordinates-13b.test.mjs`            | отсутствует           | pass                  |
| `availability-diagnostics-13b.test.mjs`            | отсутствует           | pass                  |
| `availability-evidence-factors-final-13b.test.mjs` | отсутствует           | pass                  |
| `availability-evidence-relations-13b.test.mjs`     | отсутствует           | pass                  |
| `availability-external-cases-13a1.test.mjs`        | отсутствует           | pass                  |
| `availability-found-pool-13b.test.mjs`             | отсутствует           | pass                  |
| `availability-input-guards.test.mjs`               | отсутствует           | pass                  |
| `availability-isolated-load-matrix-13b.test.mjs`   | отсутствует           | fail                  |
| `availability-market-13a1.test.mjs`                | отсутствует           | pass                  |
| `availability-pipeline-13a.test.mjs`               | отсутствует           | pass                  |
| `availability-shadow-13b.test.mjs`                 | отсутствует           | pass                  |
| `base-region-any-city.test.mjs`                    | pass                  | pass                  |
| `boards-connection-generation.test.mjs`            | отсутствует           | pass                  |
| `boards-observation-scanner.test.mjs`              | отсутствует           | pass                  |
| `cache-date-tz-111.test.mjs`                       | отсутствует           | pass                  |
| `candidate-scope-api.test.mjs`                     | отсутствует           | pass                  |
| `cargomart-mapping.test.mjs`                       | pass                  | pass                  |
| `cargomart-mock-13a.test.mjs`                      | отсутствует           | pass                  |
| `client-cache.test.mjs`                            | pass                  | pass                  |
| `client-import.test.mjs`                           | pass                  | pass                  |
| `command-queue.test.mjs`                           | pass                  | pass                  |
| `commercial-opportunities.test.mjs`                | отсутствует           | pass                  |
| `commercial-segments.test.mjs`                     | отсутствует           | pass                  |
| `contact-card-react.test.mjs`                      | отсутствует           | pass                  |
| `csv-security.test.mjs`                            | pass                  | pass                  |
| `db-backup-integration.test.mjs`                   | не запускался: SQL/БД | не запускался: SQL/БД |
| `db-backup.test.mjs`                               | не запускался: SQL/БД | не запускался: SQL/БД |
| `deploy-config.test.mjs`                           | pass                  | pass                  |
| `discovery-abc-chain.test.mjs`                     | отсутствует           | pass                  |
| `documents-missing.test.mjs`                       | pass                  | pass                  |
| `documents-money.test.mjs`                         | pass                  | pass                  |
| `documents.test.mjs`                               | pass                  | pass                  |
| `driver-endpoints.test.mjs`                        | pass                  | pass                  |
| `driver-pages.test.mjs`                            | pass                  | pass                  |
| `error-monitoring.test.mjs`                        | pass                  | pass                  |
| `fleet-archive-policy.test.mjs`                    | pass                  | pass                  |
| `fleet-fuel-price.test.mjs`                        | pass                  | pass                  |
| `fleet-insights.test.mjs`                          | pass                  | pass                  |
| `fleet-vehicle-edit.test.mjs`                      | pass                  | pass                  |
| `geo-federal-city.test.mjs`                        | pass                  | pass                  |
| `geo-nearby.test.mjs`                              | pass                  | pass                  |
| `geo-region-address.test.mjs`                      | pass                  | pass                  |
| `harvester-collects.test.mjs`                      | pass                  | pass                  |
| `labour-advisory.test.mjs`                         | отсутствует           | pass                  |
| `load-availability-abc.test.mjs`                   | отсутствует           | pass                  |
| `load-availability.test.mjs`                       | отсутствует           | pass                  |
| `login-mobile-polish.test.mjs`                     | pass                  | pass                  |
| `login-motion.test.mjs`                            | pass                  | pass                  |
| `logist-mobile-city-norm.test.mjs`                 | pass                  | pass                  |
| `logist-mobile-duty.test.mjs`                      | pass                  | pass                  |
| `logist-mobile-format.test.mjs`                    | pass                  | pass                  |
| `logist-mobile-home-attention.test.mjs`            | pass                  | pass                  |
| `logist-mobile-load-suggestions.test.mjs`          | pass                  | pass                  |
| `logist-mobile-order-flow.test.mjs`                | pass                  | pass                  |
| `logist-mobile-polish.test.mjs`                    | pass                  | pass                  |
| `logist-mobile-route-assistant.test.mjs`           | pass                  | pass                  |
| `logist-mobile-route-builder.test.mjs`             | pass                  | pass                  |
| `logist-mobile-route-flow.test.mjs`                | pass                  | pass                  |
| `logist-mobile-route-history.test.mjs`             | pass                  | pass                  |
| `logist-mobile-routing.test.mjs`                   | pass                  | pass                  |
| `logist-screenshot.test.mjs`                       | pass                  | pass                  |
| `mail-templates.test.mjs`                          | pass                  | pass                  |
| `mail-validate.test.mjs`                           | pass                  | pass                  |
| `maintenance-spend.test.mjs`                       | pass                  | pass                  |
| `manual-contact-react.test.mjs`                    | отсутствует           | pass                  |
| `manual-order-contact.test.mjs`                    | отсутствует           | pass                  |
| `mobile-style-consistency.test.mjs`                | pass                  | pass                  |
| `null-date-consumers-111.test.mjs`                 | отсутствует           | pass                  |
| `ocr-parse.test.mjs`                               | pass                  | pass                  |
| `offline-indexeddb.test.mjs`                       | pass                  | pass                  |
| `offline-sos-gps.test.mjs`                         | pass                  | pass                  |
| `order-actions-ux.test.mjs`                        | pass                  | pass                  |
| `order-archive-policy.test.mjs`                    | pass                  | pass                  |
| `order-text-parse.test.mjs`                        | pass                  | pass                  |
| `order-to-load.test.mjs`                           | pass                  | pass                  |
| `orders-stages.test.mjs`                           | pass                  | pass                  |
| `payment-ledger-adapter.test.mjs`                  | не запускался: SQL/БД | не запускался: SQL/БД |
| `payment-ledger-money.test.mjs`                    | pass                  | pass                  |
| `payment-ledger-overview.test.mjs`                 | fail                  | fail                  |
| `payment-ledger-schema.test.mjs`                   | не запускался: SQL/БД | не запускался: SQL/БД |
| `payment-ledger-service.test.mjs`                  | не запускался: SQL/БД | не запускался: SQL/БД |
| `payment-ledger.test.mjs`                          | fail                  | fail                  |
| `payment-workflow.test.mjs`                        | pass                  | pass                  |
| `payments-summary.test.mjs`                        | pass                  | pass                  |
| `photo-queue.test.mjs`                             | pass                  | pass                  |
| `preliminary-mode-api.test.mjs`                    | отсутствует           | pass                  |
| `preliminary-mutation-api.test.mjs`                | отсутствует           | pass                  |
| `preliminary-prepare-guards.test.mjs`              | отсутствует           | pass                  |
| `preliminary-server-availability.test.mjs`         | отсутствует           | pass                  |
| `preliminary-service-chain.test.mjs`               | отсутствует           | fail                  |
| `preliminary-working-path.test.mjs`                | отсутствует           | fail                  |
| `pricing-estimate.test.mjs`                        | fail                  | fail                  |
| `pricing-offline-13a1.test.mjs`                    | отсутствует           | pass                  |
| `profile.test.mjs`                                 | pass                  | pass                  |
| `reports-period.test.mjs`                          | pass                  | pass                  |
| `reports.test.mjs`                                 | pass                  | pass                  |
| `restore-snapshot.test.mjs`                        | pass                  | pass                  |
| `route-builder-audit.test.mjs`                     | pass                  | pass                  |
| `route-complete-policy.test.mjs`                   | pass                  | pass                  |
| `route-crew-postgres.test.mjs`                     | не запускался: SQL/БД | не запускался: SQL/БД |
| `route-default-flags-audit.test.mjs`               | отсутствует           | pass                  |
| `route-geocoder.test.mjs`                          | pass                  | pass                  |
| `route-link.test.mjs`                              | pass                  | pass                  |
| `route-load-date-regression.test.mjs`              | отсутствует           | fail                  |
| `route-optimizer.test.mjs`                         | pass                  | pass                  |
| `route-pool.test.mjs`                              | pass                  | pass                  |
| `route-preparation-postgres.test.mjs`              | не запускался: SQL/БД | не запускался: SQL/БД |
| `route-script-selection.test.mjs`                  | отсутствует           | pass                  |
| `routes-model.test.mjs`                            | pass                  | pass                  |
| `routes-route-points.test.mjs`                     | pass                  | pass                  |
| `routing-adapter.test.mjs`                         | pass                  | pass                  |
| `routing-api.test.mjs`                             | pass                  | pass                  |
| `routing-chain-variants.test.mjs`                  | pass                  | pass                  |
| `routing-consolidated-calendar-audit.test.mjs`     | pass                  | pass                  |
| `routing-consolidated-directed-audit.test.mjs`     | pass                  | pass                  |
| `routing-consolidated-exchange.test.mjs`           | pass                  | pass                  |
| `routing-consolidated.test.mjs`                    | pass                  | pass                  |
| `routing-core.test.mjs`                            | pass                  | pass                  |
| `routing-distance.test.mjs`                        | pass                  | pass                  |
| `routing-dst-audit.test.mjs`                       | pass                  | pass                  |
| `routing-economics.test.mjs`                       | pass                  | pass                  |
| `routing-fresh-phones.test.mjs`                    | pass                  | pass                  |
| `routing-intracity-audit.test.mjs`                 | pass                  | pass                  |
| `routing-large-pool-chain.test.mjs`                | pass                  | pass                  |
| `routing-logic-integrity.test.mjs`                 | pass                  | pass                  |
| `routing-long-drive-audit.test.mjs`                | pass                  | pass                  |
| `routing-optimality.test.mjs`                      | pass                  | pass                  |
| `routing-pickup-gate.test.mjs`                     | отсутствует           | pass                  |
| `routing-preferred-consolidated-audit.test.mjs`    | pass                  | pass                  |
| `routing-random.test.mjs`                          | pass                  | pass                  |
| `routing-regions.test.mjs`                         | pass                  | pass                  |
| `routing-return-continuation.test.mjs`             | pass                  | pass                  |
| `routing-return-destination.test.mjs`              | pass                  | pass                  |
| `routing-return-economics-selection.test.mjs`      | pass                  | pass                  |
| `routing-router.test.mjs`                          | pass                  | pass                  |
| `routing-server-time-regression.test.mjs`          | отсутствует           | pass                  |
| `routing-unconfirmed-rates.test.mjs`               | pass                  | pass                  |
| `routing-view.test.mjs`                            | pass                  | pass                  |
| `sandbox-placement.test.mjs`                       | pass                  | pass                  |
| `search-parity.test.mjs`                           | pass                  | pass                  |
| `selected-ids-13a.test.mjs`                        | отсутствует           | pass                  |
| `selected-ids-collisions-13a1.test.mjs`            | отсутствует           | pass                  |
| `session-refresh.test.mjs`                         | pass                  | pass                  |
| `shift-timeline-waiting.test.mjs`                  | pass                  | pass                  |
| `shift-trip-state.test.mjs`                        | pass                  | pass                  |
| `source-collision-111.test.mjs`                    | отсутствует           | pass                  |
| `startup-config.test.mjs`                          | pass                  | pass                  |
| `tenant-routing-111.test.mjs`                      | отсутствует           | pass                  |
| `trip-history.test.mjs`                            | pass                  | pass                  |
| `vehicle-driver-selection.test.mjs`                | pass                  | pass                  |
| `vehicle-features-in-builder.test.mjs`             | pass                  | pass                  |
| `workplace-contacts.test.mjs`                      | отсутствует           | pass                  |
| `workplace-react.test.mjs`                         | отсутствует           | pass                  |

## Пять красных файлов, отсутствующих в baseline

| Файл / тест                                                                                                   | Ошибка                                                                    | Причина, состояние                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `availability-api-projection-13a1`: `real getAtiCache and GET preserve...`                                    | `null !== 'synthetic'`                                                    | `historicalAtiContact()` всегда возвращает null. Тест ожидает исторический телефон; политика контактов запрещена к изменению, assertion не подменяли. Не доказано падение в baseline: теста там нет.                                                                                                                                                                               |
| `availability-isolated-load-matrix-13b`: `characterize service status...`                                     | `undefined` вместо `['external-1']`                                       | Исправлен query-double, чтобы различать новый `expiresAt.lte` запрос, возвращать даты как Prisma и пользоваться временем fixture. После этого 17/18: тест по-прежнему ожидает допуск F/G/H с истёкшим/неизвестным TTL и O с неподтверждённым контактом. Отдельно обнаружено: legacy local fallback не применяет технический TTL. Нельзя менять TTL/контакты по заданию; незакрыто. |
| `preliminary-service-chain`: ABC initial/found/extra/repeat, сравнение direct/service, экономика и commercial | `[A,B]` вместо `[A,B,C]`, разные economics                                | У cache TTL C `2026-10-23T12:55Z`; direct fixture не передаёт TTL, ставит C `2026-10-24T06:30Z` и получает 257964 ₽. Сервис применяет TTL, выбирает A/B 156782 ₽. Старые денежные assertions нарушают TTL; fixture/цифры не подгоняли, файл остаётся fail.                                                                                                                         |
| `preliminary-working-path`: `CONTROL+A–O...`                                                                  | `O/initial/fallback`, ожидалось true, фактически false                    | O включает `contactableOnly`; fallback fail-closed при неподтверждённой доступности контакта. Менять контактную политику запрещено; тест не меняли.                                                                                                                                                                                                                                |
| `route-load-date-regression`: `known pickup start 13 hours ago...` и др.                                      | `false !== true`; далее отсутствует B и нет TTL-фильтра в legacy fallback | Существующий `isFresh` интерпретирует начало старше 12 ч как устаревшее и не проверяет `expiresAt`; отдельная проблема по смыслу не эквивалентна серверному концу окна. TTL-проверку запрещено менять; отсутствие теста в архиве не доказывает прежнее падение.                                                                                                                    |

### Три общих прежних падения

- `payment-ledger-overview.test.mjs`, `payment-ledger.test.mjs`: в обоих деревьях `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`, Node strip-only не поддерживает parameter property; build запрещён.
- `pricing-estimate.test.mjs`: в обоих деревьях `@prisma/client` без export `PrismaClient`, поскольку Prisma Client не сгенерирован; получение engines/generate не выполнялось.

Vitest с одинаковыми исключениями DB/SQL/migration: baseline и сейчас 75 файлов pass / 1 fail, один и тот же `__tests__/client-import-transaction.test.ts`: `Cannot find module '.prisma/client/default'`. Тестов pass соответственно 792/794. Это не тест реального Prisma Client.

## Актуализация после решения об изменении устаревших assertions

Таблицы выше сохраняют историю состояния `8858e8d`, не текущий результат. К текущей ревизии применены разрешённые изменения (94/94 targeted tests, без network/SQL):

| Было                                                                      | Стало                                                                                  | Причина                                                           |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| API projection ожидал исторический телефон                                | `contactPhone: null`, дополнительно номер отсутствует во всём JSON                     | неподтверждённое происхождение контакта                           |
| Matrix ожидала F/G/H несмотря на TTL, O несмотря на непроверенный контакт | в matrix проверяются стадии и отказ истёкшего/неизвестного TTL и O                     | fail-closed по сроку и контакту                                   |
| ABC: срок C истекал до прибытия                                           | срок C продлён, ABC вновь допустим; отдельная проверка исключает C после исходного TTL | явно разрешённое изменение fixture и самостоятельная проверка TTL |
| O fallback должен был построить маршрут по историческому телефону         | явный отказ                                                                            | контакт не подтверждён                                            |
| preliminary fallback мог спланировать погрузку после TTL                  | в новом режиме TTL проверяется на `max(etaAt, loadsAt)`; тест до/на/после границы      | фактический срок погрузки; legacy не менялся                      |

Позитивный fallback `contactableOnly` для подтверждённого контакта **не сделан**: новый путь client безусловно отказывает `contactableOnly`, а доверенное доказательство происхождения контакта в его локальном вводе не предусмотрено. Менять контактную политику без безопасного доверенного канала нельзя. Это незакрытый A4, а не успешный тест.

`route-load-date-regression` отсутствовал в baseline; отдельная временная копия текущего теста на baseline-коде дала 7/17 pass, 10 fail. Повтор до обновления date-regression: 10/17 pass, 7 fail. После переноса проверок на preliminary mode: 17/17. Legacy `isFresh` проверяется отдельно как off-поведение; новые проверки используют tenant-scoped preliminary pool, handshake, даты/TTL, а fallback для B — отдельную отправку из Рязани без изменения TTL fixture. Отказ на точной границе TTL и недопустимых датах сохранён. Старый baseline pass → current fail показатель не охватывает отсутствовавший в baseline файл.

### Итоговый последовательный Node-прогон после A5

В каждом дереве каждый `.test.mjs` запускался отдельным процессом с UTC, без сети и DB URL; 7 SQL/DB файлов в каждом дереве намеренно пропущены. Baseline `2f8e6ee`: **118 pass / 3 fail / 7 skipped**; текущее дерево: **179 pass / 3 fail / 7 skipped**. Переходов baseline pass → current fail: **0**, timeout: **0**. Общие три ошибки — два `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` в Node strip-only для payment-ledger и отсутствие generated Prisma Client для pricing-estimate, как описано выше. Эти результаты не охватывают SQL/DB файлы.

Vitest в одинаковых исключениях SQL/migration: baseline и current 75 файлов pass / 1 fail, одинаковый отсутствующий `.prisma/client/default`, текущие 794 теста pass. Typecheck без generated клиента: у обеих ревизий 243 строки / 240 ошибок, сравнение диагностик по файлу/коду/тексту показывает две новые TS2305 отсутствующего export `Prisma` в `ati-client.ts`/`boards-observation.ts` и две исчезнувшие TS7006 в `scripts/mass-check.ts`. Клиент может скрывать иные ошибки; успешный typecheck не подтверждён.

## CSV импорт (targeted synthetic)

`orders-csv.test.mjs` и `manual-import-pipeline.test.mjs`: проверяются UTF-8/BOM, оба разделителя, кавычки и переносы, ошибки обязательных полей и резолвера, пустая ставка и открытый конец, дубликаты и перестановка, безопасный CSV-export, лимиты, контроль tenant/selection/contact/expiry/collision и путь flag off/on через реальный service + planner на doubles. Никакой реальной БД/HTTP/ATI нет. Подробный формат и воспроизводимый sample — `route-builder-manual-import.md`.

A4, изолированные экспорты baseline и `c7c68d1`, последовательные отдельные Node-процессы: baseline 118 pass / 3 fail / 7 SQL/DB skipped; current 178 pass / 4 fail / 7 skipped, переходов baseline pass → fail 0. Четвёртый текущий fail `availability-abc-economic-paths-13b` — отсутствовал каталог `artifacts/stage-1.3b` в чистом экспорте (`ENOENT` при записи синтетического отчёта); после создания каталога повтор файла 5/5. Встроенные assertions не менялись. Vitest последовательно baseline/current: 75 pass / 1 fail каждый, тестов 792/794 pass; общее падение — отсутствующий `.prisma/client/default`. Три общих Node-падения не исправлялись.

### Итог после CSV (`8294ead`)

После подготовки каталога синтетических артефактов, заново последовательно отдельными процессами: baseline **118 pass / 3 fail / 7 SQL/DB skipped**, CSV-версия **181 pass / 3 fail / 7 skipped**, переходов baseline pass → current fail **0**, timeout **0**. Vitest после обоих Node-наборов, baseline/current: **75 файлов pass / 1 fail**, соответственно **792/794 теста pass**; общий fail — отсутствует `.prisma/client/default`. Три общих Node-fail не менялись. Выборочные тесты импорта и flag audit — **17/17**. Проверка типов без generated Prisma Client: по 240 ошибок в каждом дереве, новые относительно baseline только две TS2305 из-за отсутствующего `Prisma` в `ati-client.ts` и `boards-observation.ts`, исчезли две TS7006 в `scripts/mass-check.ts`; успешный typecheck не доказан.

## v11 — дополнительные проверки

| Проверка                                             | Назначение                                                                                                | Граница                                       |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `__tests__/schema-constraint-names.test.mjs`         | PostgreSQL-имена индексов, unique, relation и имена draft; старый P1012 воспроизводится на исходной схеме | Статический разбор, не замена Prisma validate |
| `tests/real-env-comment.test.mjs`                    | Маркер, части комментария, маскирование и пропуск fork                                                    | Fake GitHub API                               |
| `tests/real-env-verify.test.mjs`                     | Fake runner R4, известные/новые причины, отдельная scratch_suites                                         | Реальный SQL только в Actions                 |
| `tests/real-env-offline-guard.test.mjs`              | Блокирование внешнего TCP тестовых Node-процессов                                                         | Не доказывает политику всей сети runner       |
| `tests/availability-abc-economic-paths-13b.test.mjs` | Synthetic: каталог диагностического артефакта создаётся самим тестом                                      | Assertions и ожидаемая экономика не менялись  |

Actions #1 `252fe4b`: P1012, отчёт прочитан через PR. #2 `e0a7cae`: generate/validate и 6a–6f PASS, 6e/6f — находки. #3 `29b9d01`: попытка baseline, результат сравнения недоступен. #4 `5c89735`: 13b прошёл, baseline ещё не отображён. #5 `caccf02`: baseline 0, текущих 2; SQL-наборы выполнены. #6 `95ea5b0`: baseline/current tsc 0. #7 `88077ac`: SQL harness использует compiled файлы, 6/7 Node и 3/3 Vitest SQL-наборов PASS; route-preparation FAIL на fixture с оценочными ставками. Стенд не заменяет реальные данные и production.

### v12: SQL fixture ставок

| Тест                                                | Было                                                                          | Стало                                                                                                                                            | Причина                                                                                                                        |
| --------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `route-preparation-postgres`: план и создание рейса | Все три `AtiCache.priceStatus = "ESTIMATED"`, но ожидался подтверждённый план | Те же цены и прежние assertions плана; все три `priceStatus = "CONFIRMED"`                                                                       | Ставки: оценочная ставка не подтверждена и не включается в основной план. Доказано историей `e131eda` и `lib/routing/index.ts` |
| `route-preparation-postgres`: отдельный под-тест    | Отдельного сценария ESTIMATED не было                                         | На тех же трёх грузах проверяет все ID и статусы в `unpriced` и отсутствие этих ID в каждом варианте/рекомендации; затем восстанавливает fixture | Ставки: поведение ESTIMATED проверяется непосредственно, без ослабления первоначального сценария                               |

Тест появился в `65b2808`; политика исключения оценочных ставок — `e131eda`. Прохождение первоначальной версии SQL-теста на PostgreSQL историческими данными не доказано.

### v12: сравнение стенда с baseline

| Область                                     | Было на `2f8e6ee` | Стало на стенде ветки                                                        | Причина / ограничение                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------- | ----------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `payment-ledger-overview`, `payment-ledger` | FAIL strip-only   | После `06a197d` PASS на Actions №5                                           | Только runner получает `--experimental-transform-types`, продукт не менялся                                                                                                                                                                                                                                              |
| `pricing-estimate`                          | FAIL              | FAIL после generate: `Cannot redefine property: prisma`                      | Файл падал на обеих версиях; до generate встречалась другая ошибка отсутствующего клиента. Причины не отождествлять                                                                                                                                                                                                      |
| `orders-process`                            | PASS              | FAIL                                                                         | `4256d4d`: `POST app/api/routes/route.ts` запрещает непосредственное включение предварительного cache-груза; менять продуктовую политику запрещено                                                                                                                                                                       |
| `route-prepare`                             | PASS              | FAIL                                                                         | `4256d4d`: `POST app/api/routes/prepare/route.ts` возвращает `confirmation_required` для cache; вернуть старое поведение без изменения политики нельзя                                                                                                                                                                   |
| `route-estimate`                            | PASS              | FAIL на Actions №7; fixture изменена, результат смотреть в последнем прогоне | Было: выбранный старт Москва, обе погрузки Ярославль, 422 `превышен радиус подъезда к погрузке`. Стало: обе погрузки Москва, выгрузки Ярославль; выбранный старт по-прежнему отличается от базы, совместные операции и assertions сохранены. Причина: совместная перевозка и стартовые условия, без изменений валидатора |
| `routing-assistant`                         | PASS              | FAIL                                                                         | Изменена политика подтверждённых контактов и пустых результатов (`lib/routing/service.ts`); не ослаблять фильтры или assertions без доказанной причины                                                                                                                                                                   |

Коммиты и вердикты относятся к упомянутым запускам, а не подменяют последний отчёт. Файлы сравнивались после generate; SQL baseline не запускался.

### v12: уточнение SQL-сценария после подтверждения ставок

На `5218af5` отдельный ESTIMATED под-тест прошёл на `scratch_suites`. Старый ожидаемый трёхгрузовой план пока не найден: в ответе варианты только `api-kzn` + `api-nn` или по одному, а `api-home` помечен «погрузка в 718 км от базы — дальше радиуса 100 км»; статистика сообщает неполный beam. Это не доказательство недостижимости обратного груза после предыдущих выгрузок. `lib/routing/builder.ts:61–64` проверяет радиус первого/последующих подъездов, `lib/routing/insertion-beam.ts:16` генерирует ограниченные варианты; менять ограничения, ранжирование или подгонять цифры fixture под результат нельзя. Решение и расследование требуют отдельного согласования.

### v13: тест подмены pricing

| Было                                                                   | Стало                                                                                                                                        | Причина                                                         |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Тест S8/S13 переопределял `prisma` в namespace импортированного модуля | Тестовый `registerHooks` подставляет forwarding proxy в импорт сервиса, данные stub переключаются между сценариями; все assertions сохранены | Механика подмены модуля в тесте: ESM namespace не конфигурируем |

### v14: решение руководителя о ставке

| Было                                                                                      | Стало                                                                                                                                                              | Причина                                                                                                                                          |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `preliminary-mutation-api.test.mjs`: любой cache с явной ставкой отвергался до транзакции | Явная ставка передаётся подготовке; реальные проверки TTL, совпадения груза и отсутствующей ставки проверяются отдельно                                            | Решение руководителя v14: ставка, явно подтверждённая логистом, считается согласованной; цена из cache сама по себе не считается подтверждением. |
| Старый `orders-process`: cache прямо в `POST /api/routes` создавал заказ                  | Тест сначала проверяет прямой отказ 409, затем готовит заказ с явной ставкой и включает его в рейс; проверки связи, владельца, статуса и исходного cache сохранены | Двухшаговый путь интерфейса: `sendRoute`, `app/lm/routes/assistant/page.tsx` (подтверждение и подготовка до отправки рейса).                     |
| Фикстура двух грузов и обратки опиралась на неоднозначное `Order.clientContact`           | Те же три заказа явно связаны с `Client` своей организации; номера, веса, ставки, география, assertions плана и сумм не изменены                                   | Подтверждённый разрешённый источник телефона: старое поле не позволяет отличить исторический ATI-телефон.                                        |

### v14: шесть падений последнего v13 isolation

Все шесть изменены коммитом `4256d4d` относительно baseline; номера исходных строк — в комментарии Actions v13 (`72f9ea5`).

| Тест и строка                   | Дословная ошибка                                        | Функция / решение                                                                                               | Было → стало                                                                                                                                                                                                                                                                    |
| ------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orders-process.test.ts:810`    | `expected false to be true`                             | `POST`, `app/api/routes/route.ts:649–662`: двухшаговая подготовка                                               | Прямой cache → заказ через `prepare` с явной ставкой, затем рейс; все конечные assertions сохранены. PASS в v14 №1.                                                                                                                                                             |
| `route-prepare.test.ts:47`      | `expected 409 to be 200`                                | `POST`, `app/api/routes/prepare/route.ts`: убран безусловный отказ; `prepareOrders` проверяет TTL/снимок/ставку | Явная ставка отвергалась → подготовка допускается. PASS.                                                                                                                                                                                                                        |
| `route-prepare.test.ts:99`      | `expected 'confirmation_required' to be 'load_changed'` | `prepareOrders`, `lib/routing/prepare-orders.ts:86–103`                                                         | Безусловный отказ маскировал изменение → ошибка снимка имеет приоритет. PASS.                                                                                                                                                                                                   |
| `routing-assistant.test.ts:243` | `expected ... to contain 'телефоном'`                   | `planForOrganisation`, `lib/routing/service.ts:980–984`                                                         | Контакт не подтверждён → текст уточняет отсутствие доступного телефона, не раскрывая его. PASS.                                                                                                                                                                                 |
| `routing-assistant.test.ts:305` | `expected false to be true`                             | `resolveRoutePhones`, `lib/routing/contactable.ts:19–20`; `POST`, `app/api/ati/loads/contacts/route.ts:99–127`  | Старый телефон другой cache-строки → доступ без отдельной записи нажатия невозможен. FAIL; хранение provenance в действующей схеме не реализовано.                                                                                                                              |
| `routing-assistant.test.ts:431` | `expected false to be true`                             | `loadPool`/`resolveRoutePhones`, `lib/routing/service.ts:579–592`                                               | `chainNn`, `chainKazan`, `chainReturn` отсеивались по недоказанному источнику `Order.clientContact`; `chainNoPhone` тоже без контакта. Те же три заказа связаны с собственным Client, `chainNoPhone` остаётся исключённым; география/цены/массы и assertions не изменены. PASS. |

### v15: согласованные изменения ожиданий

| Сценарий                                        | Было                                                                  | Стало                                                                                                                                               | Причина                                                                                                       |
| ----------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `tests/route-preparation-postgres.test.mjs`     | Fixture TTL 24 часа и ожидание многодневной обратки                   | Явный `expiresAt` на 8 суток в основной fixture; тот же план и assertions. Отдельный случай 24 часа не включает обратку и проверяет предупреждение. | TTL: `pickupTimeProblem` проверяет срок на момент погрузки. Значение по умолчанию и код проверки не менялись. |
| `__tests__/isolation/routing-assistant.test.ts` | Ожидался исторический номер из другой cache-строки той же организации | Ожидается отказ, причина, действие открыть контакт и отсутствие обоих номеров во всём ответе.                                                       | Контакты: запись cache не доказывает осознанное открытие; новая таблица/поле не добавлены.                    |

## v18: дополнение

`52146007508`: 25 ответов сравнены; лишние JSON-поля `economicStrategy`, `economics.*`, `segments.*`, `orderRevenues.*`, `summary.incomplete` без новых флагов — потенциальные регрессии контракта и пока не исправлены. Отдельно контакт `clientPhone` manual Client скрыт, хотя свои клиенты допускаются; защиту от исторических ATI-контактов ослаблять нельзя. Локализовать и проверить происхождение, не меняя валидатор, ранжирование, бюджеты и финансовые формулы. HTML-сравнение без браузера не проверяет CSS и работу клиентского кода.

v18 №2: повторная запись одинакового observation имела 1 → 2 строки (`lib/ati/boards-observation.ts`); добавлена проверка той же идентичности/времени под блокировкой и отказ при конфликтующих данных. Это изменение пока не подтверждено реальным повторным PostgreSQL-прогоном. HTTP-сценарии №2 не дошли до login из-за ошибки test helper и не могут быть доказательством совместимости.

v18 №3 (`52151000507`): прямой PostgreSQL последовательный повтор observations 1 → 1, старый cache fallback и новое test-only discovery наблюдались; конкуренция и off-path не проверялись. HTTP 25 тел сопоставлены, остаются отличия, включая собственный `clientPhone` и новые незафлагированные поля плана. Шаг 11 FAIL.

v19: проверка связанного Client — изоляционный in-memory тест; PostgreSQL и HTTP ветка/baseline ожидают повторного Actions. Стратегия в ответе HTTP ограничена флагом или новым параметром; остальные поля и детерминированный baseline ещё не доказаны. Advisory lock transaction-scoped требует реального PostgreSQL теста конкурентности.

## v19, первый прогон

| Область                                            | Результат                                                           |
| -------------------------------------------------- | ------------------------------------------------------------------- |
| 1–10b                                              | PASS в Actions 52169911219                                          |
| 11A                                                | FAIL: 25 сравнены, 12 ответов различны; незаклассифицированные тела |
| 11B                                                | 1/13 доказан, не блокирует 11A                                      |
| Новый PostgreSQL concurrency                       | 10 одинаковых → 1, 10 разных → 10 на disposable PostgreSQL          |
| Реальный браузер/ATI/OSRM/нагрузка/Vercel/Supabase | не проверено                                                        |

## v20 — до нового Actions

| Контракт                                         | Локальная проверка / ограничение                                                          |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Plan baseline + allowlist                        | 0 различий на изоляционном двойнике; сравнение полного JSON, не настоящий HTTP            |
| Нелегальное поле, тип/значение, порядок, пропажа | fake-тесты компаратора                                                                    |
| HTML                                             | точный unchecked checkbox допустим; обычные атрибуты и текст сравниваются                 |
| Контакты                                         | собственный/чужой Client и ATI проверены на doubles; ручной аудит полного grep не окончен |
| Настоящий стенд и 11A                            | требуется новый Actions и прочтение комментария                                           |

## v21 — частичное покрытие

| Проверка                                                                  | Результат / ограничение                                                                                                               |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/orders`: свой Client, независимый номер, копия ATI, чужой заказ | `__tests__/isolation/orders-process.test.ts`, memory DB, PASS                                                                         |
| Остальные поверхности контактов                                           | Не переведены на контекстную политику; полный ручной аудит не завершён                                                                |
| `requestServerPlan` checkbox OFF/ON                                       | `__tests__/routing/v21-checkbox-request.test.ts`: baseline body OFF и только boolean ON на fixture с одним грузом; не браузерный тест |
| 11A и CI для нового commit                                                | До нового запуска не подтверждены; workflow `ci.yml` не менялся                                                                       |

## v22: частичная реализация контактов

| Поверхность                                            | Было                                                  | Стало                                                                                       | Тест / ограничение                                          |
| ------------------------------------------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `GET /api/orders`                                      | v21: Client tenant, order после сравнения с ATI       | без изменений                                                                               | `orders-process.test.ts`, memory DB                         |
| `GET /api/orders/[id]`                                 | Client tenant, order без Client скрыт                 | tenant Client; номер своего заказа без cache или не равен номеру своего cache; копия скрыта | `orders-process.test.ts`, 4 случая и полный JSON; memory DB |
| маршруты, история, подготовка, from-cache, contactable | без контекста independentOrderContact возвращает null | не изменено                                                                                 | правило не доведено до всех поверхностей, аудит открыт      |

## v23 — форматирование и контакты (частично)

| До                                                                                            | После                                                            | Причина и сохранённый смысл                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Три fixture-теста сравнивали `JSON.stringify(actual)` с сырым текстом файла                   | Сравнивают с `JSON.stringify(JSON.parse(expected))`              | Игнорируется внешнее форматирование JSON; значения и порядок ключей по-прежнему сравниваются. Файлы: `tests/v3-start-state.test.mjs`, `tests/trusted-recalculation.test.mjs`, `tests/preliminary-service-chain.test.mjs`. |
| `tests/real-env-workflow.test.mjs`: строгие одинарные кавычки `node-version: '22'`            | Принимает одинарные или двойные кавычки вокруг `22`              | YAML Prettier меняет кавычки; проверка версии сохраняется.                                                                                                                                                                |
| История и from-cache скрывали независимый Order без Client, так как не передавали org context | Передают проверенную организацию и только её cache для сравнения | 49/49 isolation в `orders-process.test.ts`, включая отдельные случаи Client/Order/cache-copy/foreign и поиск телефонов по JSON. Остальные поверхности не готовы: `route-builder-v23-contact-audit.md`.                    |

Структурный отчёт по каждому файлу и блокировкам: `route-builder-v23-format-proof.json`. Это структурная проверка, не доказательство произвольной эквивалентности программы: в частности, исключение `ParenthesizedExpression` по требованию v23 не учитывает все тонкости optional chaining. Комментарии проверяются отдельно информационно; YAML/Markdown не имеют AST proof. Три форматные партии: `15b1568`, `e604090`, `97f2b3e`.

### Дополнение: обнаружены ещё два byte-sensitive места

В локальном последовательном Node-прогоне `preliminary-service-chain.test.mjs:1140` сравнивал второй ответ с сырым JSON той же fixture. Он теперь сравнивается с `JSON.stringify(JSON.parse(expected))` — сохраняется полный порядок/значения, игнорируется форматирование той же fixture. `route-default-flags-audit.test.mjs:221` ожидает без пробелов текст guard в `scripts/real-env-observation-v18.mjs`; этот дополнительный assertion не изменялся, пробелы в самом guard восстановлены, поэтому этот файл вновь будет отличаться от Prettier. Это отдельный блокер искажаемости форматной проверки, не PASS Prettier.

### v24: формат guard без ослабления условия

| Было                                                                                                                               | Стало                                                                                                                               | Причина                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `tests/route-default-flags-audit.test.mjs`: регулярное выражение требовало буквальный `process.env.NODE_ENV!=="test"` без пробелов | Между токенами допускаются whitespace/переносы; имя `process.env.NODE_ENV`, оператор `!==` и литерал `test` по-прежнему обязательны | Форматирование Prettier; пробелы внутри литерала `test` не допускаются. |

### v24: 53 миграции импортов

Было: статический import / стало: динамический import после регистрации resolver / причина: механика загрузки модуля в тесте. `scripts/audit-resolver-migration.mjs` сравнивает `af437ae` и `2b9cd21`: 53/53 одинаковые числа test/it/describe и assert/expect, одинаковый AST вне импортов и исходные модули/bindings; подробная таблица — `route-builder-v24-resolver-audit.md`. Проверка относится именно к миграции и отдельно не покрывает последующие форматные изменения. Последующие разрешённые изменения fixture/guard документированы выше.

### v24 — незавершено, не разрешение на выпуск

Актуальные локальные доказательства, незакрытые контактные поверхности, результаты частичного прогона и ограничения push/11A: [статус v24](./route-builder-v24-status.md). CI/CD НЕ ЗЕЛЁНЫЙ; текущие локальные коммиты не отправлены. Исторические PASS относятся только к указанным там коммитам.

### v25: причинные записи

| Было                                                                            | Стало                                                              | Причина / доказательство                                                                        |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| 53 тестовых файла: статический import                                           | динамический import после регистрации resolver                     | механика загрузки модуля в тесте; AST/count audit 53/53 в `route-builder-v24-resolver-audit.md` |
| fixture сравнивалась побайтно и byte-sensitive guard не допускал форматирования | JSON сравнивается семантически; guard допускает только пробелы     | форматирование, c76 воспроизведён 36 PASS / 2 FAIL, после исправления 38 PASS                   |
| 2 вызова диагностического shadow реформатированы Prettier                       | текст вызовов восстановлен с `prettier-ignore`                     | существующие assertions не изменены, AST совпадает; 46/46 PASS                                  |
| тест требовал скрыть независимый Order без связи с cache                        | требует точный самостоятельный номер, не раскрывая связанный cache | явное правило v25; cache assertions сохранены, добавлен поиск по полному JSON                   |
| `LinkedCache.organizationId` опционален                                         | локальное исправление: обязательное поле                           | Actions `cf52d6e` выявили TS2322; исправление не подтверждено Actions                           |

| Было                                                                   | Стало                                                 | Причина / доказательство                                                                                                                                      |
| ---------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JSX пробел внутри contactable checkbox                                 | `{" "}` после форматирования дал React SSR `<!-- -->` | 11A `bee401e` не распознал утверждённый точный HTML; локально восстановлен исходный JSX под `prettier-ignore`, проверяется фактический SSR, golden не менялся |
| несколько синтетических заказов с одним `(organizationId, atiCacheId)` | отдельная cache-строка на заказ, номер одинаков       | schema `@@unique`, CI вернул 500; assertions не изменены; моковый повтор 100/100 PASS                                                                         |
| payments `clientContact` baseline пуст                                 | свой связанный Client возвращает номер                | правило v25; 11A не пропускает изменение существующего поля, конфликт не скрыт                                                                                |

### v25 — результат третьего push (локальное дополнение, не отправлено)

`f469a81`: CI push `52400388988` и PR `52400394189` — lint/Prettier, typecheck, test, ledger-postgres и build PASS; security FAIL (baseline npm audit: 2 high), docker SKIP на ветке. Real-env `52400394215` cancelled, но опубликованный отчёт: 1–10b PASS, 11/11a FAIL, 11b INFO. Единственное различие 25 тел — `GET /api/payments`, `$.orders[0].clientContact`: собственный Client вместо пустого baseline; SSR-расхождение устранено. Golden не менялся. Mirror: format/lint/tsc PASS, test FAIL на baseline timeout `route-estimate.test.ts:624,734`; baseline дополнительно `driver-route.test.ts:125`; audit на обеих ветках FAIL (2 high).

**CI/CD НЕ ЗЕЛЁНЫЙ.** `lib/documents/load.ts:189` возвращает сырой контакт в печатные документы; полная построчная контактная классификация и четыре сценария для каждой поверхности не завершены. `lib/ati/contact-policy.ts:24–34` fail-closed при недоступном cache и неразбираемых номерах также при известной организации. Конфликт между 11a-идентичностью и правилом собственного Client не разрешён. Нельзя считать синтетические результаты проверкой реальных ATI, OSRM, браузера, нагрузки или production. Три разрешённых push исчерпаны; это дополнение остаётся локальным.

### v26 — было / стало / причина: контакты

| Область                           | Было                                                                  | Стало                                                                                 | Причина                                            |
| --------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Payments `clientContact`          | при наличии Client подставлялся его телефон вместо исходного значения | исходное значение сохраняется или скрывается, подстановка исключена                   | контакты; архитектурное решение v26 и baseline 11A |
| Свободный текст связанного заказа | имя, ник или email без распознанного телефона скрывались              | сохраняются при известной организации и доступном cache, если нет совпадающего номера | контакты; не уничтожать самостоятельный текст      |
| Документы рейса                   | сырой `Order.clientContact` передавался в бланк                       | batch-сравнение с tenant cache до сборки бланка                                       | контакты; не раскрывать исторический ATI-телефон   |

Покрытие, включая все поверхности и новые тесты, не объявлено завершённым; `docs/development-state.md` содержит незакрытые подстановки.

| Область                                                                               | Было                                                                                       | Стало                                                                                                     | Причина                                                                                                                       |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Routes, orders, history, from-cache, draft, ATI call, mobile, sandbox, prepare-orders | подстановка телефона связанного Client вместо значения заказа, в том числе при пустом поле | сохраняется исходное поле или скрывается историческая копия; отдельные исходные Client-поля не заменяются | контакты; архитектурное решение v26. Фикстуры с подстановкой уточнены и добавлены отдельные проверки пустого значения и копии |

| Область              | Было                                                                                    | Стало                                                                                                                  | Причина                                        |
| -------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `resolveRoutePhones` | Client мог заменить уже выбранный самостоятельный телефон Order или скрытую cache-копию | Client применяется лишь когда baseline выбрал бы Client; самостоятельный номер не заменяется, ATI-копия не подменяется | контакты; сохранить исходный источник baseline |

### v27 — было / стало / причина: контакты

| Область                                   | Было                                                           | Стало                                                                                                                                                     | Причина                                                                                                                                              |
| ----------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/route-contact-client-v13.test.mjs` | тест ожидал Client при уже заполненном номере Order без tenant | строка без проверенной организации скрыта; отдельная tenant-фикстура проверяет fallback Client только при пустом исходном и сохранение независимого Order | контакты: baseline `2f8e6ee:lib/routing/contactable.ts:65–70` выбирал Order/cache раньше Client; фильтр не добавляет Client вместо скрытого значения |
| SQL-наборы 7b                             | `test:build` FAIL мог не влиять на статус 7b                   | неуспешная сборка делает 7b FAIL; добавлена синтетическая проверка                                                                                        | отчёт стенда не должен скрывать ошибку подготовки                                                                                                    |

### v28: удалённый кеш

| Было                                                                                       | Стало                                                                                                           | Причина                                                                                   |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Поведение при удалённом cache описано, но нет настоящего PostgreSQL-теста API и документов | добавлена фикстура проверки скрытия контакта, сохранения Client и значения в БД; выполнение в Actions ожидается | контакты: зафиксировать принятое fail-closed поведение без изменения очистки или политики |

`bc21927` / real-env `52565605614`: сценарий удалённого кеша и собственного Client прошёл в шаге изолированной PostgreSQL; 11A PASS (25 тел без различий). Следующие проверки GET и полное покрытие — ещё не подтверждены на новом хеше.

### v28: маркерные утечки, найденные на PostgreSQL

`b12fafa` / real-env `52570394399`: 8c FAIL при непустых успешных ответах; 11A PASS (25 тел без различий). Общая функция скрытия в `lib/ati/contact-policy.ts` добавлена для затронутых полей, без подстановки, и требует повторной проверки на новом хеше.

| Метод                 | Поле до исправления    | Изменение                                                           |
| --------------------- | ---------------------- | ------------------------------------------------------------------- |
| GET orders            | `requirements`         | скрыть совпавший исторический телефон; также проверяется `aiReason` |
| GET route documents   | заметки заказа и рейса | скрыть текст с номером связанного кеша до сборки документов         |
| GET order negotiation | `entries[].text`       | скрыть совпадающую заметку                                          |
| GET notifications     | `title`, `message`     | использовать батч заказов и один батч cache                         |
| GET route events      | `data`, `address`      | использовать батч заказов и один батч cache                         |

Дополнительно добавлена проверка PATCH заказа и применён тот же фильтр к возвращаемым свободным полям GET/PATCH заказа; её результат ожидается. Копия в БД не перезаписывается. Эти изменения не означают завершения аудита остальных поверхностей.

`b33715e` / PostgreSQL `52574667639`: перечисленные выше пять групп GET и PATCH заказа прошли маркерные проверки допустимых ролей; непредусмотренному водителю возвращён 401, а не требуемый 403. Другие методы остаются открытыми. Проверка удалённого cache и собственного Client прошла. 11A PASS, 25 тел не изменились.

`b52c7ba` / PostgreSQL `52578686827`: новые утечки в GET `/api/routes` и `/api/routes/[routeId]` (заметки рейса, свободные поля заказа и метка в подписи точки из snapshot), GET `/api/m/orders` и `/api/m/orders/[id]` (`requirements`). Добавлено скрытие и повторная проверка. Список рейсов дополнительно делает два чтения `AtiCache`; требование одного запроса остаётся открытым. Ограничение 100 грузов и расчёт подсказок не изменялись.

Найдена также выдача исходного заказа в GET `/api/drivers/[id]/active-order`; добавлено скрытие контактного поля и свободных текстов и отдельный реальный тест. Сопоставление уведомлений/событий уточнено до связанного заказа или его рейса: пропавший связанный заказ закрывается при наличии номера, не относящиеся заказы не должны скрывать независимый контакт.

#### Поля, исправления и тесты v28

Пути со строками относятся к `0e0e267`; тест во всех строках — `__tests__/contact-marker-v28.test.ts`, соответствующий вызов GET или PATCH с двумя организациями.

| Метод                   | Поле                                                        | Файл:строка исправления                            | Исправление / подтверждение                                                          |
| ----------------------- | ----------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------ |
| GET orders              | `requirements`                                              | `app/api/orders/route.ts:88`                       | общее скрытие; real-env `52574667639` PASS для допущенных ролей                      |
| GET route documents     | `notes` заказа/рейса                                        | `lib/documents/load.ts:209,227`                    | скрытие до генерации; тот же real-env PASS для допущенных ролей                      |
| GET negotiation         | `entries[].text`                                            | `app/api/orders/[id]/negotiation/route.ts:123`     | скрытие; тот же real-env PASS для допущенных ролей                                   |
| GET notifications       | `message`                                                   | `app/api/notifications/route.ts:98`                | скрытие по связи; первоначальная версия прошла, уточнённая требует повторного стенда |
| GET route events        | `data`                                                      | `app/api/routes/[routeId]/events/route.ts:60`      | скрытие по связи; первоначальная версия прошла, уточнённая требует повторного стенда |
| GET routes              | `notes`, `orders[].requirements`                            | `app/api/routes/route.ts:379,384`                  | скрытие; повторный стенд необходим                                                   |
| GET route detail        | `notes`, `orders[].requirements`, `manualWaypoints[].label` | `app/api/routes/[routeId]/route.ts:227,242,258`    | скрытие; повторный стенд необходим                                                   |
| GET mobile orders       | `requirements`                                              | `app/api/m/orders/route.ts:86`                     | скрытие; повторный стенд необходим                                                   |
| GET mobile order detail | `requirements`                                              | `app/api/m/orders/[id]/route.ts:142`               | скрытие; повторный стенд необходим                                                   |
| GET driver active-order | сырой `clientContact`, свободный текст                      | `app/api/drivers/[id]/active-order/route.ts:82,87` | исправлено по анализу кода; реальный тест добавлен, но результат ещё не известен     |

`0e0e267` / `52582522569`: ранее обнаруженные метки не появились в проверенных ответах, включая рейсы и водителя. Список рейсов выдаёт 2 обращения к AtiCache и потому не засчитан, даже при ответе без метки. Проверка независимых связей не дошла до ответов: обязательный `clientContact` отсутствовал в дополнительной фикстуре. Исправлена фикстура; guard теперь требует успеха этого теста для событий и уведомлений.

### v29 — решение архитектора: было / стало / причина

| Было                             | Стало                                                                                              | Причина                                                                                   |
| -------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Только 403 для недопущенной роли | 401 или 403, без данных и меток; авторизация не меняется                                           | Разные виды сессий уже дают 401; важен отказ без раскрытия.                               |
| Ровно один запрос к AtiCache     | Постоянное количество пакетных запросов при одной и нескольких записях; два допускаются, циклы нет | Отдельная выборка обратных грузов и проверка контактов, лимит и ранжирование сохраняются. |

### v29 — происхождение ранее найденных полей в main

В таблице ниже «да» означает, что по коду `2f8e6ee` значение передавалось без текущего скрытия; это не означает, что номер там реально был в данных main.

| Метод                                      | Поле                                | Источник в baseline `2f8e6ee`                            | Скрытие и тест                                                                                  |
| ------------------------------------------ | ----------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| GET `/api/orders`                          | `requirements`, `clientContact`     | да: `app/api/orders/route.ts:60–61` возвращает `...rest` | `app/api/orders/route.ts:79–89`; маркерная фикстура v28                                         |
| GET `/api/routes/[routeId]/documents`      | заметки и контакт                   | да: `lib/documents/load.ts:189,198,216`                  | `lib/documents/load.ts:195–227`; маркерная фикстура v28                                         |
| GET `/api/orders/[id]/negotiation`         | текст записи                        | да: `app/api/orders/[id]/negotiation/route.ts:54`        | `app/api/orders/[id]/negotiation/route.ts:123`; маркерная фикстура v28                          |
| GET `/api/notifications`                   | текст                               | да: `app/api/notifications/route.ts:61–72`               | `app/api/notifications/route.ts:97–98`; маркерная фикстура v28                                  |
| GET `/api/routes/[routeId]/events`         | данные события                      | да: `app/api/routes/[routeId]/events/route.ts:38–48`     | `app/api/routes/[routeId]/events/route.ts:60–61`; маркерная фикстура v28                        |
| GET `/api/routes`                          | заметки и поля заказа               | да: `app/api/routes/route.ts:360–363`                    | `app/api/routes/route.ts:379–385`; маркерная фикстура v28                                       |
| GET `/api/routes/[routeId]`                | заметки, поля заказа, подпись точки | да: `app/api/routes/[routeId]/route.ts:221–226`          | `app/api/routes/[routeId]/route.ts:227–258`; маркерная фикстура v28                             |
| GET `/api/m/orders` и `/api/m/orders/[id]` | свободный текст заказа              | да: список возвращает `orders`, карточка `...order`      | `app/api/m/orders/route.ts:86–87`, `app/api/m/orders/[id]/route.ts:142`; маркерная фикстура v28 |
| GET `/api/drivers/[id]/active-order`       | исходный заказ                      | да: `app/api/drivers/[id]/active-order/route.ts:85–88`   | `app/api/drivers/[id]/active-order/route.ts:82–88`; маркерная фикстура v28                      |

11A на `67d73b4` сравнил 25 тел и не нашёл различий в своей выборке. Это не отменяет перечисленных изменений для других данных и не заменяет проверки 11A на следующем хеше.

| Метод                                           | Поле                                      | Есть в baseline `2f8e6ee`                                                                        | Исправление                                                                                     | Тест                                                                                                          |
| ----------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| GET и POST `/api/orders/[id]/document-dispatch` | `entries[].recipient` / `entry.recipient` | да: `app/api/orders/[id]/document-dispatch/route.ts:29,76` возвращает историю и созданную запись | `app/api/orders/[id]/document-dispatch/route.ts`, скрытие совпадения с номером связанного груза | Маркер в JSON истории и отдельный POST со свежими заказами; PostgreSQL пока не запускался для этого изменения |

Это выявлено анализом кода, а не новым результатом реальной БД. История в базе не переписывается. Если номер был явно передан при создании записи, наличие такого исходного значения в новой истории требует отдельного решения, поскольку переписывать данные запрещено; тест успешного POST использует собственный разрешённый контакт и проверяет созданную запись на отсутствие меток.

`109b621` / real-env `52595979335`: 123 PASS / 1 FAIL (guard: 222 непроверенных), 11A и Docker PASS. На одной и двух записях подтверждено постоянное число пакетных запросов для семи GET: orders, routes, documents, events, notifications, payments, mobile orders. Дополнительный снимок созданных записей добавлен позже и требует нового запуска.

| Метод                        | Поле                  | Есть в baseline `2f8e6ee`                      | Исправление                                                                      | Тест                                                                                   |
| ---------------------------- | --------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| GET `/api/document-dispatch` | `entries[].recipient` | да: `app/api/document-dispatch/route.ts:53–57` | Политика скрытия по связанному заказу и batch-загрузка кешей; запись не меняется | Сценарии для двух организаций и ролей в marker fixture; реальный PostgreSQL не запущен |

В скрытых полях dispatch возвращается `null`, а не заменённое значение. Временные метаданные кеша и организации для общей выборки не добавляются в публичный ответ. Два независимых POST по одной записи не являются тестом масштабирования одной операции: guard оставляет POST непроверенными до доказательства этого свойства.

Дополнительные сценарии списка отправок: отказ водителя и сравнение вызова с одной и двумя связанными заявками; обновления уже существующих строк проверяются по отдельным полям на новый маркер в восьми моделях snapshot. Это не охватывает все модели и все исходящие каналы; до проверки на стенде и завершения этих каналов метод остаётся непроверенным.

Проверка обновлённых строк ужесточена: если поле изменилось и содержит метку, тест падает даже при её наличии в прежнем значении (иначе копирование внутри того же поля осталось бы незамеченным). Неизменённые исторические значения допускаются. Это по-прежнему лишь восемь моделей, а не полная проверка всех побочных записей.

## v30 — решение архитектора: контакты

| Было                                                                                                                        | Стало                                                                           | Причина                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Полнота 229 методов и 77 страниц блокировала 8c.                                                                            | Списки и числа не покрытых методов и страниц печатаются, но не блокируют 8c.    | Решение архитектора: полное покрытие больше не является условием решения о слиянии. Это не означает, что непроверенные пути безопасны. |
| Новые методы и страницы должны быть перечислены, найденные метки, роли, положительные контроли и лимиты чтений проверяются. | Эти проверки остаются блокирующими, включая сверку инвентаря страниц с файлами. | Не пропускать новые поверхности и реальные нарушения.                                                                                  |

## v33: утверждённое отличие 11a

| Было                                                                                 | Стало                                                  | Причина                                                                                                                                                                          |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| В HTML `/lm/routes/assistant` нет секции с меткой `Обновление и диагностика грузов`. | Добавлена одна секция диагностики и обновления грузов. | Намеренное изменение по заданию владельца. Исключение действует только для одной секции с точной меткой и классом на этом GET; любые отличия вне неё остаются ошибкой сравнения. |

## v35: незавершённое изменение экрана

| Было                                                                                                                              | Стало                                                                                                                                                                     | Причина                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Блок диагностики показывался до заголовка и был раскрыт.                                                                          | Заголовок выше; внизу экрана одна строка свежести и свёрнутая секция «Служебное».                                                                                         | Убрать служебные детали из первого экрана; положение и весь новый дизайн ещё не проверены в браузере. |
| Расходы и остаток были в нескольких вложенных раскрытиях; полный результат мог называться «Предварительный финансовый результат». | В разделе экономики при первом раскрытии видны ставки, топливо, прочие известные расходы, отдельное обязательство возврата при наличии и остаток с пометкой «не прибыль». | Проверяемая арифметика без изменения модели расчёта.                                                  |

Изменение SSR помощника намеренно, но действующий эталонный 11a может обнаружить отличия вне прежнего узкого исключения. Проверку не ослабляли. По умолчанию меняются также значения `webapiEnabled` и пояснение источника в ответе `/api/ati/loads`: требование выключить поиск и требование побайтно одинакового API без специальных условий несовместимы. Нельзя заявлять полную идентичность ответов, пока не согласована проверка со значением переключателя `1` для обеих версий и отдельный тест нового значения по умолчанию.
