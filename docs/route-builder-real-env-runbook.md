# Проверка владельцем на одноразовом PostgreSQL

**Опасно:** только отдельный тестовый checkout и гарантированно пустая одноразовая БД без production-данных и секретов. Скрипт изменяет БД; шаг 6f удаляет четыре таблицы с `CASCADE` и зависимостями. Не запускать на production, общей, preview или рабочей БД. URL виден в истории и списке процессов; применяйте временные тестовые учётные данные. Node 22 и npm; SQL, Prisma и сеть должны быть доступны владельцу.

1. Создайте отдельную пустую базу, например локально:
   ```sh
   docker run --name route-test -e POSTGRES_PASSWORD=only-for-local-test -e POSTGRES_DB=route_test -p 127.0.0.1:5432:5432 -d postgres:16
   ```
2. Проверьте адрес и права, дождитесь готовности контейнера и запустите из корня изолированного checkout:
   ```sh
   node scripts/real-env-verify.mjs --database-url='postgresql://postgres:only-for-local-test@localhost:5432/route_test'
   ```
   `--dry-run` не вызывает команды и не создаёт файлов; `--skip-install` пропускает `npm ci --ignore-scripts`. Для удалённого сервера дополнительно требуется `--i-know-this-is-a-throwaway-db` и имя БД с `test`, `tmp` или `scratch`. `--with-sql-suites` отдельно включает SQL/PGlite и тесты PostgreSQL. Ожидаемое время порядка 10–30 минут, зависит от машины; отдельным командам отведено до 5 минут.
3. Схема: копия canonical `prisma/schema.prisma` с PostgreSQL provider и `DATABASE_URL` без `DIRECT_URL`; generate, validate, проверка пустоты, `db push --skip-generate` без `--accept-data-loss`, diff, пять build SQL дважды, diff, удаление четырёх таблиц, draft SQL, diff. Шаг 6 прекращается на первой ошибке, остальные диагностические шаги продолжаются. Отсутствие базы до `db push` не ошибка; SQLite migrations и `prisma migrate deploy` не используются.
4. **Известное статическое противоречие:** `db push` создаёт `VehicleExpense`, а третий build SQL явно запрещает уже существующую таблицу без `VehicleExpenseMigration`. Другие ошибки также возможны. Реальная совместимость, повторяемость SQL и черновик не проверены. Не обходите проверку и не исправляйте production-миграции наугад; зафиксируйте результат владельцу.
5. Откройте `artifacts/real-env-report.md`, проверьте его на секреты и передайте отчёт без секретов. Ненулевой статус, FAIL и сокращение отчёта не скрывайте. Удалите одноразовый контейнер и данные после работы: `docker rm -f route-test`.

**Preview:** `vercel.json` запускает `npm run build`, в котором есть условные deploy SQL. Перед любым preview владелец проверяет `DATABASE_URL`, `DIRECT_URL`, права и настройки сборки. Конфигурация секретов не известна; preview не заменяет стенд и не должна иметь доступ к production.
