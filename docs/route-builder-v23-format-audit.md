# v24: форматирование — дополнительные ручные проверки

Для трёх файлов стандартный AST proof остановился на отличии. Проверено вручную и отдельным сравнением полного списка канонических узлов: после удаления **только** пар `ParenthesizedType` и сортировки флагов RegExp остальных различий нет. Эта ручная проверка не меняет основное правило `scripts/verify-format-only.mjs`.

| Файл:строка до форматирования | Узел до | Узел после | Вывод |
|---|---|---|---|
| `lib/ati/boards-observation.ts:111` | `typeof previous[number]` | `(typeof previous)[number]`, добавлен `ParenthesizedType` | Известное преобразование Prettier; проверено вручную. |
| `lib/routing/preliminary-availability.ts:22` | `typeof assessment.reasons[number]` | `(typeof assessment.reasons)[number]`, добавлен `ParenthesizedType` | Известное преобразование Prettier; проверено вручную. |
| `scripts/publish-real-env-comment.mjs:10-11` | те же два регулярных выражения с флагами `gmi` | те же выражения с флагами `gim` | Известное преобразование Prettier: порядок флагов не меняет их набор; проверено вручную. |

Файлы форматировались отдельным коммитом; никакие неизвестные AST-различия не приняты.
