/**
 * Тесты плана восстановления снимка экрана кабины (lib/offline/snapshot-restore.ts).
 *
 * Главное обещание: свежие данные НИКОГДА не затираются старыми из снимка.
 * Баг, который они стерегут: раньше при частичном ответе сервера (смена
 * пришла, рейс — нет) restoreSnapshot() безусловно накатывал ВСЕ куски
 * снимка, и свежая смена затиралась старой.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const { planSnapshotRestore } = require("../.test-build/lib/offline/snapshot-restore.js")

const saved = {
  shift: { status: "driving" },
  shiftAt: 10_000,
  route: { orderNumber: "A-42" },
  routeAt: 20_000,
  maintenance: { maintenance: null },
  maintenanceAt: 30_000,
}

test("полное отсутствие сети: восстанавливаются все три куска, баннер — по самому старому", () => {
  const plan = planSnapshotRestore(saved, { shift: true, route: true, maintenance: true })

  assert.deepEqual(plan.apply, { shift: true, route: true, maintenance: true })
  assert.deepEqual(plan.stamps, [10_000, 20_000, 30_000])
})

test("свежая смена НЕ затирается снимком, рейс восстанавливается", () => {
  const plan = planSnapshotRestore(saved, { shift: false, route: true, maintenance: false })

  assert.deepEqual(plan.apply, { shift: false, route: true, maintenance: false })
  assert.deepEqual(plan.stamps, [20_000], "возраст баннера — только восстановленного куска")
})

test("свежий рейс и ТО НЕ затираются снимком, смена восстанавливается", () => {
  const plan = planSnapshotRestore(saved, { shift: true, route: false, maintenance: false })

  assert.deepEqual(plan.apply, { shift: true, route: false, maintenance: false })
  assert.deepEqual(plan.stamps, [10_000])
})

test("всё пришло свежим — снимок не применяется вовсе", () => {
  const plan = planSnapshotRestore(saved, { shift: false, route: false, maintenance: false })

  assert.deepEqual(plan.apply, { shift: false, route: false, maintenance: false })
  assert.equal(plan.stamps.length, 0)
})

test("битый/отсутствующий снимок: ничего не восстанавливается и не падает", () => {
  assert.deepEqual(planSnapshotRestore(null, { shift: true, route: true, maintenance: true }).apply, {
    shift: false,
    route: false,
    maintenance: false,
  })
  assert.deepEqual(planSnapshotRestore(undefined, { shift: true, route: true, maintenance: true }).stamps, [])
  assert.deepEqual(planSnapshotRestore("мусор", { shift: true, route: true, maintenance: true }).apply, {
    shift: false,
    route: false,
    maintenance: false,
  })
})

test("восстановленный кусок без времени: применяется, но баннера со временем нет", () => {
  const noStamps = { shift: { status: "waiting" } } // старые снимки без *At
  const plan = planSnapshotRestore(noStamps, { shift: true, route: true, maintenance: true })

  assert.deepEqual(plan.apply, { shift: true, route: false, maintenance: false })
  assert.equal(plan.stamps.length, 0, "неизвестный возраст — баннера нет, а не «только что»")
})

test("частично битый снимок: целые куски восстанавливаются, битые — нет", () => {
  const partialBroken = { route: { orderNumber: "B-7" }, routeAt: 50_000 } // смены нет в снимке
  const plan = planSnapshotRestore(partialBroken, { shift: true, route: true, maintenance: true })

  assert.deepEqual(plan.apply, { shift: false, route: true, maintenance: false })
  assert.deepEqual(plan.stamps, [50_000])
})

test("нечисловое время не попадает в штампы", () => {
  const weird = { ...saved, routeAt: "вчера" }
  const plan = planSnapshotRestore(weird, { shift: false, route: true, maintenance: false })

  assert.deepEqual(plan.apply, { shift: false, route: true, maintenance: false })
  assert.deepEqual(plan.stamps, [], "мусорное время не показывается как «HH:MM»")
})
