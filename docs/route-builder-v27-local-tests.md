# v27: локальные тесты и исключения

Классификация Vitest консервативная: прямые и транзитивные импорты Prisma или PGlite/SQL, а также конфигурация isolation с Prisma in-memory. Отсутствие импорта не доказывает реальную DB-изоляцию. Тесты выполняются без переменных БД/OSRM с локальным ограничителем исходящего TCP; production не используется. Пакеты установлены `npm ci --ignore-scripts`; Prisma Client не сгенерирован, `test:build` из-за этого не компилируется. Предыдущие попытки generate остановились на TLS. Никакой stub не использован для этих результатов.

Node runner пропускает следующие семь DB/SQL файлов: `db-backup-integration.test.mjs`, `db-backup.test.mjs`, `payment-ledger-adapter.test.mjs`, `payment-ledger-schema.test.mjs`, `payment-ledger-service.test.mjs`, `route-crew-postgres.test.mjs`, `route-preparation-postgres.test.mjs`. `payment-ledger-overview.test.mjs` фактически запущен, но завершился ошибкой отсутствующего сгенерированного Prisma Client; он требует Prisma и не является доказательством регрессии в проверяемом коде. Финальный локальный прогон: 218 файлов PASS, один FAIL из-за отсутствующего Prisma Client, семь исключены; использовался offline loader. Полный `test:build` также не проходит без сгенерированного клиента.

Vitest: 62 файла / 675 тестов прошли; следующие файлы исключены по указанной причине:

| Файл                                                   | Причина исключения       |
| ------------------------------------------------------ | ------------------------ |
| `__tests__/assistant-draft-migration.test.ts`          | PGlite/SQL               |
| `__tests__/ati/cron-security.test.ts`                  | Prisma                   |
| `__tests__/ati/harvester.test.ts`                      | Prisma                   |
| `__tests__/ati/loads-route.test.ts`                    | Prisma                   |
| `__tests__/ati/scan-isolation.test.ts`                 | Prisma                   |
| `__tests__/ati/scan-route-duty.test.ts`                | Prisma                   |
| `__tests__/client-import-transaction.test.ts`          | Prisma                   |
| `__tests__/fleet/fleet-detail.test.tsx`                | Prisma                   |
| `__tests__/fleet/fleet-list-illustrations.test.tsx`    | Prisma                   |
| `__tests__/geo/geocode-providers.test.ts`              | Prisma                   |
| `__tests__/health-readiness.test.ts`                   | Prisma                   |
| `__tests__/isolation/api-isolation.test.ts`            | Prisma, Prisma in-memory |
| `__tests__/isolation/assistant-draft-loads.test.ts`    | Prisma, Prisma in-memory |
| `__tests__/isolation/assistant-draft-server.test.ts`   | Prisma, Prisma in-memory |
| `__tests__/isolation/ati-connection.test.ts`           | Prisma, Prisma in-memory |
| `__tests__/isolation/ati-contact-click.test.ts`        | Prisma, Prisma in-memory |
| `__tests__/isolation/ati-scan-contact-refresh.test.ts` | Prisma, Prisma in-memory |
| `__tests__/isolation/base-route.test.ts`               | Prisma, Prisma in-memory |
| `__tests__/isolation/client-sync.test.ts`              | Prisma, Prisma in-memory |
| `__tests__/isolation/clients-export.test.ts`           | Prisma, Prisma in-memory |
| `__tests__/isolation/clients.test.ts`                  | Prisma, Prisma in-memory |
| `__tests__/isolation/dashboard-revenue.test.ts`        | Prisma, Prisma in-memory |
| `__tests__/isolation/date-inputs.test.ts`              | Prisma, Prisma in-memory |
| `__tests__/isolation/demo-fleet.test.ts`               | Prisma, Prisma in-memory |
| `__tests__/isolation/document-dispatch.test.ts`        | Prisma, Prisma in-memory |
| `__tests__/isolation/driver-accounts.test.ts`          | Prisma, Prisma in-memory |
| `__tests__/isolation/driver-presence.test.ts`          | Prisma, Prisma in-memory |
| `__tests__/isolation/driver-route.test.ts`             | Prisma, Prisma in-memory |
| `__tests__/isolation/driver-shift-status.test.ts`      | Prisma, Prisma in-memory |
| `__tests__/isolation/eta-forecast-versions.test.ts`    | Prisma, Prisma in-memory |
| `__tests__/isolation/eta-forecast.test.ts`             | Prisma, Prisma in-memory |
| `__tests__/isolation/eta-realistic-routes.test.ts`     | Prisma, Prisma in-memory |
| `__tests__/isolation/fleet-card.test.ts`               | Prisma, Prisma in-memory |
| `__tests__/isolation/fleet-insights.test.ts`           | Prisma, Prisma in-memory |
| `__tests__/isolation/fuel-maintenance.test.ts`         | Prisma, Prisma in-memory |
| `__tests__/isolation/location-freshness.test.ts`       | Prisma, Prisma in-memory |
| `__tests__/isolation/mail.test.ts`                     | Prisma, Prisma in-memory |
| `__tests__/isolation/notification-recipient.test.ts`   | Prisma, Prisma in-memory |
| `__tests__/isolation/orders-process.test.ts`           | Prisma, Prisma in-memory |
| `__tests__/isolation/password-reset.test.ts`           | Prisma, Prisma in-memory |
| `__tests__/isolation/payments.test.ts`                 | Prisma, Prisma in-memory |
| `__tests__/isolation/personal-data-consent.test.ts`    | Prisma, Prisma in-memory |
| `__tests__/isolation/photo-retry.test.ts`              | Prisma, Prisma in-memory |
| `__tests__/isolation/photo-storage-db.test.ts`         | Prisma, Prisma in-memory |
| `__tests__/isolation/photos-driver-access.test.ts`     | Prisma, Prisma in-memory |
| `__tests__/isolation/photos-file.test.ts`              | Prisma, Prisma in-memory |
| `__tests__/isolation/profile-edit.test.ts`             | Prisma, Prisma in-memory |
| `__tests__/isolation/push-subscriptions.test.ts`       | Prisma, Prisma in-memory |
| `__tests__/isolation/reports.test.ts`                  | Prisma, Prisma in-memory |
| `__tests__/isolation/route-documents.test.ts`          | Prisma, Prisma in-memory |
| `__tests__/isolation/route-estimate.test.ts`           | Prisma, Prisma in-memory |
| `__tests__/isolation/route-map.test.ts`                | Prisma, Prisma in-memory |
| `__tests__/isolation/route-optimizer.test.ts`          | Prisma, Prisma in-memory |
| `__tests__/isolation/route-prepare.test.ts`            | Prisma, Prisma in-memory |
| `__tests__/isolation/routes-economics-rating.test.ts`  | Prisma, Prisma in-memory |
| `__tests__/isolation/routing-assistant.test.ts`        | Prisma, Prisma in-memory |
| `__tests__/isolation/sidebar-counts.test.ts`           | Prisma, Prisma in-memory |
| `__tests__/isolation/sos-delivery.test.ts`             | Prisma, Prisma in-memory |
| `__tests__/isolation/trip-history.test.ts`             | Prisma, Prisma in-memory |
| `__tests__/isolation/v20-reproduction.test.ts`         | Prisma, Prisma in-memory |
| `__tests__/isolation/vehicle-expenses.test.ts`         | Prisma, Prisma in-memory |
| `__tests__/isolation/vehicle-receipt-file.test.ts`     | Prisma, Prisma in-memory |
| `__tests__/isolation/vehicle-receipt-ocr.test.ts`      | Prisma, Prisma in-memory |
| `__tests__/ledger-api-integration.test.ts`             | PGlite/SQL, Prisma       |
| `__tests__/ledger-api.test.ts`                         | Prisma                   |
| `__tests__/organizations/invites.test.ts`              | Prisma                   |
| `__tests__/push/notify.test.ts`                        | Prisma                   |
| `__tests__/reports/period.test.ts`                     | Prisma                   |
| `__tests__/routing/service-price.test.ts`              | Prisma                   |
| `__tests__/security/screenshot-rate.test.ts`           | Prisma                   |
| `__tests__/storage.test.ts`                            | Prisma                   |
| `__tests__/vehicle-expense-migration.test.ts`          | PGlite/SQL               |
