// tests/assistant-region-only.test.mjs
//
// Помощник берёт грузы ТОЛЬКО из региона базы организации.
//
// Замер на бою: в кэше 1290 грузов, из них 105 из Московской области и 58 из
// Калужской, а из Ярославской — НОЛЬ. Помощник, читая кэш как есть, предлагал
// компании из Ярославля груз из Новосибирска. Пользователь увидел на экране
// чипсы «Новосибирск · 12», «Вязники · 10» и справедливо спросил: «А если и
// собран, то через всю страну проехать надо».
//
// Также: если в своём регионе грузов нет, экран не показывает пустоту и не
// притворяется, что всё в порядке, — он предлагает собрать биржу региона.
//
// Этот тест стережет правило на уровне исходников.

import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "")
const PAGE = readFileSync(join(ROOT, "app/lm/routes/assistant/page.tsx"), "utf8")

test("регион базы определяется из её адреса", () => {
  assert.match(PAGE, /findRegionByNameLocal\(baseCity\)/, "регион должен резолвиться из адреса базы")
  assert.match(PAGE, /baseRegionName/, "название региона должно вычисляться")
})

test("грузы фильтруются по району базы, а не берутся как есть", () => {
  // Правило: объём сбора — регион базы И радиус вокруг неё, причём с ОБОИХ
  // концов груза: погрузка в районе — с чего начать, выгрузка в районе —
  // обратка домой. Раньше проверялась только погрузка, и грузы «в регион»
  // отбрасывались до сборщика: обраток он не видел никогда
  // (tests/route-pool.test.mjs держит это правило на чистой функции).
  assert.match(PAGE, /baseAreaPool\(loads, area\)/, "пул строится общим фильтром района базы")
  assert.match(PAGE, /regionRootOf\(baseRegionName\)/, "регион базы передаётся в фильтр")
  assert.match(PAGE, /basePoint: basePointForSort/, "точка базы нужна для радиуса")
  assert.match(PAGE, /radiusKm: startRadiusKm > 0 \? startRadiusKm : 0/, "радиус должен влиять на пул")
  assert.match(PAGE, /regionLoads/, "должен появляться отфильтрованный список")
})

test("радиус тянет грузы и за пределами региона", () => {
  // Вторая выборка без фильтра по региону: иначе ползунок радиуса менял
  // только цифру на экране — в пуле оставались грузы своего региона.
  assert.match(PAGE, /wideLoadsState/, "должна быть выборка «вся биржа»")
  assert.match(PAGE, /mergeLoads\(/, "две выборки склеиваются без дублей")
})

test("грузы вне региона базы могут участвовать, если подходят указанному старту", () => {
  assert.match(PAGE, /const usableLoads = useMemo\([\s\S]*?loads\.filter\(/)
  assert.match(PAGE, /const startPointForSort = resolveStartPoint\(startCity\)/)
})

test("пустой регион — не тупик, а кнопка «собрать биржу региона»", () => {
  assert.match(PAGE, /regionEmpty/, "признак пустого региона должен быть")
  assert.match(PAGE, /Собрать биржу вокруг машины/, "экран должен предлагать собрать биржу региона")
  assert.match(PAGE, /onHarvestRegion/, "кнопка должна запускать сбор региона")
})

test("сбор региона ориентируется на фактическую точку старта, а не только на базу", () => {
  assert.match(PAGE, /searchFrom\.trim\(\) \|\| startCity\.trim\(\) \|\| baseCity\.trim\(\)/)
  assert.match(PAGE, /вокруг указанного места\s+машины/)
})

test("десктопная карточка заказа умеет показать контакт фрахтователя", () => {
  const process = readFileSync(join(ROOT, "components/orders/order-process.tsx"), "UTF8")
  assert.match(process, /\/api\/ati\/loads\/contacts/, "десктоп должен звать тот же роут")
  assert.match(process, /showContacts/, "должна быть функция показа")
  assert.match(process, /Показать контакты/, "кнопка должна быть подписана")
})
