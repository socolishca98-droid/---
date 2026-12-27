# v19: инвентаризация упоминаний контактов

Поиск `contactPhone|clientPhone|phone|contacts` в `app/api` и `lib`; baseline `2f8e6ee`, состояние рабочего дерева v19. Это инвентарь, не доказательство полного построчного аудита: сравнение всех путей ещё не закончено.

| Файл | Строки baseline | Строки ветки |
|---|---|---|
| `app/api/admin/accounts/route.ts` | 50, 61, 69, 78, 119 | 50, 61, 69, 78, 119 |
| `app/api/admin/dev/route.ts` | 84, 101, 106, 108, 119, 133, 134 | 84, 101, 106, 108, 119, 133, 134 |
| `app/api/admin/impersonate/route.ts` | 111, 153 | 111, 153 |
| `app/api/admin/journal/route.ts` | 83, 88, 91, 110 | 83, 88, 91, 110 |
| `app/api/admin/return/route.ts` | 91 | 91 |
| `app/api/ati/loads/call/route.ts` | 99, 106, 111, 120, 130, 152, 153, 154 | 21, 43, 44, 101, 108, 113, 117, 122, 132, 154, 155, 156 |
| `app/api/ati/loads/contacts/route.ts` | 6, 7, 18, 33, 39, 41, 42, 43, 45, 51, 53, 57, 60, 96, 97, 98, 102, 110, 125, 126, 152 | 6, 7, 18, 33, 39, 41, 42, 43, 45, 51, 88, 89, 90, 94, 101, 124, 125 |
| `app/api/ati/sandbox/route.ts` | 16, 69, 79 | 16, 69, 79 |
| `app/api/auth/profile/route.ts` | 26, 33, 43, 52, 103, 104, 115, 116, 117, 136, 146, 149, 161, 175, 178, 180, 188, 190, 191 | 26, 33, 43, 52, 103, 104, 115, 116, 117, 136, 146, 149, 161, 175, 178, 180, 188, 190, 191 |
| `app/api/auth/users/[id]/route.ts` | 154 | 154 |
| `app/api/auth/users/route.ts` | 52, 69, 103 | 52, 69, 103 |
| `app/api/cargomart/scan/route.ts` | 81 | 85 |
| `app/api/clients/[clientId]/route.ts` | 27 | 27 |
| `app/api/clients/route.ts` | 67 | 67 |
| `app/api/drivers/[id]/route.ts` | 14, 98, 109, 125, 126, 127, 199, 235, 270 | 14, 98, 109, 125, 126, 127, 199, 235, 270 |
| `app/api/drivers/locations/route.ts` | 97 | 97 |
| `app/api/drivers/route.ts` | 9, 147, 154, 161, 163, 169, 170, 173, 174, 192, 209, 210, 213, 217, 241, 253, 269 | 9, 147, 154, 161, 163, 169, 170, 173, 174, 192, 209, 210, 213, 217, 241, 253, 269 |
| `app/api/fleet/card/route.ts` | 46 | 46 |
| `app/api/fleet/route.ts` | 173 | 173 |
| `app/api/fleet/settings/route.ts` | 57 | 57 |
| `app/api/fleet/vehicles/route.ts` | 49 | 49 |
| `app/api/lm/map/route.ts` | 99, 147 | 99, 147 |
| `app/api/logist/routing/draft-loads/route.ts` | 55, 110, 133 | 6, 56, 84, 114, 137 |
| `app/api/logist/routing/plan/route.ts` | — | 137 |
| `app/api/m/login/route.ts` | 30, 40, 92, 115 | 30, 40, 92, 115 |
| `app/api/m/me/route.ts` | 24, 78, 83, 90, 91, 95, 97, 100, 110 | 24, 78, 83, 90, 91, 95, 97, 100, 110 |
| `app/api/m/sos/route.ts` | 97 | 97 |
| `app/api/orders/[id]/manual-contact/route.ts` | — | 5, 18, 19, 35, 37, 39, 49, 52, 53, 54, 61, 62, 63, 65, 68 |
| `app/api/orders/[id]/negotiation/route.ts` | — | 21, 48, 105 |
| `app/api/orders/[id]/route.ts` | — | 8, 9, 114, 122, 697, 700 |
| `app/api/orders/from-cache/route.ts` | 70, 167, 171, 196, 268, 270 | 73, 172, 176, 201, 274, 276 |
| `app/api/orders/route.ts` | 52, 61, 140 | 11, 53, 64, 65, 144 |
| `app/api/routes/[routeId]/history/route.ts` | 59 | 59 |
| `app/api/routes/[routeId]/route.ts` | — | 12, 220, 228, 473, 481 |
| `app/api/routes/history/route.ts` | 92, 103, 193 | 25, 94, 129, 160, 195 |
| `app/api/routes/route.ts` | 58, 220, 987 | 16, 60, 222, 285, 366, 1016 |
| `app/api/sos/route.ts` | 60 | 60 |
| `lib/ati-client.ts` | 713, 785, 897 | 698, 816, 886, 993, 1001, 1083 |
| `lib/ati/boards-mapping.ts` | 106 | 108 |
| `lib/ati/boards-observation.ts` | — | 19, 92, 138 |
| `lib/ati/contact-policy.ts` | — | 1, 9, 19, 20, 22, 24 |
| `lib/ati/contacts.ts` | 5, 6, 11, 16, 18, 33 | 15, 16, 21, 26, 28, 51 |
| `lib/ati/http.ts` | 14 | 14 |
| `lib/auth/constants.ts` | 86, 87 | 86, 87 |
| `lib/auth/login.ts` | 29, 47, 84, 97, 210, 221 | 29, 47, 84, 97, 210, 221 |
| `lib/auth/session.ts` | 48, 305 | 48, 305 |
| `lib/cargomart/persist.ts` | 10, 106 | 11, 99 |
| `lib/clients/export.ts` | 59, 60, 68 | 59, 60, 68 |
| `lib/clients/import.ts` | 24, 32, 41, 57, 98, 109, 110, 113, 169, 433, 436, 437, 592, 593, 594, 595, 662, 667, 720, 837, 838, 839, 843, 844, 861, 915, 925, 926, 928, 929, 930, 968, 1013 | 24, 32, 41, 57, 98, 109, 110, 113, 169, 433, 436, 437, 592, 593, 594, 595, 662, 667, 720, 837, 838, 839, 843, 844, 861, 915, 925, 926, 928, 929, 930, 968, 1013 |
| `lib/clients/normalize.ts` | 64, 89, 91, 94, 97, 120, 123 | 64, 89, 91, 94, 97, 120, 123 |
| `lib/clients/order-contacts.ts` | — | 3, 4, 8, 9, 11, 12 |
| `lib/clients/phones.ts` | 1, 5, 9, 14, 18, 22, 27, 28, 33, 37, 38, 39, 40, 51, 52 | 1, 5, 9, 14, 18, 22, 27, 28, 33, 37, 38, 39, 40, 51, 52 |
| `lib/clients/service.ts` | 14, 30, 35, 48, 49, 50, 65, 66, 67, 68, 71, 74, 80, 82, 86, 91, 93, 97, 102, 115, 163, 170, 194, 237, 323, 324, 325, 389, 390, 398, 415, 439, 441, 442, 443, 444, 445, 446, 447, 456, 503, 510, 607, 608, 609, 610, 612, 615, 632, 635, 638, 639, 640, 641, 670, 681, 782, 791, 792, 826, 827, 828, 830, 831, 833, 835 | 14, 30, 35, 48, 49, 50, 65, 66, 67, 68, 71, 74, 80, 82, 86, 91, 93, 97, 102, 115, 163, 170, 194, 237, 323, 324, 325, 389, 390, 398, 415, 439, 441, 442, 443, 444, 445, 446, 447, 456, 503, 510, 607, 608, 609, 610, 612, 615, 632, 635, 638, 639, 640, 641, 670, 681, 782, 791, 792, 826, 827, 828, 830, 831, 833, 835 |
| `lib/db/errors.ts` | 5, 24, 44 | 5, 24, 44 |
| `lib/documents/build.ts` | 180, 215, 269 | 180, 215, 269 |
| `lib/documents/load.ts` | 35, 53, 97, 142, 158, 193, 226 | 35, 53, 97, 142, 158, 193, 226 |
| `lib/documents/types.ts` | 115, 142, 161 | 115, 142, 161 |
| `lib/logist-mobile/assistant-draft.ts` | 4 | 4 |
| `lib/logist-mobile/format.ts` | 183, 184, 185, 191, 192, 193 | 183, 184, 185, 191, 192, 193 |
| `lib/logist-mobile/order-to-load.ts` | 61 | 61 |
| `lib/logist-mobile/route-assistant.ts` | 59 | 59 |
| `lib/logist-mobile/route-builder.ts` | 71 | 74 |
| `lib/logist-mobile/routing.ts` | 77 | 77 |
| `lib/logist-mobile/screenshot-parse.ts` | 30, 33, 47, 48, 135, 143, 144, 146, 147, 149, 150, 151, 152, 153, 201, 202 | 30, 33, 47, 48, 135, 143, 144, 146, 147, 149, 150, 151, 152, 153, 201, 202 |
| `lib/logist-mobile/types.ts` | 45, 128, 256, 257, 258, 424, 433 | 45, 128, 256, 257, 258, 424, 433 |
| `lib/mail/templates.ts` | 48, 59 | 48, 59 |
| `lib/navigation.ts` | 19, 41 | 19, 41 |
| `lib/orders/parse-request-text.ts` | 189, 192 | 189, 192 |
| `lib/organizations.ts` | 123 | 123 |
| `lib/pricing/format.ts` | 195 | 195 |
| `lib/pricing/service.ts` | 405, 433, 482, 519, 520 | 405, 433, 482, 519, 520 |
| `lib/profile.ts` | 12, 17, 23, 24, 51, 53, 54, 62, 67, 68, 71 | 12, 17, 23, 24, 51, 53, 54, 62, 67, 68, 71 |
| `lib/push/client.ts` | 36, 47 | 36, 47 |
| `lib/routing/api.ts` | 212 | 225, 240 |
| `lib/routing/client.ts` | 22, 39, 83, 86, 100, 112, 113, 117, 142, 146, 219, 220, 221, 227, 228 | 29, 50, 167, 170, 184, 211, 212, 216, 365, 366, 367, 379, 380 |
| `lib/routing/contactable.ts` | 1, 2, 3, 5, 6, 9, 11, 12, 17, 25, 27, 34, 37, 38, 45, 50, 51, 52, 56, 57, 62, 63, 67, 68, 71 | 1, 2, 3, 4, 8, 10, 11, 16, 18, 20, 21, 24, 27, 28, 32, 37, 40, 42, 43, 47, 49, 51, 53, 55, 58, 59, 63, 64, 65 |
| `lib/routing/fresh-phones.ts` | 1, 2, 23, 24 | 1, 2, 23, 24 |
| `lib/routing/logist-actions.ts` | — | 40, 42, 59 |
| `lib/routing/prepare-orders.ts` | 113, 160 | 127 |
| `lib/routing/selection-priority.ts` | — | 2, 11, 14 |
| `lib/routing/service.ts` | 20, 85, 268, 269, 315, 364, 421, 425, 426, 428, 431, 432, 435, 436, 506, 507, 721, 727, 750, 757, 880 | 25, 116, 306, 307, 308, 374, 426, 454, 575, 579, 580, 582, 585, 586, 588, 589, 591, 592, 648, 676, 677, 678, 862, 866, 869, 870, 980, 986, 1011, 1012, 1021, 1028, 1227, 1231, 1237 |
| `lib/sql-migrations.ts` | 30 | 30 |
| `lib/types.ts` | 30, 194 | 30, 194 |
| `lib/ui/phone.ts` | 1, 4, 12, 15, 16, 25, 29, 30, 41, 43 | 1, 4, 12, 15, 16, 25, 29, 30, 41, 43 |
| `lib/validators.ts` | 110, 117, 350 | 110, 117, 350 |

## Проверенные исправления

Tenant-linked Client возвращается после проверки организации: `app/api/orders/route.ts`, `orders/[id]/route.ts`, `orders/[id]/negotiation/route.ts`, `logist/routing/draft-loads/route.ts`, `routes/route.ts`, `routes/[routeId]/route.ts`, `routes/history/route.ts`, `ati/loads/call/route.ts`; batched helper `lib/clients/order-contacts.ts`, policy `lib/ati/contact-policy.ts`. Исторический ATI контакт и чужой Client не выдаются. Проверки изоляции — на doubles, не живая БД.

Baseline `/api/orders`: `client?.phone ?? null`; ветка до исправления `null`, введено `4256d4d` (git log -S). Контактный аудит всех оставшихся совпадений не завершён.
