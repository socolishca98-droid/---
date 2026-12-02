/**
 * Тесты правила «кто может войти в любой аккаунт» (lib/auth/owner.ts).
 *
 * Правило простое и намеренно узкое: это не роль в базе, а конкретный email,
 * заданный переменной окружения OWNER_EMAIL. Значит проверять надо две вещи —
 * что владелец узнаётся и что никто другой им не притворится (регистр, лишние
 * пробелы, пустое значение, чужой email). И главное: без OWNER_EMAIL владельца
 * нет вообще — доступ fail-closed, вшитых в код адресов больше нет.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const { isOwnerEmail, ownerEmails } = require("../.test-build/lib/auth/owner.js")

test("без OWNER_EMAIL владельца нет: ни хардкода, ни догадок", () => {
  assert.deepEqual(ownerEmails({}), [])
  assert.equal(isOwnerEmail("socolishca98@gmail.com", {}), false)
  assert.equal(isOwnerEmail("boss@example.com", {}), false)
})

test("владелец узнаётся по своему email из OWNER_EMAIL", () => {
  const env = { OWNER_EMAIL: "socolishca98@gmail.com" }
  assert.equal(isOwnerEmail("socolishca98@gmail.com", env), true)
})

test("регистр и пробелы не помогают чужим, но не мешают владельцу", () => {
  const env = { OWNER_EMAIL: "socolishca98@gmail.com" }
  assert.equal(isOwnerEmail("  Socolishca98@Gmail.com  ", env), true)
  assert.equal(isOwnerEmail("socolishca98@gmail.com ", env), true)
})

test("любой другой email — не владелец", () => {
  const env = { OWNER_EMAIL: "socolishca98@gmail.com" }
  assert.equal(isOwnerEmail("admin@loginex.local", env), false)
  assert.equal(isOwnerEmail("socolishca98@gmail.com.evil.ru", env), false)
  assert.equal(isOwnerEmail("socolishca98+другой@gmail.com", env), false)
})

test("пустое значение — не владелец, без исключений", () => {
  const env = { OWNER_EMAIL: "socolishca98@gmail.com" }
  assert.equal(isOwnerEmail(null, env), false)
  assert.equal(isOwnerEmail(undefined, env), false)
  assert.equal(isOwnerEmail("", env), false)
  assert.equal(isOwnerEmail("   ", env), false)
})

test("OWNER_EMAIL задаёт владельца — полностью, без скрытых дополнений", () => {
  const env = { OWNER_EMAIL: "boss@example.com" }
  assert.equal(isOwnerEmail("boss@example.com", env), true)
  assert.equal(isOwnerEmail("чужой@example.com", env), false)
  assert.deepEqual(ownerEmails(env), ["boss@example.com"])
})

test("несколько владельцев задаются через запятую", () => {
  const env = { OWNER_EMAIL: "a@x.ru, b@y.ru" }
  const list = ownerEmails(env)
  assert.ok(list.includes("a@x.ru"))
  assert.ok(list.includes("b@y.ru"))
  assert.equal(isOwnerEmail("a@x.ru", env), true)
  assert.equal(isOwnerEmail("b@y.ru", env), true)
})

// ── Правила действий владельца над чужими учётками ─────────────────────────
// PATCH /api/admin/accounts/[id]: закрыть/открыть доступ, завершить сессии.
// Два запрета: самоотзыв и аккаунт другого владельца платформы.

const { ownerActionBlockReason } = require("../.test-build/lib/auth/owner.js")

test("самоотзыв запрещён: владелец не трогает собственный аккаунт", () => {
  const reason = ownerActionBlockReason(
    { actorId: "u1", targetId: "u1", targetEmail: "кто-угодно@example.com" },
    { OWNER_EMAIL: "кто-угодно@example.com" },
  )
  assert.ok(reason, "должна быть причина запрета")
  assert.match(reason, /собственн/i)
})

test("аккаунт другого владельца платформы неприкосновенен", () => {
  const env = { OWNER_EMAIL: "boss@example.com, second@boss.ru" }
  const reason = ownerActionBlockReason(
    { actorId: "u1", targetId: "u2", targetEmail: "boss@example.com" },
    env,
  )
  assert.ok(reason, "должна быть причина запрета")
  assert.match(reason, /владельц/i)
  const reason2 = ownerActionBlockReason(
    { actorId: "u1", targetId: "u3", targetEmail: "second@boss.ru" },
    env,
  )
  assert.ok(reason2)
})

test("обычный сотрудник и водитель — действие разрешено (null)", () => {
  const env = { OWNER_EMAIL: "boss@example.com" }
  assert.equal(
    ownerActionBlockReason({ actorId: "u1", targetId: "u2", targetEmail: "logist@loginex.local" }, env),
    null,
  )
  assert.equal(
    ownerActionBlockReason({ actorId: "u1", targetId: "u2", targetEmail: null }, env),
    null,
  )
})
