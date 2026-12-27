# v19: инвентаризация упоминаний контактов

Список строк найден поиском `contactPhone|clientPhone|phone|contacts` в app/api и lib; baseline `2f8e6ee`, ветка в состоянии v19. Строки — инвентарь, не утверждение, что каждый результат является ответом API или полностью проверен. Сравнение контракта незавершено. `Order.clientContact` без источника нельзя принимать за телефон своего Client.

| Файл | Строки baseline | Строки ветки |
|---|---|---|
| `app/api/admin/accounts/route.ts` | 50, 61, 69, 78, 119 | 50, 61, 69, 78, 119 |
| `app/api/admin/dev/route.ts` | 84, 101, 106, 108, 119, 133, 134 | 84, 101, 106, 108, 119, 133, 134 |
| `app/api/admin/impersonate/route.ts` | 111, 153 | 111, 153 |
| `app/api/admin/journal/route.ts` | 83, 88, 91, 110 | 83, 88, 91, 110 |
| `app/api/admin/return/route.ts` | 91 | 91 |
| `app/api/ati/loads/call/route.ts` | 99, 106, 111, 120, 130, 152, 153, 154 | 43, 44, 101, 108, 113, 122, 132, 154, 155, 156 |
| `app/api/ati/loads/contacts/route.ts` | 6, 33, 39, 51, 53, 57, 60, 96, 97, 98, 110, 125, 126, 152 | 6, 33, 39, 51, 88, 89, 90, 101, 124, 125 |
| `app/api/ati/sandbox/route.ts` | 16, 69, 79 | 16, 69, 79 |
| `app/api/auth/profile/route.ts` | 33, 43, 52, 103, 115, 116, 117, 136, 146, 149, 161, 175, 178, 180, 188, 190, 191 | 33, 43, 52, 103, 115, 116, 117, 136, 146, 149, 161, 175, 178, 180, 188, 190, 191 |
| `app/api/auth/users/[id]/route.ts` | 154 | 154 |
| `app/api/auth/users/route.ts` | 52, 69, 103 | 52, 69, 103 |
| `app/api/cargomart/scan/route.ts` | 81 | 85 |
| `app/api/clients/[clientId]/route.ts` | 27 | 27 |
| `app/api/clients/route.ts` | 67 | 67 |
| `app/api/drivers/[id]/route.ts` | 98, 109, 125, 126, 127, 199, 235, 270 | 98, 109, 125, 126, 127, 199, 235, 270 |
| `app/api/drivers/locations/route.ts` | 97 | 97 |
| `app/api/drivers/route.ts` | 147, 154, 161, 163, 169, 173, 174, 192, 209, 210, 217, 241, 253, 269 | 147, 154, 161, 163, 169, 173, 174, 192, 209, 210, 217, 241, 253, 269 |
| `app/api/fleet/card/route.ts` | 46 | 46 |
| `app/api/fleet/route.ts` | 173 | 173 |
| `app/api/fleet/settings/route.ts` | 57 | 57 |
| `app/api/fleet/vehicles/route.ts` | 49 | 49 |
| `app/api/lm/map/route.ts` | 99, 147 | 99, 147 |
| `app/api/logist/routing/draft-loads/route.ts` | 55, 110, 133 | 56, 113, 136 |
| `app/api/logist/routing/plan/route.ts` | — | 137 |
| `app/api/m/login/route.ts` | 30, 40, 92, 115 | 30, 40, 92, 115 |
| `app/api/m/me/route.ts` | 24, 78, 83, 90, 95, 97, 100, 110 | 24, 78, 83, 90, 95, 97, 100, 110 |
| `app/api/m/sos/route.ts` | 97 | 97 |
| `app/api/orders/[id]/manual-contact/route.ts` | — | 18, 19, 35, 37, 39, 49, 52, 61, 62, 63, 65, 68 |
| `app/api/orders/from-cache/route.ts` | 70, 167, 171, 196, 268, 270 | 73, 172, 176, 201, 274, 276 |
| `app/api/orders/route.ts` | 52, 61, 140 | 53, 64, 65, 144 |
| `app/api/routes/[routeId]/history/route.ts` | 59 | 59 |
| `app/api/routes/history/route.ts` | 92, 103, 193 | 93, 193 |
| `app/api/routes/route.ts` | 58, 220, 987 | 59, 221, 1014 |
| `app/api/sos/route.ts` | 60 | 60 |
| `lib/ati-client.ts` | 713, 785, 897 | 698, 816, 886, 993, 1001, 1083 |
| `lib/ati/boards-mapping.ts` | 106 | 108 |
| `lib/ati/boards-observation.ts` | — | 19, 92, 138 |
| `lib/ati/contact-policy.ts` | — | 1, 9 |
| `lib/ati/contacts.ts` | 5, 6, 11, 16, 18, 33 | 15, 16, 21, 26, 28, 51 |
| `lib/ati/http.ts` | 14 | 14 |
| `lib/auth/constants.ts` | 86, 87 | 86, 87 |
| `lib/auth/login.ts` | 47, 97, 210, 221 | 47, 97, 210, 221 |
| `lib/auth/session.ts` | 48, 305 | 48, 305 |
| `lib/cargomart/persist.ts` | 10, 106 | 11, 99 |
| `lib/clients/export.ts` | 60 | 60 |
| `lib/clients/import.ts` | 41, 57, 98, 110, 433, 595, 838, 930 | 41, 57, 98, 110, 433, 595, 838, 930 |
| `lib/clients/phones.ts` | 5, 18, 28, 37, 38, 39, 40, 51, 52 | 5, 18, 28, 37, 38, 39, 40, 51, 52 |
| `lib/clients/service.ts` | 48, 49, 66, 67, 115, 194, 323, 324, 325, 389, 390, 415, 439, 441, 442, 443, 445, 503, 609, 610, 632, 670, 681, 791, 828, 830, 833 | 48, 49, 66, 67, 115, 194, 323, 324, 325, 389, 390, 415, 439, 441, 442, 443, 445, 503, 609, 610, 632, 670, 681, 791, 828, 830, 833 |
| `lib/db/errors.ts` | 5, 24 | 5, 24 |
| `lib/documents/build.ts` | 180, 269 | 180, 269 |
| `lib/documents/load.ts` | 35, 53, 97, 142, 158, 193, 226 | 35, 53, 97, 142, 158, 193, 226 |
| `lib/documents/types.ts` | 115, 142 | 115, 142 |
| `lib/logist-mobile/format.ts` | 183, 184, 185, 191, 192, 193 | 183, 184, 185, 191, 192, 193 |
| `lib/logist-mobile/order-to-load.ts` | 61 | 61 |
| `lib/logist-mobile/route-assistant.ts` | 59 | 59 |
| `lib/logist-mobile/route-builder.ts` | 71 | 74 |
| `lib/logist-mobile/routing.ts` | 77 | 77 |
| `lib/logist-mobile/screenshot-parse.ts` | 30, 33, 47, 48, 143, 144, 146, 147, 149, 150, 151, 152, 153, 201, 202 | 30, 33, 47, 48, 143, 144, 146, 147, 149, 150, 151, 152, 153, 201, 202 |
| `lib/logist-mobile/types.ts` | 45, 128, 256, 257, 424, 433 | 45, 128, 256, 257, 424, 433 |
| `lib/mail/templates.ts` | 48, 59 | 48, 59 |
| `lib/orders/parse-request-text.ts` | 189, 192 | 189, 192 |
| `lib/organizations.ts` | 123 | 123 |
| `lib/pricing/format.ts` | 195 | 195 |
| `lib/pricing/service.ts` | 405, 433, 482, 519, 520 | 405, 433, 482, 519, 520 |
| `lib/profile.ts` | 51 | 51 |
| `lib/routing/api.ts` | 212 | 225, 240 |
| `lib/routing/client.ts` | 39, 83, 86, 100, 113, 142, 146, 220, 221, 227, 228 | 50, 167, 170, 184, 212, 366, 367, 379, 380 |
| `lib/routing/contactable.ts` | 1, 2, 3, 6, 11, 12, 17, 25, 34, 37, 38, 45, 50, 51, 52, 56, 57, 62, 63, 67, 68, 71 | 1, 2, 9, 10, 15, 17, 19, 20, 26, 27, 31, 36, 39, 41, 42, 46, 48, 50, 52, 54, 57, 58, 62, 63, 64 |
| `lib/routing/fresh-phones.ts` | 1, 2, 23, 24 | 1, 2, 23, 24 |
| `lib/routing/logist-actions.ts` | — | 40, 42, 59 |
| `lib/routing/prepare-orders.ts` | 113, 160 | 127 |
| `lib/routing/selection-priority.ts` | — | 11, 14 |
| `lib/routing/service.ts` | 85, 268, 315, 364, 421, 506, 727, 750, 757, 880 | 116, 306, 374, 426, 454, 575, 648, 676, 862, 866, 986, 1011, 1021, 1227, 1237 |
| `lib/types.ts` | 30, 194 | 30, 194 |
| `lib/ui/phone.ts` | 1 | 1 |
| `lib/validators.ts` | 110, 117, 350 | 110, 117, 350 |

## Изменённые пути, требующие отдельного разбора

| Место | Baseline → ветка | Решение / предел |
|---|---|---|
| `app/api/orders/route.ts` | `client?.phone` → `null → phone собственного связанного Client` | исправлено с проверкой organizationId; ATI и чужой Client скрыты |
| `app/api/orders/[id]/route.ts` | `order.clientContact` → `independentOrderContact → null` | происхождение поля не доказано; связанный Client в этом ответе ещё не восстановлен |
| `app/api/orders/[id]/negotiation/route.ts` | `order.clientContact` → `independentOrderContact → null` | происхождение поля не доказано; требуется проверка связанного Client |
| `app/api/orders/from-cache/route.ts` | `cache.contactPhone` → `historicalAtiContact → null` | исторический ATI контакт должен оставаться скрытым |
| `app/api/ati/loads/call/route.ts` | `история и order.clientContact` → `null / independentOrderContact` | ATI скрыть; нужно отдельно доказать восстановление своего Client |
| `app/api/logist/routing/draft-loads/route.ts` | `row.contactPhone / row.clientContact` → `historicalAtiContact / independentOrderContact` | ATI скрыть; связанный Client ещё не восстановлен |
| `app/api/routes/route.ts` | `route.orders[].clientContact` → `independentOrderContact` | происхождение поля не доказано; нужен tenant-scoped Client |
| `app/api/routes/[routeId]/route.ts` | `route.orders[].clientContact` → `independentOrderContact` | аналогично для GET и PATCH |
| `app/api/routes/history/route.ts` | `order.clientContact` → `independentOrderContact` | аналогично для истории |
| `lib/routing/prepare-orders.ts` | `cache.contactPhone / order.clientContact` → `historicalAtiContact / independentOrderContact` | исторический ATI закрыт; собственный Client требует отдельной проверки |
| `lib/routing/contactable.ts` | `контакт ATI и clientPhones` → `только tenant-scoped client.phone и manual contact` | исторический ATI скрыт; все номера Client ещё не доказаны |

Данные о контактных открытиях ATI не сохраняются в `app/api/ati/loads/contacts/route.ts`; право раскрывать исторические ATI-номера из cache отсутствует.
