# Node-регрессии: архив и рабочая версия

Последовательный отдельный процесс на файл; архив `git archive 2f8e6ee`, текущий код `8858e8d`. Запуск Node без build с TS loader и отключённой сетью; семь DB/SQL файлов исключены по запрету. 128 baseline: 118 pass, 3 fail, 7 пропущено. 189 сейчас: 174 pass, 8 fail, 7 пропущено. Ни один файл, прошедший в baseline, не упал сейчас. Пять упавших отсутствуют в baseline — называть их прежними падениями нельзя. Fail означает файл, не число под-тестов.

| Тест | HEAD 2f8e6ee | Сейчас |
|---|---|---|
| `acceptance-ux-regression.test.mjs` | pass | pass |
| `api-calls.test.mjs` | pass | pass |
| `api-docs.test.mjs` | pass | pass |
| `app-links.test.mjs` | pass | pass |
| `assistant-base-from-org.test.mjs` | pass | pass |
| `assistant-browser.test.mjs` | pass | pass |
| `assistant-region-only.test.mjs` | pass | pass |
| `ati-boards-mapping.test.mjs` | pass | pass |
| `ati-cache-contact-identity.test.mjs` | pass | pass |
| `ati-cache-lifecycle-11.test.mjs` | отсутствует | pass |
| `ati-contact-paths.test.mjs` | отсутствует | pass |
| `ati-contact-provenance.test.mjs` | отсутствует | pass |
| `ati-contacts-policy.test.mjs` | pass | pass |
| `ati-coverage-offline.test.mjs` | отсутствует | pass |
| `ati-exchange-mapping.test.mjs` | pass | pass |
| `ati-pagination-synthetic.test.mjs` | отсутствует | pass |
| `ati-regions.test.mjs` | pass | pass |
| `ati-scan-profile.test.mjs` | pass | pass |
| `ati-search-geo.test.mjs` | pass | pass |
| `auth-access.test.mjs` | pass | pass |
| `auth-owner.test.mjs` | pass | pass |
| `auth-password.test.mjs` | pass | pass |
| `auth-token.test.mjs` | pass | pass |
| `automatic-chain-acceptance.test.mjs` | pass | pass |
| `availability-abc-13a.test.mjs` | отсутствует | pass |
| `availability-abc-13a1.test.mjs` | отсутствует | pass |
| `availability-abc-economic-paths-13b.test.mjs` | отсутствует | pass |
| `availability-abc-plan-13a.test.mjs` | отсутствует | pass |
| `availability-adapters-13a.test.mjs` | отсутствует | pass |
| `availability-api-projection-13a1.test.mjs` | отсутствует | fail |
| `availability-attachment-13a1.test.mjs` | отсутствует | pass |
| `availability-benchmark-13a.test.mjs` | отсутствует | pass |
| `availability-boundaries-13a.test.mjs` | отсутствует | pass |
| `availability-boundaries-13a1.test.mjs` | отсутствует | pass |
| `availability-conflicts-13a1.test.mjs` | отсутствует | pass |
| `availability-contract-13b.test.mjs` | отсутствует | pass |
| `availability-coordinates-13b.test.mjs` | отсутствует | pass |
| `availability-diagnostics-13b.test.mjs` | отсутствует | pass |
| `availability-evidence-factors-final-13b.test.mjs` | отсутствует | pass |
| `availability-evidence-relations-13b.test.mjs` | отсутствует | pass |
| `availability-external-cases-13a1.test.mjs` | отсутствует | pass |
| `availability-found-pool-13b.test.mjs` | отсутствует | pass |
| `availability-input-guards.test.mjs` | отсутствует | pass |
| `availability-isolated-load-matrix-13b.test.mjs` | отсутствует | fail |
| `availability-market-13a1.test.mjs` | отсутствует | pass |
| `availability-pipeline-13a.test.mjs` | отсутствует | pass |
| `availability-shadow-13b.test.mjs` | отсутствует | pass |
| `base-region-any-city.test.mjs` | pass | pass |
| `boards-connection-generation.test.mjs` | отсутствует | pass |
| `boards-observation-scanner.test.mjs` | отсутствует | pass |
| `cache-date-tz-111.test.mjs` | отсутствует | pass |
| `candidate-scope-api.test.mjs` | отсутствует | pass |
| `cargomart-mapping.test.mjs` | pass | pass |
| `cargomart-mock-13a.test.mjs` | отсутствует | pass |
| `client-cache.test.mjs` | pass | pass |
| `client-import.test.mjs` | pass | pass |
| `command-queue.test.mjs` | pass | pass |
| `commercial-opportunities.test.mjs` | отсутствует | pass |
| `commercial-segments.test.mjs` | отсутствует | pass |
| `contact-card-react.test.mjs` | отсутствует | pass |
| `csv-security.test.mjs` | pass | pass |
| `db-backup-integration.test.mjs` | не запускался: SQL/БД | не запускался: SQL/БД |
| `db-backup.test.mjs` | не запускался: SQL/БД | не запускался: SQL/БД |
| `deploy-config.test.mjs` | pass | pass |
| `discovery-abc-chain.test.mjs` | отсутствует | pass |
| `documents-missing.test.mjs` | pass | pass |
| `documents-money.test.mjs` | pass | pass |
| `documents.test.mjs` | pass | pass |
| `driver-endpoints.test.mjs` | pass | pass |
| `driver-pages.test.mjs` | pass | pass |
| `error-monitoring.test.mjs` | pass | pass |
| `fleet-archive-policy.test.mjs` | pass | pass |
| `fleet-fuel-price.test.mjs` | pass | pass |
| `fleet-insights.test.mjs` | pass | pass |
| `fleet-vehicle-edit.test.mjs` | pass | pass |
| `geo-federal-city.test.mjs` | pass | pass |
| `geo-nearby.test.mjs` | pass | pass |
| `geo-region-address.test.mjs` | pass | pass |
| `harvester-collects.test.mjs` | pass | pass |
| `labour-advisory.test.mjs` | отсутствует | pass |
| `load-availability-abc.test.mjs` | отсутствует | pass |
| `load-availability.test.mjs` | отсутствует | pass |
| `login-mobile-polish.test.mjs` | pass | pass |
| `login-motion.test.mjs` | pass | pass |
| `logist-mobile-city-norm.test.mjs` | pass | pass |
| `logist-mobile-duty.test.mjs` | pass | pass |
| `logist-mobile-format.test.mjs` | pass | pass |
| `logist-mobile-home-attention.test.mjs` | pass | pass |
| `logist-mobile-load-suggestions.test.mjs` | pass | pass |
| `logist-mobile-order-flow.test.mjs` | pass | pass |
| `logist-mobile-polish.test.mjs` | pass | pass |
| `logist-mobile-route-assistant.test.mjs` | pass | pass |
| `logist-mobile-route-builder.test.mjs` | pass | pass |
| `logist-mobile-route-flow.test.mjs` | pass | pass |
| `logist-mobile-route-history.test.mjs` | pass | pass |
| `logist-mobile-routing.test.mjs` | pass | pass |
| `logist-screenshot.test.mjs` | pass | pass |
| `mail-templates.test.mjs` | pass | pass |
| `mail-validate.test.mjs` | pass | pass |
| `maintenance-spend.test.mjs` | pass | pass |
| `manual-contact-react.test.mjs` | отсутствует | pass |
| `manual-order-contact.test.mjs` | отсутствует | pass |
| `mobile-style-consistency.test.mjs` | pass | pass |
| `null-date-consumers-111.test.mjs` | отсутствует | pass |
| `ocr-parse.test.mjs` | pass | pass |
| `offline-indexeddb.test.mjs` | pass | pass |
| `offline-sos-gps.test.mjs` | pass | pass |
| `order-actions-ux.test.mjs` | pass | pass |
| `order-archive-policy.test.mjs` | pass | pass |
| `order-text-parse.test.mjs` | pass | pass |
| `order-to-load.test.mjs` | pass | pass |
| `orders-stages.test.mjs` | pass | pass |
| `payment-ledger-adapter.test.mjs` | не запускался: SQL/БД | не запускался: SQL/БД |
| `payment-ledger-money.test.mjs` | pass | pass |
| `payment-ledger-overview.test.mjs` | fail | fail |
| `payment-ledger-schema.test.mjs` | не запускался: SQL/БД | не запускался: SQL/БД |
| `payment-ledger-service.test.mjs` | не запускался: SQL/БД | не запускался: SQL/БД |
| `payment-ledger.test.mjs` | fail | fail |
| `payment-workflow.test.mjs` | pass | pass |
| `payments-summary.test.mjs` | pass | pass |
| `photo-queue.test.mjs` | pass | pass |
| `preliminary-mode-api.test.mjs` | отсутствует | pass |
| `preliminary-mutation-api.test.mjs` | отсутствует | pass |
| `preliminary-prepare-guards.test.mjs` | отсутствует | pass |
| `preliminary-server-availability.test.mjs` | отсутствует | pass |
| `preliminary-service-chain.test.mjs` | отсутствует | fail |
| `preliminary-working-path.test.mjs` | отсутствует | fail |
| `pricing-estimate.test.mjs` | fail | fail |
| `pricing-offline-13a1.test.mjs` | отсутствует | pass |
| `profile.test.mjs` | pass | pass |
| `reports-period.test.mjs` | pass | pass |
| `reports.test.mjs` | pass | pass |
| `restore-snapshot.test.mjs` | pass | pass |
| `route-builder-audit.test.mjs` | pass | pass |
| `route-complete-policy.test.mjs` | pass | pass |
| `route-crew-postgres.test.mjs` | не запускался: SQL/БД | не запускался: SQL/БД |
| `route-default-flags-audit.test.mjs` | отсутствует | pass |
| `route-geocoder.test.mjs` | pass | pass |
| `route-link.test.mjs` | pass | pass |
| `route-load-date-regression.test.mjs` | отсутствует | fail |
| `route-optimizer.test.mjs` | pass | pass |
| `route-pool.test.mjs` | pass | pass |
| `route-preparation-postgres.test.mjs` | не запускался: SQL/БД | не запускался: SQL/БД |
| `route-script-selection.test.mjs` | отсутствует | pass |
| `routes-model.test.mjs` | pass | pass |
| `routes-route-points.test.mjs` | pass | pass |
| `routing-adapter.test.mjs` | pass | pass |
| `routing-api.test.mjs` | pass | pass |
| `routing-chain-variants.test.mjs` | pass | pass |
| `routing-consolidated-calendar-audit.test.mjs` | pass | pass |
| `routing-consolidated-directed-audit.test.mjs` | pass | pass |
| `routing-consolidated-exchange.test.mjs` | pass | pass |
| `routing-consolidated.test.mjs` | pass | pass |
| `routing-core.test.mjs` | pass | pass |
| `routing-distance.test.mjs` | pass | pass |
| `routing-dst-audit.test.mjs` | pass | pass |
| `routing-economics.test.mjs` | pass | pass |
| `routing-fresh-phones.test.mjs` | pass | pass |
| `routing-intracity-audit.test.mjs` | pass | pass |
| `routing-large-pool-chain.test.mjs` | pass | pass |
| `routing-logic-integrity.test.mjs` | pass | pass |
| `routing-long-drive-audit.test.mjs` | pass | pass |
| `routing-optimality.test.mjs` | pass | pass |
| `routing-pickup-gate.test.mjs` | отсутствует | pass |
| `routing-preferred-consolidated-audit.test.mjs` | pass | pass |
| `routing-random.test.mjs` | pass | pass |
| `routing-regions.test.mjs` | pass | pass |
| `routing-return-continuation.test.mjs` | pass | pass |
| `routing-return-destination.test.mjs` | pass | pass |
| `routing-return-economics-selection.test.mjs` | pass | pass |
| `routing-router.test.mjs` | pass | pass |
| `routing-server-time-regression.test.mjs` | отсутствует | pass |
| `routing-unconfirmed-rates.test.mjs` | pass | pass |
| `routing-view.test.mjs` | pass | pass |
| `sandbox-placement.test.mjs` | pass | pass |
| `search-parity.test.mjs` | pass | pass |
| `selected-ids-13a.test.mjs` | отсутствует | pass |
| `selected-ids-collisions-13a1.test.mjs` | отсутствует | pass |
| `session-refresh.test.mjs` | pass | pass |
| `shift-timeline-waiting.test.mjs` | pass | pass |
| `shift-trip-state.test.mjs` | pass | pass |
| `source-collision-111.test.mjs` | отсутствует | pass |
| `startup-config.test.mjs` | pass | pass |
| `tenant-routing-111.test.mjs` | отсутствует | pass |
| `trip-history.test.mjs` | pass | pass |
| `vehicle-driver-selection.test.mjs` | pass | pass |
| `vehicle-features-in-builder.test.mjs` | pass | pass |
| `workplace-contacts.test.mjs` | отсутствует | pass |
| `workplace-react.test.mjs` | отсутствует | pass |

## Пять красных файлов, отсутствующих в baseline

| Файл / тест | Ошибка | Причина, состояние |
|---|---|---|
| `availability-api-projection-13a1`: `real getAtiCache and GET preserve...` | `null !== 'synthetic'` | `historicalAtiContact()` всегда возвращает null. Тест ожидает исторический телефон; политика контактов запрещена к изменению, assertion не подменяли. Не доказано падение в baseline: теста там нет. |
| `availability-isolated-load-matrix-13b`: `characterize service status...` | `undefined` вместо `['external-1']` | Исправлен query-double, чтобы различать новый `expiresAt.lte` запрос, возвращать даты как Prisma и пользоваться временем fixture. После этого 17/18: тест по-прежнему ожидает допуск F/G/H с истёкшим/неизвестным TTL и O с неподтверждённым контактом. Отдельно обнаружено: legacy local fallback не применяет технический TTL. Нельзя менять TTL/контакты по заданию; незакрыто. |
| `preliminary-service-chain`: ABC initial/found/extra/repeat, сравнение direct/service, экономика и commercial | `[A,B]` вместо `[A,B,C]`, разные economics | У cache TTL C `2026-10-23T12:55Z`; direct fixture не передаёт TTL, ставит C `2026-10-24T06:30Z` и получает 257964 ₽. Сервис применяет TTL, выбирает A/B 156782 ₽. Старые денежные assertions нарушают TTL; fixture/цифры не подгоняли, файл остаётся fail. |
| `preliminary-working-path`: `CONTROL+A–O...` | `O/initial/fallback`, ожидалось true, фактически false | O включает `contactableOnly`; fallback fail-closed при неподтверждённой доступности контакта. Менять контактную политику запрещено; тест не меняли. |
| `route-load-date-regression`: `known pickup start 13 hours ago...` и др. | `false !== true`; далее отсутствует B и нет TTL-фильтра в legacy fallback | Существующий `isFresh` интерпретирует начало старше 12 ч как устаревшее и не проверяет `expiresAt`; отдельная проблема по смыслу не эквивалентна серверному концу окна. TTL-проверку запрещено менять; отсутствие теста в архиве не доказывает прежнее падение. |

### Три общих прежних падения

- `payment-ledger-overview.test.mjs`, `payment-ledger.test.mjs`: в обоих деревьях `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`, Node strip-only не поддерживает parameter property; build запрещён.
- `pricing-estimate.test.mjs`: в обоих деревьях `@prisma/client` без export `PrismaClient`, поскольку Prisma Client не сгенерирован; получение engines/generate не выполнялось.

Vitest с одинаковыми исключениями DB/SQL/migration: baseline и сейчас 75 файлов pass / 1 fail, один и тот же `__tests__/client-import-transaction.test.ts`: `Cannot find module '.prisma/client/default'`. Тестов pass соответственно 792/794. Это не тест реального Prisma Client.
