# v27: инвентарь маршрутов и ограничения проверки меток

> v28: строки ниже — исторический список v27, не разрешённые исключения v28. Маркерная проверка всех методов не завершена. Проверяемые попытки и guard находятся в `__tests__/contact-marker-v28.test.ts`; метод считается закрытым только после успешных ответов всех указанных ролей, двух организаций и проверок отказа.

Это инвентарь, а **не результаты проверки безопасности**: настоящая изолированная PostgreSQL и сквозная фикстура с маркерами в этой среде не запущены. 4xx и пустые ответы не считаются доказательством. Результат каждой строки — НЕ ПРОВЕРЕНО, утечка до исправления неизвестна. Нужны роли, непустые ответы, нормализация меток и перехват всех побочных каналов. Изменение списка файлов и прямых экспортов методов проверяет `tests/contact-route-inventory-v27.test.mjs`; это не проверка утечек и не AST-сторож.

Обозначение **DB** в каждой строке: исключён из вызова, поскольку отсутствуют изолированная настоящая БД, подготовленные две организации и ролевая фикстура с безопасными заменами внешних вызовов; для мутирующих методов дополнительно отсутствует проверенный откат. Произвольный вызов без этой изоляции запрещён. **?** — до исправления неизвестно; **НП** — результат не проверен.

| Файл                                                              | Метод  | Вызван / исключён | Утечка до | Результат |
| ----------------------------------------------------------------- | ------ | ----------------- | --------- | --------- |
| `app/api/admin/accounts/[id]/route.ts`                            | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/admin/accounts/route.ts`                                 | GET    | исключён: DB      | ?         | НП        |
| `app/api/admin/audit/route.ts`                                    | GET    | исключён: DB      | ?         | НП        |
| `app/api/admin/dev/migrate/route.ts`                              | GET    | исключён: DB      | ?         | НП        |
| `app/api/admin/dev/migrate/route.ts`                              | POST   | исключён: DB      | ?         | НП        |
| `app/api/admin/dev/route.ts`                                      | GET    | исключён: DB      | ?         | НП        |
| `app/api/admin/impersonate/route.ts`                              | POST   | исключён: DB      | ?         | НП        |
| `app/api/admin/journal/route.ts`                                  | GET    | исключён: DB      | ?         | НП        |
| `app/api/admin/overview/route.ts`                                 | GET    | исключён: DB      | ?         | НП        |
| `app/api/admin/return/route.ts`                                   | POST   | исключён: DB      | ?         | НП        |
| `app/api/admin/return/route.ts`                                   | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/cache/route.ts`                                      | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/cities/points/route.ts`                              | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/cities/route.ts`                                     | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/connection/check/route.ts`                           | POST   | исключён: DB      | ?         | НП        |
| `app/api/ati/connection/route.ts`                                 | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/connection/route.ts`                                 | POST   | исключён: DB      | ?         | НП        |
| `app/api/ati/connection/route.ts`                                 | DELETE | исключён: DB      | ?         | НП        |
| `app/api/ati/cron/route.ts`                                       | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/cron/route.ts`                                       | POST   | исключён: DB      | ?         | НП        |
| `app/api/ati/debug/route.ts`                                      | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/debug-dump/route.ts`                                 | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/geo/route.ts`                                        | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/import/route.ts`                                     | POST   | исключён: DB      | ?         | НП        |
| `app/api/ati/loads/call/route.ts`                                 | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/loads/call/route.ts`                                 | POST   | исключён: DB      | ?         | НП        |
| `app/api/ati/loads/contacts/route.ts`                             | POST   | исключён: DB      | ?         | НП        |
| `app/api/ati/loads/route.ts`                                      | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/loads/route.ts`                                      | POST   | исключён: DB      | ?         | НП        |
| `app/api/ati/oauth/callback/route.ts`                             | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/oauth/start/route.ts`                                | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/sandbox/route.ts`                                    | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/sandbox/route.ts`                                    | DELETE | исключён: DB      | ?         | НП        |
| `app/api/ati/scan/route.ts`                                       | POST   | исключён: DB      | ?         | НП        |
| `app/api/ati/scan-config/route.ts`                                | GET    | исключён: DB      | ?         | НП        |
| `app/api/ati/scan-config/route.ts`                                | POST   | исключён: DB      | ?         | НП        |
| `app/api/auth/change-password/route.ts`                           | POST   | исключён: DB      | ?         | НП        |
| `app/api/auth/csrf/route.ts`                                      | GET    | исключён: DB      | ?         | НП        |
| `app/api/auth/forgot-password/route.ts`                           | POST   | исключён: DB      | ?         | НП        |
| `app/api/auth/login/route.ts`                                     | POST   | исключён: DB      | ?         | НП        |
| `app/api/auth/logout/route.ts`                                    | POST   | исключён: DB      | ?         | НП        |
| `app/api/auth/profile/route.ts`                                   | GET    | исключён: DB      | ?         | НП        |
| `app/api/auth/profile/route.ts`                                   | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/auth/register/route.ts`                                  | POST   | исключён: DB      | ?         | НП        |
| `app/api/auth/reset-password/route.ts`                            | GET    | исключён: DB      | ?         | НП        |
| `app/api/auth/reset-password/route.ts`                            | POST   | исключён: DB      | ?         | НП        |
| `app/api/auth/session/route.ts`                                   | GET    | исключён: DB      | ?         | НП        |
| `app/api/auth/session/route.ts`                                   | DELETE | исключён: DB      | ?         | НП        |
| `app/api/auth/users/[id]/route.ts`                                | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/auth/users/route.ts`                                     | GET    | исключён: DB      | ?         | НП        |
| `app/api/cargomart/scan/route.ts`                                 | POST   | исключён: DB      | ?         | НП        |
| `app/api/chat/route.ts`                                           | GET    | исключён: DB      | ?         | НП        |
| `app/api/chat/route.ts`                                           | POST   | исключён: DB      | ?         | НП        |
| `app/api/chat/route.ts`                                           | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/clients/[clientId]/route.ts`                             | GET    | исключён: DB      | ?         | НП        |
| `app/api/clients/[clientId]/route.ts`                             | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/clients/[clientId]/route.ts`                             | DELETE | исключён: DB      | ?         | НП        |
| `app/api/clients/export/route.ts`                                 | GET    | исключён: DB      | ?         | НП        |
| `app/api/clients/import/route.ts`                                 | POST   | исключён: DB      | ?         | НП        |
| `app/api/clients/import/template/route.ts`                        | GET    | исключён: DB      | ?         | НП        |
| `app/api/clients/route.ts`                                        | GET    | исключён: DB      | ?         | НП        |
| `app/api/clients/route.ts`                                        | POST   | исключён: DB      | ?         | НП        |
| `app/api/dashboard/routes/route.ts`                               | GET    | исключён: DB      | ?         | НП        |
| `app/api/dashboard/stats/route.ts`                                | GET    | исключён: DB      | ?         | НП        |
| `app/api/docs/route.ts`                                           | GET    | исключён: DB      | ?         | НП        |
| `app/api/document-dispatch/route.ts`                              | GET    | исключён: DB      | ?         | НП        |
| `app/api/drivers/[id]/active-order/route.ts`                      | GET    | исключён: DB      | ?         | НП        |
| `app/api/drivers/[id]/location/route.ts`                          | POST   | исключён: DB      | ?         | НП        |
| `app/api/drivers/[id]/route.ts`                                   | GET    | исключён: DB      | ?         | НП        |
| `app/api/drivers/[id]/route.ts`                                   | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/drivers/[id]/route.ts`                                   | DELETE | исключён: DB      | ?         | НП        |
| `app/api/drivers/locations/route.ts`                              | GET    | исключён: DB      | ?         | НП        |
| `app/api/drivers/route.ts`                                        | GET    | исключён: DB      | ?         | НП        |
| `app/api/drivers/route.ts`                                        | POST   | исключён: DB      | ?         | НП        |
| `app/api/eta/forecast/[id]/actual/route.ts`                       | POST   | исключён: DB      | ?         | НП        |
| `app/api/eta/forecast/route.ts`                                   | POST   | исключён: DB      | ?         | НП        |
| `app/api/eta/forecast/route.ts`                                   | GET    | исключён: DB      | ?         | НП        |
| `app/api/eta/metrics/route.ts`                                    | GET    | исключён: DB      | ?         | НП        |
| `app/api/expenses/[expenseId]/route.ts`                           | DELETE | исключён: DB      | ?         | НП        |
| `app/api/fleet/assign/route.ts`                                   | POST   | исключён: DB      | ?         | НП        |
| `app/api/fleet/assign/route.ts`                                   | DELETE | исключён: DB      | ?         | НП        |
| `app/api/fleet/card/route.ts`                                     | GET    | исключён: DB      | ?         | НП        |
| `app/api/fleet/drivers/route.ts`                                  | GET    | исключён: DB      | ?         | НП        |
| `app/api/fleet/insights/route.ts`                                 | GET    | исключён: DB      | ?         | НП        |
| `app/api/fleet/load/route.ts`                                     | GET    | исключён: DB      | ?         | НП        |
| `app/api/fleet/route.ts`                                          | GET    | исключён: DB      | ?         | НП        |
| `app/api/fleet/settings/route.ts`                                 | GET    | исключён: DB      | ?         | НП        |
| `app/api/fleet/settings/route.ts`                                 | POST   | исключён: DB      | ?         | НП        |
| `app/api/fleet/stats/route.ts`                                    | GET    | исключён: DB      | ?         | НП        |
| `app/api/fleet/vehicle-expenses/route.ts`                         | GET    | исключён: DB      | ?         | НП        |
| `app/api/fleet/vehicle-expenses/route.ts`                         | POST   | исключён: DB      | ?         | НП        |
| `app/api/fleet/vehicle-expenses/route.ts`                         | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/fleet/vehicles/route.ts`                                 | GET    | исключён: DB      | ?         | НП        |
| `app/api/fuel/route.ts`                                           | GET    | исключён: DB      | ?         | НП        |
| `app/api/geo/nearby/route.ts`                                     | GET    | исключён: DB      | ?         | НП        |
| `app/api/geo/route-shape/route.ts`                                | POST   | исключён: DB      | ?         | НП        |
| `app/api/health/route.ts`                                         | GET    | исключён: DB      | ?         | НП        |
| `app/api/lm/chat-threads/route.ts`                                | GET    | исключён: DB      | ?         | НП        |
| `app/api/lm/map/route.ts`                                         | GET    | исключён: DB      | ?         | НП        |
| `app/api/logist/duty/route.ts`                                    | GET    | исключён: DB      | ?         | НП        |
| `app/api/logist/duty/route.ts`                                    | POST   | исключён: DB      | ?         | НП        |
| `app/api/logist/routing/draft/route.ts`                           | GET    | исключён: DB      | ?         | НП        |
| `app/api/logist/routing/draft/route.ts`                           | PUT    | исключён: DB      | ?         | НП        |
| `app/api/logist/routing/draft/route.ts`                           | DELETE | исключён: DB      | ?         | НП        |
| `app/api/logist/routing/draft-loads/route.ts`                     | POST   | исключён: DB      | ?         | НП        |
| `app/api/logist/routing/manual-import/route.ts`                   | GET    | исключён: DB      | ?         | НП        |
| `app/api/logist/routing/manual-import/route.ts`                   | POST   | исключён: DB      | ?         | НП        |
| `app/api/logist/routing/manual-import/route.ts`                   | DELETE | исключён: DB      | ?         | НП        |
| `app/api/logist/routing/plan/route.ts`                            | POST   | исключён: DB      | ?         | НП        |
| `app/api/logist/routing/recalculate/route.ts`                     | POST   | исключён: DB      | ?         | НП        |
| `app/api/logist/routing/start-point/route.ts`                     | POST   | исключён: DB      | ?         | НП        |
| `app/api/logist-mobile/assistant/compare/route.ts`                | POST   | исключён: DB      | ?         | НП        |
| `app/api/m/base-route/route.ts`                                   | POST   | исключён: DB      | ?         | НП        |
| `app/api/m/chat-unread/route.ts`                                  | GET    | исключён: DB      | ?         | НП        |
| `app/api/m/expenses/[expenseId]/route.ts`                         | DELETE | исключён: DB      | ?         | НП        |
| `app/api/m/expenses/route.ts`                                     | GET    | исключён: DB      | ?         | НП        |
| `app/api/m/expenses/route.ts`                                     | POST   | исключён: DB      | ?         | НП        |
| `app/api/m/location/route.ts`                                     | POST   | исключён: DB      | ?         | НП        |
| `app/api/m/login/route.ts`                                        | POST   | исключён: DB      | ?         | НП        |
| `app/api/m/maintenance/route.ts`                                  | GET    | исключён: DB      | ?         | НП        |
| `app/api/m/maintenance/route.ts`                                  | POST   | исключён: DB      | ?         | НП        |
| `app/api/m/maintenance/route.ts`                                  | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/m/me/route.ts`                                           | GET    | исключён: DB      | ?         | НП        |
| `app/api/m/notifications/route.ts`                                | GET    | исключён: DB      | ?         | НП        |
| `app/api/m/notifications/route.ts`                                | POST   | исключён: DB      | ?         | НП        |
| `app/api/m/orders/[id]/route.ts`                                  | GET    | исключён: DB      | ?         | НП        |
| `app/api/m/orders/[id]/route.ts`                                  | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/m/orders/route.ts`                                       | GET    | исключён: DB      | ?         | НП        |
| `app/api/m/photos/route.ts`                                       | GET    | исключён: DB      | ?         | НП        |
| `app/api/m/photos/route.ts`                                       | DELETE | исключён: DB      | ?         | НП        |
| `app/api/m/route/accept-load/route.ts`                            | POST   | исключён: DB      | ?         | НП        |
| `app/api/m/route/events/route.ts`                                 | POST   | исключён: DB      | ?         | НП        |
| `app/api/m/route/route.ts`                                        | GET    | исключён: DB      | ?         | НП        |
| `app/api/m/route/stage/route.ts`                                  | POST   | исключён: DB      | ?         | НП        |
| `app/api/m/shift/route.ts`                                        | GET    | исключён: DB      | ?         | НП        |
| `app/api/m/shift/route.ts`                                        | POST   | исключён: DB      | ?         | НП        |
| `app/api/m/shift/route.ts`                                        | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/m/shift/route.ts`                                        | DELETE | исключён: DB      | ?         | НП        |
| `app/api/m/sos/route.ts`                                          | POST   | исключён: DB      | ?         | НП        |
| `app/api/m/vehicle/route.ts`                                      | GET    | исключён: DB      | ?         | НП        |
| `app/api/m/vehicle/route.ts`                                      | POST   | исключён: DB      | ?         | НП        |
| `app/api/m/vehicle-expenses/route.ts`                             | GET    | исключён: DB      | ?         | НП        |
| `app/api/m/vehicle-expenses/route.ts`                             | POST   | исключён: DB      | ?         | НП        |
| `app/api/mail/settings/check/route.ts`                            | POST   | исключён: DB      | ?         | НП        |
| `app/api/mail/settings/route.ts`                                  | GET    | исключён: DB      | ?         | НП        |
| `app/api/mail/settings/route.ts`                                  | PUT    | исключён: DB      | ?         | НП        |
| `app/api/mail/settings/route.ts`                                  | DELETE | исключён: DB      | ?         | НП        |
| `app/api/maintenance/route.ts`                                    | GET    | исключён: DB      | ?         | НП        |
| `app/api/maintenance/route.ts`                                    | POST   | исключён: DB      | ?         | НП        |
| `app/api/maintenance/route.ts`                                    | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/notifications/route.ts`                                  | GET    | исключён: DB      | ?         | НП        |
| `app/api/notifications/route.ts`                                  | POST   | исключён: DB      | ?         | НП        |
| `app/api/onboarding/route.ts`                                     | GET    | исключён: DB      | ?         | НП        |
| `app/api/onboarding/route.ts`                                     | POST   | исключён: DB      | ?         | НП        |
| `app/api/orders/[id]/client/route.ts`                             | POST   | исключён: DB      | ?         | НП        |
| `app/api/orders/[id]/document-dispatch/[entryId]/cancel/route.ts` | POST   | исключён: DB      | ?         | НП        |
| `app/api/orders/[id]/document-dispatch/route.ts`                  | GET    | исключён: DB      | ?         | НП        |
| `app/api/orders/[id]/document-dispatch/route.ts`                  | POST   | исключён: DB      | ?         | НП        |
| `app/api/orders/[id]/email/route.ts`                              | POST   | исключён: DB      | ?         | НП        |
| `app/api/orders/[id]/manual-contact/route.ts`                     | GET    | исключён: DB      | ?         | НП        |
| `app/api/orders/[id]/manual-contact/route.ts`                     | PUT    | исключён: DB      | ?         | НП        |
| `app/api/orders/[id]/negotiation/route.ts`                        | GET    | исключён: DB      | ?         | НП        |
| `app/api/orders/[id]/negotiation/route.ts`                        | POST   | исключён: DB      | ?         | НП        |
| `app/api/orders/[id]/route.ts`                                    | GET    | исключён: DB      | ?         | НП        |
| `app/api/orders/[id]/route.ts`                                    | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/orders/[id]/route.ts`                                    | DELETE | исключён: DB      | ?         | НП        |
| `app/api/orders/from-cache/route.ts`                              | POST   | исключён: DB      | ?         | НП        |
| `app/api/orders/geo-points/route.ts`                              | GET    | исключён: DB      | ?         | НП        |
| `app/api/orders/parse-screenshot/route.ts`                        | POST   | исключён: DB      | ?         | НП        |
| `app/api/orders/route.ts`                                         | GET    | исключён: DB      | ?         | НП        |
| `app/api/orders/route.ts`                                         | POST   | исключён: DB      | ?         | НП        |
| `app/api/organization/invites/[id]/route.ts`                      | DELETE | исключён: DB      | ?         | НП        |
| `app/api/organization/invites/route.ts`                           | GET    | исключён: DB      | ?         | НП        |
| `app/api/organization/invites/route.ts`                           | POST   | исключён: DB      | ?         | НП        |
| `app/api/organization/route.ts`                                   | GET    | исключён: DB      | ?         | НП        |
| `app/api/payments/export/route.ts`                                | GET    | исключён: DB      | ?         | НП        |
| `app/api/payments/ledger/route.ts`                                | GET    | исключён: DB      | ?         | НП        |
| `app/api/payments/ledger/route.ts`                                | POST   | исключён: DB      | ?         | НП        |
| `app/api/payments/route.ts`                                       | GET    | исключён: DB      | ?         | НП        |
| `app/api/payments/route.ts`                                       | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/payments/route.ts`                                       | POST   | исключён: DB      | ?         | НП        |
| `app/api/photos/[photoId]/ocr/route.ts`                           | POST   | исключён: DB      | ?         | НП        |
| `app/api/photos/file/route.ts`                                    | GET    | исключён: DB      | ?         | НП        |
| `app/api/photos/route.ts`                                         | GET    | исключён: DB      | ?         | НП        |
| `app/api/photos/route.ts`                                         | POST   | исключён: DB      | ?         | НП        |
| `app/api/photos/upload/route.ts`                                  | POST   | исключён: DB      | ?         | НП        |
| `app/api/pricing/quote/route.ts`                                  | POST   | исключён: DB      | ?         | НП        |
| `app/api/push/route.ts`                                           | GET    | исключён: DB      | ?         | НП        |
| `app/api/push/route.ts`                                           | POST   | исключён: DB      | ?         | НП        |
| `app/api/push/route.ts`                                           | DELETE | исключён: DB      | ?         | НП        |
| `app/api/reports/export/route.ts`                                 | GET    | исключён: DB      | ?         | НП        |
| `app/api/reports/route.ts`                                        | GET    | исключён: DB      | ?         | НП        |
| `app/api/reports/shift-time/route.ts`                             | GET    | исключён: DB      | ?         | НП        |
| `app/api/routes/[routeId]/add-load/route.ts`                      | POST   | исключён: DB      | ?         | НП        |
| `app/api/routes/[routeId]/backhaul/route.ts`                      | GET    | исключён: DB      | ?         | НП        |
| `app/api/routes/[routeId]/complete/route.ts`                      | POST   | исключён: DB      | ?         | НП        |
| `app/api/routes/[routeId]/documents/route.ts`                     | GET    | исключён: DB      | ?         | НП        |
| `app/api/routes/[routeId]/events/route.ts`                        | GET    | исключён: DB      | ?         | НП        |
| `app/api/routes/[routeId]/expenses/route.ts`                      | GET    | исключён: DB      | ?         | НП        |
| `app/api/routes/[routeId]/expenses/route.ts`                      | POST   | исключён: DB      | ?         | НП        |
| `app/api/routes/[routeId]/history/route.ts`                       | GET    | исключён: DB      | ?         | НП        |
| `app/api/routes/[routeId]/map/route.ts`                           | GET    | исключён: DB      | ?         | НП        |
| `app/api/routes/[routeId]/rebuild/route.ts`                       | POST   | исключён: DB      | ?         | НП        |
| `app/api/routes/[routeId]/route.ts`                               | GET    | исключён: DB      | ?         | НП        |
| `app/api/routes/[routeId]/route.ts`                               | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/routes/[routeId]/route.ts`                               | DELETE | исключён: DB      | ?         | НП        |
| `app/api/routes/[routeId]/trip/route.ts`                          | GET    | исключён: DB      | ?         | НП        |
| `app/api/routes/calculate-eta/route.ts`                           | POST   | исключён: DB      | ?         | НП        |
| `app/api/routes/calculate-eta/route.ts`                           | GET    | исключён: DB      | ?         | НП        |
| `app/api/routes/estimate/route.ts`                                | POST   | исключён: DB      | ?         | НП        |
| `app/api/routes/history/route.ts`                                 | GET    | исключён: DB      | ?         | НП        |
| `app/api/routes/optimizer/route.ts`                               | POST   | исключён: DB      | ?         | НП        |
| `app/api/routes/prepare/route.ts`                                 | POST   | исключён: DB      | ?         | НП        |
| `app/api/routes/route.ts`                                         | GET    | исключён: DB      | ?         | НП        |
| `app/api/routes/route.ts`                                         | POST   | исключён: DB      | ?         | НП        |
| `app/api/sidebar-counts/route.ts`                                 | GET    | исключён: DB      | ?         | НП        |
| `app/api/sos/route.ts`                                            | GET    | исключён: DB      | ?         | НП        |
| `app/api/sos/route.ts`                                            | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/traffic/batch/route.ts`                                  | POST   | исключён: DB      | ?         | НП        |
| `app/api/traffic/info/route.ts`                                   | GET    | исключён: DB      | ?         | НП        |
| `app/api/vehicle-receipt/file/route.ts`                           | GET    | исключён: DB      | ?         | НП        |
| `app/api/vehicle-receipt/recognize/route.ts`                      | POST   | исключён: DB      | ?         | НП        |
| `app/api/vehicles/[id]/refuel/route.ts`                           | POST   | исключён: DB      | ?         | НП        |
| `app/api/vehicles/[id]/route.ts`                                  | GET    | исключён: DB      | ?         | НП        |
| `app/api/vehicles/[id]/route.ts`                                  | PATCH  | исключён: DB      | ?         | НП        |
| `app/api/vehicles/[id]/route.ts`                                  | DELETE | исключён: DB      | ?         | НП        |
| `app/api/vehicles/demo/route.ts`                                  | POST   | исключён: DB      | ?         | НП        |
| `app/api/vehicles/route.ts`                                       | GET    | исключён: DB      | ?         | НП        |
| `app/api/vehicles/route.ts`                                       | POST   | исключён: DB      | ?         | НП        |

## Страницы вне API

Статический список страниц; рендер и проверки меток не выполнены.

- `app/audit/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/chat/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/clients/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/dashboard/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/docs/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/driver/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/drivers/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/fleet/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/forgot-password/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/fuel/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/audit/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/chat/[driverId]/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/chat/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/clients/[id]/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/clients/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/documents/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/drivers/[id]/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/drivers/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/duty/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/fleet/[id]/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/fleet/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/fuel/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/history/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/map/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/more/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/notifications/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/orders/[id]/doc/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/orders/[id]/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/orders/new/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/orders/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/organization/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/payments/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/photos/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/reports/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/routes/[id]/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/routes/assistant/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/routes/manual/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/routes/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/search/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/settings/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/lm/users/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/login/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/m/chat/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/m/login/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/m/maintenance/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/m/nearby/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/m/notifications/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/m/orders/[id]/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/m/orders/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/m/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/m/photo/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/m/profile/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/m/vehicle/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/m/vehicle-expenses/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/maintenance/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/orders/[id]/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/orders/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/organization/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/owner/dev/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/owner/journal/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/owner/open-account/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/owner/org/[id]/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/owner/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/payments/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/photos/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/print/route/[routeId]/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/privacy/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/register/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/reports/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/reports/time/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/reset-password/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/routes/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/settings/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/terms/page.tsx` — не проверена (нет DB fixture и ролевого рендера).
- `app/users/page.tsx` — не проверена (нет DB fixture и ролевого рендера).

По поиску экспортов HTTP-методов и Content-Disposition вне `app/api` отдельных обработчиков файлов не обнаружено; это только статический поиск, а не проверка исполнения. Серверные генераторы документов `lib/documents/` вызываются API и отдельно не протестированы на настоящей БД.
