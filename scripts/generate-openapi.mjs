// scripts/generate-openapi.mjs
//
// Генерирует docs/openapi.yaml — скелет спецификации по коду (app/api).
//
// Зачем так: рукописная спецификация на 15 путей при 195 реальных эндпоинтах
// была не «плохой документацией», а враньём: страница /docs показывала
// покрытие 15/195 и делала вид, что это и есть API. Теперь спецификация
// пересобирается из кода целиком: каждый реальный эндпоинт — путь, каждый
// экспортированный метод — операция. Подробные схемы тел запросов живут
// там же, где и проверки, — в обработчиках (Zod) и в типах.
//
// Файл детерминирован (никакой даты и версий в содержимом): перегенерация
// без изменений в коде обязана давать байт-в-байт тот же файл. Тест
// tests/api-docs.test.mjs это и проверяет.
//
// Запуск: npm run docs:openapi (он же — внутри npm run docs:api).

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

const METHOD_ORDER = ["GET", "POST", "PATCH", "PUT", "DELETE"]

function collectEndpoints(dir, base = "") {
  if (!fs.existsSync(dir)) return []
  const found = []

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absolute = path.join(dir, entry.name)

    if (entry.isDirectory()) {
      found.push(...collectEndpoints(absolute, `${base}/${entry.name}`))
      continue
    }

    if (entry.name !== "route.ts" && entry.name !== "route.tsx") continue

    const source = fs.readFileSync(absolute, "utf-8")
    const methods = METHOD_ORDER.filter((method) =>
      new RegExp(`^export\\s+(async\\s+)?function\\s+${method}\\b`, "m").test(source),
    )
    if (methods.length === 0) continue

    const route = `/api${base}`.replace(/\/\[([^\]]+)\]/g, "/:$1")
    const sourceFile = path.relative(root, absolute).split(path.sep).join("/")
    found.push({ methods, route, sourceFile })
  }

  return found
}

/** Путь с двоеточием → имя параметра (для parameters в OpenAPI они те же). */
function pathParams(route) {
  return [...route.matchAll(/:([A-Za-z0-9_]+)/g)].map((match) => match[1])
}

const routes = collectEndpoints(path.join(root, "app", "api"))
  .sort((a, b) => a.route.localeCompare(b.route))

const groups = [...new Set(routes.map((endpoint) => endpoint.route.split("/")[2] ?? "прочее"))].sort()

const lines = []
lines.push("# ВНИМАНИЕ: файл СГЕНЕРИРОВАН scripts/generate-openapi.mjs (npm run docs:openapi).")
lines.push("# Руками не править — правки затрутся следующей сборкой. Источник правды — код в app/api.")
lines.push("openapi: 3.0.3")
lines.push("info:")
lines.push("  title: Loginex TMS API")
lines.push("  description: |")
lines.push("    API для диспетчерской системы Loginex TMS.")
lines.push("    - Авторизация: серверные сессии в БД. В cookie — подписанный HMAC-SHA256 токен с jti = id строки Session")
lines.push("      (loginex_staff_session для сотрудников, loginex_driver_session для водителей).")
lines.push("      Отзыв строки Session немедленно закрывает доступ.")
lines.push("    - Роли: admin | logist (кабинет), driver (мобильное приложение).")
lines.push("      driverId и принадлежность организации берутся из сессии, а не из тела запроса.")
lines.push("    - CSRF: double-submit cookie loginex_csrf + header x-csrf-token.")
lines.push("    - Валидация: Zod, 400 с details.issues.")
lines.push("    - Rate limiting: на чувствительных ручках (вход, восстановление пароля, распознавание скриншотов).")
lines.push("    - Схема тел запросов/ответов — в обработчиках app/api (Zod) и в типах; этот файл — оглавление всех реальных эндпоинтов.")
lines.push("  version: 1.0.0")
lines.push("servers:")
lines.push("  - url: http://localhost:3000")
lines.push("    description: Local dev")
lines.push("tags:")
for (const group of groups) {
  lines.push(`  - name: ${group}`)
}
lines.push("paths:")
for (const endpoint of routes) {
  const tag = endpoint.route.split("/")[2] ?? "прочее"
  lines.push(`  ${endpoint.route}:`)
  const params = pathParams(endpoint.route)
  for (const method of METHOD_ORDER.filter((order) => endpoint.methods.includes(order))) {
    lines.push(`    ${method.toLowerCase()}:`)
    lines.push(`      tags: [${tag}]`)
    lines.push(`      summary: ${endpoint.route.replace(/^\/api\//, "")}`)
    lines.push(`      x-source: ${endpoint.sourceFile}`)
    if (params.length > 0) {
      lines.push("      parameters:")
      for (const param of params) {
        lines.push(`        - name: ${param}`)
        lines.push("          in: path")
        lines.push("          required: true")
        lines.push("          schema: { type: string }")
      }
    }
    lines.push("      responses:")
    lines.push("        '200':")
    lines.push("          description: Успех")
    lines.push("        '400':")
    lines.push("          description: Ошибка валидации (Zod)")
    lines.push("        '401':")
    lines.push("          description: Нет сессии или сессия отозвана")
    lines.push("        '403':")
    lines.push("          description: Недостаточно прав")
  }
}
lines.push("")

const output = lines.join("\n")
const target = path.join(root, "docs", "openapi.yaml")

if (process.argv.includes("--check")) {
  // Режим проверки (тесты/CI): файл обязан совпадать со свежей генерацией
  const current = fs.existsSync(target) ? fs.readFileSync(target, "utf-8") : ""
  if (current !== output) {
    console.error("docs/openapi.yaml устарел — пересоберите: npm run docs:openapi")
    process.exit(1)
  }
  console.log("docs/openapi.yaml свежий")
  process.exit(0)
}

fs.writeFileSync(target, output)
console.log(`docs/openapi.yaml: ${routes.length} путей, ${routes.reduce((n, e) => n + e.methods.length, 0)} операций`)
