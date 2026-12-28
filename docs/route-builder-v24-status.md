# Актуальное состояние v25 — CI/CD НЕ ЗЕЛЁНЫЙ

Первый v25 push: `cf52d6e7fd1e6f34a1132eb2deef3b861ad5f0e0`, PR #60 draft. Запуски: real-env `52390237280`, CI push `52390230366`, CI PR `52390237315`.

| Проверка на push 1                         | Результат                                                              | Классификация                                                                                                      |
| ------------------------------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| CI lint и Prettier                         | PASS                                                                   | ветка                                                                                                              |
| CI typecheck, npm test и ledger test:build | FAIL `lib/routing/contactable.ts:45`, TS2322 `LinkedCache`             | регрессия ветки; локальное исправление ещё требует Actions                                                         |
| CI security                                | FAIL `npm audit`, 2 high jsdom/parse5                                  | baseline, решение владельца; secret grep в job SKIP                                                                |
| CI build / docker                          | SKIP                                                                   | вследствие зависимостей / условие ветки                                                                            |
| real-env                                   | 1–4, 6, 7, 8, 7b, 8b, 7c, 9 PASS; 5, 10, 10b, 11 и 11A FAIL            | общий TS2322; SQL-раздел отдельно сообщает test:build exit 2, несмотря на маркировку 7b/8b PASS                    |
| ci-mirror branch                           | Prettier и ESLint PASS; tsc и npm test FAIL TS2322; npm audit FAIL     | регрессия ветки и baseline audit                                                                                   |
| ci-mirror baseline                         | Prettier/ESLint/tsc PASS; audit FAIL 2 high; npm test FAIL три timeout | `driver-route.test.ts:125`, `route-estimate.test.ts:624,734`; причина timeout не доказана, real CI main ранее PASS |

Real-env на cf52d6e: Node 214 файлов PASS / 7 SQL исключены; Vitest 802 теста PASS, isolation 52 файла и 576 тестов PASS. Поэтому локальные 11 failed suites и один failed test из-за отсутствующего `.prisma/client/default` на том же коммите в real-env прошли все вместе. Локально отсутствие клиента вызвало также три сообщения mock в `clients.test.ts`, `payments.test.ts`, `reports.test.ts`; корневая ошибка — модуль Prisma. Штатный `npm test` на real CI до тестов не дошёл из-за TS2322.

Локально поиск engine не нашёл `libquery_engine*`/`schema-engine*`; `npx prisma generate --no-engine` FAIL из-за TLS, node_modules восстановлен. Typecheck и штатный npm test — только на Actions. Node ci.yml и mirror: 22, локально v22.22.3.

Текущий частичный аудит, незакрытые поверхности и тесты: [v25 contact audit](./route-builder-v25-contact-audit.md). Документация и незапушенные изменения сами по себе не подтверждают зелёный CI. Никакие реальные ATI, OSRM, БД, Vercel, Supabase, браузер и нагрузка не проверялись.

### Локальные isolation ошибки до push 1

Не запустились 11 suites: `__tests__/isolation/api-isolation.test.ts`, `client-sync.test.ts`, `clients-export.test.ts`, `date-inputs.test.ts`, `orders-process.test.ts`, `route-estimate.test.ts`, `route-prepare.test.ts`, `routing-assistant.test.ts`, `clients.test.ts`, `payments.test.ts`, `reports.test.ts`; и отдельно test `__tests__/isolation/password-reset.test.ts:197`. Сообщения mock: `lib/payments/ledger-safety.ts:2` (clients/payments), `app/api/reports/route.ts:17` (reports); во всех трёх `Caused by: Cannot find module '.prisma/client/default'`. Для остальных также указан отсутствующий Prisma Client. В real-env `52390237280` на том же коммите весь isolation-набор 52/52 файлов и 576/576 тестов PASS; в реальных CI jobs тесты не начались из-за test:build.
