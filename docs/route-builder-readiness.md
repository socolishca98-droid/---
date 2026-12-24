# Готовность сборщика к проверке в реальной среде

> Исторические разделы ниже описывают прежние ревизии. При расхождении актуальна последняя секция «Актуализация» / «Уточнение».

## Статус

Имеются синтетические проверки выбора кандидатов, TTL/окон, загрузки и вместимости, ограниченного поиска с совместной перевозкой и отдельного advisory по восстановленной хронологии. Они не доказывают корректность или производительность SQL, Prisma, HTTP, браузера или ATI. Независимый ограниченный поиск — нижняя оценка, не доказательство оптимума. До устранения красных регрессий и отдельного допуска владельца применять результаты как производственный маршрут нельзя.

Рабочий конвейер использует ограниченный beam и общую проверку погрузки; итоговые результаты и ограничения зафиксированы в `route-builder-development-state.md`. Сохранены лимиты выбранных ID 200, пула 120, коммерческого списка 24 и предварительного cap 100. Отсутствие `selectedIds` в публичном запросе — 400 `selection_required`. Три диагностических скрипта проверены с in-memory двойниками, не на настоящей БД.

## Не проверено

- Реальная БД и планы запросов, соответствие tenant isolation, реальные SQL/Prisma keyset cursor, дедупликация, граничные значения TTL и конкурентные изменения. Синтетический double не является проверкой SQL.
- Настоящие HTTP, авторизация/CSRF, browser, React lifecycle, сеть, обработка таймаутов и фактический обмен ATI/OSRM.
- Нагрузка и производительность на реальных объёмах; обещаний скорости нет.
- Typecheck без emit, без `artifacts` и без сгенерированного Prisma Client завершился с 245 строками диагностик (ранее сообщалось 247): состав в разрешённой изолированной среде с корректным Prisma Client нужно перепроверить, не считать устранённым.
- Миграции и совместимость схемы для `ExternalLoadObservation`, `AtiBoardsAccessScope`, `ManualOrderContact`, индексы, права, откат, backup/restore и совместимость старого/нового приложения. В этой работе миграции не выполнялись.
- Право использования источников, контактов, политики хранения и доступа, правовая применимость ориентиров водителя и история за пределами наблюдаемого маршрута.

## Условия последовательного допуска флагов

Это план контрольных ворот, а не инструкция немедленно включать флаги. Каждое изменение требует отдельного тестового окружения, согласования владельцев, плана отката и успешных проверок предыдущих шагов; production в этой работе не открывался.

1. **База, все флаги OFF.** Устранить новые регрессии, проверить typecheck/Prisma Client и контракт изоляции, определить наблюдаемость и контрольный сценарий с явными `selectedIds`.
2. **`ROUTE_PRELIMINARY_MODE=1`.** Только после проверки серверных guards, доступности и клиентского handshake в реальной тестовой среде; интерфейс также зависит от `NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE`, встраиваемого при сборке. Отказ/откат — оба выключены.
3. **`ROUTE_COMMERCIAL_MODE=1`.** Только вместе с предварительным режимом после проверки tenant/source границ, подтверждённых и оценочных ставок, пользовательского сценария и безопасной деградации; UI зависит также от `NEXT_PUBLIC_ROUTE_COMMERCIAL_MODE`.
4. **Discovery.** В текущем коде `ROUTE_ORG_CACHE_DISCOVERY` не разрешает production-discovery: необходимы test-only guards, утверждённый scope, активное поколение подключения и `ATI_BOARDS_OBSERVATIONS`. Оставить выключенным вне тестового режима. До любого будущего допуска нужны отдельное решение на снятие guard, миграции, права/источники и настоящие cursor/TTL/tenant проверки; этот документ не разрешает их выполнение.
5. **`ROUTE_LABOUR_ADVISORY=1`.** Только после проверки реконструкции часовых поясов, времени, неизвестных данных и представления пользователю. Это ориентиры по восстановленной хронологии, не фактические данные водителя и не юридическая проверка.
6. **`ROUTE_LABOUR_ENFORCE=1`.** Отдельное решение после проверки причин исключения и случаев `unavailable`; фильтр исключает только наблюдаемые превышения суточного 10 ч, календарной недели 56 ч и наблюдаемых 14 суток 90 ч. При `unavailable` ограничение нельзя подтвердить: план не следует считать соответствующим. Отсутствующая история вне маршрута не проверяется. Флаг по умолчанию выключен; порядок ранжирования и validator не изменены.
7. **`ROUTE_MANUAL_ORDER_CONTACTS=1`.** Только после отдельной проверки разрешённых источников, безопасности и приватности, миграции таблицы и развёртывания совместимого Prisma Client. Сам ручной ввод не доказывает права на контакт.

Никаких миграций, build и доступа к production в рамках этого задания не выполнялось.

## Аудит слияния: гейт НЕ ПРОЙДЕН

Данные только из репозитория и offline doubles; это не тест SQL, сети, настоящей авторизации или production. На `origin/main` при аудите — `2f8e6eea7fd5bb7b8c78c460b6b8a20d61df502c`.

### Флаги при отсутствии переменных окружения

| Переменная | По умолчанию | Роль |
|---|---|---|
| `ROUTE_PRELIMINARY_MODE` | off | публичный серверный preliminary opt-in отклоняется |
| `ROUTE_COMMERCIAL_MODE` | off | коммерческое сравнение требует также предварительного режима и явного запроса |
| `ROUTE_ORG_CACHE_DISCOVERY`, `ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY` | оба off | discovery требует оба, предварительный режим, наблюдения и `NODE_ENV=test` |
| `ATI_BOARDS_OBSERVATIONS` | off | запись наблюдений и генерация новой идентичности соединения |
| `ROUTE_LABOUR_ADVISORY`, `ROUTE_LABOUR_ENFORCE` | оба off | оценка и отдельное исключение по оценке вождения |
| `ROUTE_MANUAL_ORDER_CONTACTS` | off | отдельные контакты собственного заказа |
| `NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE`, `NEXT_PUBLIC_ROUTE_COMMERCIAL_MODE`, `NEXT_PUBLIC_ROUTE_ORG_CACHE_DISCOVERY` | все off | показ возможностей клиенту; серверные проверки не заменяются |
| sessionStorage `route-availability-shadow` | не задано/off | только диагностика; `NODE_ENV=production` её отключает |

`tests/route-default-flags-audit.test.mjs` с очищенными переменными проверяет public-путь, ручной контакт, запись и выдачу scope на double, 3/3; проверки UI/labour там статические. Внешнее окружение Vercel, сборочные и runtime переменные не читались: именно они могут включить флаги.

### Доступы к трём таблицам и важное исключение

| Место | Доступ | Условие публичного пути |
|---|---|---|
| `lib/ati/boards-observation.ts:54–102` | scope read/update; observation create | `ATI_BOARDS_OBSERVATIONS === '1'` до транзакции, затем проверка identity/scope |
| `lib/routing/candidate-discovery.ts:23–27` | scope read | `NODE_ENV=test`, discovery/test-only, preliminary и observations все должны быть включены |
| `lib/routing/candidate-discovery.ts:42–104` | observation groupBy/findMany | единственный production-каллсайт `service.ts` передаёт scope после `requireDiscoveryScope` |
| `lib/routing/contactable.ts:29–31` | manual contacts findMany | `ROUTE_MANUAL_ORDER_CONTACTS === '1'` и непустые заказы |
| `app/api/orders/[id]/manual-contact/route.ts:18,33,59` | manual contacts findUnique/upsert | auth/tenant и `ROUTE_MANUAL_ORDER_CONTACTS === '1'` |

**Не доказано «ни один путь»**: `discoverCandidates` экспортирован, принимает структурный объект `DiscoveryScope` и сам не проверяет флаги; прямой внутренний вызов с подставным scope обращается к observation даже при пустом окружении. Тест аудита воспроизводит только попытку обращения на бросающем double; найденный публичный сервисный путь закрыт. Это не доказательство внешнего эксплойта, но буквальное условие C2 не выполнено; C — только чтение/тесты, код функции не менялся.

### Схема и deploy

Полный `git diff 2f8e6ee -- prisma/schema.prisma` ниже. Три модели новые; обязательные поля принадлежат новым таблицам, существующие столбцы не удаляются и не меняют типы. `ManualOrderContact.organizationId` и `orderId` — String к `Organization.id` и `Order.id`, обратные массивы добавлены; индексы используют определённые поля, `@@unique([organizationId, orderId])` соответствует составному ключу API. Это ручная проверка, не проверка движком Prisma. `prisma validate` не запускался: schema-engine отсутствует после `npm ci --ignore-scripts`, а скачивать engine запрещено; схема фактически не валидирована, миграций трёх таблиц здесь нет.

`vercel.json` указывает `npm run build`. Build выполняет `prisma generate` и четыре deploy-скрипта; каждый запускает `prisma db execute` для SQL при `VERCEL_ENV=production` и PostgreSQL URL (ledger также при специальном локальном CI). Это миграционные SQL-изменения, хотя команда не называется `prisma migrate` или `db push`. Условие гейта «миграции при сборке не запускаются» **не пройдено**. `postinstall` тоже делает generate; `start` (`scripts/start.mjs`) явно миграции/db push не вызывает. `dev:db` отдельно вызывает db push. Docker использует `npm ci` с postinstall, generate и `build:safe`; его `CMD` — `node server.js`, а не deploy-скрипты. Workflow `ci.yml` срабатывает на main/arena и PR в main, содержит изолированную Postgres CI-подготовку и docker job только для main; `duty-cron.yml` обращается к существующему Vercel endpoint по расписанию. Эти команды здесь не выполнялись.

Файлы подтверждают возможность Vercel deployment и build command, но **не доказывают**, подключён ли этот репозиторий к проекту Vercel, какая production-ветка и какие данные используются. Нет оснований считать автоматический deploy main выключенным или безопасным для production-данных. Не производить merge до отдельного подтверждения конфигурации и устранения SQL-миграций из автоматической сборки/старта.

| Гейт | Статус |
|---|---|
| A3: pass baseline → fail сейчас | Да на запущенных файлах: 0 переходов; семь DB-файлов не запускались, пять новых файлов красные |
| C1: default off | На проверенных исходниках и doubles; фактические настройки окружения не проверены |
| C2: все пути без обращений | **Нет**: прямой exported `discoverCandidates` обходит gate |
| C3: additive diff | Да по ручному diff; Prisma validate не выполнен |
| Миграций при сборке/старте нет | **Нет**: `npm run build` запускает условный `prisma db execute` |
| main не деплоится автоматически или данные не production | **Не проверено**, файлы не дают ответа |

### Изменения по умолчанию при слиянии

| Изменение | Внутренние потребители и результат для внешнего клиента |
|---|---|
| `POST /api/logist/routing/plan`: отсутствующий `selectedIds` | `app/lm/routes/assistant/page.tsx` → `requestServerPlan` формирует список; внешние старые клиенты без списка получают 400 `selection_required`, `[]` остаётся пустой выборкой. Скрипты `check-plan`, `check-routing`, `mass-check` сами собирают выбранные ID перед прямым вызовом сервиса. Иных внутренних HTTP-вызовов по поиску в репозитории не найдено. |
| Tenant и неоднозначности ID | Планировщик ограничивает организацию, не выбирает конфликтующие bare ID/связанные cache дважды; исчезнувшие/чужие/исключённые ID не расширяют пул. Внешний клиент получает пропуски/пустой результат вместо чужого груза. |
| TTL и окна | `loadPool` берёт cache со статусом `new` и `expiresAt > now`; погрузка должна начинаться строго до TTL и не позднее конца окна. Вместо старого допуска `pickup.to < now−12ч`, ядро отбрасывает уже закрытое окно (`orderWindowProblem`); потребители — `planForOrganisation` → `planFleet` → `planVehicle`. Внешний клиент может получить меньше вариантов и причины отказа. **Отдельно** legacy browser `isFresh` по-прежнему отсекает `loadingDate` старше 12 ч и не проверяет TTL, что не эквивалентно концу окна; это не исправлено. |
| Порядок отбора | На клиенте `requestServerPlan` из assistant перед ограничением 200 ID приоритизирует `keep`, контакт при выбранном фильтре, preferred, собственные и priced. На сервере keyset-страницы cache идут по `scannedAt desc, id desc`, собственные по `createdAt desc, id desc`; перед ограничением пула (по умолчанию 120) приоритет `keep`, затем сохраняется порядок пула. Cap до ранжирования — 100. Внешний API принимает явно переданный набор. При неполном просмотре сервис сообщает `incomplete`. |
| Fallback и контакты | `requestServerPlan` при `contactableOnly` не строит офлайн план: недоступность контакта нельзя опровергнуть локально. ATI и order projections больше не выдают неоднозначный исторический телефон как подтверждённый; свежий контакт запрашивается явно. Клиент может увидеть null/пустой контакт или отказ. Это реальное изменение без флага, а не действие данного аудита. |
| Подготовка/создание рейса | `/api/routes/prepare` и `/api/routes` не превращают предварительное cache-объявление в согласованный заказ: 409 `confirmation_required`. Создание требует актуальные принадлежащие tenant незанятые заказы; конфликт возвращает отказ. Вызывают экран assistant и внешние API-клиенты. |
| Поиск маршрута | Общая проверка погрузки, bounded beam и сборные продолжения могут изменить выбранный маршрут без feature flag. Внешний клиент получает варианты с прежними формулами/ранжированием, но иные возможные остатки; тестовые данные не доказывают работоспособность БД/браузера. |

## Полный diff schema.prisma относительно 2f8e6ee

```diff
diff --git a/prisma/schema.prisma b/prisma/schema.prisma
index 62f467f..6fa57db 100644
--- a/prisma/schema.prisma
+++ b/prisma/schema.prisma
@@ -114,6 +114,73 @@ model AtiCity {
 /// Собственный аккаунт ATI.SU организации: токен (постоянный или OAuth),
 /// фирма и контакт. Токен хранится зашифрованным (AES-256-GCM, ключ из
 /// AUTH_SECRET) и наружу — ни в UI, ни в логи — никогда не отдаётся.
+/// Server-authored provenance for a *specific observation*, never backfilled
+/// from organizationId, scannedAt or legacy rawJson. Not an access grant.
+/// No relation to AtiConnection: that row's opaque id rotates on replacement,
+/// and revocation must not erase the historical observation.
+model ExternalLoadObservation {
+  id                   String   @id @default(cuid())
+  organizationId       String
+  cacheId              String
+  source               String
+  externalId           String
+  connectionGeneration String
+  accessScope          String
+  observedAt           DateTime
+  state                String
+  boardId              String?
+  routeFrom            String?
+  routeFromKey         String?
+  routeTo              String?
+  routeToKey           String?
+  fromLat              Float?
+  fromLng              Float?
+  toLat                Float?
+  toLng                Float?
+  distance             Int?
+  weight               Int?
+  volume               Float?
+  cargoType            String?
+  truckType            String?
+  price                Int?
+  priceStatus          String?
+  loadingDate          DateTime?
+  expiresAt            DateTime?
+  @@index([organizationId, connectionGeneration, accessScope, state, observedAt])
+  @@index([organizationId, cacheId])
+  @@index([organizationId, connectionGeneration, accessScope, routeFromKey, observedAt])
+}
+
+/// Server-provisioned grant. Creating it requires verification outside the API;
+/// a successful request or a token does not establish permission to store data.
+model AtiBoardsAccessScope {
+  id                   String   @id @default(cuid())
+  organizationId       String
+  connectionGeneration String
+  /// Verified server-side account/contact identity for this grant.
+  firmId               String
+  contactId            String
+  status               String
+  validUntil           DateTime
+  createdAt            DateTime @default(now())
+  @@index([organizationId, connectionGeneration, status, validUntil])
+}
+
+/// Explicitly entered by staff, independent of the legacy ambiguous phone.
+model ManualOrderContact {
+  id             String   @id @default(cuid())
+  organizationId String
+  organization   Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
+  orderId        String
+  order          Order @relation(fields: [orderId], references: [id], onDelete: Cascade)
+  phone          String
+  enteredById    String
+  createdAt      DateTime @default(now())
+  updatedAt      DateTime @updatedAt
+  @@unique([organizationId, orderId])
+  @@index([organizationId])
+}
+
 model AtiConnection {
   id            String   @id @default(cuid())
   /// Одно подключение на организацию
@@ -524,6 +591,7 @@ model Order {
   negotiationStatus String    @default("new")
   nextFollowUpAt    DateTime?
   negotiations      OrderNegotiation[]
+  manualContacts    ManualOrderContact[]

   // Догруз
   isAdditionalLoad  Boolean   @default(false)
@@ -1216,6 +1284,7 @@ model Organization {
   vehicleExpenses  VehicleExpense[]
   clients           Client[]
   orderNegotiations OrderNegotiation[]
+  manualOrderContacts ManualOrderContact[]
   routes            Route[]
   routeStages       RouteStage[]
   routeEvents       RouteEvent[]

```

## Актуальное решение владельца: merge запрещён

Исторические статусы выше относятся к предыдущим ревизиям; при расхождении приоритет у этого раздела. Ветка остаётся draft PR; автоматический deploy из main и из preview, связь с production, секреты и условия запуска сборки **не установлены**. Хозяин проверяет это в интерфейсе хостинга. Нельзя считать эту проверку разрешением на merge.

### Чек-лист владельца перед отдельным решением

- [ ] Проверить привязку main/preview к автодеплою, секретам и базам, отключить возможность доступа preview к production БД. Убедиться, что существующие production-условные build SQL безопасны, либо не выполнять build.
- [ ] Выключить все флаги: `ROUTE_PRELIMINARY_MODE`, `ROUTE_COMMERCIAL_MODE`, `ROUTE_ORG_CACHE_DISCOVERY`, `ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY`, `ATI_BOARDS_OBSERVATIONS`, `ROUTE_LABOUR_ADVISORY`, `ROUTE_LABOUR_ENFORCE`, `ROUTE_MANUAL_ORDER_CONTACTS`, `NEXT_PUBLIC_ROUTE_PRELIMINARY_MODE`, `NEXT_PUBLIC_ROUTE_COMMERCIAL_MODE`, `NEXT_PUBLIC_ROUTE_ORG_CACHE_DISCOVERY`.
- [ ] Сначала изолированный preview с флагами off и smoke по `route-builder-smoke-checklist.md`, устранение открытых A/B/C и typecheck; затем отдельное решение владельца о merge. Текущий discovery требует test-only gate и `NODE_ENV=test`: обычный preview не подтверждает реальный discovery.
- [ ] Согласовать миграцию и резервное копирование для трёх моделей, доказать восстановление тестовой БД; черновик `draft-new-tables.sql` не запускался и не является миграцией.
- [ ] Откат: выключить все включённые флаги, затем обычный `git revert` конкретного merge-коммита после решения владельца; это создаёт новый коммит, не переписывает историю. Локальный `pre-route-builder-merge` указывает на `2f8e6ee` и не отправлен: владелец может использовать его как ориентир для отдельного развёртывания baseline по стандартной процедуре хостинга. Переключение версии приложения не откатывает изменения БД; их отдельный восстановительный план обязателен.

Даже off не означает прежний контракт: `selectedIds` обязателен, отсутствие даёт 400 `selection_required`; применяются правила TTL и подтверждённых интервалов погрузки, исторические телефоны скрыты. Ошибки и предупреждения проверять для текущей версии и используемого режима. Ограниченный beam/совместные погрузки не доказывают оптимальности.

### Diff сборки и таблиц относительно `2f8e6ee`

`git diff --name-only 2f8e6ee -- package.json package-lock.json pnpm-lock.yaml yarn.lock npm-shrinkwrap.json vercel.json 'Dockerfile*' 'next.config*' .github/workflows/ 'scripts/*migrat*' scripts/prisma-schema.mjs scripts/make-postgres-schema.mjs 'scripts/deploy-*' prisma/migrations/ prisma/sql/ prisma/deploy-migrations/` вернул пусто. `git diff --stat 2f8e6ee -- prisma/schema.prisma`: 69 вставок, удалений нет, включая три модели и обратные relations. Этого недостаточно для доказательства фактических настроек хостинга.

На baseline `vercel.json` вызывает `npm run build`, а `package.json` содержит scripts `deploy-payment-ledger`, `deploy-vehicle-expenses`, `deploy-route-crew-uniqueness`, `deploy-assistant-draft`: в production PostgreSQL они могут вызвать `prisma db execute` с существующим SQL. По статическому поиску в этих скриптах и `prisma/deploy-migrations` имён новых трёх моделей нет; это не проверка исполняемого SQL или базы. Новый черновик `docs/draft-new-tables.sql` намеренно не подключён к build или migrations.

### Доступ к новым моделям (статический перечень)

| Файл / операции | Guard и оставшиеся ограничения |
|---|---|
| `candidate-discovery.ts` — `atiBoardsAccessScope.findFirst` | `requireDiscoveryScope`: режим test, оба discovery-флага, непустая организация; active connection и совпадающие firm/contact, approved/unexpired scope. Без scope обращение к scope-таблице необходимо для его проверки, но к observations его нет. |
| `candidate-discovery.ts` — `externalLoadObservation.groupBy`, три `findMany` | Только через `discoverCandidates`, повторная верификация идентичности scope и флагов до чтения; приватный `latest` вызывается из него. При отключённых флагах/отсутствующем scope — пустой результат с причиной без DB; поддельный/отозванный scope даёт отказ до observation reads, но требует запросов для проверки. |
| `boards-observation.ts` — `atiBoardsAccessScope.findFirst` дважды, `updateMany`; `externalLoadObservation.createMany` | `saveBoardObservations`: флаг, непустой контекст, active connection, approved/unexpired scope, совпадение firm/contact, повтор scope внутри транзакции. При отсутствии реального scope нужна DB-проверка; реальную изоляцию транзакций не проверяли. |
| `contactable.ts` — `manualOrderContact.findMany` | `ROUTE_MANUAL_ORDER_CONTACTS=1`, непустые входные заказы; запрос ограничен `organizationId`/списком заказов. Экспортированная функция доверяет вызывающему коду, что организация и ID заказов получены из tenant-scoped пула; отдельной авторизации внутри неё нет. |
| `app/api/orders/[id]/manual-contact/route.ts` — `findUnique`, `upsert` | Флаг в `authorize`, staff auth, проверка tenant-заказа; синтетические тесты не проверяют настоящий HTTP/DB. |

Статический тест перечисления callsites и direct gate 5/5; отдельный test включённого/поддельного/отозванного scope 1/1, полный discovery-набор до последнего добавленного isolated-теста 38/38. Тест не устанавливает безопасность реальной БД и не доказывает, что все экспортированные entrypoints возвращают пустой результат с причиной: writer выбрасывает ошибки, contact resolver полагается на серверный caller; B не закрыт полностью.

### Решение по contactableOnly и экспортам (следующий этап)

Локальный fallback безусловно отказывает `contactableOnly` даже после mode-handshake и при наличии номера: handshake подтверждает только режим, а не происхождение или доступность контакта. Тест `contactableOnly fallback refuses even a supplied phone after a preliminary handshake`. Существующего server-confirmed контакта, который разрешает локальный fallback, нет — **по дизайну**, новый путь доверия не добавляется.

У `saveBoardObservations` и `requireDiscoveryScope` guards внутри. `discoverCandidates` повторно проверяет flags и scope. `resolveRoutePhones` — internal primitive, доверяет tenant-scoped пулу вызывающего `planForOrganisation`/`loadCandidatePool`; тесты caller и ручного tenant scope: `preliminary-server-availability.test.mjs`, `manual-order-contact.test.mjs`. Экспортированные GET/PUT — auth, tenant и flag в общем `authorize`, проверяются теми же тестами и `route-default-flags-audit.test.mjs`. AST-поиск последнего теста перечисляет каждое буквальное обращение к моделям в `app`, `lib`, `scripts` независимо от имени receiver, включая bracket notation и destructuring (alias без явной записи не разрешён). Динамически вычисляемые имена через метапрограммирование статически не покрыты; не считать тест доказательством всех возможных методов доступа.

### CSV direct-customer import

`ROUTE_MANUAL_IMPORT` по умолчанию off; не путать с ATI и не включать в production до отдельного решения. `manualImportLoads` пока только внутренний параметр сервиса, без публичного API, UI и хранения. Нужно отдельно согласовать права на данные, механизм аутентифицированной передачи и миграцию для хранения. Технические требования/ограничения — `route-builder-manual-import.md`. Флаг добавить к общему чек-листу выключенных флагов.

## Новый этап: флаги CSV и действий

В default-off окружении оставить `ROUTE_MANUAL_IMPORT`, `ROUTE_MANUAL_IMPORT_STORE`, `ROUTE_LOGIST_ACTIONS` выключенными. Сначала проверить права на данные, авторизацию и изоляцию тестовой организации; затем отдельно разрешить `ROUTE_MANUAL_IMPORT=1`. `ROUTE_MANUAL_IMPORT_STORE=1` допустим только после согласованной миграции схемы и проверки изолированной БД владельцем; без основного флага не действует. `ROUTE_LOGIST_ACTIONS` включать отдельно после проверки доступности и корректности списка. Ничего из этого не является разрешением на production или merge.

Ограничение реализации: список действий использует только уже готовые проверенные планы и может не найти существующую альтернативу; это не оптимальность. Состояние «подтверждённый погрузкой» возможно только при явном подтверждении идентификатора в запросе, пользовательского процесса фиксации пока нет. `ROUTE_LOGIST_ACTIONS` не включает серверный пересчёт с фиксацией времени. Не включать его как замену недоступной операции.

`ROUTE_LEG_RECALC` пока не реализован. Прежнее ограничение на груз в кузове снято: разрешены только префикс с пустым кузовом и условный сброс режима водителя с явным допущением. Это не означает готовность: доверенное воспроизведение плана, сохранение времён и проверка склеенного результата пока отсутствуют. Не использовать обычную пересборку как подтверждённое сохранение времени.

Экономика: сервер показывает региональный источник топлива, фактически применённую ставку и порог; fallback помечается отдельно. Порог fallback 25 ₽/км и серверный 0/12 измеряют разные величины, поэтому их нельзя трактовать как одинаковый фильтр. Объединённые 15 ₽/км нельзя разложить на реальные 5+8+1+1 без данных организации. Проверить это на будущей согласованной тестовой среде до включения для пользователей.

`ROUTE_RATE_ESTIMATE` выключен по умолчанию. Сначала отдельно проверить tenant-scoped синтетические/тестовые данные, затем коммерческий режим и только затем разрешать информационную оценку на согласованном стенде. Оценка использует лишь выбранный доступный пул; малая или нерепрезентативная выборка не является рынком, ставка не подставляется в расчёт. `ROUTE_LEG_RECALC` пока не включать: пользовательская операция не готова.

Текущий этап: `ROUTE_LEG_RECALC` по-прежнему не реализует серверную операцию и включать его нельзя. `PlanInput.startState` и проверка префикса — только внутренние примитивы; materialize ещё не сохраняет заданную хронологию и не выполняет сброс на границе. `ROUTE_RATE_ESTIMATE` выключен по умолчанию, остаётся информационным и включается лишь после коммерческого режима. Новый shortlist действует только в коммерческом сравнении; он не меняет конечное ранжирование обычных маршрутов. `beforeAccounting` считает только реально прочитанные discovery-исключения, поэтому полная сходимость причин пока не подтверждена и отметка неполноты остаётся.

Новый внутренний `stitchPlan` и вызов `recalculatePrefix` покрыты synthetic тестами, однако `ROUTE_LEG_RECALC` всё ещё не подключён к авторизованной операции и UI. Сначала нужен доверенный снимок серверного плана и tenant-scoped повторная загрузка исходных грузов/машины, затем тесты отказов и UI на стенде; до этого флаг не включать. Валидатор не менялся и может отклонить условный сброс отдыха на общей хронологии. `ROUTE_COMMERCIAL_MODE` остаётся выключаемым; сравнение с сохранённым synthetic ответом до изменения shortlist совпало. Настоящий поиск с незаданной ставкой как отдельной затравкой не реализован.

Текущий этап: сброс счётчиков отменён. `ROUTE_LEG_RECALC` не включает работающий пересчёт: защищённый endpoint при off отвечает 409, при on — 503; `planVehicle` отклоняет ненулевое начальное состояние, а не имитирует его поддержку. Серверная материализация префикса и сравнение времён пока доступны только как внутренние функции. Для внедрения сначала завершить передачу восстановленного состояния через генераторы и материализацию остатка, потом авторизацию/tenant-scope и UI, затем проверку в тестовой среде. Бюджет затравок пока только арифметическая заготовка, коммерческие затравки не работают.

Ручная сверка `docs/draft-new-tables.sql` с `prisma/schema.prisma`: все четыре модели и соответствующие составы индексов имеются; имена индексов/FK черновика специально короткие и отличаются от автоматически генерируемых Prisma имён. Черновик PostgreSQL не исполнялся; схема проекта в этом checkout объявляет SQLite. Это не миграция и не проверка совместимости с реальной БД.

### v2 — уточнение перед проверкой

Пересчёт не готов: выделенный независимый от Prisma handler пока только проверяет доступ и отказывает; фактическая реализация tenant-пула и передача `sinceRest`, `restHours`, `drivingHours` через поиск и материализацию отсутствуют. Synthetic фиксированный длинный порядок A→B прошёл склейку и validator: 162450→160508 ₽, 391→476 порожних км, два отдыха по 11 часов. Он материализован от начала, а не построен поиском остатка. Коммерческие затравки тоже не подключены: автономная проверка первого груза не является поиском. Не включать флаги для логиста как готовую функцию.

### v3 — обновлённое состояние

Необязательные `sinceRest`, `restHours`, `drivingHours` теперь проходят через материализацию, последовательный и сборный поиск, shared/beam и повторные проходы. По трём synthetic fixtures полный JSON без startState совпадает с базой. В длинном synthetic примере реальный поиск остатка и склейка прошли validator: 162450→160508 ₽, 391→476 км порожним, два отдыха по 11 ч, одно рассмотренное состояние и два варианта.

При `ROUTE_LEG_RECALC=1` handler использует серверный пул `planForOrganisation` → `loadPool`/`loadVehicles`, повторно материализует ID операций и сравнивает заявленные времена; UI показывается только при одновременном `ROUTE_LOGIST_ACTIONS=1`. Проверено только synthetic/React jsdom. Нет доверенно сохранённого исходного времени запуска, поэтому текущие серверные часы на повторной материализации могут приводить к `confirmed_leg_time_shifted` и на честном запросе. UI показывает новый план отдельным сравнением, но не заменяет старую карточку; для полноценного применения требуется решить этот UX и безопасное воспроизведение исходного времени, не доверяя клиентскому времени. Реальный HTTP/БД/браузер не проверены.

В commercial opt-in последовательный и сборный генераторы используют раздельные внутренние квоты обычных состояний и затравок 3/4 + 1/4, на каждый существующий режим возврата. Сценарии затравок выводятся отдельно после повторного validator; базовый ранкер не менялся. Это проверено synthetic: на fixture обычный победитель и порядок совпали, но инвариант победителя для всех насыщенных пулов не доказан, как и производительность.

### v4 — актуальное ограничение

`planStartAt` передаётся из `service.ts::planForOrganisation` (`now`) и принимается в окне от серверного времени минус 24 часа до плюс 5 минут. Это ограниченное, но **не подписанное и не аутентифицированное** время, принято по решению руководителя; в пределах окна оно может быть подменено. TTL пула проверяется по текущему серверному времени, времена подтверждений лишь сравниваются. Synthetic цепочка и React/jsdom прошли, сетевой HTTP, реальная БД и настоящий браузер не проверены. Неперсистированные согласованные цены из клиента в пересчёт не передаются: такие планы могут не восстановиться.

Commercial mode: переход v4 с доли 1/4 на остаток **остановлен**, а не завершён. Безусловно полный прежний поиск при буквальном потолке противоречит существующим проверкам границ в `searchSequential` и `bestConsolidatedOrder`; см. development-state. В opt-in остаётся старая схема 3/4 + 1/4, поэтому неизменность победителя на насыщенном пуле не гарантирована. Ошибка seed-ветки возвращается безопасным кодом и логируется без стека.

### Пересчёт с нулевым состоянием остатка — актуальное решение

При `ROUTE_LEG_RECALC=1` доступны действия пересчёта в плане; отдельная панель действий логиста по-прежнему требует `ROUTE_LOGIST_ACTIONS=1`. По умолчанию оба режима выключены. Сначала в разрешённой среде проверить права и tenant, наличие свежего серверного пула, окно `planStartAt`, затем synthetic/локальное сравнение до/после и лишь после проверки UI рассматривать включение. Сохранять неполноту `beforeAccounting`; SQL и production в этой работе не проверялись.

По новому требованию остаток ищется с нулевыми счётчиками, но склейка проверяет непрерывную хронологию и может вернуть `prefix_infeasible` даже для ранее найденного продолжения. В успешном ответе явное допущение и отдельно advisory, не фактические события. При отсутствии сохранённой согласованной ставки пересчёт может отказать. Коммерческий opt-in использует уже имевшееся деление бюджета; гарантия прежнего победителя при насыщении не подтверждена.

## Актуализация v5 — не разрешение на включение

Нижеследующее заменяет противоречащие исторические утверждения выше. Нулевой старт остатка отменён: поиск получает счётчики вождения/отдыха, восстановленные из хронологии префикса; validator и экономика не изменены. Основной клиент передаёт `keepIds`/`agreedPrices`; они передаются и в пересчёт, проверяются на tenant-пул и существующий диапазон положительной целой суммы, затем применяются до материализации. Источник явно обозначен «указано логистом в запросе». Без поля полный synthetic JSON не изменился.

Commercial: ordinary сначала получает полный номинал 400000/250000, затравки — остаток фактически использованной квоты последнего прохода, отдельно для required/free. Обычный допустимый overshoot не меняется, поэтому граница — `max(nominal, actual ordinary)`. При нулевом остатке есть `commercialSeedsSkipped` с used/budget; ошибка — `commercial_seed_failed`; zero-rate планы не попадают в обычное ранжирование. Детерминизм и одинаковый полный список проверены synthetic в ненасыщенном и насыщенном варианте с уменьшенной квотой; фактический прогон 400001 метки не выполнен. Это не proof оптимальности или производительности.

`planStartAt` ограничен 24 часами назад и 5 минутами вперёд, но не подписан. Требуются отдельно разрешённые проверки настоящих tenant/DB, HTTP и браузера, TTL и внутриоконной подмены времени. Строки, отсеянные DB `where`, в `beforeAccounting` не подсчитаны; неполноту не снимать. Флаги остаются default off; production, миграции и deploy не разрешены этим документом.
