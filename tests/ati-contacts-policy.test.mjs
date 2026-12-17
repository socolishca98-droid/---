// tests/ati-contacts-policy.test.mjs
//
// Контактные данные ATI.SU не собираются АВТОМАТИЧЕСКИ.
//
// Один явно выбранный контакт, без автоматического сбора при подборе.
// Ограничения использования и хранения данных дополнительно согласуются с ATI.

import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs"
import { join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "")

/** Все .ts/.tsx файлы в подкаталоге, кроме служебных. */
function walk(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next") continue
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) walk(full, acc)
    else if (/\.tsx?$/.test(entry)) acc.push(full)
  }
  return acc
}

const APP_FILES = walk(join(ROOT, "app"))
const LIB_FILES = walk(join(ROOT, "lib"))
const ALL = [...APP_FILES, ...LIB_FILES]

test("ни один экран не тянет контакты ATI автоматически", () => {
  const offenders = []
  for (const file of ALL) {
    const text = readFileSync(file, "utf8")
    if (text.includes("fetchContacts: true")) {
      offenders.push(file.replace(`${ROOT}/`, ""))
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `найдены места, где контакты ATI собираются автоматически: ${offenders.join(", ")}. ` +
      "Контакт фрахтователя показывается только по нажатию кнопки."
  )
})

test("контакты берутся официальным методом ATI, а не выдуманным путём", () => {
  const contacts = readFileSync(join(ROOT, "lib/ati/contacts.ts"), "utf8")
  // Ровно тот путь, который описан в документации ATI (API для работы с Фирмами)
  assert.match(
    contacts,
    /\/v1\.0\/firms\/\$\{encodeURIComponent\(atiId\)\}\/contacts\/\$\{contactId\}\/summary/,
    "должен вызываться документированный метод contacts/summary"
  )
  // Старый неверный путь не должен вернуться
  assert.ok(
    !contacts.includes("/contacts`") && !/firms\/\$\{atiId\}`/.test(contacts),
    "не должен вызываться недокументированный путь"
  )
})

test("без идентификатора контакта не запрашиваются все контакты фирмы", () => {
  const route = readFileSync(join(ROOT, "app/api/ati/loads/contacts/route.ts"), "utf8")
  assert.match(route, /contact_id_missing/)
  assert.match(route, /!cache\.firmId/)
})

test("кнопка контактов есть на обоих экранах работы с грузами", () => {
  // Экран «АТИ live»
  const search = readFileSync(join(ROOT, "app/lm/search/page.tsx"), "utf8")
  assert.match(search, /\/api\/ati\/loads\/contacts/, "на экране поиска должна быть кнопка")
  // Помощник сборки
  const assistant = readFileSync(join(ROOT, "app/lm/routes/assistant/page.tsx"), "utf8")
  assert.match(assistant, /\/api\/ati\/loads\/contacts/, "в помощнике должна быть кнопка")
  assert.match(assistant, /fetchPhone/, "помощник должен уметь запросить контакт")
})

test("телефоны не сохраняются при сохранении груза в кэш", () => {
  const client = readFileSync(join(ROOT, "lib/ati-client.ts"), "utf8")
  const from = client.indexOf("async function saveToCache(")
  const rest = client.slice(from)
  const end = rest.search(/\n(export |function |\/\*\*)/)
  const save = end === -1 ? rest : rest.slice(0, end)
  assert.match(save, /contactName: null/)
  assert.match(save, /contactPhone: null/)
  assert.ok(!save.includes("fetchFirmContacts"), "saveToCache не должен добывать контакты сам")
})

test("у груза есть ссылка на паспорт фирмы в ATI", () => {
  const client = readFileSync(join(ROOT, "lib/ati-client.ts"), "utf8")
  assert.match(client, /https:\/\/ati\.su\/firms\//)
  assert.match(client, /firmUrl: atiFirmUrl\(/)
})
