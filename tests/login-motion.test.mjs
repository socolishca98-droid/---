import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
const require = createRequire(import.meta.url)
const {
  ARRIVAL_DURATION_MS,
  ROAD_DASH_PERIOD,
  ROAD_SPEED,
  arrivalSpeed,
  roadDashOffset,
} = require("../.test-build/lib/visual/login-motion.js")
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

test("пропуск приближается после разгона и останавливается без рывка", () => {
  assert.equal(arrivalSpeed(0), ROAD_SPEED)
  assert.equal(arrivalSpeed(ARRIVAL_DURATION_MS), ROAD_SPEED)
  assert.ok(arrivalSpeed(ARRIVAL_DURATION_MS / 2) > ROAD_SPEED * 3)
  assert.ok(arrivalSpeed(ARRIVAL_DURATION_MS / 4) > arrivalSpeed(0))
  assert.equal(arrivalSpeed(ARRIVAL_DURATION_MS * 2), ROAD_SPEED)
})

test("разметка идёт навстречу по центру и бесшовно повторяется", () => {
  assert.equal(roadDashOffset(0), 0)
  assert.equal(roadDashOffset(ROAD_DASH_PERIOD), 0)
  assert.equal(roadDashOffset(-1), ROAD_DASH_PERIOD - 1)
  assert.equal(roadDashOffset(500 + ROAD_DASH_PERIOD), roadDashOffset(500))
  const world = source("components/visual/login-world.tsx")
  assert.match(world, /50% \$\{roadDashOffset\(dolly\)\.toFixed\(1\)\}px/)
  assert.match(world, /10px \$\{ROAD_DASH_PERIOD\}px/)
  assert.doesNotMatch(world, /backgroundPositionY\s*=/)
})

test("стекло прозрачно, подход у горизонта и вход доступны без анимации", () => {
  const css = source("components/visual/login-polish.css")
  const world = source("components/visual/login-world.tsx")
  assert.match(css, /rgb\(24 34 49 \/ 0\.12\)/)
  assert.match(css, /backdrop-filter: none/)
  assert.match(css, /translate\(var\(--arrival-x, 0px\), var\(--arrival-y, 0px\)\) scale\(0\.08\)/)
  assert.match(world, /window\.innerHeight \* 0\.585/)
  assert.match(world, /if \(!responsivePanel \|\| reduced\)/)
  assert.match(world, /inert=\{phase === "approaching"/)
  assert.match(world, /keyboardArrival/)
})
