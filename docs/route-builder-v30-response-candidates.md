# v30: возможные новые поля и значения ответов

Это грубая верхняя оценка добавленных строк в изменённых API относительно `2f8e6ee`, не доказанный список только ответов: есть локальные объекты и параметры запросов, а spreads и поля библиотек могут не попасть. Для каждой строки нужен ручной разбор, включая включённые флаги; без него полное сравнение новых полей не выполнено. Никакие строки не утверждаются безопасными из-за наличия в этой таблице.

| Файл:строка                                         | Добавленная строка-кандидат                                                                                              |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `app/api/ati/connection/route.ts:30`                | `return NextResponse.json({ success: true, ...status }, { headers: { "Cache-Control": "private, no-store" } })`          |
| `app/api/ati/connection/route.ts:41`                | `return NextResponse.json({ success: false, error: "Подключать ATI.SU могут сотрудники штаба" }, { status: 403 })`       |
| `app/api/ati/connection/route.ts:59`                | `{ status: 400 }`                                                                                                        |
| `app/api/ati/connection/route.ts:70`                | `{ status: 400 }`                                                                                                        |
| `app/api/ati/connection/route.ts:91`                | `return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })`                      |
| `app/api/ati/connection/route.ts:102`               | `return NextResponse.json({ success: false, error: "Отключать ATI.SU могут сотрудники штаба" }, { status: 403 })`        |
| `app/api/ati/cron/route.ts:164`                     | `connectionGeneration: ati.connectionId,`                                                                                |
| `app/api/ati/debug-dump/route.ts:18`                | `return NextResponse.json({ error: "Сырые данные ATI недоступны" }, { status: 403 })`                                    |
| `app/api/ati/debug-dump/route.ts:22`                | `where: scopedWhere(__org.organizationId),`                                                                              |
| `app/api/ati/loads/call/route.ts:49`                | `where: scopedWhere(org.organizationId, { id: refId }),`                                                                 |
| `app/api/ati/loads/call/route.ts:50`                | `select: { client: { select: { organizationId: true, phone: true } } },`                                                 |
| `app/api/ati/loads/call/route.ts:54`                | `return NextResponse.json({`                                                                                             |
| `app/api/ati/loads/call/route.ts:55`                | `success: true,`                                                                                                         |
| `app/api/ati/loads/call/route.ts:56`                | `calls: calls.map((call: { contactPhone: string \| null }) => ({`                                                        |
| `app/api/ati/loads/call/route.ts:58`                | `contactPhone: phone && call.contactPhone === phone ? phone : null,`                                                     |
| `app/api/ati/loads/call/route.ts:60`                | `outcomes: CALL_OUTCOMES,`                                                                                               |
| `app/api/ati/loads/call/route.ts:88`                | `{ status: 400 }`                                                                                                        |
| `app/api/ati/loads/call/route.ts:111`               | `{ status: 400 }`                                                                                                        |
| `app/api/ati/loads/call/route.ts:134`               | `select: {`                                                                                                              |
| `app/api/ati/loads/call/route.ts:135`               | `id: true,`                                                                                                              |
| `app/api/ati/loads/call/route.ts:136`               | `organizationId: true,`                                                                                                  |
| `app/api/ati/loads/call/route.ts:137`               | `source: true,`                                                                                                          |
| `app/api/ati/loads/call/route.ts:138`               | `atiCacheId: true,`                                                                                                      |
| `app/api/ati/loads/call/route.ts:139`               | `clientContact: true,`                                                                                                   |
| `app/api/ati/loads/call/route.ts:140`               | `client: { select: { organizationId: true, phone: true } },`                                                             |
| `app/api/ati/loads/call/route.ts:150`               | `organizationId: org.organizationId,`                                                                                    |
| `app/api/ati/loads/call/route.ts:151`               | `linkedCache: order.atiCacheId ? linkedCaches.get(order.atiCacheId) : null,`                                             |
| `app/api/ati/loads/contacts/route.ts:51`            | `return NextResponse.json(`                                                                                              |
| `app/api/ati/loads/contacts/route.ts:52`            | `{ success: true, phone: phones[0], name: null, manual: true },`                                                         |
| `app/api/ati/loads/contacts/route.ts:53`            | `{ headers: { "Cache-Control": "private, no-store" } }`                                                                  |
| `app/api/ati/loads/contacts/route.ts:64`            | `success: false,`                                                                                                        |
| `app/api/ati/loads/contacts/route.ts:65`            | `code: "contact_id_missing",`                                                                                            |
| `app/api/ati/loads/contacts/route.ts:66`            | `error: "У этого груза фрахтователь не указан — контакт не узнать",`                                                     |
| `app/api/ati/loads/contacts/route.ts:91`            | `{ success: false, code: "ati_authentication", error: "Подключите ATI и проверьте авторизацию." },`                      |
| `app/api/ati/loads/contacts/route.ts:92`            | `{ status: 401 }`                                                                                                        |
| `app/api/ati/loads/contacts/route.ts:112`           | `where: scopedWhere(org.organizationId, { id: cache.id }),`                                                              |
| `app/api/ati/loads/contacts/route.ts:113`           | `select: { id: true, firmId: true, rawJson: true },`                                                                     |
| `app/api/ati/loads/contacts/route.ts:117`           | `return NextResponse.json(`                                                                                              |
| `app/api/ati/loads/contacts/route.ts:119`           | `success: false,`                                                                                                        |
| `app/api/ati/loads/contacts/route.ts:120`           | `code: "connection_changed",`                                                                                            |
| `app/api/ati/loads/contacts/route.ts:121`           | `error: "Подключение ATI изменилось во время запроса. Проверьте контакт заново.",`                                       |
| `app/api/ati/loads/contacts/route.ts:123`           | `{ status: 409 }`                                                                                                        |
| `app/api/ati/loads/contacts/route.ts:137`           | `return NextResponse.json(`                                                                                              |
| `app/api/ati/loads/contacts/route.ts:139`           | `success: true,`                                                                                                         |
| `app/api/ati/loads/contacts/route.ts:141`           | `name: contacts.name ?? null,`                                                                                           |
| `app/api/ati/loads/contacts/route.ts:142`           | `cached: false,`                                                                                                         |
| `app/api/ati/loads/contacts/route.ts:143`           | `connectionGeneration: current.connectionId,`                                                                            |
| `app/api/ati/loads/contacts/route.ts:145`           | `{ headers: { "Cache-Control": "private, no-store" } }`                                                                  |
| `app/api/ati/loads/contacts/route.ts:149`           | `return NextResponse.json(`                                                                                              |
| `app/api/ati/loads/contacts/route.ts:151`           | `success: false,`                                                                                                        |
| `app/api/ati/loads/contacts/route.ts:152`           | `code: "ati_rate_limit",`                                                                                                |
| `app/api/ati/loads/contacts/route.ts:153`           | `retryAfterSeconds: error.retryAfterSeconds,`                                                                            |
| `app/api/ati/loads/contacts/route.ts:154`           | `error: "ATI ограничила запросы. Подождите и нажмите ещё раз.",`                                                         |
| `app/api/ati/loads/contacts/route.ts:157`           | `status: 429,`                                                                                                           |
| `app/api/ati/loads/contacts/route.ts:158`           | `...(error.retryAfterSeconds === null ? {} : { headers: { "Retry-After": String(error.retryAfterSeconds) } }),`          |
| `app/api/ati/loads/contacts/route.ts:164`           | `{ success: false, code: "ati_authentication", error: "ATI не приняла авторизацию. Проверьте подключение." },`           |
| `app/api/ati/loads/contacts/route.ts:165`           | `{ status: 401 }`                                                                                                        |
| `app/api/ati/loads/contacts/route.ts:171`           | `success: false,`                                                                                                        |
| `app/api/ati/loads/contacts/route.ts:172`           | `code: "ati_access",`                                                                                                    |
| `app/api/ati/loads/contacts/route.ts:173`           | `error: "ATI отказала в доступе к контакту. Проверьте права подключения.",`                                              |
| `app/api/ati/loads/contacts/route.ts:191`           | `// Do not log provider errors: they can contain sensitive request details.`                                             |
| `app/api/ati/loads/contacts/route.ts:192`           | `return NextResponse.json(`                                                                                              |
| `app/api/ati/loads/contacts/route.ts:193`           | `{ success: false, code: "ati_unavailable", error: "Не удалось получить контакт фрахтователя. Попробуйте позже." },`     |
| `app/api/ati/loads/contacts/route.ts:194`           | `{ status: 502 }`                                                                                                        |
| `app/api/ati/loads/route.ts:249`                    | `connectionGeneration: ati.connectionId,`                                                                                |
| `app/api/ati/loads/route.ts:273`                    | `coverageLimited: "coverageLimited" in result && result.coverageLimited === true,`                                       |
| `app/api/ati/loads/route.ts:274`                    | `completeness: "completeness" in result ? result.completeness : undefined,`                                              |
| `app/api/ati/loads/route.ts:275`                    | `funnel: "funnel" in result ? result.funnel : undefined,`                                                                |
| `app/api/ati/sandbox/route.ts:60`                   | `organizationId: org.organizationId,`                                                                                    |
| `app/api/ati/sandbox/route.ts:61`                   | `linkedCache: order.atiCacheId ? linkedCaches.get(order.atiCacheId) : null,`                                             |
| `app/api/ati/sandbox/route.ts:78`                   | `phone: contact,`                                                                                                        |
| `app/api/ati/sandbox/route.ts:88`                   | `clientPhone: contact,`                                                                                                  |
| `app/api/ati/sandbox/route.ts:97`                   | `nextFollowUpAt: order.nextFollowUpAt ? new Date(order.nextFollowUpAt).toISOString() : null,`                            |
| `app/api/ati/sandbox/route.ts:106`                  | `return NextResponse.json({ success: false, error: "Failed to load orders" }, { status: 500 })`                          |
| `app/api/ati/sandbox/route.ts:140`                  | `return NextResponse.json({ success: false, error: "Заказ не найден" }, { status: 404 })`                                |
| `app/api/ati/sandbox/route.ts:146`                  | `{ status: 409 }`                                                                                                        |
| `app/api/ati/sandbox/route.ts:151`                  | `return NextResponse.json({ success: false, error: "Заказ закрыт — вернуть его в базу нельзя" }, { status: 409 })`       |
| `app/api/ati/sandbox/route.ts:158`                  | `error: "Заказ создан вручную, а не взят из базы ATI. Удалить его можно в карточке заказа.",`                            |
| `app/api/ati/sandbox/route.ts:161`                  | `{ status: 400 }`                                                                                                        |
| `app/api/ati/sandbox/route.ts:171`                  | `return NextResponse.json({ success: false, error: "Заказ не найден" }, { status: 404 })`                                |
| `app/api/ati/sandbox/route.ts:192`                  | `return NextResponse.json({ success: false, error: "Не удалось вернуть груз в базу" }, { status: 500 })`                 |
| `app/api/ati/scan/route.ts:85`                      | `connectionGeneration: ati.connectionId,`                                                                                |
| `app/api/cargomart/scan/route.ts:39`                | `{ status: 403 }`                                                                                                        |
| `app/api/cargomart/scan/route.ts:54`                | `departureRadiusKm: Number.isFinite(Number(body.departureRadiusKm)) ? Number(body.departureRadiusKm) : null,`            |
| `app/api/cargomart/scan/route.ts:63`                | `return NextResponse.json({ success: false, error: search.error }, { status: 502 })`                                     |
| `app/api/cargomart/scan/route.ts:69`                | `? { created: 0, updated: 0 }`                                                                                           |
| `app/api/cargomart/scan/route.ts:89`                | `{ status: 500 }`                                                                                                        |
| `app/api/document-dispatch/route.ts:27`             | `orders: Array<{`                                                                                                        |
| `app/api/document-dispatch/route.ts:28`             | `id: string`                                                                                                             |
| `app/api/document-dispatch/route.ts:29`             | `organizationId: string \| null`                                                                                         |
| `app/api/document-dispatch/route.ts:30`             | `atiCacheId: string \| null`                                                                                             |
| `app/api/document-dispatch/route.ts:31`             | `clientName: string \| null`                                                                                             |
| `app/api/document-dispatch/route.ts:32`             | `routeFrom: string`                                                                                                      |
| `app/api/document-dispatch/route.ts:33`             | `routeTo: string`                                                                                                        |
| `app/api/document-dispatch/route.ts:34`             | `status: string`                                                                                                         |
| `app/api/document-dispatch/route.ts:47`             | `select: {`                                                                                                              |
| `app/api/document-dispatch/route.ts:48`             | `id: true,`                                                                                                              |
| `app/api/document-dispatch/route.ts:49`             | `organizationId: true,`                                                                                                  |
| `app/api/document-dispatch/route.ts:50`             | `atiCacheId: true,`                                                                                                      |
| `app/api/document-dispatch/route.ts:51`             | `clientName: true,`                                                                                                      |
| `app/api/document-dispatch/route.ts:52`             | `routeFrom: true,`                                                                                                       |
| `app/api/document-dispatch/route.ts:53`             | `routeTo: true,`                                                                                                         |
| `app/api/document-dispatch/route.ts:54`             | `status: true,`                                                                                                          |
| `app/api/document-dispatch/route.ts:78`             | `recipient: order ? hideHistoricalContactText(entry.recipient, org.organizationId, [order], caches) : null,`             |
| `app/api/document-dispatch/route.ts:83`             | `orders: route.orders.map(({ organizationId: _organizationId, atiCacheId: _atiCacheId, ...order }) => order),`           |
| `app/api/document-dispatch/route.ts:87`             | `routes: publicRoutes,`                                                                                                  |
| `app/api/drivers/[id]/active-order/route.ts:20`     | `export async function GET(_request: NextRequest, { params }: RouteParams) {`                                            |
| `app/api/drivers/[id]/active-order/route.ts:31`     | `return NextResponse.json({ success: false, error: "Driver ID is required" }, { status: 400 })`                          |
| `app/api/drivers/[id]/active-order/route.ts:40`     | `return NextResponse.json({ success: false, error: "Водитель не найден" }, { status: 404 })`                             |
| `app/api/drivers/[id]/active-order/route.ts:49`     | `orderBy: [{ routeSequence: "asc" }, { createdAt: "asc" }],`                                                             |
| `app/api/drivers/[id]/active-order/route.ts:61`     | `let allRouteOrders: (typeof activeOrder)[] = []`                                                                        |
| `app/api/drivers/[id]/active-order/route.ts:68`     | `orderBy: [{ routeSequence: "asc" }, { createdAt: "asc" }],`                                                             |
| `app/api/drivers/[id]/active-order/route.ts:79`     | `const clean = (order: typeof activeOrder) => ({`                                                                        |
| `app/api/drivers/[id]/active-order/route.ts:84`     | `{ organizationId: __org.organizationId, linkedCache: order.atiCacheId ? caches.get(order.atiCacheId) : null },`         |
| `app/api/drivers/[id]/active-order/route.ts:87`     | `requirements: hideHistoricalContactText(order.requirements, __org.organizationId, [order], caches),`                    |
| `app/api/drivers/[id]/active-order/route.ts:88`     | `aiReason: hideHistoricalContactText(order.aiReason, __org.organizationId, [order], caches),`                            |
| `app/api/drivers/[id]/active-order/route.ts:92`     | `order: clean(activeOrder),`                                                                                             |
| `app/api/drivers/[id]/active-order/route.ts:93`     | `allRouteOrders: allRouteOrders.map(clean),`                                                                             |
| `app/api/drivers/[id]/active-order/route.ts:98`     | `return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })`                      |
| `app/api/logist/routing/draft-loads/route.ts:74`    | `organizationId: true,`                                                                                                  |
| `app/api/logist/routing/draft-loads/route.ts:86`    | `client: { select: { organizationId: true, phone: true } },`                                                             |
| `app/api/logist/routing/draft-loads/route.ts:87`    | `source: true,`                                                                                                          |
| `app/api/logist/routing/draft-loads/route.ts:88`    | `atiCacheId: true,`                                                                                                      |
| `app/api/logist/routing/draft-loads/route.ts:117`   | `contactPhone: historicalAtiContact(),`                                                                                  |
| `app/api/logist/routing/draft-loads/route.ts:140`   | `contactPhone: baselineOrderContact(`                                                                                    |
| `app/api/logist/routing/draft-loads/route.ts:143`   | `organizationId: org.organizationId,`                                                                                    |
| `app/api/logist/routing/draft-loads/route.ts:144`   | `linkedCache: row.atiCacheId ? linkedCaches.get(row.atiCacheId) : null,`                                                 |
| `app/api/logist/routing/manual-import/route.ts:12`  | `const reply = (value: unknown, status = 200) => NextResponse.json(value, { status, headers })`                          |
| `app/api/logist/routing/manual-import/route.ts:13`  | `async function authorize(req: NextRequest) {`                                                                           |
| `app/api/logist/routing/manual-import/route.ts:15`  | `if (auth.error) return { ok: false as const, response: auth.error }`                                                    |
| `app/api/logist/routing/manual-import/route.ts:17`  | `if (!org.ok) return { ok: false as const, response: org.response }`                                                     |
| `app/api/logist/routing/manual-import/route.ts:18`  | `if (!org.isManager) return { ok: false as const, response: reply({ ok: false, code: "forbidden" }, 403) }`              |
| `app/api/logist/routing/manual-import/route.ts:19`  | `return { ok: true as const, organizationId: org.organizationId, userId: org.userId }`                                   |
| `app/api/logist/routing/manual-import/route.ts:21`  | `async function readBytes(req: NextRequest): Promise<Uint8Array \| null> {`                                              |
| `app/api/logist/routing/manual-import/route.ts:26`  | `const chunks: Uint8Array[] = []`                                                                                        |
| `app/api/logist/routing/manual-import/route.ts:50`  | `function dataFor(load: ManualImportLoad, userId: string) {`                                                             |
| `app/api/logist/routing/manual-import/route.ts:52`  | `organizationId: load.organizationId,`                                                                                   |
| `app/api/logist/routing/manual-import/route.ts:53`  | `source: "manual_import",`                                                                                               |
| `app/api/logist/routing/manual-import/route.ts:54`  | `loadId: load.id,`                                                                                                       |
| `app/api/logist/routing/manual-import/route.ts:55`  | `externalId: load.externalId,`                                                                                           |
| `app/api/logist/routing/manual-import/route.ts:56`  | `routeFrom: load.routeFrom,`                                                                                             |
| `app/api/logist/routing/manual-import/route.ts:57`  | `routeTo: load.routeTo,`                                                                                                 |
| `app/api/logist/routing/manual-import/route.ts:58`  | `loadingDate: new Date(load.loadingDate),`                                                                               |
| `app/api/logist/routing/manual-import/route.ts:59`  | `loadingEnd: load.loadingEnd ? new Date(load.loadingEnd) : null,`                                                        |
| `app/api/logist/routing/manual-import/route.ts:60`  | `weight: load.weight,`                                                                                                   |
| `app/api/logist/routing/manual-import/route.ts:61`  | `volume: load.volume,`                                                                                                   |
| `app/api/logist/routing/manual-import/route.ts:62`  | `truckType: load.truckType,`                                                                                             |
| `app/api/logist/routing/manual-import/route.ts:63`  | `price: load.price,`                                                                                                     |
| `app/api/logist/routing/manual-import/route.ts:64`  | `customer: load.customer,`                                                                                               |
| `app/api/logist/routing/manual-import/route.ts:65`  | `comment: load.comment,`                                                                                                 |
| `app/api/logist/routing/manual-import/route.ts:66`  | `payload: JSON.stringify(load),`                                                                                         |
| `app/api/logist/routing/manual-import/route.ts:67`  | `importedAt: new Date(load.scannedAt),`                                                                                  |
| `app/api/logist/routing/manual-import/route.ts:68`  | `expiresAt: new Date(load.expiresAt),`                                                                                   |
| `app/api/logist/routing/manual-import/route.ts:69`  | `enteredById: userId,`                                                                                                   |
| `app/api/logist/routing/manual-import/route.ts:72`  | `export async function GET(request: NextRequest) {`                                                                      |
| `app/api/logist/routing/manual-import/route.ts:75`  | `if (process.env.ROUTE_MANUAL_IMPORT !== "1") return reply({ enabled: false })`                                          |
| `app/api/logist/routing/manual-import/route.ts:77`  | `return reply({ enabled: true, stored: false, accepted: [], maxBytes: ORDERS_CSV_MAX_BYTES })`                           |
| `app/api/logist/routing/manual-import/route.ts:81`  | `where: { organizationId: scope.organizationId, source: "manual_import", expiresAt: { gt: now } },`                      |
| `app/api/logist/routing/manual-import/route.ts:82`  | `select: { payload: true },`                                                                                             |
| `app/api/logist/routing/manual-import/route.ts:83`  | `orderBy: [{ importedAt: "desc" }, { id: "desc" }],`                                                                     |
| `app/api/logist/routing/manual-import/route.ts:84`  | `take: 200,`                                                                                                             |
| `app/api/logist/routing/manual-import/route.ts:86`  | `const accepted = rows.flatMap((row: { payload: string }) => {`                                                          |
| `app/api/logist/routing/manual-import/route.ts:88`  | `const value: unknown = JSON.parse(row.payload)`                                                                         |
| `app/api/logist/routing/manual-import/route.ts:96`  | `return reply({ enabled: true, stored: true, accepted, maxBytes: ORDERS_CSV_MAX_BYTES })`                                |
| `app/api/logist/routing/manual-import/route.ts:98`  | `return reply(`                                                                                                          |
| `app/api/logist/routing/manual-import/route.ts:100` | `enabled: true,`                                                                                                         |
| `app/api/logist/routing/manual-import/route.ts:101` | `ok: false,`                                                                                                             |
| `app/api/logist/routing/manual-import/route.ts:102` | `code: "manual_store_unavailable",`                                                                                      |
| `app/api/logist/routing/manual-import/route.ts:103` | `message: "Хранение импортированных грузов недоступно: требуется обновление базы.",`                                     |
| `app/api/logist/routing/manual-import/route.ts:109` | `export async function POST(request: NextRequest) {`                                                                     |
| `app/api/logist/routing/manual-import/route.ts:112` | `if (process.env.ROUTE_MANUAL_IMPORT !== "1") return reply({ ok: false, code: "manual_import_disabled" }, 409)`          |
| `app/api/logist/routing/manual-import/route.ts:115` | `if (!bytes) return reply({ ok: false, code: "file_too_large" }, 413)`                                                   |
| `app/api/logist/routing/manual-import/route.ts:117` | `const resolver = async (city: string) => {`                                                                             |
| `app/api/logist/routing/manual-import/route.ts:127` | `await prisma.$transaction(async (tx: Pick<typeof prisma, "manualImportedLoad">) => {`                                   |
| `app/api/logist/routing/manual-import/route.ts:132` | `where: {`                                                                                                               |
| `app/api/logist/routing/manual-import/route.ts:133` | `organizationId_externalId: { organizationId: scope.organizationId, externalId: load.externalId },`                      |
| `app/api/logist/routing/manual-import/route.ts:135` | `create: data,`                                                                                                          |
| `app/api/logist/routing/manual-import/route.ts:136` | `update: data,`                                                                                                          |
| `app/api/logist/routing/manual-import/route.ts:142` | `return reply({ ok: true, stored: process.env.ROUTE_MANUAL_IMPORT_STORE === "1", ...result })`                           |
| `app/api/logist/routing/manual-import/route.ts:144` | `return reply({ ok: false, code: "manual_import_unavailable", message: "Не удалось обработать файл" }, 503)`             |
| `app/api/logist/routing/manual-import/route.ts:147` | `export async function DELETE(request: NextRequest) {`                                                                   |
| `app/api/logist/routing/manual-import/route.ts:150` | `if (process.env.ROUTE_MANUAL_IMPORT !== "1") return reply({ ok: false, code: "manual_import_disabled" }, 409)`          |
| `app/api/logist/routing/manual-import/route.ts:151` | `if (process.env.ROUTE_MANUAL_IMPORT_STORE !== "1") return reply({ ok: true, stored: false })`                           |
| `app/api/logist/routing/manual-import/route.ts:154` | `where: { organizationId: scope.organizationId, source: "manual_import" },`                                              |
| `app/api/logist/routing/manual-import/route.ts:156` | `return reply({ ok: true, stored: true })`                                                                               |
| `app/api/logist/routing/manual-import/route.ts:158` | `return reply(`                                                                                                          |
| `app/api/logist/routing/manual-import/route.ts:160` | `ok: false,`                                                                                                             |
| `app/api/logist/routing/manual-import/route.ts:161` | `code: "manual_store_unavailable",`                                                                                      |
| `app/api/logist/routing/manual-import/route.ts:162` | `message: "Хранение импортированных грузов недоступно: требуется обновление базы.",`                                     |
| `app/api/logist/routing/plan/route.ts:48`           | `return NextResponse.json(`                                                                                              |
| `app/api/logist/routing/plan/route.ts:49`           | `{ ok: false, code: "invalid_candidate_scope", message: "Некорректная область поиска" },`                                |
| `app/api/logist/routing/plan/route.ts:50`           | `{ status: 400 }`                                                                                                        |
| `app/api/logist/routing/plan/route.ts:55`           | `return NextResponse.json(`                                                                                              |
| `app/api/logist/routing/plan/route.ts:56`           | `{ ok: false, code: "candidate_scope_disabled", message: "Расширенный поиск отключён на сервере" },`                     |
| `app/api/logist/routing/plan/route.ts:57`           | `{ status: 409 }`                                                                                                        |
| `app/api/logist/routing/plan/route.ts:67`           | `return NextResponse.json(`                                                                                              |
| `app/api/logist/routing/plan/route.ts:68`           | `{ ok: false, code: "candidate_scope_unverified", message: "Предварительная область поиска не подтверждена" },`          |
| `app/api/logist/routing/plan/route.ts:69`           | `{ status: 409 }`                                                                                                        |
| `app/api/logist/routing/plan/route.ts:77`           | `return NextResponse.json(`                                                                                              |
| `app/api/logist/routing/plan/route.ts:78`           | `{ ok: false, code: "selection_required", message: "Для выбранной области необходим список грузов" },`                   |
| `app/api/logist/routing/plan/route.ts:79`           | `{ status: 400 }`                                                                                                        |
| `app/api/logist/routing/plan/route.ts:83`           | `return NextResponse.json({ ok: false, message: "Предварительный режим отключён на сервере" }, { status: 409 })`         |
| `app/api/logist/routing/plan/route.ts:101`          | `!body.selectedIds.every((id: unknown) => typeof id === "string" && id.trim().length > 0))`                              |
| `app/api/logist/routing/plan/route.ts:111`          | `!body.confirmedPickupIds.every((id: unknown) => typeof id === "string" && input.selectedIds?.includes(id)))`            |
| `app/api/logist/routing/plan/route.ts:113`          | `return NextResponse.json({ ok: false, message: "Некорректные подтверждённые грузы" }, { status: 400 })`                 |
| `app/api/logist/routing/plan/route.ts:115`          | `let manualImportLoads: unknown[] = []`                                                                                  |
| `app/api/logist/routing/plan/route.ts:121`          | `return NextResponse.json({ ok: false, message: "Некорректный список импортированных грузов" }, { status: 400 })`        |
| `app/api/logist/routing/plan/route.ts:123`          | `const submitted: unknown[] = body.manualImportLoads ?? []`                                                              |
| `app/api/logist/routing/plan/route.ts:132`          | `return NextResponse.json({ ok: false, code: "manual_import_forbidden" }, { status: 403 })`                              |
| `app/api/logist/routing/plan/route.ts:139`          | `where: {`                                                                                                               |
| `app/api/logist/routing/plan/route.ts:140`          | `organizationId: org.organizationId,`                                                                                    |
| `app/api/logist/routing/plan/route.ts:141`          | `source: "manual_import",`                                                                                               |
| `app/api/logist/routing/plan/route.ts:142`          | `loadId: { in: input.selectedIds },`                                                                                     |
| `app/api/logist/routing/plan/route.ts:143`          | `expiresAt: { gt: new Date() },`                                                                                         |
| `app/api/logist/routing/plan/route.ts:145`          | `select: { loadId: true, payload: true },`                                                                               |
| `app/api/logist/routing/plan/route.ts:146`          | `take: 200,`                                                                                                             |
| `app/api/logist/routing/plan/route.ts:148`          | `const stored = rows.flatMap((row: { loadId: string; payload: string }) => {`                                            |
| `app/api/logist/routing/plan/route.ts:150`          | `const value: unknown = JSON.parse(row.payload)`                                                                         |
| `app/api/logist/routing/plan/route.ts:160`          | `const storedIds = new Set(rows.map((row: { loadId: string }) => row.loadId))`                                           |
| `app/api/logist/routing/plan/route.ts:161`          | `manualImportLoads = [...stored, ...submitted.filter((value) => !storedIds.has((value as { id: string }).id))]`          |
| `app/api/logist/routing/plan/route.ts:163`          | `return NextResponse.json(`                                                                                              |
| `app/api/logist/routing/plan/route.ts:165`          | `ok: false,`                                                                                                             |
| `app/api/logist/routing/plan/route.ts:166`          | `code: "manual_store_unavailable",`                                                                                      |
| `app/api/logist/routing/plan/route.ts:167`          | `message: "Хранение импортированных грузов недоступно: требуется обновление базы.",`                                     |
| `app/api/logist/routing/plan/route.ts:169`          | `{ status: 503 }`                                                                                                        |
| `app/api/logist/routing/plan/route.ts:174`          | `return NextResponse.json({ ok: false, message: "Слишком много импортированных грузов" }, { status: 400 })`              |
| `app/api/logist/routing/plan/route.ts:179`          | `candidateScope: input.candidateScope,`                                                                                  |
| `app/api/logist/routing/plan/route.ts:192`          | `? { confirmedPickupIds: body.confirmedPickupIds }`                                                                      |
| `app/api/logist/routing/plan/route.ts:210`          | `return NextResponse.json(`                                                                                              |
| `app/api/logist/routing/plan/route.ts:212`          | `...planResponse(result, { includeEconomicStrategy: wantsModernStrategy(body) }),`                                       |
| `app/api/logist/routing/plan/route.ts:214`          | `? { preliminaryMode: true, preliminaryOrganizationId: org.organizationId, preliminaryUserId: org.userId }`              |
| `app/api/logist/routing/plan/route.ts:217`          | `{ status: 200 }`                                                                                                        |
| `app/api/logist/routing/plan/route.ts:221`          | `return NextResponse.json(`                                                                                              |
| `app/api/logist/routing/plan/route.ts:223`          | `ok: false,`                                                                                                             |
| `app/api/logist/routing/plan/route.ts:224`          | `code: "manual_contacts_unavailable",`                                                                                   |
| `app/api/logist/routing/plan/route.ts:225`          | `message: "Ручные контакты недоступны: требуется обновление базы. Отключите функцию до обновления.",`                    |
| `app/api/logist/routing/plan/route.ts:227`          | `{ status: 503 }`                                                                                                        |
| `app/api/logist/routing/plan/route.ts:230`          | `return NextResponse.json(`                                                                                              |
| `app/api/logist/routing/plan/route.ts:232`          | `ok: false,`                                                                                                             |
| `app/api/logist/routing/plan/route.ts:233`          | `code: "candidate_scope_unverified",`                                                                                    |
| `app/api/logist/routing/plan/route.ts:234`          | `message: "Расширенный поиск недоступен: область доступа не подтверждена.",`                                             |
| `app/api/logist/routing/plan/route.ts:236`          | `{ status: 409 }`                                                                                                        |
| `app/api/logist/routing/recalculate/route.ts:9`     | `const reply = (body: unknown, status: number) =>`                                                                       |
| `app/api/logist/routing/recalculate/route.ts:10`    | `NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })`                                 |
| `app/api/logist/routing/recalculate/route.ts:11`    | `export async function POST(request: NextRequest) {`                                                                     |
| `app/api/logist/routing/recalculate/route.ts:13`    | `authorize: async () => {`                                                                                               |
| `app/api/logist/routing/recalculate/route.ts:15`    | `if (auth.error) return { ok: false as const, response: auth.error }`                                                    |
| `app/api/logist/routing/recalculate/route.ts:17`    | `if (!org.ok) return { ok: false as const, response: org.response }`                                                     |
| `app/api/logist/routing/recalculate/route.ts:18`    | `return { ok: true as const, organizationId: org.organizationId, userId: org.userId, isManager: org.isManager }`         |
| `app/api/logist/routing/recalculate/route.ts:20`    | `enabled: () => process.env.ROUTE_LEG_RECALC === "1",`                                                                   |
| `app/api/logist/routing/recalculate/route.ts:22`    | `run: async (scope) => {`                                                                                                |
| `app/api/logist/routing/recalculate/route.ts:26`    | `now: () => new Date(),`                                                                                                 |
| `app/api/logist/routing/recalculate/route.ts:27`    | `load: loadRecalculationSnapshot,`                                                                                       |
| `app/api/logist/routing/recalculate/route.ts:29`    | `return reply(result.body, result.status)`                                                                               |
| `app/api/logist/routing/recalculate/route.ts:31`    | `return reply(`                                                                                                          |
| `app/api/logist/routing/recalculate/route.ts:32`    | `{ ok: false, code: "prefix_infeasible", issues: ["Не удалось безопасно восстановить маршрут"] },`                       |
| `app/api/m/orders/[id]/route.ts:67`                 | `clientId: true,`                                                                                                        |
| `app/api/m/orders/[id]/route.ts:68`                 | `atiCacheId: true,`                                                                                                      |
| `app/api/m/orders/[id]/route.ts:69`                 | `organizationId: true,`                                                                                                  |
| `app/api/m/orders/[id]/route.ts:138`                | `order as { id: string; clientId?: string \| null },`                                                                    |
| `app/api/m/orders/[id]/route.ts:140`                | `const publicOrder: Record<string, any> = {`                                                                             |
| `app/api/m/orders/[id]/route.ts:142`                | `requirements: hideHistoricalContactText(order.requirements, org.organizationId, [order], linkedCaches),`                |
| `app/api/m/orders/[id]/route.ts:147`                | `organizationId: org.organizationId,`                                                                                    |
| `app/api/m/orders/[id]/route.ts:148`                | `linkedCache: order.atiCacheId ? linkedCaches.get(order.atiCacheId) : null,`                                             |
| `app/api/m/orders/[id]/route.ts:209`                | `return NextResponse.json({ success: false, error: "Неизвестный статус заказа" }, { status: 400 })`                      |
| `app/api/m/orders/[id]/route.ts:219`                | `{ status: 403 }`                                                                                                        |
| `app/api/m/orders/[id]/route.ts:233`                | `return NextResponse.json({ success: false, error: "Заказ уже закрыт" }, { status: 400 })`                               |
| `app/api/m/orders/[id]/route.ts:257`                | `{ status: 400 }`                                                                                                        |
| `app/api/m/orders/route.ts:59`                      | `in: status === "history" ? HISTORY_STATUSES : ACTIVE_STATUSES,`                                                         |
| `app/api/m/orders/route.ts:63`                      | `createdAt: status === "history" ? "desc" : "asc",`                                                                      |
| `app/api/m/orders/route.ts:73`                      | `status: { in: statusesFor(["delivered"]) },`                                                                            |
| `app/api/m/orders/route.ts:86`                      | `requirements: hideHistoricalContactText(order.requirements, org.organizationId, [order], linkedCaches),`                |
| `app/api/m/orders/route.ts:87`                      | `aiReason: hideHistoricalContactText(order.aiReason, org.organizationId, [order], linkedCaches),`                        |
| `app/api/m/orders/route.ts:92`                      | `organizationId: org.organizationId,`                                                                                    |
| `app/api/m/orders/route.ts:93`                      | `linkedCache: order.atiCacheId ? linkedCaches.get(order.atiCacheId) : null,`                                             |
| `app/api/m/orders/route.ts:100`                     | `orders: publicOrders,`                                                                                                  |
| `app/api/m/orders/route.ts:108`                     | `console.error("GET /api/m/orders error:", error)`                                                                       |
| `app/api/m/orders/route.ts:109`                     | `return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })`                      |
| `app/api/m/route/route.ts:53`                       | `where: { organizationId },`                                                                                             |
| `app/api/m/route/route.ts:66`                       | `clientId: true,`                                                                                                        |
| `app/api/m/route/route.ts:67`                       | `atiCacheId: true,`                                                                                                      |
| `app/api/m/route/route.ts:68`                       | `organizationId: true,`                                                                                                  |
| `app/api/m/route/route.ts:190`                      | `organizationId: org.organizationId,`                                                                                    |
| `app/api/m/route/route.ts:191`                      | `linkedCache: order.atiCacheId ? linkedCaches.get(order.atiCacheId) : null,`                                             |
| `app/api/notifications/route.ts:79`                 | `where: scopedWhere(org.organizationId, { OR: [{ id: { in: orderIds } }, { routeId: { in: routeIds } }] }),`             |
| `app/api/notifications/route.ts:80`                 | `select: { id: true, routeId: true, organizationId: true, atiCacheId: true },`                                           |
| `app/api/notifications/route.ts:92`                 | `? [{ organizationId: org.organizationId, atiCacheId: item.orderId }]`                                                   |
| `app/api/notifications/route.ts:97`                 | `title: hideHistoricalContactText(item.title, org.organizationId, context, contextCaches) ?? "",`                        |
| `app/api/notifications/route.ts:98`                 | `message: hideHistoricalContactText(item.message, org.organizationId, context, contextCaches) ?? "",`                    |
| `app/api/notifications/route.ts:101`                | `return NextResponse.json({ success: true, unread, notifications: safeNotifications })`                                  |
| `app/api/orders/[id]/document-dispatch/route.ts:26` | `where: scopedWhere(org.organizationId, { id }),`                                                                        |
| `app/api/orders/[id]/document-dispatch/route.ts:27` | `select: { id: true, organizationId: true, atiCacheId: true },`                                                          |
| `app/api/orders/[id]/document-dispatch/route.ts:37` | `recipient: hideHistoricalContactText(entry.recipient, org.organizationId, [order], caches),`                            |
| `app/api/orders/[id]/document-dispatch/route.ts:39` | `return NextResponse.json({ success: true, entries })`                                                                   |
| `app/api/orders/[id]/document-dispatch/route.ts:75` | `where: scopedWhere(org.organizationId, { id }),`                                                                        |
| `app/api/orders/[id]/document-dispatch/route.ts:76` | `select: { id: true, organizationId: true, atiCacheId: true },`                                                          |
| `app/api/orders/[id]/document-dispatch/route.ts:91` | `return NextResponse.json({`                                                                                             |
| `app/api/orders/[id]/document-dispatch/route.ts:92` | `success: true,`                                                                                                         |
| `app/api/orders/[id]/document-dispatch/route.ts:93` | `entry: described && {`                                                                                                  |
| `app/api/orders/[id]/document-dispatch/route.ts:95` | `recipient: hideHistoricalContactText(described.recipient, org.organizationId, [order], caches),`                        |
| `app/api/orders/[id]/manual-contact/route.ts:8`     | `type Params = { params: Promise<{ id: string }> }`                                                                      |
| `app/api/orders/[id]/manual-contact/route.ts:13`    | `async function authorize(request: NextRequest, params: Params["params"]) {`                                             |
| `app/api/orders/[id]/manual-contact/route.ts:15`    | `if (auth.error) return { ok: false as const, response: auth.error }`                                                    |
| `app/api/orders/[id]/manual-contact/route.ts:17`    | `if (!org.ok) return { ok: false as const, response: org.response }`                                                     |
| `app/api/orders/[id]/manual-contact/route.ts:20`    | `ok: false as const,`                                                                                                    |
| `app/api/orders/[id]/manual-contact/route.ts:21`    | `response: NextResponse.json({ success: false, code: "manual_contacts_disabled" }, { status: 409, headers }),`           |
| `app/api/orders/[id]/manual-contact/route.ts:26`    | `ok: false as const,`                                                                                                    |
| `app/api/orders/[id]/manual-contact/route.ts:27`    | `response: NextResponse.json({ success: false, code: "invalid_order" }, { status: 400, headers }),`                      |
| `app/api/orders/[id]/manual-contact/route.ts:29`    | `const order = await prisma.order.findFirst({ where: scopedWhere(org.organizationId, { id }), select: { id: true } })`   |
| `app/api/orders/[id]/manual-contact/route.ts:32`    | `ok: false as const,`                                                                                                    |
| `app/api/orders/[id]/manual-contact/route.ts:33`    | `response: NextResponse.json({ success: false, code: "order_not_found" }, { status: 404, headers }),`                    |
| `app/api/orders/[id]/manual-contact/route.ts:35`    | `return { ok: true as const, organizationId: org.organizationId, userId: org.userId, orderId: order.id }`                |
| `app/api/orders/[id]/manual-contact/route.ts:38`    | `export async function GET(request: NextRequest, { params }: Params) {`                                                  |
| `app/api/orders/[id]/manual-contact/route.ts:43`    | `where: { organizationId_orderId: { organizationId: scope.organizationId, orderId: scope.orderId } },`                   |
| `app/api/orders/[id]/manual-contact/route.ts:44`    | `select: { phone: true },`                                                                                               |
| `app/api/orders/[id]/manual-contact/route.ts:46`    | `return NextResponse.json(`                                                                                              |
| `app/api/orders/[id]/manual-contact/route.ts:47`    | `{ success: true, phone: contact?.phone ?? null, origin: contact ? "MANUAL" : null },`                                   |
| `app/api/orders/[id]/manual-contact/route.ts:51`    | `return NextResponse.json(`                                                                                              |
| `app/api/orders/[id]/manual-contact/route.ts:53`    | `success: false,`                                                                                                        |
| `app/api/orders/[id]/manual-contact/route.ts:54`    | `code: "manual_contacts_unavailable",`                                                                                   |
| `app/api/orders/[id]/manual-contact/route.ts:55`    | `message: "Ручные контакты недоступны: требуется обновление базы. Отключите функцию до обновления.",`                    |
| `app/api/orders/[id]/manual-contact/route.ts:57`    | `{ status: 503, headers }`                                                                                               |
| `app/api/orders/[id]/manual-contact/route.ts:62`    | `export async function PUT(request: NextRequest, { params }: Params) {`                                                  |
| `app/api/orders/[id]/manual-contact/route.ts:65`    | `const body: unknown = await request.json().catch(() => null)`                                                           |
| `app/api/orders/[id]/manual-contact/route.ts:74`    | `return NextResponse.json({ success: false, code: "invalid_contact" }, { status: 400, headers })`                        |
| `app/api/orders/[id]/manual-contact/route.ts:76`    | `const raw = (body as { phone: unknown }).phone`                                                                         |
| `app/api/orders/[id]/manual-contact/route.ts:79`    | `return NextResponse.json({ success: false, code: "invalid_contact" }, { status: 400, headers })`                        |
| `app/api/orders/[id]/manual-contact/route.ts:81`    | `const key = { organizationId: scope.organizationId, orderId: scope.orderId }`                                           |
| `app/api/orders/[id]/manual-contact/route.ts:84`    | `where: { organizationId_orderId: key },`                                                                                |
| `app/api/orders/[id]/manual-contact/route.ts:85`    | `create: { ...key, phone: phones[0], enteredById: scope.userId },`                                                       |
| `app/api/orders/[id]/manual-contact/route.ts:86`    | `update: { phone: phones[0], enteredById: scope.userId },`                                                               |
| `app/api/orders/[id]/manual-contact/route.ts:87`    | `select: { phone: true },`                                                                                               |
| `app/api/orders/[id]/manual-contact/route.ts:89`    | `return NextResponse.json({ success: true, phone: contact.phone, origin: "MANUAL" }, { headers })`                       |
| `app/api/orders/[id]/manual-contact/route.ts:91`    | `// Errors can contain query parameters: never log or return them here.`                                                 |
| `app/api/orders/[id]/manual-contact/route.ts:92`    | `return NextResponse.json(`                                                                                              |
| `app/api/orders/[id]/manual-contact/route.ts:94`    | `success: false,`                                                                                                        |
| `app/api/orders/[id]/manual-contact/route.ts:95`    | `code: "manual_contacts_unavailable",`                                                                                   |
| `app/api/orders/[id]/manual-contact/route.ts:96`    | `message: "Ручные контакты недоступны: требуется обновление базы. Отключите функцию до обновления.",`                    |
| `app/api/orders/[id]/manual-contact/route.ts:98`    | `{ status: 503, headers }`                                                                                               |
| `app/api/orders/[id]/negotiation/route.ts:39`       | `organizationId: true,`                                                                                                  |
| `app/api/orders/[id]/negotiation/route.ts:40`       | `source: true,`                                                                                                          |
| `app/api/orders/[id]/negotiation/route.ts:41`       | `atiCacheId: true,`                                                                                                      |
| `app/api/orders/[id]/negotiation/route.ts:50`       | `client: { select: { organizationId: true, phone: true } },`                                                             |
| `app/api/orders/[id]/negotiation/route.ts:112`      | `organizationId: org.organizationId,`                                                                                    |
| `app/api/orders/[id]/negotiation/route.ts:113`      | `linkedCache: order.atiCacheId ? linkedCaches.get(order.atiCacheId) : null,`                                             |
| `app/api/orders/[id]/negotiation/route.ts:119`      | `entries: entries.map((entry) => {`                                                                                      |
| `app/api/orders/[id]/negotiation/route.ts:123`      | `text: hideHistoricalContactText(described.text, org.organizationId, [order], linkedCaches),`                            |
| `app/api/orders/[id]/route.ts:120`                  | `include: { client: { select: { clientKind: true, organizationId: true, phone: true } } },`                              |
| `app/api/orders/[id]/route.ts:132`                  | `where: { id: order.atiCacheId, organizationId: __org.organizationId },`                                                 |
| `app/api/orders/[id]/route.ts:133`                  | `select: { id: true, organizationId: true, contactPhone: true },`                                                        |
| `app/api/orders/[id]/route.ts:140`                  | `: baselineOrderContact(order, { organizationId: __org.organizationId, linkedCache }, ownClient)`                        |
| `app/api/orders/[id]/route.ts:141`                  | `return NextResponse.json({`                                                                                             |
| `app/api/orders/[id]/route.ts:142`                  | `success: true,`                                                                                                         |
| `app/api/orders/[id]/route.ts:143`                  | `order: {`                                                                                                               |
| `app/api/orders/[id]/route.ts:145`                  | `clientContact: contact ?? "",`                                                                                          |
| `app/api/orders/[id]/route.ts:146`                  | `requirements: hideHistoricalContactText(`                                                                               |
| `app/api/orders/[id]/route.ts:152`                  | `aiReason: hideHistoricalContactText(`                                                                                   |
| `app/api/orders/[id]/route.ts:158`                  | `clientKind: client?.organizationId === __org.organizationId ? client.clientKind : null,`                                |
| `app/api/orders/[id]/route.ts:638`                  | `organizationId: __org.organizationId,`                                                                                  |
| `app/api/orders/[id]/route.ts:639`                  | `linkedCache: updatedOrder.atiCacheId ? linkedCaches.get(updatedOrder.atiCacheId) : null,`                               |
| `app/api/orders/[id]/route.ts:655`                  | `clientContact: Object.prototype.hasOwnProperty.call(otherFields, "clientContact")`                                      |
| `app/api/orders/[id]/route.ts:744`                  | `order: {`                                                                                                               |
| `app/api/orders/[id]/route.ts:746`                  | `clientContact: baselineOrderContact(updatedOrder, contactContext, linkedPhones.get(updatedOrder.id)) ?? "",`            |
| `app/api/orders/[id]/route.ts:747`                  | `requirements: hideHistoricalContactText(`                                                                               |
| `app/api/orders/[id]/route.ts:753`                  | `aiReason: hideHistoricalContactText(updatedOrder.aiReason, __org.organizationId, [updatedOrder], linkedCaches),`        |
| `app/api/orders/from-cache/route.ts:38`             | `order: {`                                                                                                               |
| `app/api/orders/from-cache/route.ts:39`             | `id: string`                                                                                                             |
| `app/api/orders/from-cache/route.ts:40`             | `organizationId: string \| null`                                                                                         |
| `app/api/orders/from-cache/route.ts:41`             | `status: string`                                                                                                         |
| `app/api/orders/from-cache/route.ts:43`             | `atiCacheId: string \| null`                                                                                             |
| `app/api/orders/from-cache/route.ts:44`             | `routeFrom: string`                                                                                                      |
| `app/api/orders/from-cache/route.ts:45`             | `routeTo: string`                                                                                                        |
| `app/api/orders/from-cache/route.ts:46`             | `distance: number`                                                                                                       |
| `app/api/orders/from-cache/route.ts:47`             | `weight: number`                                                                                                         |
| `app/api/orders/from-cache/route.ts:48`             | `price: number \| null`                                                                                                  |
| `app/api/orders/from-cache/route.ts:49`             | `agreedPrice: number \| null`                                                                                            |
| `app/api/orders/from-cache/route.ts:50`             | `negotiationStatus: string`                                                                                              |
| `app/api/orders/from-cache/route.ts:51`             | `cargoType: string`                                                                                                      |
| `app/api/orders/from-cache/route.ts:52`             | `clientName: string \| null`                                                                                             |
| `app/api/orders/from-cache/route.ts:53`             | `clientContact: string`                                                                                                  |
| `app/api/orders/from-cache/route.ts:55`             | `deadline: Date \| null`                                                                                                 |
| `app/api/orders/from-cache/route.ts:56`             | `createdAt: Date`                                                                                                        |
| `app/api/orders/from-cache/route.ts:58`             | `linkedPhone: string \| undefined,`                                                                                      |
| `app/api/orders/from-cache/route.ts:59`             | `organizationId: string,`                                                                                                |
| `app/api/orders/from-cache/route.ts:60`             | `linkedCache: { id: string; organizationId: string \| null; contactPhone: string \| null } \| null \| undefined`         |
| `app/api/orders/from-cache/route.ts:63`             | `const { clientId: _clientId, organizationId: _organizationId, ...publicFields } = order`                                |
| `app/api/orders/from-cache/route.ts:66`             | `clientContact: baselineOrderContact(order, { organizationId, linkedCache }, linkedPhone) ?? "",`                        |
| `app/api/orders/from-cache/route.ts:112`            | `organizationId: true,`                                                                                                  |
| `app/api/orders/from-cache/route.ts:114`            | `source: true,`                                                                                                          |
| `app/api/orders/from-cache/route.ts:126`            | `clientId: true,`                                                                                                        |
| `app/api/orders/from-cache/route.ts:134`            | `where: { organizationId: org.organizationId, id: { in: [ownOrder.atiCacheId] } },`                                      |
| `app/api/orders/from-cache/route.ts:135`            | `select: { id: true, organizationId: true, contactPhone: true },`                                                        |
| `app/api/orders/from-cache/route.ts:143`            | `order: publicOrder(`                                                                                                    |
| `app/api/orders/from-cache/route.ts:167`            | `organizationId: true,`                                                                                                  |
| `app/api/orders/from-cache/route.ts:169`            | `source: true,`                                                                                                          |
| `app/api/orders/from-cache/route.ts:181`            | `clientId: true,`                                                                                                        |
| `app/api/orders/from-cache/route.ts:192`            | `order: publicOrder(`                                                                                                    |
| `app/api/orders/from-cache/route.ts:208`            | `const contactPhone: string \| null = historicalAtiContact()`                                                            |
| `app/api/orders/from-cache/route.ts:209`            | `const contactName: string \| null = null`                                                                               |
| `app/api/orders/from-cache/route.ts:246`            | `organizationId: true,`                                                                                                  |
| `app/api/orders/from-cache/route.ts:248`            | `source: true,`                                                                                                          |
| `app/api/orders/from-cache/route.ts:260`            | `clientId: true,`                                                                                                        |
| `app/api/orders/from-cache/route.ts:269`            | `let linkedClientId: string \| null = created.clientId ?? null`                                                          |
| `app/api/orders/from-cache/route.ts:308`            | `order: publicOrder(`                                                                                                    |
| `app/api/orders/from-cache/route.ts:310`            | `(await linkedOrderClientPhones(org.organizationId, [{ id: created.id, clientId: linkedClientId }])).get(`               |
| `app/api/orders/route.ts:53`                        | `include: { client: { select: { id: true, name: true, phone: true, organizationId: true } } },`                          |
| `app/api/orders/route.ts:62`                        | `where: { organizationId: org.organizationId, id: { in: cacheIds } },`                                                   |
| `app/api/orders/route.ts:63`                        | `select: { id: true, organizationId: true, contactPhone: true },`                                                        |
| `app/api/orders/route.ts:81`                        | `{ organizationId: org.organizationId, linkedCache: order.atiCacheId ? caches.get(order.atiCacheId) : null },`           |
| `app/api/orders/route.ts:86`                        | `clientContact: contact ?? "",`                                                                                          |
| `app/api/orders/route.ts:87`                        | `clientPhone: clientPhone ?? null,`                                                                                      |
| `app/api/orders/route.ts:88`                        | `requirements: hideHistoricalContactText(order.requirements, org.organizationId, [order], caches),`                      |
| `app/api/orders/route.ts:89`                        | `aiReason: hideHistoricalContactText(order.aiReason, org.organizationId, [order], caches),`                              |
| `app/api/payments/route.ts:49`                      | `organizationId: true,`                                                                                                  |
| `app/api/payments/route.ts:50`                      | `atiCacheId: true,`                                                                                                      |
| `app/api/payments/route.ts:75`                      | `type OrderRow = Parameters<typeof buildPaymentRow>[0] & { organizationId: string \| null; atiCacheId: string \| null }` |
| `app/api/payments/route.ts:77`                      | `async function paymentOrderContacts(organizationId: string, orders: OrderRow[]) {`                                      |
| `app/api/payments/route.ts:82`                      | `clientContact: baselineOrderContact(`                                                                                   |
| `app/api/payments/route.ts:84`                      | `{ organizationId, linkedCache: order.atiCacheId ? caches.get(order.atiCacheId) : null },`                               |
| `app/api/routes/[routeId]/backhaul/route.ts:50`     | `settings?.baseLat != null && settings?.baseLng != null ? { lat: settings.baseLat, lng: settings.baseLng } : null`       |
| `app/api/routes/[routeId]/backhaul/route.ts:61`     | `where: scopedWhere(org.organizationId, { status: "new" }),`                                                             |
| `app/api/routes/[routeId]/backhaul/route.ts:88`     | `return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })`                      |
| `app/api/routes/[routeId]/events/route.ts:17`       | `export async function GET(request: NextRequest, { params }: RouteParams) {`                                             |
| `app/api/routes/[routeId]/events/route.ts:27`       | `return NextResponse.json({ success: false, error: "routeId is required" }, { status: 400 })`                            |
| `app/api/routes/[routeId]/events/route.ts:43`       | `where: scopedWhere(org.organizationId, { OR: [{ routeId }, { id: { in: eventOrderIds } }] }),`                          |
| `app/api/routes/[routeId]/events/route.ts:44`       | `select: { id: true, routeId: true, organizationId: true, atiCacheId: true },`                                           |
| `app/api/routes/[routeId]/events/route.ts:49`       | `events: events.map((event) => {`                                                                                        |
| `app/api/routes/[routeId]/events/route.ts:55`       | `? [{ organizationId: org.organizationId, atiCacheId: event.orderId }]`                                                  |
| `app/api/routes/[routeId]/events/route.ts:60`       | `data: hideHistoricalContactText(event.data, org.organizationId, context, contextCaches),`                               |
| `app/api/routes/[routeId]/events/route.ts:61`       | `address: hideHistoricalContactText(event.address, org.organizationId, context, contextCaches),`                         |
| `app/api/routes/[routeId]/events/route.ts:66`       | `const message = error instanceof Error ? error.message : "Unknown error"`                                               |
| `app/api/routes/[routeId]/events/route.ts:68`       | `return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера", events: [] }, { status: 500 })`          |
| `app/api/routes/[routeId]/route.ts:227`             | `notes: hideHistoricalContactText(route.notes, org.organizationId, route.orders, linkedCaches),`                         |
| `app/api/routes/[routeId]/route.ts:231`             | `orders: route.orders.map(`                                                                                              |
| `app/api/routes/[routeId]/route.ts:232`             | `(order: {`                                                                                                              |
| `app/api/routes/[routeId]/route.ts:233`             | `id: string`                                                                                                             |
| `app/api/routes/[routeId]/route.ts:242`             | `requirements: hideHistoricalContactText(order.requirements, org.organizationId, [order], linkedCaches),`                |
| `app/api/routes/[routeId]/route.ts:243`             | `aiReason: hideHistoricalContactText(order.aiReason, org.organizationId, [order], linkedCaches),`                        |
| `app/api/routes/[routeId]/route.ts:248`             | `organizationId: org.organizationId,`                                                                                    |
| `app/api/routes/[routeId]/route.ts:249`             | `linkedCache: order.atiCacheId ? linkedCaches.get(order.atiCacheId) : null,`                                             |
| `app/api/routes/[routeId]/route.ts:258`             | `label: hideHistoricalContactText(waypoint.label, org.organizationId, route.orders, linkedCaches) ?? "",`                |
| `app/api/routes/[routeId]/route.ts:511`             | `notes: hideHistoricalContactText(updated.notes, org.organizationId, updated.orders, linkedCaches),`                     |
| `app/api/routes/[routeId]/route.ts:513`             | `orders: updated.orders.map(`                                                                                            |
| `app/api/routes/[routeId]/route.ts:514`             | `(order: {`                                                                                                              |
| `app/api/routes/[routeId]/route.ts:515`             | `id: string`                                                                                                             |
| `app/api/routes/[routeId]/route.ts:524`             | `requirements: hideHistoricalContactText(order.requirements, org.organizationId, [order], linkedCaches),`                |
| `app/api/routes/[routeId]/route.ts:525`             | `aiReason: hideHistoricalContactText(order.aiReason, org.organizationId, [order], linkedCaches),`                        |
| `app/api/routes/[routeId]/route.ts:530`             | `organizationId: org.organizationId,`                                                                                    |
| `app/api/routes/[routeId]/route.ts:531`             | `linkedCache: order.atiCacheId ? linkedCaches.get(order.atiCacheId) : null,`                                             |
| `app/api/routes/history/route.ts:140`               | `where: { organizationId: org.organizationId, id: { in: cacheIds } },`                                                   |
| `app/api/routes/history/route.ts:141`               | `select: { id: true, organizationId: true, contactPhone: true },`                                                        |
| `app/api/routes/history/route.ts:181`               | `clientContact: baselineOrderContact(`                                                                                   |
| `app/api/routes/history/route.ts:184`               | `organizationId: org.organizationId,`                                                                                    |
| `app/api/routes/history/route.ts:185`               | `linkedCache: (order as HistoryOrder & { atiCacheId?: string \| null }).atiCacheId`                                      |
| `app/api/routes/history/route.ts:186`               | `? caches.get((order as HistoryOrder & { atiCacheId: string }).atiCacheId)`                                              |
| `app/api/routes/history/route.ts:191`               | `client: client ? { ...client, phone: linkedPhones.get(order.id) ?? null } : null,`                                      |
| `app/api/routes/route.ts:106`                       | `orders: (RouteOrderLike & {`                                                                                            |
| `app/api/routes/route.ts:206`                       | `where: scopedWhere(org.organizationId, { status: "new" }),`                                                             |
| `app/api/routes/route.ts:379`                       | `notes: hideHistoricalContactText(route.notes, org.organizationId, route.orders, linkedCaches),`                         |
| `app/api/routes/route.ts:382`                       | `orders: route.orders.map((order) => ({`                                                                                 |
| `app/api/routes/route.ts:384`                       | `requirements: hideHistoricalContactText(order.requirements, org.organizationId, [order], linkedCaches),`                |
| `app/api/routes/route.ts:385`                       | `aiReason: hideHistoricalContactText(order.aiReason, org.organizationId, [order], linkedCaches),`                        |
| `app/api/routes/route.ts:390`                       | `organizationId: org.organizationId,`                                                                                    |
| `app/api/routes/route.ts:391`                       | `linkedCache: order.atiCacheId ? linkedCaches.get(order.atiCacheId) : null,`                                             |
| `app/api/routes/route.ts:594`                       | `archivedAt: true,`                                                                                                      |
| `app/api/routes/route.ts:595`                       | `assignedDriverId: true,`                                                                                                |
| `app/api/routes/route.ts:596`                       | `assignedVehicleId: true,`                                                                                               |
| `app/api/routes/route.ts:668`                       | `archivedAt: true,`                                                                                                      |
| `app/api/routes/route.ts:669`                       | `assignedDriverId: true,`                                                                                                |
| `app/api/routes/route.ts:670`                       | `assignedVehicleId: true,`                                                                                               |
| `app/api/routes/route.ts:685`                       | `(id) => !existingByCache.some((order: { atiCacheId: string \| null }) => order.atiCacheId === id)`                      |
| `app/api/routes/route.ts:689`                       | `where: scopedWhere(org.organizationId, { id: { in: newCacheIds } }),`                                                   |
| `app/api/routes/route.ts:690`                       | `select: { id: true },`                                                                                                  |
| `app/api/routes/route.ts:692`                       | `if (newCacheIds.some((id) => !caches.some((cache: { id: string }) => cache.id === id))) {`                              |
| `app/api/routes/route.ts:693`                       | `return NextResponse.json({ success: false, error: "Груз не найден" }, { status: 404 })`                                 |
| `app/api/routes/route.ts:697`                       | `return NextResponse.json(`                                                                                              |
| `app/api/routes/route.ts:699`                       | `success: false,`                                                                                                        |
| `app/api/routes/route.ts:700`                       | `code: "confirmation_required",`                                                                                         |
| `app/api/routes/route.ts:701`                       | `error: "Предварительный груз нельзя сразу включить в рейс. Сначала оформите и согласуйте заказ.",`                      |
| `app/api/routes/route.ts:703`                       | `{ status: 409 }`                                                                                                        |
| `app/api/routes/route.ts:970`                       | `archivedAt: null,`                                                                                                      |
| `app/api/routes/route.ts:971`                       | `assignedDriverId: null,`                                                                                                |
| `app/api/routes/route.ts:972`                       | `assignedVehicleId: null,`                                                                                               |
| `app/api/routes/route.ts:1025`                      | `where: scopedWhere(org.organizationId, {`                                                                               |
| `app/api/routes/route.ts:1026`                      | `id: existing.id,`                                                                                                       |
| `app/api/routes/route.ts:1027`                      | `routeId: null,`                                                                                                         |
| `app/api/routes/route.ts:1028`                      | `archivedAt: null,`                                                                                                      |
| `app/api/routes/route.ts:1029`                      | `assignedDriverId: null,`                                                                                                |
| `app/api/routes/route.ts:1030`                      | `assignedVehicleId: null,`                                                                                               |
| `app/api/routes/route.ts:1031`                      | `status: existing.status,`                                                                                               |
