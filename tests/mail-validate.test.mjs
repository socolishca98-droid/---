/**
 * Тесты проверок ввода для почтовых настроек и письма.
 *
 * Почтовик падает на мелочах: «https://smtp.yandex.ru» вместо хоста,
 * пробел в логине, перенос строки в теме (инъекция заголовков). Проверяем
 * до сохранения и до отправки.
 *
 * Запуск: npm run test:unit
 */
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const {
  isValidEmail,
  isValidHost,
  isValidPort,
  isValidFromName,
  isValidSubject,
  isValidBody,
  sanitizeMailError,
  MAIL_BODY_MAX,
} = require("../.test-build/lib/mail/validate.js")

test("e-mail: обычный адрес проходит, мусор — нет", () => {
  assert.equal(isValidEmail("zakaz@example.ru"), true)
  assert.equal(isValidEmail("buh@romashka.example.co.uk"), true)
  assert.equal(isValidEmail(""), false)
  assert.equal(isValidEmail("нет-собаки"), false)
  assert.equal(isValidEmail("два@@спута.ру"), false)
  assert.equal(isValidEmail("с пробелом@example.ru"), false)
  assert.equal(isValidEmail(`${"a".repeat(320)}@example.ru`), false)
})

test("хост SMTP: имя хоста и IP, но не URL с путём", () => {
  assert.equal(isValidHost("smtp.yandex.ru"), true)
  assert.equal(isValidHost("smtp.mail.ru"), true)
  assert.equal(isValidHost("192.168.0.10"), true)
  assert.equal(isValidHost("999.1.1.1"), false)
  assert.equal(isValidHost("https://smtp.yandex.ru"), false)
  assert.equal(isValidHost("smtp.yandex.ru/relay"), false)
  assert.equal(isValidHost("smtp.yandex.ru:465"), false)
  assert.equal(isValidHost("-smtp.yandex.ru"), false)
  assert.equal(isValidHost(""), false)
})

test("порт: разрешены только используемые для SMTP", () => {
  assert.equal(isValidPort(465), true)
  assert.equal(isValidPort(587), true)
  assert.equal(isValidPort(25), true)
  assert.equal(isValidPort(2525), true)
  assert.equal(isValidPort(5432), false)
  assert.equal(isValidPort(0), false)
  assert.equal(isValidPort(65536), false)
  assert.equal(isValidPort(587.5), false)
})

test("имя отправителя: без <> и кавычек", () => {
  assert.equal(isValidFromName("ООО «Ромашка»"), true)
  assert.equal(isValidFromName('ООО "Ромашка"'), false)
  assert.equal(isValidFromName("Ромашка <buh@example.ru>"), false)
  assert.equal(isValidFromName("Строка\nВторая"), false)
})

test("тема: непустая, до 200 символов, без переводов строк", () => {
  assert.equal(isValidSubject("Счёт на оплату № С-2026-12-02-a1b2c3"), true)
  assert.equal(isValidSubject("   "), false)
  assert.equal(isValidSubject("строка\nBcc: attacker@example.ru"), false)
  assert.equal(isValidSubject("х".repeat(201)), false)
})

test("тело письма: непустое и не длиннее лимита", () => {
  assert.equal(isValidBody("Здравствуйте!"), true)
  assert.equal(isValidBody("   "), false)
  assert.equal(isValidBody("х".repeat(MAIL_BODY_MAX + 1)), false)
})

test("ошибка SMTP схлопывается в одну строку и режется по длине", () => {
  const multi = sanitizeMailError(new Error("535\n5.7.8  Log in\n   failed"))
  assert.equal(multi, "535 5.7.8 Log in failed")
  assert.equal(sanitizeMailError(new Error("х".repeat(400))).length <= 301, true)
  assert.equal(sanitizeMailError(null), "ошибка SMTP")
})
