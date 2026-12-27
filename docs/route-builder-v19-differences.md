# v19: исходный отчёт о различиях run 52169911219

Фиксированный момент `2026-12-28T10:00:00.000Z`. Всего сравнено 25 ответов; 12 имеют отличия: десять HTML, plan и estimate. Таблица ниже воспроизводит все 49 обнаруженных путей plan, не является автоматическим доказательством классов (а)/(б)/(в). Новые поля без флага — кандидаты в регрессии класса (г), пока не исправлены. Порядок и валидатор не менялись.

| Путь (обобщённый) | Кол-во | Тип | Источник, коммит | Класс |
|---|---:|---|---|---|
| `$.perVehicle[*].{recommended|variants[*]}.economics.appliedCost` | 3 | поле только в ветке | `computeEconomics`, `lib/routing/economics.ts:233`, `4256d4d` | г, не устранено |
| `$.perVehicle[*].{recommended|variants[*]}.economics.driverPayKind` | 3 | поле только в ветке | `computeEconomics`, `lib/routing/economics.ts:233`, `4256d4d` | г, не устранено |
| `$.perVehicle[*].{recommended|variants[*]}.economics.fuelCapacityKg` | 3 | поле только в ветке | `computeEconomics`, `lib/routing/economics.ts:233`, `4256d4d` | г, не устранено |
| `$.perVehicle[*].{recommended|variants[*]}.economics.fuelConsumptionEstimated` | 3 | поле только в ветке | `computeEconomics`, `lib/routing/economics.ts:233`, `4256d4d` | г, не устранено |
| `$.perVehicle[*].{recommended|variants[*]}.economics.fuelConsumptionPer100` | 3 | поле только в ветке | `computeEconomics`, `lib/routing/economics.ts:233`, `4256d4d` | г, не устранено |
| `$.perVehicle[*].{recommended|variants[*]}.economics.fuelLiters` | 3 | поле только в ветке | `computeEconomics`, `lib/routing/economics.ts:233`, `4256d4d` | г, не устранено |
| `$.perVehicle[*].{recommended|variants[*]}.economics.fuelPricePerL` | 3 | поле только в ветке | `computeEconomics`, `lib/routing/economics.ts:233`, `4256d4d` | г, не устранено |
| `$.perVehicle[*].{recommended|variants[*]}.economics.maintenancePerKm` | 3 | поле только в ветке | `computeEconomics`, `lib/routing/economics.ts:233`, `4256d4d` | г, не устранено |
| `$.perVehicle[*].{recommended|variants[*]}.orderRevenues[*].basis` | 3 | поле только в ветке | routing materializer, `4256d4d` | г, не устранено |
| `$.perVehicle[*].{recommended|variants[*]}.orderRevenues[*].rateAmount` | 3 | поле только в ветке | routing materializer, `4256d4d` | г, не устранено |
| `$.perVehicle[*].{recommended|variants[*]}.orderRevenues[*].source` | 3 | поле только в ветке | routing materializer, `4256d4d` | г, не устранено |
| `$.perVehicle[*].{recommended|variants[*]}.orderRevenues[*].status` | 3 | поле только в ветке | routing materializer, `4256d4d` | г, не устранено |
| `$.perVehicle[*].{recommended|variants[*]}.segments[*].fuelLiters` | 5 | поле только в ветке | routing materializer, `4256d4d` | г, не устранено |
| `$.perVehicle[*].{recommended|variants[*]}.segments[*].weightKg` | 5 | поле только в ветке | routing materializer, `4256d4d` | г, не устранено |
| `$.perVehicle[*].stats.truncations[*]` | 1 | значения различаются | `planVehicle`, `lib/routing/index.ts:275`, `4256d4d` | г, не устранено |
| `$.perVehicle[*].stats.truncations[*]` | 1 | поле только в ветке | `planVehicle`, `lib/routing/index.ts:275`, `4256d4d` | г, не устранено |
| `$.summary.incomplete` | 1 | поле только в ветке | `lib/routing/api.ts`, проверить точный ввод | г, не устранено |

В этом прогоне после фиксации времени `netPerHour` в diff отсутствует; baseline рекомендация — 1820. Прежнее различие времени для другого прогона не может быть надёжно объяснено без его полных входов. Вычисление: `computeEconomics`, `lib/routing/economics.ts:253`, деление на продолжительность по `schedule`; переработка `per` введена `4256d4d`. Изменять экономику, ранжирование и бюджеты запрещено. Совпадение победителя по всем сценариям не доказано: идентификаторы компаратор сопоставляет и сводки победителя в отчёте нет.

HTML: десять отличий разметки без достаточного фрагмента, плюс видимый текст `/lm/routes/assistant` (в ветке добавлен фильтр подтверждённого контакта); восемь отличий estimate. Это не квалифицированные (а)/(б)/(в): новый вывод компаратора показывает первый отличающийся фрагмент, реальный повтор необходим. Два других потенциальных источника времени: database `CURRENT_TIMESTAMP` и `performance`/таймеры — preload их не фиксирует.

Golden: `tests/fixtures/route-plan-baseline-2f8e6ee-fixed.json` — полный JSON baseline из реального Actions run, искусственный тестовый tenant. Стенд теперь требует точного равенства, включая все поля; отдельный локальный тест на fixture/мутации — только тест компаратора, не HTTP-подтверждение.
