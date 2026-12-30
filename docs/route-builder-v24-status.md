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

### Второй push и исправления только регрессий

Push 2: `bee401e07d21576072a356859887247dbb0bf541`; real-env `52395530649`, CI push `52395518709`, CI PR `52395530664`. CI lint, Prettier, typecheck, ledger PASS; npm test FAIL: `orders-process.test.ts:1409`, `payments.test.ts:786` (500 вместо 200). В локальной диагностике с временной заглушкой Prisma runtime оба сбоя воспроизвелись: fixtures нарушили существующий `@@unique([organizationId, atiCacheId])` в `prisma/schema.prisma:634`. Фикстуры исправлены на отдельные cache id с тем же телефоном; assertions сохранены. Полные три затронутых isolation-файла под временной заглушкой и offline guard: 100/100 PASS. Это диагностика на моках, не Prisma/CI. Изменений схемы и validator нет.

Real-env: 1–7, 7b, 8b, 7c, 9, 10 и 10b PASS; 8 FAIL (те же два теста), 11/11A FAIL по `bodyDifferences`; workflow cancelled. Mirror ветки: format/lint/tsc PASS, npm test FAIL те же два теста и baseline timeout `route-estimate.test.ts:624,734`; baseline дополнительно `driver-route.test.ts:125`. Причина timeout не установлена. Audit в обеих ветках 2 high, решение владельца.

11A сравнил 25 тел и нашёл два изменённых: `GET /api/payments`, `$.orders[0].clientContact` — ветка показывает телефон связанного своего Client, baseline пуст; и `/lm/routes/assistant` — JSX форматирование вставило SSR-разделитель `<!-- -->` в ранее разрешённый checkbox. Последнее локально исправлено восстановлением исходного JSX под `prettier-ignore`; новая проверка рендерит реальный узел и требует точный HTML, исходная allowlist/golden не менялась. Проверка 68/68 PASS; 11A на этом исправлении ещё не запущен.

Значение `clientContact` в оплатах — не добавочное поле. Требование всегда показывать собственный Client и требование идентичности существующего поля baseline здесь конфликтуют; подмена политики, ответа или golden только для зелёного 11A не произведена. Также открыт `loadRouteDocuments` `lib/documents/load.ts:189`: документ выводит сырой Order.clientContact; весь grep не классифицирован. Эти блокеры не закрываются исправлением двух fixtures.

### v25 — результат третьего push (локальное дополнение, не отправлено)

`f469a81`: CI push `52400388988` и PR `52400394189` — lint/Prettier, typecheck, test, ledger-postgres и build PASS; security FAIL (baseline npm audit: 2 high), docker SKIP на ветке. Real-env `52400394215` cancelled, но опубликованный отчёт: 1–10b PASS, 11/11a FAIL, 11b INFO. Единственное различие 25 тел — `GET /api/payments`, `$.orders[0].clientContact`: собственный Client вместо пустого baseline; SSR-расхождение устранено. Golden не менялся. Mirror: format/lint/tsc PASS, test FAIL на baseline timeout `route-estimate.test.ts:624,734`; baseline дополнительно `driver-route.test.ts:125`; audit на обеих ветках FAIL (2 high).

**CI/CD НЕ ЗЕЛЁНЫЙ.** `lib/documents/load.ts:189` возвращает сырой контакт в печатные документы; полная построчная контактная классификация и четыре сценария для каждой поверхности не завершены. `lib/ati/contact-policy.ts:24–34` fail-closed при недоступном cache и неразбираемых номерах также при известной организации. Конфликт между 11a-идентичностью и правилом собственного Client не разрешён. Нельзя считать синтетические результаты проверкой реальных ATI, OSRM, браузера, нагрузки или production. Три разрешённых push исчерпаны; это дополнение остаётся локальным.
